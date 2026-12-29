import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApiApp } from '../server/app.ts';
import type { AuthenticatedRequest } from '../server/authMiddleware.ts';
import type { PublishingAdvisorAdapter } from '../server/providers.ts';
import {
  DEFAULT_KDP_CHECKLIST_TEMPLATE,
  KDP_LISTING_RULESET,
  analyzeDescriptionQuality,
  analyzeKeywords,
  evaluatePublishingReadiness,
  normalizeChecklist,
  validateIsbn,
} from '../shared/publishingSchemas.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Phase 9 — Migration 0010 SQL, Phase 8 DB Invariants & RLS', () => {
  it('defines Phase 8 approval/export invariant triggers and Phase 9 tables with immutable history & RLS', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/0010_phase9_publishing_manager.sql'),
      'utf8',
    );
    const norm = sql.toLowerCase();

    // Part A.3 DB invariants
    assert.match(norm, /create or replace function public\.enforce_production_approval_invariants/);
    assert.match(norm, /create trigger trg_enforce_production_approval_invariants/);
    assert.match(norm, /create or replace function public\.enforce_final_export_approval_invariants/);
    assert.match(norm, /create trigger trg_enforce_final_export_approval_invariants/);

    // Phase 9 tables
    assert.match(norm, /alter table public\.publishing_metadata/);
    assert.match(norm, /create table if not exists public\.publishing_metadata_versions/);
    assert.match(norm, /create table if not exists public\.publishing_marketplaces/);
    assert.match(norm, /create table if not exists public\.publishing_status_history/);
    assert.match(norm, /create table if not exists public\.publishing_ai_suggestions/);

    // RLS enabled on all new tables
    assert.match(norm, /alter table public\.publishing_metadata_versions enable row level security/);
    assert.match(norm, /alter table public\.publishing_marketplaces enable row level security/);
    assert.match(norm, /alter table public\.publishing_status_history enable row level security/);
    assert.match(norm, /alter table public\.publishing_ai_suggestions enable row level security/);

    // Immutable history tables: NO update/delete policies
    for (const tbl of ['publishing_metadata_versions', 'publishing_status_history']) {
      const re = new RegExp(`on public\\.${tbl}\\s+for\\s+(select|insert|update|delete)`, 'g');
      const matches = norm.match(re) ?? [];
      assert.ok(matches.some((m) => m.includes('select')), `${tbl} should have select policy`);
      assert.ok(matches.some((m) => m.includes('insert')), `${tbl} should have insert policy`);
      assert.ok(!matches.some((m) => m.includes('update')), `${tbl} must NOT have update policy`);
      assert.ok(!matches.some((m) => m.includes('delete')), `${tbl} must NOT have delete policy`);
    }

    // Atomic RPC
    assert.match(norm, /create or replace function public\.record_publishing_status_change/);
    assert.match(norm, /security invoker/);
    assert.match(norm, /set search_path = ''/);
    assert.match(norm, /for update/);

    // Zero banned references
    const bannedPattern = new RegExp(['fire' + 'base', 'fire' + 'store', 'service_role'].join('|'), 'i');
    assert.ok(!bannedPattern.test(sql));
  });
});

