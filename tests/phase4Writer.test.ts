import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type express from 'express';
import { createApiApp, type ApiAppDeps } from '../server/app.ts';
import { resolveSafeTextModel } from '../server/config.ts';
import {
  buildWritingUserPrompt,
  WriterProviderError,
  type StructuredPageGenerationRequest,
  type StructuredPageGenerationResult,
  type TextProviderAdapter,
} from '../server/providers.ts';
import {
  calculateEstimatedCostUsd,
  evaluateUsageLimits,
  verifyPageBelongsToApprovedPlan,
} from '../server/writerService.ts';
import { validateChildrenContent } from '../shared/contentSafety.ts';
import {
  convertWriterContentToPageElements,
  type WriterPageContent,
} from '../shared/writerSchemas.ts';

type Row = Record<string, unknown>;

interface InMemoryStore {
  books: Row[];
  book_plans: Row[];
  book_plan_approvals: Row[];
  book_continuity: Row[];
  writer_drafts: Row[];
  ai_generations: Row[];
  book_pages: Row[];
  page_elements: Row[];
}

function createMemorySupabase(store: InMemoryStore) {
  function applyFilters(rows: Row[], filters: Array<(r: Row) => boolean>): Row[] {
    return rows.filter((r) => filters.every((fn) => fn(r)));
  }

  return {
    from(table: keyof InMemoryStore) {
      const filters: Array<(r: Row) => boolean> = [];
      let sortCol: string | null = null;
      let sortAsc = true;
      let limitCount: number | null = null;
      let mode: 'select' | 'insert' | 'upsert' | 'update' = 'select';
      let payload: Row | null = null;
      let conflictCol: string | null = null;

      const exec = (): { data: Row[]; error: null } => {
        const list = store[table];
        if (mode === 'insert' && payload) {
          const row: Row = {
            id: (payload.id as string) ?? crypto.randomUUID(),
            created_at: (payload.created_at as string) ?? new Date().toISOString(),
            ...payload,
          };
          list.push(row);
          return { data: [row], error: null };
        }
        if (mode === 'upsert' && payload) {
          const key = conflictCol ?? 'id';
          const existingIdx = list.findIndex((r) => r[key] === payload![key]);
          if (existingIdx >= 0) {
            list[existingIdx] = { ...list[existingIdx], ...payload };
            return { data: [list[existingIdx]], error: null };
          }
          const row: Row = {
            id: (payload.id as string) ?? crypto.randomUUID(),
            created_at: new Date().toISOString(),
            ...payload,
          };
          list.push(row);
          return { data: [row], error: null };
        }
        if (mode === 'update' && payload) {
          const matches = applyFilters(list, filters);
          for (const m of matches) Object.assign(m, payload);
          return { data: matches, error: null };
        }

        let rows = applyFilters(list, filters);
        if (sortCol) {
          const col = sortCol;
          rows = [...rows].sort((a, b) => {
            const av = a[col];
            const bv = b[col];
            if (av === bv) return 0;
            if (av == null) return 1;
            if (bv == null) return -1;
            return (av < bv ? -1 : 1) * (sortAsc ? 1 : -1);
          });
        }
        if (limitCount !== null) rows = rows.slice(0, limitCount);
        return { data: rows, error: null };
      };

      const builder = {
        select(_cols?: string) {
          return builder;
        },
        insert(row: Row) {
          mode = 'insert';
          payload = row;
          return builder;
        },
        upsert(row: Row, opts?: { onConflict?: string }) {
          mode = 'upsert';
          payload = row;
          conflictCol = opts?.onConflict ?? null;
          return builder;
        },
        update(patch: Row) {
          mode = 'update';
          payload = patch;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return builder;
        },
        gte(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') >= val);
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          sortCol = col;
          sortAsc = opts?.ascending !== false;
          return builder;
        },
        limit(n: number) {
          limitCount = n;
          return builder;
        },
        async maybeSingle() {
          const { data } = exec();
          return { data: data[0] ?? null, error: null };
        },
        async single() {
          const { data } = exec();
          if (!data[0]) return { data: null, error: { message: 'Not found' } };
          return { data: data[0], error: null };
        },
        then<TResult1 = { data: Row[]; error: null }>(
          onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
        ) {
          return Promise.resolve(exec()).then(onfulfilled);
        },
      };

      return builder;
    },

    async rpc(fnName: string, args: Record<string, unknown>) {
      if (fnName === 'accept_writer_draft_to_page') {
        const bookId = args.p_book_id as string;
        const draftId = args.p_draft_id as string;
        const draft = store.writer_drafts.find((d) => d.id === draftId && d.book_id === bookId);
        if (!draft) return { data: null, error: { message: 'Draft not found' } };
        for (const d of store.writer_drafts) {
          if (d.book_id === bookId && d.plan_page_id === draft.plan_page_id && d.is_current_accepted) {
            d.is_current_accepted = false;
            d.status = 'superseded';
          }
        }
        draft.status = 'accepted';
        draft.is_current_accepted = true;

        const existingPage = store.book_pages.find(
          (p) => p.book_id === bookId && p.plan_page_id === draft.plan_page_id,
        );
        const pageId = (existingPage?.id as string) ?? crypto.randomUUID();
        if (!existingPage) {
          store.book_pages.push({
            id: pageId,
            book_id: bookId,
            plan_page_id: draft.plan_page_id,
            page_number: args.p_page_number,
            title: args.p_page_title,
          });
        }
        store.page_elements = store.page_elements.filter(
          (el) => !(el.page_id === pageId && el.source === 'ai_writer' && !el.is_locked),
        );
        const elems = Array.isArray(args.p_elements) ? (args.p_elements as Row[]) : [];
        for (const el of elems) {
          store.page_elements.push({
            id: crypto.randomUUID(),
            page_id: pageId,
            book_id: bookId,
            source: 'ai_writer',
            is_locked: false,
            ...el,
          });
        }
        return { data: { accepted: true, pageId, elementCount: elems.length }, error: null };
      }
      return { data: null, error: { message: `Unknown rpc ${fnName}` } };
    },
  };
}

