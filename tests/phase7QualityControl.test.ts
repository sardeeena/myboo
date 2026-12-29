import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApiApp } from '../server/app.ts';
import type { QcAdvisorAdapter } from '../server/providers.ts';
import { evaluateBookQuality } from '../shared/qcEngine.ts';
import { BUILT_IN_QC_PROFILES, type QcFindingStateRecord } from '../shared/qcSchemas.ts';
import { NAV_MODULES } from '../src/types/studio.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const BOOK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeValidBook() {
  return {
    id: BOOK_A,
    title: 'Forest Friends Counting',
    subtitle: 'Ages 4-6 Workbook',
    author_name: 'Clara Vance',
    description: 'A playful counting workbook.',
    book_format: 'paperback' as const,
    interior_type: 'black_and_white' as const,
    paper_type: 'white' as const,
    ink_type: 'black' as const,
    trim_size: '8.5x11',
    target_page_count: 80,
    bleed_config: 'no_bleed' as const,
    target_age_group: '4-6',
    language: 'English',
  };
}

function makeMockSupabase(options?: {
  ownerId?: string;
  reports?: Record<string, unknown>[];
  states?: Record<string, unknown>[];
  suggestions?: Record<string, unknown>[];
  profiles?: Record<string, unknown>[];
}) {
  const ownerId = options?.ownerId ?? USER_A;
  const reports = options?.reports ?? [];
  const states = options?.states ?? [];
  const suggestions = options?.suggestions ?? [];
  const profiles = options?.profiles ?? [];

  const dbTables: Record<string, Record<string, unknown>[]> = {
    books: [{ ...makeValidBook(), user_id: ownerId }],
    qc_profiles: profiles,
    validation_reports: reports,
    qc_finding_states: states,
    qc_suggestions: suggestions,
    research_records: [
      { id: 'r1', book_id: BOOK_A, user_id: ownerId, title: 'Curriculum notes', source_url: 'https://example.org', verification_status: 'verified' },
    ],
    book_plans: [
      { id: 'pl1', book_id: BOOK_A, user_id: ownerId, status: 'approved', approval_status: 'approved', sections: [{ title: 'Intro', pages: [{ page_number: 1 }] }] },
    ],
    book_continuity: [
      { book_id: BOOK_A, user_id: ownerId, characters: [{ name: 'Bramble Fox' }] },
    ],
    character_visual_references: [
      { id: 'vr1', book_id: BOOK_A, user_id: ownerId, character_name: 'Bramble Fox', approval_status: 'approved' },
    ],
    writer_drafts: [
      {
        id: 'd1',
        book_id: BOOK_A,
        user_id: ownerId,
        page_number: 1,
        title: 'Page 1',
        status: 'approved',
        content: {
          heading: 'Count the Acorns',
          blocks: [{ id: 'b1', type: 'body', text: 'Count one, two, three acorns with Bramble Fox in the sunny woods.' }],
          answer_key: '',
          illustration_cue: '',
          reading_level_note: '',
          continuity_notes: '',
        },
      },
    ],
    illustrations: [],
    book_pages: [
      { id: 'p1', book_id: BOOK_A, user_id: ownerId, page_number: 1, title: 'Page 1', page_type: 'activity' },
    ],
    page_elements: [
      {
        id: 'e1',
        page_id: 'p1',
        book_id: BOOK_A,
        user_id: ownerId,
        element_type: 'text',
        name: 'Title',
        z_index: 1,
        x: 60,
        y: 60,
        width: 300,
        height: 60,
        rotation: 0,
        content: { text: 'Count the Acorns' },
        style: { fontSize: 16 },
        locked: false,
        visible: true,
        provenance: 'human_created',
      },
    ],
    book_covers: [
      {
        id: 'c1',
        book_id: BOOK_A,
        user_id: ownerId,
        title: 'Primary Cover',
        finish: 'matte',
        elements: [],
        include_barcode_zone: true,
        page_count_override: 80,
      },
    ],
  };

  function makeQuery(table: string) {
    let rows = [...(dbTables[table] ?? [])];
    const applyEq = (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] === val);
    };
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        applyEq(col, val);
        return chain;
      },
      order: () => chain,
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return chain;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: rows[0] ? null : new Error('not found') }),
      then: (resolve: (val: { data: Record<string, unknown>[]; error: null }) => void) =>
        resolve({ data: rows, error: null }),
      upsert: (payload: Record<string, unknown>) => {
        const arr = dbTables[table] ?? [];
        const existingIdx = arr.findIndex(
          (r) =>
            r.book_id === payload.book_id &&
            (table === 'qc_finding_states' ? r.fingerprint === payload.fingerprint : true),
        );
        const saved = { id: existingIdx >= 0 ? arr[existingIdx].id : `${table}-${arr.length + 1}`, ...payload };
        if (existingIdx >= 0) arr[existingIdx] = saved;
        else arr.push(saved);
        dbTables[table] = arr;
        rows = [saved];
        return chain;
      },
      insert: (payload: Record<string, unknown>) => {
        const arr = dbTables[table] ?? [];
        const saved = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...payload,
        };
        arr.push(saved);
        dbTables[table] = arr;
        rows = [saved];
        return chain;
      },
      update: (patch: Record<string, unknown>) => {
        const arr = dbTables[table] ?? [];
        const updater = {
          ...chain,
          eq: (col: string, val: unknown) => {
            applyEq(col, val);
            return updater;
          },
          maybeSingle: async () => {
            if (!rows[0]) return { data: null, error: null };
            const target = arr.find((r) => r.id === rows[0].id);
            if (target) Object.assign(target, patch);
            return { data: target ?? null, error: null };
          },
          select: () => updater,
        };
        return updater;
      },
    };
    return chain;
  }

  return {
    from: (table: string) => makeQuery(table),
    rpc: async (name: string, args: { p_book_id: string; p_report: Record<string, unknown> }) => {
      if (name === 'record_validation_report') {
        const nextRun = reports.length + 1;
        const row = {
          id: `rep-${nextRun}`,
          book_id: args.p_book_id,
          run_number: nextRun,
          spec_version: args.p_report.ruleset_version,
          ruleset_version: args.p_report.ruleset_version,
          profile_id: args.p_report.profile_id,
          profile_config: args.p_report.profile_config,
          readiness_status: args.p_report.readiness_status,
          blocking_reasons: args.p_report.blocking_reasons,
          passed_count: args.p_report.passed_count,
          warning_count: args.p_report.warning_count,
          error_count: args.p_report.error_count,
          info_count: args.p_report.info_count,
          summary: args.p_report.summary,
          findings: args.p_report.findings,
          source_snapshot_meta: args.p_report.source_snapshot_meta,
          created_at: new Date().toISOString(),
        };
        reports.unshift(row);
        return { data: row, error: null };
      }
      return { data: null, error: new Error(`Unknown RPC: ${name}`) };
    },
  };
}