describe('Phase 9 — ISBN-10 / ISBN-13 Validation, Description, Keywords & Checklist', () => {
  it('validates real ISBN-10 and ISBN-13 checksums and rejects invalid ones', () => {
    assert.equal(validateIsbn('').empty, true);
    assert.equal(validateIsbn('').valid, true);

    // Valid ISBN-13 (with hyphens)
    const i13 = validateIsbn('978-0-306-40615-7');
    assert.equal(i13.valid, true);
    assert.equal(i13.format, 'ISBN-13');
    assert.equal(i13.normalized, '9780306406157');

    // Invalid ISBN-13 checksum
    const bad13 = validateIsbn('978-0-306-40615-8');
    assert.equal(bad13.valid, false);
    assert.match(bad13.error ?? '', /checksum/i);

    // Invalid ISBN-13 prefix
    const badPrefix = validateIsbn('9770306406157');
    assert.equal(badPrefix.valid, false);

    // Valid ISBN-10 (including X check digit)
    const i10 = validateIsbn('0-306-40615-2');
    assert.equal(i10.valid, true);
    assert.equal(i10.format, 'ISBN-10');

    const i10x = validateIsbn('0-8044-2957-X');
    assert.equal(i10x.valid, true);
    assert.equal(i10x.format, 'ISBN-10');

    // Invalid ISBN-10 checksum
    const bad10 = validateIsbn('0-306-40615-9');
    assert.equal(bad10.valid, false);

    // Wrong length
    assert.equal(validateIsbn('12345').valid, false);
  });

  it('analyzes description quality, length, unsafe markup, and promotional claims', () => {
    const empty = analyzeDescriptionQuality('');
    assert.equal(empty.readabilityLabel, 'Empty');

    const ok = analyzeDescriptionQuality(
      'A gentle bedtime story for ages 4-8 about a curious little bee learning how flowers share nectar. Short sentences make read-aloud time warm and memorable.\n\nFamilies will love the calm illustrations and conversation prompts at the end.',
      4,
      8,
    );
    assert.equal(ok.issues.filter((i) => i.severity === 'error').length, 0);
    assert.ok(ok.wordCount >= 30);

    const bad = analyzeDescriptionQuality('A #1 bestseller! <script>alert(1)</script> ' + 'x'.repeat(4010));
    assert.ok(bad.issues.some((i) => i.severity === 'error' && i.message.includes('exceeds')));
    assert.ok(bad.issues.some((i) => i.severity === 'error' && i.message.includes('unsafe')));
    assert.ok(bad.issues.some((i) => i.severity === 'warning' && i.message.includes('promotional')));
  });

  it('detects keyword limits, duplicates, excessive word repetition, and tracks provenance', () => {
    const analysis = analyzeKeywords(
      [
        { term: 'bedtime honey story', relevance: 'high', intent: 'sleep', sourceType: 'user_research', sourceNote: 'notes', researchedDate: '2026-12-28' },
        { term: 'bedtime honey story', relevance: 'medium', intent: '', sourceType: 'sourced', sourceNote: '', researchedDate: '' },
        { term: 'sweet honey nature walk', relevance: 'high', intent: '', sourceType: 'ai_suggestion', sourceNote: '', researchedDate: '' },
        { term: 'gentle honey garden', relevance: 'medium', intent: '', sourceType: 'user_research', sourceNote: '', researchedDate: '' },
        { term: 'k5', relevance: 'low', intent: '', sourceType: 'user_research', sourceNote: '', researchedDate: '' },
        { term: 'k6', relevance: 'low', intent: '', sourceType: 'user_research', sourceNote: '', researchedDate: '' },
        { term: 'k7', relevance: 'low', intent: '', sourceType: 'user_research', sourceNote: '', researchedDate: '' },
        { term: 'a'.repeat(55), relevance: 'low', intent: '', sourceType: 'user_research', sourceNote: '', researchedDate: '' },
      ],
      'The Honey Bee',
      'Garden Adventure',
    );
    assert.equal(analysis.totalCount, 8);
    assert.equal(analysis.maxCount, KDP_LISTING_RULESET.maxKeywords);
    assert.equal(analysis.overLimitCount, 1);
    assert.ok(analysis.duplicates.includes('bedtime honey story'));
    assert.ok(analysis.repeatedWords.some((r) => r.word === 'honey' && r.count >= 3));
    assert.equal(analysis.provenanceCounts.ai_suggestion, 1);
    assert.equal(analysis.provenanceCounts.sourced, 1);
    assert.ok(analysis.issues.some((i) => i.severity === 'error'));
  });

  it('provides all 15 manual KDP checklist steps without auto-completing external steps', () => {
    assert.equal(DEFAULT_KDP_CHECKLIST_TEMPLATE.length, 15);
    const normalized = normalizeChecklist([]);
    assert.equal(normalized.length, 15);
    assert.ok(normalized.every((c) => c.state === 'not_started' && c.completed_at === null));
    assert.ok(normalized.filter((c) => c.externalStep).length >= 5);
  });

  it('blocks publishing readiness when interior/cover PDFs are missing, stale, or preflight-blocked', () => {
    const base = {
      publishingProfile: 'amazon_kdp_paperback' as const,
      bookFormat: 'paperback',
      title: 'Little Bee',
      authorName: 'Author A',
      description:
        'A lovely bedtime story for ages 4-8 with calm illustrations and curious facts about pollination in sunny meadows. Young readers follow a gentle little bee across wildflowers, learning how seasons change, why teamwork matters, and how gardens thrive together.\n\nParents and teachers will enjoy the cozy read-aloud rhythm and simple discussion questions included at the back of the book.',
      language: 'en',
      readingAgeMin: 4,
      readingAgeMax: 8,
      isbn: '9780306406157',
      isbnSource: 'user_owned' as const,
      keywords: [{ term: 'nature picture book', relevance: 'high' as const, intent: '', sourceType: 'user_research' as const, sourceNote: '', researchedDate: '' }],
      categoriesDetail: [{ code: 'JUV002000', path: "Children's Books > Animals", marketplace: 'amazon.com', sourceType: 'user_research' as const, note: '' }],
      aiDisclosureStatus: 'no_ai',
      kdpValid: true,
      kdpErrorSummary: null,
      approvalGateState: 'ready_for_final_export',
      currentSourceFingerprint: 'fp-current',
    };

    const missingExports = evaluatePublishingReadiness({ ...base, exports: [] });
    assert.equal(missingExports.overallStatus, 'blocked');
    assert.ok(missingExports.checks.some((c) => c.id === 'final_interior_pdf' && c.status === 'fail'));
    assert.ok(missingExports.checks.some((c) => c.id === 'final_cover_pdf' && c.status === 'fail'));

    const staleExports = evaluatePublishingReadiness({
      ...base,
      exports: [
        { id: 'i1', export_type: 'interior_pdf', status: 'completed', is_final: true, is_outdated: true, source_fingerprint: 'fp-old', version_number: 1 },
        { id: 'c1', export_type: 'cover_pdf', status: 'completed', is_final: true, is_outdated: false, source_fingerprint: 'fp-current', version_number: 1 },
      ],
    });
    assert.equal(staleExports.overallStatus, 'blocked');
    assert.equal(staleExports.latestValidInteriorExportId, null);
    assert.equal(staleExports.latestValidCoverExportId, 'c1');

    const ready = evaluatePublishingReadiness({
      ...base,
      exports: [
        { id: 'i2', export_type: 'interior_pdf', status: 'completed', is_final: true, is_outdated: false, source_fingerprint: 'fp-current', preflight_report: { status: 'passed', errors: [] }, version_number: 2 },
        { id: 'c2', export_type: 'cover_pdf', status: 'completed', is_final: true, is_outdated: false, source_fingerprint: 'fp-current', preflight_report: { status: 'passed', errors: [] }, version_number: 2 },
      ],
    });
    assert.equal(ready.overallStatus, 'ready_for_manual_upload');
    assert.equal(ready.blockingCount, 0);
    assert.equal(ready.latestValidInteriorExportId, 'i2');
    assert.equal(ready.latestValidCoverExportId, 'c2');
  });
});