const VALID_SAMPLE_CONTENT: WriterPageContent = {
  heading: 'Count the Sunny Apples',
  blocks: [
    {
      id: 'blk-1',
      type: 'instruction',
      label: 'Let’s Count',
      text: 'Point to each smiling apple and count out loud from one to five.',
      items: ['1 apple', '2 apples', '3 apples'],
    },
    {
      id: 'blk-2',
      type: 'activity',
      label: 'Try It',
      text: 'Circle the group that shows three apples.',
      items: ['Group A', 'Group B'],
    },
  ],
  answer_key: 'Group B has three apples.',
  illustration_cue: 'Three friendly hand-drawn apples on a plain white background.',
  reading_level_note: 'Short sentences suited for ages 4–6.',
  continuity_notes: 'Features Pip the Fox cheering.',
};

function makeSeededStore(ownerId: string, bookId: string) {
  const store: InMemoryStore = {
    books: [
      {
        id: bookId,
        user_id: ownerId,
        title: 'Pip’s Number Garden',
        subtitle: 'Counting Fun',
        category: 'workbook',
        target_age_group: '4-6 years',
        language: 'English',
        book_format: 'paperback',
        interior_type: 'black_and_white',
        trim_size: '8.5x11',
        target_page_count: 40,
      },
    ],
    book_plans: [
      {
        id: crypto.randomUUID(),
        book_id: bookId,
        user_id: ownerId,
        concept: {
          educational_purpose: 'Counting 1–5',
          core_learning_promise: 'Build early number confidence',
          audience_notes: 'Preschoolers',
          differentiation: 'Gentle guided prompts',
          reading_level: 'Pre-reader',
          front_matter_pages: 4,
          back_matter_pages: 2,
          answer_key_pages: 0,
        },
        objectives: [
          {
            id: 'obj-1',
            kind: 'main',
            title: 'Count sets up to five',
            skills: '1:1 correspondence',
            outcome: 'Accurate 1:1 counting',
            difficulty: 'beginner',
            age_appropriate_note: 'Ages 4–6',
          },
        ],
        sections: [
          {
            id: 'sec-1',
            order_index: 0,
            title: 'Garden Warm-Up',
            kind: 'section',
            allocated_pages: 2,
            summary: 'First counting exercises',
          },
        ],
        pages: [
          {
            id: 'page-1',
            page_number: 1,
            section_id: 'sec-1',
            title: 'Count the Apples',
            purpose: 'Practice counting to five',
            learning_objective_id: 'obj-1',
            activity_type: 'counting',
            difficulty: 'beginner',
            content_brief: 'Count smiling apples in the garden.',
            illustration_requirements: 'Simple apple group line art',
            requires_answer_key: true,
            density: 'light',
            approval_status: 'draft',
          },
          {
            id: 'page-2',
            page_number: 2,
            section_id: 'sec-1',
            title: 'Count the Leaves',
            purpose: 'Reinforce counting',
            learning_objective_id: 'obj-1',
            activity_type: 'counting',
            difficulty: 'beginner',
            content_brief: 'Count fallen oak leaves.',
            illustration_requirements: 'Simple leaf outline',
            requires_answer_key: true,
            density: 'light',
            approval_status: 'draft',
          },
        ],
        notes: 'Initial outline',
        approval_status: 'approved',
        revision_number: 2,
        approved_revision: 2,
        approved_at: new Date().toISOString(),
      },
    ],
    book_plan_approvals: [],
    book_continuity: [
      {
        id: crypto.randomUUID(),
        book_id: bookId,
        user_id: ownerId,
        characters: [
          {
            id: 'chr-1',
            name: 'Pip the Fox',
            role: 'Friendly garden guide',
            description: 'A small fox with a sun hat',
            traits: 'curious, kind',
            important_facts: 'Loves counting apples under the oak tree',
          },
        ],
        locations: [{ id: 'loc-1', term: 'Sunny Garden', definition: 'Pip’s backyard patch' }],
        vocabulary: [{ id: 'voc-1', term: 'altogether', definition: 'in total when counted' }],
        terminology: [],
        narrative_events: [],
        learning_concepts: [],
        style_notes: 'Address the child warmly.',
      },
    ],
    writer_drafts: [],
    ai_generations: [],
    book_pages: [],
    page_elements: [],
  };
  return store;
}

