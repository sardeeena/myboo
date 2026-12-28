import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  createApiApp,
  evaluatePlanApprovalGate,
  hasSignificantPlanChanges,
} from '../server/app.ts';
import { renumberPlannedPages } from '../src/lib/planRepository.ts';
import type { PlannedPage } from '../src/types/phase3.ts';

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const samplePage: PlannedPage = {
  id: '22222222-2222-4222-8222-222222222222',
  page_number: 5,
  section_id: '',
  title: 'Trace Straight Lines',
  purpose: 'Grip practice',
  learning_objective_id: null,
  activity_type: 'tracing',
  difficulty: 'introductory',
  content_brief: 'Trace 6 vertical paths.',
  illustration_requirements: '',
  requires_answer_key: false,
  density: 'light',
  approval_status: 'draft',
};

describe('Phase 3 Book Planner & Approval Gate', () => {
  it('renumbers planned pages sequentially starting at 1', () => {
    const out = renumberPlannedPages([
      { ...samplePage, id: 'a', page_number: 10 },
      { ...samplePage, id: 'b', page_number: 4 },
      { ...samplePage, id: 'c', page_number: 99 },
    ]);
    assert.deepEqual(
      out.map((p) => p.page_number),
      [1, 2, 3],
    );
  });

  it('detects structural plan changes that invalidate approval', () => {
    const base = {
      objectives: [{ id: '1', title: 'Goal A' }],
      sections: [{ id: 's1', title: 'Intro' }],
      pages: [samplePage],
    };
    assert.equal(hasSignificantPlanChanges(base, { ...base }), false);
    assert.equal(
      hasSignificantPlanChanges(base, { ...base, pages: [...base.pages, { ...samplePage, id: 'x' }] }),
      true,
    );
    assert.equal(
      hasSignificantPlanChanges(base, { ...base, objectives: [{ id: '1', title: 'Goal B' }] }),
      true,
    );
  });

  it('enforces server approval gate conditions before AI Writer', () => {
    assert.equal(evaluatePlanApprovalGate(null).allowed, false);

    assert.equal(
      evaluatePlanApprovalGate({
        approval_status: 'draft',
        revision_number: 1,
        approved_revision: null,
        pages: [samplePage],
      }).allowed,
      false,
    );

    assert.equal(
      evaluatePlanApprovalGate({
        approval_status: 'approved',
        revision_number: 2,
        approved_revision: 1,
        pages: [samplePage],
      }).allowed,
      false,
    );

    assert.equal(
      evaluatePlanApprovalGate({
        approval_status: 'approved',
        revision_number: 2,
        approved_revision: 2,
        pages: [],
      }).allowed,
      false,
    );

    assert.equal(
      evaluatePlanApprovalGate({
        approval_status: 'changes_requiring_reapproval',
        revision_number: 3,
        approved_revision: 2,
        pages: [samplePage],
      }).allowed,
      false,
    );

    const ok = evaluatePlanApprovalGate({
      approval_status: 'approved',
      revision_number: 2,
      approved_revision: 2,
      pages: [samplePage],
    });
    assert.equal(ok.allowed, true);
  });

  it('blocks unauthenticated access across Phase 3 research, plan, and approval-check routes', async () => {
    const bookId = '11111111-1111-4111-8111-111111111111';
    const routes: { method: string; path: string }[] = [
      { method: 'POST', path: '/api/books' },
      { method: 'PATCH', path: `/api/books/${bookId}` },
      { method: 'DELETE', path: `/api/books/${bookId}` },
      { method: 'GET', path: `/api/books/${bookId}/research` },
      { method: 'POST', path: `/api/books/${bookId}/research` },
      { method: 'POST', path: `/api/books/${bookId}/research/collections` },
      { method: 'GET', path: `/api/books/${bookId}/plan` },
      { method: 'PUT', path: `/api/books/${bookId}/plan` },
      { method: 'POST', path: `/api/books/${bookId}/plan/approval` },
      { method: 'GET', path: `/api/books/${bookId}/plan/approval-check` },
    ];

    await withServer(async (baseUrl) => {
      for (const r of routes) {
        const res = await fetch(`${baseUrl}${r.path}`, {
          method: r.method,
          headers: { 'Content-Type': 'application/json' },
          body: r.method === 'GET' || r.method === 'DELETE' ? undefined : JSON.stringify({}),
        });
        assert.ok(
          res.status === 401 || res.status === 503,
          `${r.method} ${r.path} returned ${res.status} instead of 401/503`,
        );
      }
    });
  });
});