// =============================================================================
// Express API Integration Tests (isolation, metadata/versions, ISBN, status, AI)
// =============================================================================

function createMockSupabase(options?: { aiConfigured?: boolean }) {
  const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const bookA = '10000000-0000-4000-8000-000000000001';
  const state: Record<string, Array<Record<string, unknown>>> = {
    books: [
      {
        id: bookA,
        user_id: userA,
        title: 'Publishing Test Book',
        subtitle: 'Phase 9 Edition',
        author_name: 'Author A',
        publisher_name: 'MyBoo Press',
        description: '',
        keywords: [],
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'white',
        ink_type: 'black',
        trim_size: '8.5x11',
        target_page_count: 80,
        bleed_config: 'no_bleed',
        language: 'en',
        updated_at: '2026-12-28T10:00:00.000Z',
      },
    ],
    production_configs: [],
    production_approvals: [],
    validation_reports: [],
    book_pages: [],
    page_elements: [],
    book_covers: [],
    illustrations: [],
    exports: [],
    publishing_metadata: [],
    publishing_metadata_versions: [],
    publishing_marketplaces: [],
    publishing_status_history: [],
    publishing_ai_suggestions: [],
  };

  let seq = 1;
  const nextId = () => `90000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

  function buildClient(userId: string) {
    function query(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitNum: number | null = null;
      let op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
      let payload: Record<string, unknown> | null = null;
      let conflictKey = 'book_id';

      const run = () => {
        if (!state[table]) state[table] = [];
        const rows = state[table];
        if (op === 'insert' && payload) {
          const rec = { id: nextId(), created_at: new Date().toISOString(), ...payload };
          rows.push(rec);
          return { data: [rec], error: null };
        }
        if (op === 'upsert' && payload) {
          const idx = rows.findIndex((r) => {
            if (conflictKey === 'book_id,marketplace_code') {
              return r.book_id === payload!.book_id && r.marketplace_code === payload!.marketplace_code && r.user_id === userId;
            }
            return r.book_id === payload!.book_id && r.user_id === userId;
          });
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...payload, updated_at: new Date().toISOString() };
            return { data: [rows[idx]], error: null };
          }
          const rec = { id: nextId(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          rows.push(rec);
          return { data: [rec], error: null };
        }
        let matched = rows.filter((r) => filters.every((f) => f(r)));
        if (op === 'update' && payload) {
          matched.forEach((r) => Object.assign(r, payload));
          return { data: matched, error: null };
        }
        if (op === 'delete') {
          state[table] = rows.filter((r) => !filters.every((f) => f(r)));
          return { data: matched, error: null };
        }
        if (orderCol) {
          matched = [...matched].sort((a, b) => {
            const av = a[orderCol!];
            const bv = b[orderCol!];
            const cmp =
              typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitNum !== null) matched = matched.slice(0, limitNum);
        return { data: matched, error: null };
      };

      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
        in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
        order: (c: string, o?: { ascending?: boolean }) => { orderCol = c; orderAsc = o?.ascending !== false; return b; },
        limit: (n: number) => { limitNum = n; return b; },
        insert: (p: Record<string, unknown>) => { op = 'insert'; payload = p; return b; },
        upsert: (p: Record<string, unknown>, opts?: { onConflict?: string }) => {
          op = 'upsert';
          payload = p;
          if (opts?.onConflict) conflictKey = opts.onConflict;
          return b;
        },
        update: (p: Record<string, unknown>) => { op = 'update'; payload = p; return b; },
        delete: () => { op = 'delete'; return b; },
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        single: async () => {
          const r = run().data[0] ?? null;
          return { data: r, error: r ? null : { message: 'Not found' } };
        },
        then: (resolve: (v: unknown) => void) => resolve(run()),
      };
      return b;
    }

    return {
      from: (t: string) => query(t),
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'record_publishing_status_change') {
          const existing = state.publishing_metadata.find((m) => m.book_id === args.p_book_id && m.user_id === userId);
          const fromStatus = String(existing?.publishing_status ?? 'draft');
          if (existing) {
            existing.publishing_status = args.p_to_status;
          } else {
            state.publishing_metadata.push({
              id: nextId(),
              book_id: args.p_book_id,
              user_id: userId,
              publishing_status: args.p_to_status,
            });
          }
          const entry = {
            id: nextId(),
            book_id: args.p_book_id,
            user_id: userId,
            from_status: fromStatus,
            to_status: args.p_to_status,
            note: args.p_note ?? '',
            isbn_snapshot: args.p_isbn_snapshot ?? '',
            marketplace_code: args.p_marketplace_code ?? '',
            edition_number: args.p_edition_number ?? 1,
            interior_export_id: args.p_interior_export_id ?? null,
            cover_export_id: args.p_cover_export_id ?? null,
            external_book_url: args.p_external_book_url ?? '',
            external_identifier: args.p_external_identifier ?? '',
            created_at: new Date().toISOString(),
          };
          state.publishing_status_history.push(entry);
          return { data: entry, error: null };
        }
        return { data: null, error: { message: 'Unknown RPC' } };
      },
    };
  }

  const advisor: PublishingAdvisorAdapter = {
    name: 'mock-gemini',
    model: 'gemini-test',
    isConfigured: () => Boolean(options?.aiConfigured),
    advise: async () => ({
      provider: 'mock-gemini',
      model: 'gemini-test',
      proposal: {
        summary: 'Drafted clearer parent-friendly description.',
        suggestedDescription: 'A warm illustrated story for young readers ages 4-8 about kindness and curiosity.',
        suggestedKeywords: ['kindness bedtime story'],
        suggestedCategories: ["Children's Books > Values"],
        findings: ['Consider clarifying target reading age.'],
        caution: 'Verify manually before publishing.',
      },
    }),
  };

  return { state, userA, userB, bookA, buildClient, advisor };
}

async function withServer(mock: ReturnType<typeof createMockSupabase>, run: (base: string) => Promise<void>) {
  const app = createApiApp({
    supabaseConfigured: true,
    publishingAdvisorFactory: () => mock.advisor,
    authMiddleware: (req, res, next) => {
      const h = req.headers.authorization;
      if (h === 'Bearer a') {
        (req as AuthenticatedRequest).user = { id: mock.userA, email: 'a@test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-12-28T00:00:00Z' };
        (req as AuthenticatedRequest).accessToken = 'a';
        next();
        return;
      }
      if (h === 'Bearer b') {
        (req as AuthenticatedRequest).user = { id: mock.userB, email: 'b@test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-12-28T00:00:00Z' };
        (req as AuthenticatedRequest).accessToken = 'b';
        next();
        return;
      }
      res.status(401).json({ error: 'unauthorized' });
    },
    createClient: (tok) => (tok === 'a' ? mock.buildClient(mock.userA) : mock.buildClient(mock.userB)) as never,
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe('Phase 9 — Publishing Manager Express API', () => {
  it('enforces auth, cross-user isolation, ISBN validation, profile conflict, versioning, restore, marketplaces, and status gating', async () => {
    const mock = createMockSupabase({ aiConfigured: false });
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer a', 'Content-Type': 'application/json' };
      const authB = { Authorization: 'Bearer b', 'Content-Type': 'application/json' };

      // 401 & 404 isolation
      assert.equal((await fetch(`${base}/api/books/${mock.bookA}/publishing/overview`)).status, 401);
      assert.equal((await fetch(`${base}/api/books/${mock.bookA}/publishing/overview`, { headers: authB })).status, 404);

      // Invalid ISBN rejected
      assert.equal(
        (await fetch(`${base}/api/books/${mock.bookA}/publishing/metadata`, {
          method: 'PUT',
          headers: authA,
          body: JSON.stringify({ isbn: '978-0-306-40615-9' }),
        })).status,
        422,
      );

      // Conflicting profile vs book format rejected
      assert.equal(
        (await fetch(`${base}/api/books/${mock.bookA}/publishing/metadata`, {
          method: 'PUT',
          headers: authA,
          body: JSON.stringify({ publishing_profile: 'amazon_kdp_hardcover' }),
        })).status,
        422,
      );

      // Valid metadata draft save v1 & v2
      const save1 = await fetch(`${base}/api/books/${mock.bookA}/publishing/metadata`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({
          description: 'First draft description.',
          isbn: '978-0-306-40615-7',
          isbn_source: 'user_owned',
          change_summary: 'Initial draft',
        }),
      });
      assert.equal(save1.status, 200);
      const s1Body = (await save1.json()) as { metadata: { isbn: string }; version: { id: string; version_number: number } };
      assert.equal(s1Body.metadata.isbn, '9780306406157');
      assert.equal(s1Body.version.version_number, 1);

      const save2 = await fetch(`${base}/api/books/${mock.bookA}/publishing/metadata`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({ description: 'Second updated description.' }),
      });
      assert.equal(save2.status, 200);

      // Restore v1 creates v3 non-destructively
      const restore = await fetch(
        `${base}/api/books/${mock.bookA}/publishing/versions/${s1Body.version.id}/restore`,
        { method: 'POST', headers: authA },
      );
      assert.equal(restore.status, 200);
      const rBody = (await restore.json()) as { metadata: { description: string }; version: { version_number: number } };
      assert.equal(rBody.metadata.description, 'First draft description.');
      assert.equal(rBody.version.version_number, 3);

      // Marketplace upsert & delete
      const mpPut = await fetch(`${base}/api/books/${mock.bookA}/publishing/marketplaces/amazon.co.uk`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({
          marketplace_label: 'Amazon.co.uk (UK)',
          currency: 'GBP',
          list_price_note: '£7.99',
          status: 'planned',
        }),
      });
      assert.equal(mpPut.status, 200);

      const mpDel = await fetch(`${base}/api/books/${mock.bookA}/publishing/marketplaces/amazon.co.uk`, {
        method: 'DELETE',
        headers: authA,
      });
      assert.equal(mpDel.status, 200);

      // Transition to ready_for_upload blocked while final PDFs/approval missing
      const blockedStatus = await fetch(`${base}/api/books/${mock.bookA}/publishing/status`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ to_status: 'ready_for_upload', note: 'Premature' }),
      });
      assert.equal(blockedStatus.status, 409);

      // Explicit preparing transition succeeds and records immutable history
      const okStatus = await fetch(`${base}/api/books/${mock.bookA}/publishing/status`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ to_status: 'preparing', note: 'Metadata drafting started' }),
      });
      assert.equal(okStatus.status, 201);
      assert.equal(mock.state.publishing_status_history.length, 1);

      // AI assist returns honest 503 when unconfigured
      const ai503 = await fetch(`${base}/api/books/${mock.bookA}/publishing/ai-assist`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ task_type: 'description_improve' }),
      });
      assert.equal(ai503.status, 503);
    });
  });

  it('requires explicit human approval before applying AI description proposals', async () => {
    const mock = createMockSupabase({ aiConfigured: true });
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer a', 'Content-Type': 'application/json' };
      await fetch(`${base}/api/books/${mock.bookA}/publishing/metadata`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({ description: 'Original human description.' }),
      });

      const gen = await fetch(`${base}/api/books/${mock.bookA}/publishing/ai-assist`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ task_type: 'description_improve' }),
      });
      assert.equal(gen.status, 201);
      const genBody = (await gen.json()) as { suggestion: { id: string; status: string } };
      assert.equal(genBody.suggestion.status, 'pending');

      // Description must NOT change before explicit approval
      const ovBefore = (await (await fetch(`${base}/api/books/${mock.bookA}/publishing/overview`, { headers: authA })).json()) as { metadata: { description: string } };
      assert.equal(ovBefore.metadata.description, 'Original human description.');

      // Explicit approve + apply updates description and records ai_approved version
      const approve = await fetch(`${base}/api/books/${mock.bookA}/publishing/ai-suggestions/${genBody.suggestion.id}/review`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ decision: 'approved', apply_to_description: true }),
      });
      assert.equal(approve.status, 200);
      const ovAfter = (await (await fetch(`${base}/api/books/${mock.bookA}/publishing/overview`, { headers: authA })).json()) as { metadata: { description: string } };
      assert.match(ovAfter.metadata.description, /warm illustrated story/i);
      assert.ok(mock.state.publishing_metadata_versions.some((v) => v.source_kind === 'ai_approved'));
    });
  });
});