function makeStubAuth(userId: string): express.RequestHandler {
  return (req, _res, next) => {
    (req as express.Request & { user?: { id: string; email: string }; accessToken?: string }).user = {
      id: userId,
      email: 'author@example.com',
    };
    (req as express.Request & { accessToken?: string }).accessToken = 'stub-token';
    next();
  };
}

async function withApp<T>(deps: ApiAppDeps, fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApiApp(deps);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 4 — AI Writer Security, Gate, Safety & Versioning', () => {
  it('blocks unauthenticated access on Phase 4 endpoints', async () => {
    const bookId = crypto.randomUUID();
    await withApp({}, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      });
      assert.ok(res.status === 401 || res.status === 503);
    });
  });

  it('rejects deprecated Gemini model names and defaults to gemini-helium', () => {
    assert.equal(resolveSafeTextModel(undefined), 'gemini-helium');
    assert.equal(resolveSafeTextModel(''), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-1.5-flash'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-1.5-pro'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-2.0-flash'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-2.0-flash-thinking'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-pro'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-helium'), 'gemini-helium');
    assert.equal(resolveSafeTextModel('gemini-2.5-flash'), 'gemini-2.5-flash');
  });

  it('enforces approval gate on missing, draft, empty, and mismatched-revision plans', () => {
    assert.equal(verifyPageBelongsToApprovedPlan(null, 'p1').ok, false);
    const draftCheck = verifyPageBelongsToApprovedPlan(
      { approval_status: 'draft', revision_number: 1, approved_revision: null, pages: [{ id: 'p1', page_number: 1, section_id: 's1', title: 'T', purpose: '', activity_type: 'quiz', difficulty: 'beginner', content_brief: '', illustration_requirements: '', requires_answer_key: false, density: 'light' }] },
      'p1',
    );
    assert.equal(draftCheck.ok, false);
    if (!draftCheck.ok) assert.equal(draftCheck.statusCode, 403);

    const mismatched = verifyPageBelongsToApprovedPlan(
      { approval_status: 'approved', revision_number: 3, approved_revision: 2, pages: [{ id: 'p1', page_number: 1, section_id: 's1', title: 'T', purpose: '', activity_type: 'quiz', difficulty: 'beginner', content_brief: '', illustration_requirements: '', requires_answer_key: false, density: 'light' }] },
      'p1',
    );
    assert.equal(mismatched.ok, false);
    if (!mismatched.ok) assert.equal(mismatched.error, 'plan_approval_required');
  });

  it('keeps approved plan valid on non-structural edits and invalidates on structural edits', async () => {
    const ownerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);

    await withApp({ authMiddleware: makeStubAuth(ownerId), createClient: () => db }, async (baseUrl) => {
      const existing = store.book_plans[0];
      // Non-structural edit (notes + concept) should NOT bump revision or invalidate approval
      const resNote = await fetch(`${baseUrl}/api/books/${bookId}/plan`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: {
            ...(existing.concept as Row),
            educational_purpose: 'Updated phrasing note',
          },
          objectives: existing.objectives,
          sections: existing.sections,
          pages: existing.pages,
          notes: 'Minor editorial note',
        }),
      });
      assert.equal(resNote.status, 200);
      const noteJson = (await resNote.json()) as { invalidatedApproval: boolean; plan: Row };
      assert.equal(noteJson.invalidatedApproval, false);
      assert.equal(noteJson.plan.revision_number, 2);
      assert.equal(noteJson.plan.approved_revision, 2);
      assert.equal(noteJson.plan.approval_status, 'approved');

      const checkAfterNote = await fetch(`${baseUrl}/api/books/${bookId}/plan/approval-check`);
      assert.equal(checkAfterNote.status, 200);

      // Structural edit (modifying pages) MUST bump revision and invalidate approval
      const resStruct = await fetch(`${baseUrl}/api/books/${bookId}/plan`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: existing.concept,
          objectives: existing.objectives,
          sections: existing.sections,
          pages: [...(existing.pages as Row[]).slice(0, 1)],
          notes: 'Removed page 2',
        }),
      });
      assert.equal(resStruct.status, 200);
      const structJson = (await resStruct.json()) as { invalidatedApproval: boolean; plan: Row };
      assert.equal(structJson.invalidatedApproval, true);
      assert.equal(structJson.plan.revision_number, 3);
      assert.equal(structJson.plan.approval_status, 'changes_requiring_reapproval');

      const checkAfterStruct = await fetch(`${baseUrl}/api/books/${bookId}/plan/approval-check`);
      assert.equal(checkAfterStruct.status, 403);
    });
  });

  it('denies cross-user book access, missing page IDs, section mismatches, and bad payloads', async () => {
    const ownerId = crypto.randomUUID();
    const attackerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);

    const stubProvider: TextProviderAdapter = {
      name: 'stub',
      model: 'stub-model',
      isConfigured: () => true,
      generateStructuredPage: async () => ({
        content: VALID_SAMPLE_CONTENT,
        provider: 'stub',
        model: 'stub-model',
        inputTokens: 100,
        outputTokens: 80,
        estimatedInputTokens: 100,
        estimatedOutputTokens: 80,
        durationMs: 25,
      }),
    };

    // Attacker tries to generate on owner's book
    await withApp(
      { authMiddleware: makeStubAuth(attackerId), createClient: () => db, textProviderFactory: () => stubProvider },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        });
        assert.equal(res.status, 404);
      },
    );

    // Owner tries invalid page ID, mismatched section ID, and invalid action
    await withApp(
      { authMiddleware: makeStubAuth(ownerId), createClient: () => db, textProviderFactory: () => stubProvider },
      async (baseUrl) => {
        const missingPage = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-from-other-book/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        });
        assert.equal(missingPage.status, 404);

        const wrongSection = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate', section_id: 'sec-wrong' }),
        });
        assert.equal(wrongSection.status, 400);

        const badPayload = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'hack_everything', unexpected: true }),
        });
        assert.equal(badPayload.status, 400);
      },
    );
  });

  it('injects Continuity Bible into prompt and preserves version history across generate, regenerate, edit, restore, and accept', async () => {
    const ownerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);
    let capturedRequest: StructuredPageGenerationRequest | null = null;
    let callCount = 0;

    const stubProvider: TextProviderAdapter = {
      name: 'stub',
      model: 'stub-writer-v1',
      isConfigured: () => true,
      async generateStructuredPage(req): Promise<StructuredPageGenerationResult> {
        capturedRequest = req;
        callCount += 1;
        return {
          content: {
            ...VALID_SAMPLE_CONTENT,
            heading: `Draft Heading #${callCount}`,
          },
          provider: 'stub',
          model: 'stub-writer-v1',
          inputTokens: 120,
          outputTokens: 90,
          estimatedInputTokens: 120,
          estimatedOutputTokens: 90,
          durationMs: 42,
        };
      },
    };

    await withApp(
      { authMiddleware: makeStubAuth(ownerId), createClient: () => db, textProviderFactory: () => stubProvider },
      async (baseUrl) => {
        // 1. Generate v1
        const g1 = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate', tone: 'warm_encouraging' }),
        });
        assert.equal(g1.status, 201);
        const d1 = ((await g1.json()) as { draft: Row }).draft;
        assert.equal(d1.version_number, 1);
        assert.equal(d1.provenance, 'ai_generated');
        assert.ok(capturedRequest);
        const promptText = buildWritingUserPrompt(capturedRequest);
        assert.ok(promptText.includes('Pip the Fox'));
        assert.ok(promptText.includes('Sunny Garden'));
        assert.ok(promptText.includes('altogether'));

        // 2. Regenerate -> v2 (v1 preserved!)
        const g2 = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'regenerate', tone: 'playful_curious' }),
        });
        assert.equal(g2.status, 201);
        const d2 = ((await g2.json()) as { draft: Row }).draft;
        assert.equal(d2.version_number, 2);

        // 3. Human edit -> v3 with human_edited provenance
        const editRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/drafts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            structured_content: { ...VALID_SAMPLE_CONTENT, heading: 'Human Polished Apples' },
            tone: 'warm_encouraging',
          }),
        });
        assert.equal(editRes.status, 201);
        const d3 = ((await editRes.json()) as { draft: Row }).draft;
        assert.equal(d3.version_number, 3);
        assert.equal(d3.provenance, 'human_edited');

        // 4. Non-destructive restore of v1 -> v4
        const restoreRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/drafts/${d1.id}/restore`, {
          method: 'POST',
        });
        assert.equal(restoreRes.status, 201);
        const d4 = ((await restoreRes.json()) as { draft: Row }).draft;
        assert.equal(d4.version_number, 4);
        assert.equal((d4.structured_content as WriterPageContent).heading, 'Draft Heading #1');

        // All 4 versions preserved
        assert.equal(store.writer_drafts.length, 4);

        // 5. Accept v3 -> syncs deterministic vector elements to Page Designer
        const acceptRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/drafts/${d3.id}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'accept' }),
        });
        assert.equal(acceptRes.status, 200);
        assert.equal(store.book_pages.length, 1);
        assert.ok(store.page_elements.length >= 3);
        assert.ok(store.page_elements.every((el) => el.source === 'ai_writer'));
      },
    );
  });

  it('logs failed provider calls and malformed AI JSON without saving corrupt drafts', async () => {
    const ownerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);

    let mode: 'fail' | 'malformed' = 'fail';
    const badProvider: TextProviderAdapter = {
      name: 'stub',
      model: 'stub-model',
      isConfigured: () => true,
      async generateStructuredPage() {
        if (mode === 'fail') {
          throw new WriterProviderError(
            'provider_unavailable',
            'The AI text provider failed to complete the request. No draft was overwritten.',
            502,
          );
        }
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider returned invalid JSON that could not be parsed into structured blocks.',
          502,
        );
      },
    };

    await withApp(
      { authMiddleware: makeStubAuth(ownerId), createClient: () => db, textProviderFactory: () => badProvider },
      async (baseUrl) => {
        const failRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        });
        assert.equal(failRes.status, 502);
        assert.equal(store.writer_drafts.length, 0);
        assert.equal(store.ai_generations.length, 1);
        assert.equal(store.ai_generations[0].status, 'failed');

        mode = 'malformed';
        const malRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        });
        assert.equal(malRes.status, 502);
        const malJson = (await malRes.json()) as { error: string };
        assert.equal(malJson.error, 'malformed_ai_response');
        assert.equal(store.writer_drafts.length, 0);
        assert.equal(store.ai_generations.length, 2);
      },
    );
  });

  it('validates children’s content safety and blocks accepting drafts with hard errors', async () => {
    const ownerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);

    const unsafeReport = validateChildrenContent(
      {
        ...VALID_SAMPLE_CONTENT,
        blocks: [
          { id: 'b1', type: 'instruction', label: '', text: 'Go light a match and play with matches alone.', items: [] },
        ],
      },
      { targetAgeGroup: '4-6 years', interiorType: 'black_and_white', isAiGenerated: true },
    );
    assert.equal(unsafeReport.status, 'error');
    assert.ok(unsafeReport.errorCount >= 1);
    assert.equal(unsafeReport.verifiedByHumanRequired, true);
    assert.ok(unsafeReport.factCheckDisclaimer.includes('NOT automatically fact-checked'));

    const bwWarnReport = validateChildrenContent(
      {
        ...VALID_SAMPLE_CONTENT,
        blocks: [
          { id: 'b1', type: 'instruction', label: '', text: 'Please color in red and blue to match the colors.', items: [] },
        ],
        answer_key: '',
      },
      { targetAgeGroup: '4-6 years', interiorType: 'black_and_white', requiresAnswerKey: true, isAiGenerated: false },
    );
    assert.ok(bwWarnReport.findings.some((f) => f.id === 'spec_bw_color_contradiction'));
    assert.ok(bwWarnReport.findings.some((f) => f.id === 'missing_answer_key'));

    await withApp({ authMiddleware: makeStubAuth(ownerId), createClient: () => db }, async (baseUrl) => {
      const saveUnsafe = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/drafts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structured_content: {
            ...VALID_SAMPLE_CONTENT,
            blocks: [{ id: 'b1', type: 'body', label: '', text: 'Do not drink bleach or play with matches.', items: [] }],
          },
        }),
      });
      assert.equal(saveUnsafe.status, 201);
      const unsafeDraft = ((await saveUnsafe.json()) as { draft: Row }).draft;

      const acceptRes = await fetch(`${baseUrl}/api/books/${bookId}/writer/drafts/${unsafeDraft.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      });
      assert.equal(acceptRes.status, 422);
      const errBody = (await acceptRes.json()) as { error: string };
      assert.equal(errBody.error, 'safety_validation_failed');
    });
  });

  it('enforces usage limits, honest cost calculation, rate limiting, and Page Designer element conversion', async () => {
    assert.equal(
      calculateEstimatedCostUsd(1000, 1000, { inputPer1kUsd: null, outputPer1kUsd: null }),
      null,
    );
    assert.equal(
      calculateEstimatedCostUsd(1000, 500, { inputPer1kUsd: 0.002, outputPer1kUsd: 0.004 }),
      0.004,
    );

    const userLimit = evaluateUsageLimits(
      { userGenerationsToday: 10, bookGenerationsToday: 1, userCostTodayUsd: 0 },
      { maxGenerationsPerUserDay: 10, maxGenerationsPerBookDay: 50, maxDailyCostUsd: 5 },
    );
    assert.equal(userLimit.allowed, false);
    assert.equal(userLimit.error, 'user_daily_limit_reached');

    const costLimit = evaluateUsageLimits(
      { userGenerationsToday: 1, bookGenerationsToday: 1, userCostTodayUsd: 5.01 },
      { maxGenerationsPerUserDay: 50, maxGenerationsPerBookDay: 50, maxDailyCostUsd: 5 },
    );
    assert.equal(costLimit.allowed, false);
    assert.equal(costLimit.error, 'daily_spending_limit_reached');

    const elements = convertWriterContentToPageElements(VALID_SAMPLE_CONTENT, '8.5x11', 0.625);
    assert.equal(elements[0].element_type, 'heading');
    assert.ok(elements.some((e) => e.element_type === 'instruction'));
    assert.ok(elements.some((e) => e.element_type === 'worksheet_grid'));
    assert.ok(elements.some((e) => e.element_type === 'answer_area'));
    assert.equal(elements[0].x, 45); // 0.625 * 72 pt

    // Rate limiter test
    const ownerId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const store = makeSeededStore(ownerId, bookId);
    const db = createMemorySupabase(store);
    const stubProvider: TextProviderAdapter = {
      name: 'stub',
      model: 'stub',
      isConfigured: () => true,
      generateStructuredPage: async () => ({
        content: VALID_SAMPLE_CONTENT,
        provider: 'stub',
        model: 'stub',
        inputTokens: 10,
        outputTokens: 10,
        estimatedInputTokens: 10,
        estimatedOutputTokens: 10,
        durationMs: 10,
      }),
    };

    await withApp(
      {
        authMiddleware: makeStubAuth(ownerId),
        createClient: () => db,
        textProviderFactory: () => stubProvider,
        aiRateLimitMax: 2,
      },
      async (baseUrl) => {
        const r1 = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        });
        const r2 = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'regenerate' }),
        });
        const r3 = await fetch(`${baseUrl}/api/books/${bookId}/writer/pages/page-1/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'regenerate' }),
        });
        assert.equal(r1.status, 201);
        assert.equal(r2.status, 201);
        assert.equal(r3.status, 429);
      },
    );
  });
});