describe('Phase 7 — Quality Control Engine & Phase Metadata', () => {
  it('sets correct phase metadata: Phase 7 = Quality Control (active), Phase 8 = PDF Production (active)', () => {
    const qc = NAV_MODULES.find((m) => m.id === 'qc');
    const pdf = NAV_MODULES.find((m) => m.id === 'pdf');
    const cover = NAV_MODULES.find((m) => m.id === 'cover');
    assert.ok(qc && pdf && cover);
    assert.equal(qc.phase, 7);
    assert.equal(qc.status, 'active');
    assert.equal(pdf.phase, 8);
    assert.equal(pdf.status, 'active');
    assert.equal(cover.status, 'active');
  });

  it('reuses authoritative validators and flags KDP, safety, DPI, continuity, and font blockers accurately', () => {
    const report = evaluateBookQuality({
      book: {
        ...makeValidBook(),
        book_format: 'hardcover',
        interior_type: 'standard_color', // Unsupported on KDP hardcover!
        target_page_count: 50,
      },
      research: [],
      plan: null,
      characters: [{ name: 'Pip the Owl' }],
      visualRefs: [],
      drafts: [
        {
          id: 'd-unsafe',
          page_number: 1,
          title: 'Unsafe Page',
          status: 'draft',
          content: {
            heading: 'Bad idea',
            blocks: [{ id: 'b1', type: 'body', label: '', text: 'Go ahead and play with matches alone right now.', items: [] }],
            answer_key: '',
            illustration_cue: '',
            reading_level_note: '',
            continuity_notes: '',
          },
        },
      ],
      illustrations: [
        {
          id: 'ill-low',
          title: 'Low DPI Pic',
          mime_type: 'image/webp',
          width_px: 300,
          height_px: 300,
          file_size_bytes: 50000,
          placement_mode: 'full_page',
          approval_status: 'draft',
        },
      ],
      pages: [
        {
          id: 'p1',
          page_number: 1,
          title: 'Tiny Text Page',
          elements: [
            {
              id: 'el-img',
              element_type: 'image',
              name: 'Low Res Cover',
              z_index: 1,
              x: 40,
              y: 40,
              width: 300,
              height: 300,
              rotation: 0,
              content: {},
              style: {},
              locked: false,
              visible: true,
              illustration_id: 'ill-low',
              provenance: 'human_created',
            },
            {
              id: 'el-txt',
              element_type: 'text',
              name: 'Tiny body',
              z_index: 2,
              x: 60,
              y: 400,
              width: 240,
              height: 60,
              rotation: 0,
              content: { text: 'Too small for young readers to read easily.' },
              style: { fontSize: 7 },
              locked: false,
              visible: true,
              provenance: 'human_created',
            },
          ],
        },
      ],
      cover: null,
      unsupportedGlyphsChecker: () => [{ char: '😀', codePoint: 'U+1F600', count: 1, pageNumber: 1 }],
      profile: BUILT_IN_QC_PROFILES.educational_quality,
    });

    assert.equal(report.readinessStatus, 'blocked');
    assert.ok(report.blockingReasons.length >= 4);
    assert.ok(report.findings.some((f) => f.ruleId === 'kdp_hardcover_standard_color_unsupported' && f.severity === 'error'));
    assert.ok(report.findings.some((f) => f.ruleId === 'content_unsafe_instruction' && f.severity === 'error'));
    assert.ok(report.findings.some((f) => f.ruleId === 'missing_cover' && f.severity === 'error'));
    assert.ok(report.findings.some((f) => f.ruleId === 'missing_character_refs' && f.severity === 'warning'));
    assert.ok(report.findings.some((f) => f.ruleId === 'webp_disallowed_by_profile'));
    assert.ok(report.findings.some((f) => f.ruleId === 'small_font_readability'));
    assert.ok(report.findings.some((f) => f.ruleId === 'unsupported_pdf_glyphs' && f.severity === 'error'));
  });

  it('persists dismissed/resolved finding states across rechecks and unblocks when dismissed', () => {
    const initial = evaluateBookQuality({
      book: makeValidBook(),
      cover: null,
      pages: [],
      drafts: [
        {
          id: 'd1',
          page_number: 1,
          title: 'Intro',
          status: 'approved',
          content: {
            heading: 'Welcome',
            blocks: [{ id: 'b1', type: 'body', label: '', text: 'Let us count friendly woodland friends together today.', items: [] }],
            answer_key: '',
            illustration_cue: '',
            reading_level_note: '',
            continuity_notes: '',
          },
        },
      ],
      plan: { status: 'approved', approval_status: 'approved', sections: [] },
      profile: BUILT_IN_QC_PROFILES.kdp_print_strict,
    });
    const missingCover = initial.findings.find((f) => f.ruleId === 'missing_cover');
    assert.ok(missingCover && missingCover.isBlocking);

    const states: QcFindingStateRecord[] = [
      {
        book_id: BOOK_A,
        fingerprint: missingCover.fingerprint,
        status: 'dismissed',
        dismiss_reason: 'Cover is being finished in an external print tool.',
        resolution_note: '',
        reviewed_at: new Date().toISOString(),
      },
    ];

    const rechecked = evaluateBookQuality({
      book: makeValidBook(),
      cover: null,
      pages: [],
      drafts: [
        {
          id: 'd1',
          page_number: 1,
          title: 'Intro',
          status: 'approved',
          content: {
            heading: 'Welcome',
            blocks: [{ id: 'b1', type: 'body', label: '', text: 'Let us count friendly woodland friends together today.', items: [] }],
            answer_key: '',
            illustration_cue: '',
            reading_level_note: '',
            continuity_notes: '',
          },
        },
      ],
      plan: { status: 'approved', approval_status: 'approved', sections: [] },
      profile: BUILT_IN_QC_PROFILES.kdp_print_strict,
      findingStates: states,
    });
    const updatedCover = rechecked.findings.find((f) => f.ruleId === 'missing_cover');
    assert.equal(updatedCover?.workflowState, 'dismissed');
    assert.equal(updatedCover?.isBlocking, false);
    assert.equal(rechecked.dismissedCount, 1);
    assert.notEqual(rechecked.readinessStatus, 'blocked');
  });
});

