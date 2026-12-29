import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIG_007_PATH = path.resolve('supabase/migrations/0007_phase7_cover_and_pdf.sql');
const MIG_008_PATH = path.resolve('supabase/migrations/0008_phase7_qc_and_cover_concurrency.sql');

interface HistoricalReportRow {
  id: string;
  book_id: string;
  user_id: string;
  created_at: string;
  spec_version: string;
  passed_count: number;
  warning_count: number;
  error_count: number;
  findings: unknown[];
  run_number?: number | null;
}

/**
 * Deterministic JS mirror of Migration 0008's SQL backfill + constraint + RPC semantics
 * used to verify behavior across multi-report, multi-book, tie-timestamp, and concurrent scenarios.
 */
class ValidationReportsMigrationSimulator {
  rows: HistoricalReportRow[];
  private defaultRunNumber: number | null = null;
  private notNull = false;
  private uniqueIndexActive = false;
  private bookLocks = new Map<string, Promise<void>>();

  constructor(initialRows: HistoricalReportRow[]) {
    this.rows = initialRows.map((r) => ({ ...r, findings: structuredClone(r.findings) }));
  }

  addNullableRunNumberColumn() {
    for (const r of this.rows) {
      if (r.run_number === undefined) r.run_number = null;
    }
  }

  backfillWithRowNumberPartitionedByBook() {
    const existingMax = new Map<string, number>();
    for (const r of this.rows) {
      if (typeof r.run_number === 'number') {
        existingMax.set(r.book_id, Math.max(existingMax.get(r.book_id) ?? 0, r.run_number));
      }
    }

    const nullsByBook = new Map<string, HistoricalReportRow[]>();
    for (const r of this.rows) {
      if (r.run_number === null || r.run_number === undefined) {
        const list = nullsByBook.get(r.book_id) ?? [];
        list.push(r);
        nullsByBook.set(r.book_id, list);
      }
    }

    for (const [bookId, list] of nullsByBook) {
      list.sort((a, b) => {
        const t = a.created_at.localeCompare(b.created_at);
        if (t !== 0) return t;
        return a.id.localeCompare(b.id);
      });
      const offset = existingMax.get(bookId) ?? 0;
      list.forEach((row, idx) => {
        row.run_number = offset + idx + 1;
      });
    }
  }

  applyDefaultAndNotNull() {
    this.defaultRunNumber = 1;
    for (const r of this.rows) {
      if (r.run_number === null || r.run_number === undefined) {
        throw new Error(`NOT NULL violation on validation_reports.id=${r.id}`);
      }
      if (r.run_number < 1) {
        throw new Error(`CHECK (run_number >= 1) violation on validation_reports.id=${r.id}`);
      }
    }
    this.notNull = true;
  }

  createUniqueIndex() {
    const seen = new Set<string>();
    for (const r of this.rows) {
      const key = `${r.book_id}:${r.run_number}`;
      if (seen.has(key)) {
        throw new Error(`UNIQUE INDEX violation on (book_id, run_number)=(${key})`);
      }
      seen.add(key);
    }
    this.uniqueIndexActive = true;
  }

  insertDirect(row: Omit<HistoricalReportRow, 'run_number'> & { run_number?: number | null }) {
    const runNumber = row.run_number === undefined ? this.defaultRunNumber : row.run_number;
    if (this.notNull && (runNumber === null || runNumber === undefined)) {
      throw new Error('NOT NULL violation on run_number');
    }
    if (typeof runNumber === 'number' && runNumber < 1) {
      throw new Error('CHECK violation: run_number must be >= 1');
    }
    if (this.uniqueIndexActive) {
      const dup = this.rows.some((r) => r.book_id === row.book_id && r.run_number === runNumber);
      if (dup) {
        throw new Error(`UNIQUE constraint violation (23505) on (${row.book_id}, ${runNumber})`);
      }
    }
    const inserted: HistoricalReportRow = {
      ...row,
      run_number: runNumber,
      findings: structuredClone(row.findings),
    };
    this.rows.push(inserted);
    return inserted;
  }

  async recordValidationReportRpc(
    bookId: string,
    userId: string,
    id: string,
    createdAt: string,
    findings: unknown[],
  ): Promise<HistoricalReportRow> {
    // Acquire per-book row lock (`SELECT id FROM public.books ... FOR UPDATE`)
    const prev = this.bookLocks.get(bookId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.bookLocks.set(bookId, next);
    await prev;

    try {
      await new Promise((r) => setTimeout(r, 4));
      const maxRun = this.rows
        .filter((r) => r.book_id === bookId && r.user_id === userId)
        .reduce((m, r) => Math.max(m, r.run_number ?? 0), 0);
      return this.insertDirect({
        id,
        book_id: bookId,
        user_id: userId,
        created_at: createdAt,
        spec_version: 'kdp-print-rules-2026-12-28',
        passed_count: 10,
        warning_count: 0,
        error_count: 0,
        findings,
        run_number: maxRun + 1,
      });
    } finally {
      release();
    }
  }
}

describe('Migration 0008 — Safe run_number Backfill & Constraints', () => {
  it('enforces exact SQL statement order: nullable add -> ROW_NUMBER backfill -> default 1 -> NOT NULL -> unique index', () => {
    const sql = fs.readFileSync(MIG_008_PATH, 'utf8');
    const lower = sql.toLowerCase();

    const idxAddNullable = lower.indexOf('add column if not exists run_number integer;');
    const idxBackfill = lower.indexOf('row_number() over (');
    const idxPartition = lower.indexOf('partition by vr.book_id');
    const idxOrderBy = lower.indexOf('order by vr.created_at, vr.id');
    const idxSetDefault = lower.indexOf('alter column run_number set default 1;');
    const idxSetNotNull = lower.indexOf('alter column run_number set not null;');
    const idxUniqueIndex = lower.indexOf('create unique index if not exists uidx_validation_reports_book_run');

    assert.ok(idxAddNullable > 0, 'run_number must be added as nullable integer with NO default');
    assert.ok(!lower.includes('add column if not exists run_number integer not null default 1'), 'Must not add run_number as NOT NULL DEFAULT 1');
    assert.ok(idxBackfill > idxAddNullable, 'Backfill must run after adding nullable run_number');
    assert.ok(idxPartition > idxBackfill, 'Backfill must partition by book_id');
    assert.ok(idxOrderBy > idxPartition, 'Backfill must order by created_at, id');
    assert.ok(idxSetDefault > idxBackfill, 'SET DEFAULT 1 must run after backfill');
    assert.ok(idxSetNotNull > idxSetDefault, 'SET NOT NULL must run after backfill and default');
    assert.ok(idxUniqueIndex > idxSetNotNull, 'Unique index must be created only after backfill and constraints');

    // No DELETE or destructive table rewrite in section 2
    assert.ok(!/delete\s+from\s+public\.validation_reports/i.test(sql));
    assert.ok(!/truncate\s+.*validation_reports/i.test(sql));

    // record_validation_report keeps FOR UPDATE locking on public.books
    assert.ok(/create or replace function public\.record_validation_report[\s\S]*from public\.books[\s\S]{0,140}for update/i.test(sql));

    // Immutable RLS on validation_reports preserved (NO UPDATE/DELETE/ALL policies)
    assert.ok(!/create policy[\s\S]{0,80}on public\.validation_reports\s+for\s+(update|delete|all)/i.test(sql));

    // Cover-version concurrency fix preserved & migration 0007 untouched
    assert.ok(/create or replace function public\.create_cover_version[\s\S]*from public\.book_covers[\s\S]{0,180}for update/i.test(sql));
    assert.ok(sql.includes('when unique_violation then'));
    const mig007 = fs.readFileSync(MIG_007_PATH, 'utf8');
    assert.ok(mig007.includes('create or replace function public.create_cover_version'));
  });

  it('backfills multiple historical reports across two books with identical timestamps deterministically and preserves every row', () => {
    const book1 = '11111111-1111-4111-8111-000000000001';
    const book2 = '22222222-2222-4222-8222-000000000002';
    const user1 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
    const sameTs = '2026-12-20T12:00:00.000Z';

    const originalRows: HistoricalReportRow[] = [
      { id: '00000000-0000-4000-8000-000000000003', book_id: book1, user_id: user1, created_at: sameTs, spec_version: 'v1', passed_count: 3, warning_count: 1, error_count: 0, findings: [{ id: 'f-b1-c' }] },
      { id: '00000000-0000-4000-8000-000000000001', book_id: book1, user_id: user1, created_at: sameTs, spec_version: 'v1', passed_count: 1, warning_count: 0, error_count: 2, findings: [{ id: 'f-b1-a' }] },
      { id: '00000000-0000-4000-8000-000000000002', book_id: book1, user_id: user1, created_at: '2026-12-19T10:00:00.000Z', spec_version: 'v1', passed_count: 2, warning_count: 2, error_count: 1, findings: [{ id: 'f-b1-earliest' }] },
      { id: '00000000-0000-4000-8000-000000000020', book_id: book2, user_id: user1, created_at: sameTs, spec_version: 'v1', passed_count: 5, warning_count: 0, error_count: 0, findings: [{ id: 'f-b2-b' }] },
      { id: '00000000-0000-4000-8000-000000000010', book_id: book2, user_id: user1, created_at: sameTs, spec_version: 'v1', passed_count: 4, warning_count: 1, error_count: 0, findings: [{ id: 'f-b2-a' }] },
    ];

    const sim = new ValidationReportsMigrationSimulator(originalRows);
    sim.addNullableRunNumberColumn();
    sim.backfillWithRowNumberPartitionedByBook();
    sim.applyDefaultAndNotNull();
    sim.createUniqueIndex();

    // Every historical report is preserved with original findings untouched
    assert.equal(sim.rows.length, originalRows.length);
    for (const orig of originalRows) {
      const found = sim.rows.find((r) => r.id === orig.id);
      assert.ok(found, `Missing historical row ${orig.id}`);
      assert.deepEqual(found.findings, orig.findings);
      assert.equal(found.passed_count, orig.passed_count);
      assert.equal(found.error_count, orig.error_count);
    }

    // Book 1 ordered by created_at ASC, then id ASC
    const b1 = sim.rows.filter((r) => r.book_id === book1).sort((a, b) => a.run_number! - b.run_number!);
    assert.deepEqual(b1.map((r) => [r.id.slice(-2), r.run_number]), [
      ['02', 1], // earliest timestamp
      ['01', 2], // sameTs, smaller id
      ['03', 3], // sameTs, larger id
    ]);

    // Book 2 independently numbered 1..2 with id tie-breaker
    const b2 = sim.rows.filter((r) => r.book_id === book2).sort((a, b) => a.run_number! - b.run_number!);
    assert.deepEqual(b2.map((r) => [r.id.slice(-2), r.run_number]), [
      ['10', 1],
      ['20', 2],
    ]);

    // Unique index rejects duplicate (book_id, run_number)
    assert.throws(
      () =>
        sim.insertDirect({
          id: 'dup-id',
          book_id: book1,
          user_id: user1,
          created_at: '2026-12-29T00:00:00.000Z',
          spec_version: 'v1',
          passed_count: 1,
          warning_count: 0,
          error_count: 0,
          findings: [],
          run_number: 2,
        }),
      /UNIQUE constraint violation/,
    );

    // Re-running backfill is idempotent and leaves assigned numbers intact
    sim.backfillWithRowNumberPartitionedByBook();
    assert.deepEqual(
      sim.rows.filter((r) => r.book_id === book1).sort((a, b) => a.run_number! - b.run_number!).map((r) => r.run_number),
      [1, 2, 3],
    );
  });

  it('handles sequential and concurrent record_validation_report calls without collisions', async () => {
    const book1 = '11111111-1111-4111-8111-000000000099';
    const user1 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000099';

    const sim = new ValidationReportsMigrationSimulator([
      { id: 'old-1', book_id: book1, user_id: user1, created_at: '2026-12-01T00:00:00.000Z', spec_version: 'v1', passed_count: 1, warning_count: 0, error_count: 0, findings: [] },
      { id: 'old-2', book_id: book1, user_id: user1, created_at: '2026-12-02T00:00:00.000Z', spec_version: 'v1', passed_count: 2, warning_count: 0, error_count: 0, findings: [] },
    ]);
    sim.addNullableRunNumberColumn();
    sim.backfillWithRowNumberPartitionedByBook();
    sim.applyDefaultAndNotNull();
    sim.createUniqueIndex();

    const seq = await sim.recordValidationReportRpc(book1, user1, 'seq-3', '2026-12-29T01:00:00.000Z', [{ id: 's3' }]);
    assert.equal(seq.run_number, 3);

    // Fire 6 concurrent RPC calls
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        sim.recordValidationReportRpc(book1, user1, `conc-${i}`, '2026-12-29T02:00:00.000Z', [{ id: `c-${i}` }]),
      ),
    );
    assert.deepEqual(
      concurrent.map((r) => r.run_number ?? 0).sort((a, b) => a - b),
      [4, 5, 6, 7, 8, 9],
    );
    assert.equal(sim.rows.length, 9);
  });
});