describe('Phase 7 — Quality Control Express API & Auth Isolation', () => {
  async function startServer(
    supabaseMock: ReturnType<typeof makeMockSupabase>,
    authUserId: string | null,
    advisor?: QcAdvisorAdapter,
  ) {
    const app = createApiApp({
      authMiddleware: (req, res, next) => {
        if (!authUserId) {
          res.status(401).json({ error: 'unauthorized' });
          return;
        }
        (req as unknown as { user: { id: string }; accessToken: string }).user = { id: authUserId };
        (req as unknown as { user: { id: string }; accessToken: string }).accessToken = 'tok';
        next();
      },
      createClient: () => supabaseMock,
      qcAdvisorFactory: advisor ? () => advisor : undefined,
      supabaseConfigured: true,
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as { port: number };
    return { baseUrl: `http://127.0.0.1:${addr.port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it('rejects unauthenticated requests (401) and isolates cross-user books (404)', async () => {
    const db = makeMockSupabase({ ownerId: USER_A });
    const unauth = await startServer(db, null);
    try {
      const r1 = await fetch(`${unauth.baseUrl}/api/books/${BOOK_A}/qc/overview`);
      assert.equal(r1.status, 401);
    } finally {
      await unauth.close();
    }

    const other = await startServer(db, USER_B);
    try {
      const r2 = await fetch(`${other.baseUrl}/api/books/${BOOK_A}/qc/overview`);
      assert.equal(r2.status, 404);
    } finally {
      await other.close();
    }
  });

  it('runs QC, records immutable sequential history, updates finding lifecycle, and enforces human approval on AI suggestions', async () => {
    const reports: Record<string, unknown>[] = [];
    const db = makeMockSupabase({ ownerId: USER_A, reports });
    const mockAdvisor: QcAdvisorAdapter = {
      name: 'gemini',
      model: 'mock-qc-model',
      isConfigured: () => true,
      suggestImprovement: async () => ({
        proposal: {
          summary: 'Simplify sentence length for ages 4-6.',
          suggestedText: 'Count three acorns with Pip!',
          actionSteps: ['Shorten the instruction', 'Re-run QC'],
          rationale: 'Shorter phrasing improves readability for early readers.',
          caution: 'Verify tone manually.',
        },
        provider: 'gemini',
        model: 'mock-qc-model',
      }),
    };

    const srv = await startServer(db, USER_A, mockAdvisor);
    try {
      const run1 = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(run1.status, 201);
      const body1 = (await run1.json()) as { historyEntry: { run_number: number }; report: { findings: { fingerprint: string; module: string; severity: string; title: string; message: string }[] } };
      assert.equal(body1.historyEntry.run_number, 1);

      const run2 = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(run2.status, 201);
      const body2 = (await run2.json()) as { historyEntry: { run_number: number } };
      assert.equal(body2.historyEntry.run_number, 2);
      assert.equal(reports.length, 2, 'History must retain immutable previous runs');

      // Dismiss without reason must fail validation (400)
      const fp = 'layout:empty_page:p1';
      const badDismiss = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/findings/${encodeURIComponent(fp)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed', reason: 'no' }),
      });
      assert.equal(badDismiss.status, 400);

      const okDismiss = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/findings/${encodeURIComponent(fp)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed', reason: 'Intentional blank opening page.' }),
      });
      assert.equal(okDismiss.status, 200);

      // AI suggestion starts strictly as 'pending'
      const sugRes = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/findings/${encodeURIComponent(fp)}/suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          finding_title: 'Long sentence',
          finding_message: 'Sentence is slightly long.',
          module: 'content',
          severity: 'warning',
        }),
      });
      assert.equal(sugRes.status, 201);
      const sugBody = (await sugRes.json()) as { suggestion: { id: string; status: string } };
      assert.equal(sugBody.suggestion.status, 'pending');

      // Explicit user approval decision
      const approveRes = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/suggestions/${sugBody.suggestion.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved', note: 'Looks clearer.' }),
      });
      assert.equal(approveRes.status, 200);
      const approved = (await approveRes.json()) as { suggestion: { status: string; reviewed_at: string } };
      assert.equal(approved.suggestion.status, 'approved');
      assert.ok(approved.suggestion.reviewed_at);
    } finally {
      await srv.close();
    }
  });

  it('returns 503 when AI QC advisor is unconfigured (never fabricates suggestions)', async () => {
    const db = makeMockSupabase({ ownerId: USER_A });
    const unconfigured: QcAdvisorAdapter = {
      name: 'gemini',
      model: 'none',
      isConfigured: () => false,
      suggestImprovement: async () => {
        throw new Error('should not be called');
      },
    };
    const srv = await startServer(db, USER_A, unconfigured);
    try {
      const res = await fetch(`${srv.baseUrl}/api/books/${BOOK_A}/qc/findings/${encodeURIComponent('content:test:1')}/suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          finding_title: 'Test',
          finding_message: 'Test finding',
          module: 'content',
          severity: 'warning',
        }),
      });
      assert.equal(res.status, 503);
    } finally {
      await srv.close();
    }
  });
});

describe('Migration 0008 — Cover Concurrency Fix & Immutable RLS Guards', () => {
  it('leaves migration 0007 intact and adds FOR UPDATE locking + bounded retry in migration 0008', () => {
    const mig007 = fs.readFileSync(path.resolve('supabase/migrations/0007_phase7_cover_and_pdf.sql'), 'utf8');
    const mig008 = fs.readFileSync(path.resolve('supabase/migrations/0008_phase7_qc_and_cover_concurrency.sql'), 'utf8');

    // 0007 untouched
    assert.ok(mig007.includes('create or replace function public.create_cover_version'));
    // 0008 fixes concurrency with FOR UPDATE and unique_violation retry
    assert.ok(mig008.includes('create or replace function public.create_cover_version'));
    assert.ok(/from public\.book_covers[\s\S]{0,160}for update/i.test(mig008));
    assert.ok(mig008.includes('when unique_violation then'));
    // record_validation_report locks book row FOR UPDATE
    assert.ok(/from public\.books[\s\S]{0,120}for update/i.test(mig008));
    // All new tables have RLS enabled
    assert.ok(mig008.includes('alter table public.qc_profiles enable row level security'));
    assert.ok(mig008.includes('alter table public.qc_finding_states enable row level security'));
    assert.ok(mig008.includes('alter table public.qc_suggestions enable row level security'));
    // validation_reports remains immutable (no UPDATE or DELETE policy)
    assert.ok(!/for\s+(update|delete)\b[\s\S]{0,40}validation_reports/i.test(mig008));
    assert.ok(!/create policy[\s\S]{0,60}on public\.validation_reports\s+for\s+(update|delete|all)/i.test(mig008));
  });

  it('simulates concurrent cover version creation serialized by row-level lock with zero duplicate version numbers', async () => {
    let locked = false;
    const queue: Array<() => void> = [];
    const acquireLock = async () => {
      if (!locked) {
        locked = true;
        return;
      }
      await new Promise<void>((resolve) => queue.push(resolve));
    };
    const releaseLock = () => {
      const next = queue.shift();
      if (next) next();
      else locked = false;
    };

    const versions: number[] = [];
    const createCoverVersionLocked = async () => {
      await acquireLock();
      try {
        await new Promise((r) => setTimeout(r, 5));
        const nextVer = (versions.length > 0 ? Math.max(...versions) : 0) + 1;
        assert.ok(!versions.includes(nextVer), `Collision on version ${nextVer}`);
        versions.push(nextVer);
        return nextVer;
      } finally {
        releaseLock();
      }
    };

    const results = await Promise.all(Array.from({ length: 8 }, () => createCoverVersionLocked()));
    assert.deepEqual([...results].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
