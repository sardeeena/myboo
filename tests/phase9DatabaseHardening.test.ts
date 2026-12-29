import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase/migrations');

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const BOOK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOOK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BOOK_A2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FINGERPRINT_VALID = 'sha256_abc123def4567890';
const FINGERPRINT_OLD = 'sha256_old0000000000000';
const RULESET_VER = 'kdp-2025.1';

function readMigration(filename: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
}

const ALL_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

const MIGRATIONS_THROUGH_0009 = ALL_MIGRATIONS.filter((f) => f <= '0009_phase8_pdf_production.sql');
const MIGRATION_0010 = '0010_phase9_publishing_manager.sql';
const MIGRATION_0011 = '0011_phase9_database_hardening.sql';

async function bootstrapSupabaseStubs(db: PGlite): Promise<void> {
  await db.exec(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
    end $$;

    create schema if not exists auth;
    create table if not exists auth.users (
      id uuid primary key,
      email text unique,
      raw_user_meta_data jsonb default '{}'::jsonb,
      created_at timestamptz default now()
    );

    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    create or replace function auth.role()
    returns text
    language sql
    stable
    as $$
      select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated')
    $$;

    create schema if not exists storage;
    create table if not exists storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table if not exists storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets(id),
      name text not null,
      owner uuid,
      metadata jsonb default '{}'::jsonb,
      created_at timestamptz default now()
    );
    alter table storage.objects enable row level security;

    create or replace function storage.foldername(name text)
    returns text[]
    language plpgsql
    immutable
    as $$
      declare
        _parts text[];
      begin
        select string_to_array(name, '/') into _parts;
        return _parts[1:array_length(_parts, 1)-1];
      end
    $$;

    grant usage on schema public, auth, storage to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant execute on function auth.role() to anon, authenticated;
    grant execute on function storage.foldername(text) to anon, authenticated;
    grant select, insert, update, delete on table storage.objects to authenticated;

    -- Mirror Supabase default table/sequence privileges so migrations run in the
    -- same privilege environment as a real Supabase project.
    alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
    alter default privileges in schema public grant usage, select on sequences to anon, authenticated;

    insert into auth.users (id, email) values
      ('${USER_A}', 'user-a@example.com'),
      ('${USER_B}', 'user-b@example.com')
    on conflict (id) do nothing;
  `);
}

async function createDb(migrations: string[]): Promise<PGlite> {
  const db = new PGlite();
  await bootstrapSupabaseStubs(db);
  for (const file of migrations) {
    // Do NOT modify historical migrations 0001-0009. In PGlite:
    // 1) Pre-existing 0006_phase6_page_designer.sql:59 declares an FK referencing
    //    public.illustrations(id, book_id, user_id), which lacks a matching UNIQUE constraint in 0001-0005.
    //    Add that constraint ONLY inside this test harness before running 0006 (reported as a finding).
    if (file === '0006_phase6_page_designer.sql') {
      await db.exec(`
        do $$
        begin
          if not exists (
            select 1 from pg_constraint
            where conrelid = 'public.illustrations'::regclass
              and conname = 'illustrations_id_book_user_uniq'
          ) then
            alter table public.illustrations
              add constraint illustrations_id_book_user_uniq unique (id, book_id, user_id);
          end if;
        end $$;
      `);
    }
    // 2) PGlite ships built-in gen_random_uuid() (PG13+) without the external pgcrypto extension file.
    const sql = readMigration(file).replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+"?pgcrypto"?\s*;\s*$/gim, '-- [pglite: gen_random_uuid() is built-in]');
    await db.exec(sql);
  }
  return db;
}

async function asRole<T>(
  db: PGlite,
  role: 'authenticated' | 'anon',
  userId: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    if (userId) {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
      await db.query(`select set_config('request.jwt.claim.role', $1, true)`, [role]);
    } else {
      await db.query(`select set_config('request.jwt.claim.sub', '', true)`);
      await db.query(`select set_config('request.jwt.claim.role', $1, true)`, [role]);
    }
    const result = await fn();
    await db.exec('commit');
    return result;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

async function seedBook(db: PGlite, bookId = BOOK_A, userId = USER_A, opts?: { title?: string; author?: string; format?: string; targetPages?: number; language?: string }) {
  const projectId = userId === USER_A ? '99999999-9999-4999-8999-999999999991' : '99999999-9999-4999-8999-999999999992';
  await db.query(
    `insert into public.projects (id, user_id, name) values ($1, $2, 'Test Project') on conflict (id) do nothing`,
    [projectId, userId],
  );
  const title = opts?.title ?? 'The Little Star';
  const author = opts?.author ?? 'Maya Author';
  const format = opts?.format ?? 'paperback';
  const targetPages = opts?.targetPages ?? 32;
  const language = opts?.language ?? 'en';
  await db.query(
    `insert into public.books (id, project_id, user_id, title, author_name, book_format, target_page_count, language)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [bookId, projectId, userId, title, author, format, targetPages, language],
  );
}

interface ReadyFixtures {
  qcId: string;
  approvalId: string;
  interiorId: string;
  coverId: string;
}

async function seedFullReadyState(
  db: PGlite,
  bookId = BOOK_A,
  userId = USER_A,
  overrides?: {
    publishingProfile?: string;
    bookFormat?: string;
    paperType?: string;
    interiorType?: string;
    pageCount?: number;
    metaTitle?: string;
    metaAuthor?: string;
    metaLanguage?: string;
    qcErrorCount?: number;
    qcReadiness?: string;
    qcCreatedAt?: string;
    approvalCreatedAt?: string;
    approvalFingerprint?: string;
    interiorFingerprint?: string;
    coverFingerprint?: string;
    interiorRuleset?: string;
    coverRuleset?: string;
    interiorPreflight?: Record<string, unknown>;
    coverPreflight?: Record<string, unknown>;
    skipQc?: boolean;
    skipApproval?: boolean;
    skipInterior?: boolean;
    skipCover?: boolean;
    markNewerPage?: boolean;
  },
): Promise<ReadyFixtures> {
  const now = new Date();
  const baseTs = new Date(now.getTime() - 10_000).toISOString();
  const qcTs = overrides?.qcCreatedAt ?? new Date(now.getTime() - 5_000).toISOString();
  const approvalTs = overrides?.approvalCreatedAt ?? new Date(now.getTime() - 4_000).toISOString();
  const exportTs = new Date(now.getTime() - 3_000).toISOString();

  await db.exec('alter table public.books disable trigger trg_books_updated_at');
  await db.query(
    `update public.books set updated_at = $2 where id = $1`,
    [bookId, baseTs],
  );
  await db.exec('alter table public.books enable trigger trg_books_updated_at');

  await db.query(
    `insert into public.publishing_metadata (book_id, user_id, publishing_profile, title, author_name, language)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (book_id) do update set
       publishing_profile = excluded.publishing_profile,
       title = excluded.title,
       author_name = excluded.author_name,
       language = excluded.language`,
    [
      bookId,
      userId,
      overrides?.publishingProfile ?? 'amazon_kdp_paperback',
      overrides?.metaTitle ?? 'The Little Star',
      overrides?.metaAuthor ?? 'Maya Author',
      overrides?.metaLanguage ?? 'en',
    ],
  );

  await db.query(
    `insert into public.production_configs (
       book_id, user_id, book_format, trim_size, paper_type, interior_type, page_count_override, updated_at
     ) values ($1, $2, $3, '8.5x8.5', $4, $5, $6, $7)`,
    [
      bookId,
      userId,
      overrides?.bookFormat ?? 'paperback',
      overrides?.paperType ?? 'white',
      overrides?.interiorType ?? 'premium_color',
      overrides?.pageCount ?? 32,
      baseTs,
    ],
  );

  if (overrides?.markNewerPage) {
    await db.query(
      `insert into public.book_pages (book_id, user_id, page_number, page_type, updated_at)
       values ($1, $2, 1, 'story', $3)`,
      [bookId, userId, new Date(now.getTime() + 60_000).toISOString()],
    );
  }

  let qcId = '00000000-0000-4000-8000-000000000001';
  if (!overrides?.skipQc) {
    const qcRes = await db.query<{ id: string }>(
      `insert into public.validation_reports (
         book_id, user_id, run_number, readiness_status, error_count, warning_count, created_at
       ) values ($1, $2, 1, $3, $4, 0, $5)
       returning id`,
      [
        bookId,
        userId,
        overrides?.qcReadiness ?? 'ready',
        overrides?.qcErrorCount ?? 0,
        qcTs,
      ],
    );
    qcId = qcRes.rows[0].id;
  }

  let approvalId = '00000000-0000-4000-8000-000000000002';
  const approvalFp = overrides?.approvalFingerprint ?? FINGERPRINT_VALID;
  if (!overrides?.skipApproval && !overrides?.skipQc) {
    // Allow testing blocked/stale states where we need a row in production_approvals
    const needBypass = (overrides?.qcErrorCount ?? 0) > 0 || (overrides?.qcReadiness && !['ready', 'ready_with_warnings'].includes(overrides.qcReadiness));
    if (needBypass) {
      await db.exec('alter table public.production_approvals disable trigger trg_enforce_production_approval_invariants');
    }
    const appRes = await db.query<{ id: string }>(
      `insert into public.production_approvals (
         book_id, user_id, qc_report_id, source_fingerprint, ruleset_version, created_at
       ) values ($1, $2, $3, $4, $5, $6)
       returning id`,
      [bookId, userId, qcId, approvalFp, RULESET_VER, approvalTs],
    );
    if (needBypass) {
      await db.exec('alter table public.production_approvals enable trigger trg_enforce_production_approval_invariants');
    }
    approvalId = appRes.rows[0].id;
  }

  const cleanPreflight = { status: 'passed', pdfOpensCleanly: true, errors: [], warnings: [] };

  let interiorId = '00000000-0000-4000-8000-000000000003';
  if (!overrides?.skipInterior && !overrides?.skipApproval && !overrides?.skipQc) {
    const intFp = overrides?.interiorFingerprint ?? approvalFp;
    const mismatchFp = intFp !== approvalFp;
    if (mismatchFp) {
      await db.exec('alter table public.exports disable trigger trg_enforce_final_export_approval_invariants');
    }
    const intRes = await db.query<{ id: string }>(
      `insert into public.exports (
         book_id, user_id, export_type, status, is_final, version_number,
         storage_path, file_size_bytes, approval_id, qc_report_id,
         source_fingerprint, ruleset_version, preflight_report, created_at
       ) values ($1, $2, 'interior_pdf', 'completed', true, 1, $3, 123456, $4, $5, $6, $7, $8::jsonb, $9)
       returning id`,
      [
        bookId,
        userId,
        `${userId}/${bookId}/interior-v1.pdf`,
        approvalId,
        qcId,
        intFp,
        overrides?.interiorRuleset ?? RULESET_VER,
        JSON.stringify(overrides?.interiorPreflight ?? cleanPreflight),
        exportTs,
      ],
    );
    if (mismatchFp) {
      await db.exec('alter table public.exports enable trigger trg_enforce_final_export_approval_invariants');
    }
    interiorId = intRes.rows[0].id;
  }

  let coverId = '00000000-0000-4000-8000-000000000004';
  if (!overrides?.skipCover && !overrides?.skipApproval && !overrides?.skipQc) {
    const covFp = overrides?.coverFingerprint ?? approvalFp;
    const mismatchFp = covFp !== approvalFp;
    if (mismatchFp) {
      await db.exec('alter table public.exports disable trigger trg_enforce_final_export_approval_invariants');
    }
    const covRes = await db.query<{ id: string }>(
      `insert into public.exports (
         book_id, user_id, export_type, status, is_final, version_number,
         storage_path, file_size_bytes, approval_id, qc_report_id,
         source_fingerprint, ruleset_version, preflight_report, created_at
       ) values ($1, $2, 'cover_pdf', 'completed', true, 1, $3, 98765, $4, $5, $6, $7, $8::jsonb, $9)
       returning id`,
      [
        bookId,
        userId,
        `${userId}/${bookId}/cover-v1.pdf`,
        approvalId,
        qcId,
        covFp,
        overrides?.coverRuleset ?? RULESET_VER,
        JSON.stringify(overrides?.coverPreflight ?? cleanPreflight),
        exportTs,
      ],
    );
    if (mismatchFp) {
      await db.exec('alter table public.exports enable trigger trg_enforce_final_export_approval_invariants');
    }
    coverId = covRes.rows[0].id;
  }

  return { qcId, approvalId, interiorId, coverId };
}

describe('Phase 9 Database Hardening (real PostgreSQL via PGlite)', () => {
  describe('PART A — Migration compatibility & legacy publishing_status normalization', () => {
    it('fresh database executes migrations 0001..0011 and defaults publishing_status to draft', async () => {
      const db = await createDb(ALL_MIGRATIONS);
      try {
        await seedBook(db, BOOK_A, USER_A);
        const inserted = await asRole(db, 'authenticated', USER_A, async () => {
          return db.query<{ publishing_status: string }>(
            `insert into public.publishing_metadata (book_id, user_id, title)
             values ($1, $2, 'Fresh Book')
             returning publishing_status`,
            [BOOK_A, USER_A],
          );
        });
        assert.equal(inserted.rows[0].publishing_status, 'draft');
      } finally {
        await db.close();
      }
    });

    it('reproduces 0010 failure on legacy not_submitted rows, then 0011 migrates safely, preserves metadata, and is idempotent', async () => {
      const db = await createDb(MIGRATIONS_THROUGH_0009);
      try {
        await seedBook(db, BOOK_A, USER_A);
        await seedBook(db, BOOK_A2, USER_A, { title: 'Second Book' });
        await seedBook(db, BOOK_B, USER_B, { title: 'User B Book' });

        // Insert multiple legacy rows relying on original 0001 default 'not_submitted'
        await db.query(
          `insert into public.publishing_metadata (book_id, user_id, kdp_categories, pricing_notes, primary_marketplace, ai_disclosure_notes)
           values ($1, $2, array['Children', 'Bedtime'], '$9.99 USD', 'Amazon.co.uk', 'Human-edited')`,
          [BOOK_A, USER_A],
        );
        await db.query(
          `insert into public.publishing_metadata (book_id, user_id, kdp_categories, pricing_notes, publishing_status)
           values ($1, $2, array['Ocean'], '$11.99 USD', 'not_submitted')`,
          [BOOK_A2, USER_A],
        );
        await db.query(
          `insert into public.publishing_metadata (book_id, user_id, ai_disclosure_notes, publishing_status)
           values ($1, $2, 'Legacy ready row', 'ready')`,
          [BOOK_B, USER_B],
        );

        // Confirm legacy 0010 fails on existing 'not_submitted' rows (inside rolled-back tx)
        await db.exec('begin');
        let err0010: unknown = null;
        try {
          await db.exec(readMigration(MIGRATION_0010));
        } catch (err) {
          err0010 = err;
        } finally {
          await db.exec('rollback');
        }
        assert.ok(err0010, 'Expected unpatched migration 0010 to fail when legacy not_submitted rows exist');

        // Simulate a DB where 0010's schema objects were applied before legacy 'not_submitted' rows
        // remained in publishing_metadata (the exact real-world state 0011 repairs).
        await db.query(`update public.publishing_metadata set publishing_status = 'draft' where publishing_status = 'not_submitted'`);
        await db.exec(readMigration(MIGRATION_0010));
        await db.exec(`alter table public.publishing_metadata drop constraint publishing_metadata_status_check`);
        await db.exec(`alter table public.publishing_metadata alter column publishing_status set default 'not_submitted'`);
        await db.query(`update public.publishing_metadata set publishing_status = 'not_submitted' where book_id in ($1, $2)`, [BOOK_A, BOOK_A2]);

        // Run migration 0011 (first time)
        await db.exec(readMigration(MIGRATION_0011));
        // Run migration 0011 again to verify idempotency
        await db.exec(readMigration(MIGRATION_0011));

        const rows = await db.query<{
          book_id: string;
          publishing_status: string;
          kdp_categories: string[];
          pricing_notes: string;
          primary_marketplace: string;
          ai_disclosure_notes: string;
        }>(`select book_id, publishing_status, kdp_categories, pricing_notes, primary_marketplace, ai_disclosure_notes from public.publishing_metadata order by book_id`);

        const rowA = rows.rows.find((r) => r.book_id === BOOK_A)!;
        const rowA2 = rows.rows.find((r) => r.book_id === BOOK_A2)!;
        const rowB = rows.rows.find((r) => r.book_id === BOOK_B)!;

        assert.equal(rowA.publishing_status, 'draft');
        assert.deepEqual(rowA.kdp_categories, ['Children', 'Bedtime']);
        assert.equal(rowA.pricing_notes, '$9.99 USD');
        assert.equal(rowA.primary_marketplace, 'Amazon.co.uk');
        assert.equal(rowA.ai_disclosure_notes, 'Human-edited');

        assert.equal(rowA2.publishing_status, 'draft');
        assert.deepEqual(rowA2.kdp_categories, ['Ocean']);
        assert.equal(rowA2.pricing_notes, '$11.99 USD');

        // Legacy 'ready' row is retained safely and NOT elevated to 'ready_for_upload'
        assert.equal(rowB.publishing_status, 'ready');
        assert.equal(rowB.ai_disclosure_notes, 'Legacy ready row');

        // Confirm default is now 'draft'
        const defRes = await db.query<{ column_default: string }>(
          `select column_default from information_schema.columns
           where table_schema = 'public' and table_name = 'publishing_metadata' and column_name = 'publishing_status'`,
        );
        assert.match(defRes.rows[0].column_default, /'draft'/);
      } finally {
        await db.close();
      }
    });

    it('fails loudly with SQLSTATE 22023 when unknown legacy publishing_status values exist and leaves rows untouched', async () => {
      const db = await createDb([...MIGRATIONS_THROUGH_0009, MIGRATION_0010]);
      try {
        await seedBook(db, BOOK_A, USER_A);
        await db.exec(`alter table public.publishing_metadata drop constraint publishing_metadata_status_check`);
        await db.query(
          `insert into public.publishing_metadata (book_id, user_id, publishing_status, description)
           values ($1, $2, 'mystery_legacy', 'Must not be overwritten')`,
          [BOOK_A, USER_A],
        );

        await db.exec('begin');
        let caught: { code?: string; message?: string } | null = null;
        try {
          await db.exec(readMigration(MIGRATION_0011));
        } catch (err) {
          caught = err as { code?: string; message?: string };
        } finally {
          await db.exec('rollback');
        }

        assert.ok(caught, 'Expected migration 0011 to abort on unknown status');
        assert.equal(caught.code, '22023');
        assert.match(String(caught.message), /mystery_legacy/);
        assert.match(String(caught.message), /1 publishing_metadata row/);

        const preserved = await db.query<{ publishing_status: string; description: string }>(
          `select publishing_status, description from public.publishing_metadata where book_id = $1`,
          [BOOK_A],
        );
        assert.equal(preserved.rows[0].publishing_status, 'mystery_legacy');
        assert.equal(preserved.rows[0].description, 'Must not be overwritten');
      } finally {
        await db.close();
      }
    });
  });

  describe('PART B — Publication status integrity & direct-write restrictions', () => {
    it('blocks direct authenticated INSERT/UPDATE on publishing_status, published_at, and publishing_status_history while allowing ordinary metadata edits', async () => {
      const db = await createDb(ALL_MIGRATIONS);
      try {
        await seedBook(db, BOOK_A, USER_A);
        await seedBook(db, BOOK_B, USER_B);

        // 1. Direct INSERT specifying publishing_status must fail (42501)
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `insert into public.publishing_metadata (book_id, user_id, publishing_status) values ($1, $2, 'published')`,
                [BOOK_A, USER_A],
              ),
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // 2. Ordinary INSERT without status columns succeeds and defaults to 'draft'
        await asRole(db, 'authenticated', USER_A, () =>
          db.query(
            `insert into public.publishing_metadata (book_id, user_id, title, description) values ($1, $2, 'Initial Title', 'Initial Desc')`,
            [BOOK_A, USER_A],
          ),
        );

        // 3. Ordinary UPDATE succeeds (without book_id, user_id, publishing_status, published_at)
        await asRole(db, 'authenticated', USER_A, () =>
          db.query(
            `update public.publishing_metadata set title = 'Edited Title', keywords = '["wonder"]'::jsonb, revision_number = 2 where book_id = $1 and user_id = $2`,
            [BOOK_A, USER_A],
          ),
        );

        // 4. Direct UPDATE of publishing_status must fail (42501)
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `update public.publishing_metadata set publishing_status = 'published' where book_id = $1`,
                [BOOK_A],
              ),
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // 5. Direct UPDATE of published_at must fail (42501)
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `update public.publishing_metadata set published_at = now() where book_id = $1`,
                [BOOK_A],
              ),
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // 6. Direct INSERT into publishing_status_history must fail (42501)
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `insert into public.publishing_status_history (book_id, user_id, from_status, to_status) values ($1, $2, 'draft', 'published')`,
                [BOOK_A, USER_A],
              ),
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // 7. Valid RPC transition works and creates exactly 1 history row
        await asRole(db, 'authenticated', USER_A, () =>
          db.query(
            `select * from public.record_publishing_status_change($1, 'preparing', 'Starting prep')`,
            [BOOK_A],
          ),
        );
        await asRole(db, 'authenticated', USER_A, () =>
          db.query(
            `select * from public.record_publishing_status_change($1, 'draft', 'Back to draft')`,
            [BOOK_A],
          ),
        );

        const hist = await asRole(db, 'authenticated', USER_A, () =>
          db.query<{ from_status: string; to_status: string }>(
            `select from_status, to_status from public.publishing_status_history where book_id = $1 order by created_at asc, id asc`,
            [BOOK_A],
          ),
        );
        assert.equal(hist.rows.length, 2);
        assert.equal(hist.rows[0].from_status, 'draft');
        assert.equal(hist.rows[0].to_status, 'preparing');
        assert.equal(hist.rows[1].from_status, 'preparing');
        assert.equal(hist.rows[1].to_status, 'draft');

        // 8. History rows are immutable even for direct superuser UPDATE/DELETE via trigger
        await assert.rejects(
          () =>
            db.query(`update public.publishing_status_history set to_status = 'published' where book_id = $1`, [BOOK_A]),
          (err: { code?: string }) => err.code === '42501',
        );
        await assert.rejects(
          () =>
            db.query(`delete from public.publishing_status_history where book_id = $1`, [BOOK_A]),
          (err: { code?: string }) => err.code === '42501',
        );

        // 9. Cross-user RPC rejection (User B cannot mutate User A's book)
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_B, () =>
              db.query(`select * from public.record_publishing_status_change($1, 'preparing', 'Sneaky')`, [BOOK_A]),
            ),
          (err: { code?: string }) => err.code === 'P0002',
        );

        // 10. anon cannot execute record_publishing_status_change
        await assert.rejects(
          () =>
            asRole(db, 'anon', null, () =>
              db.query(`select * from public.record_publishing_status_change($1, 'preparing', 'Anon')`, [BOOK_A]),
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // 11. User A cannot reference User B's export ID in RPC
        const userBFix = await seedFullReadyState(db, BOOK_B, USER_B);
        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `select * from public.record_publishing_status_change($1, 'preparing', 'Cross-user export', '', '', 1, $2, null)`,
                [BOOK_A, userBFix.interiorId],
              ),
            ),
          (err: { code?: string }) => err.code === '42501',
        );
      } finally {
        await db.close();
      }
    });
  });

  describe('PART C — Database-level readiness enforcement inside record_publishing_status_change', () => {
    let db: PGlite;
    before(async () => {
      db = await createDb(ALL_MIGRATIONS);
    });
    after(async () => {
      await db.close();
    });

    it('allows ready_for_upload when every authoritative DB check passes and records both export IDs', async () => {
      const bookId = crypto.randomUUID();
      await seedBook(db, bookId, USER_A);
      const fix = await seedFullReadyState(db, bookId, USER_A);

      const res = await asRole(db, 'authenticated', USER_A, () =>
        db.query<{ to_status: string; interior_export_id: string; cover_export_id: string }>(
          `select to_status, interior_export_id, cover_export_id
           from public.record_publishing_status_change($1, 'ready_for_upload', 'Verified ready')`,
          [bookId],
        ),
      );

      assert.equal(res.rows[0].to_status, 'ready_for_upload');
      assert.equal(res.rows[0].interior_export_id, fix.interiorId);
      assert.equal(res.rows[0].cover_export_id, fix.coverId);

      const meta = await db.query<{ publishing_status: string }>(
        `select publishing_status from public.publishing_metadata where book_id = $1`,
        [bookId],
      );
      assert.equal(meta.rows[0].publishing_status, 'ready_for_upload');
    });

    const blockedCases: Array<{
      name: string;
      opts: Parameters<typeof seedFullReadyState>[3];
      expectedMsg: RegExp;
    }> = [
      { name: 'missing QC report', opts: { skipQc: true }, expectedMsg: /no QC validation report/i },
      { name: 'blocked QC report', opts: { qcErrorCount: 2, qcReadiness: 'blocked' }, expectedMsg: /blocked or contains errors/i },
      { name: 'stale QC / approval after newer page edit', opts: { markNewerPage: true }, expectedMsg: /stale/i },
      { name: 'missing interior export', opts: { skipInterior: true }, expectedMsg: /interior PDF/i },
      { name: 'missing cover export', opts: { skipCover: true }, expectedMsg: /cover PDF/i },
      { name: 'outdated interior fingerprint', opts: { interiorFingerprint: FINGERPRINT_OLD }, expectedMsg: /interior PDF/i },
      { name: 'mismatched cover ruleset_version', opts: { coverRuleset: 'kdp-legacy-0' }, expectedMsg: /ruleset_version/i },
      {
        name: 'blocking interior preflight findings',
        opts: { interiorPreflight: { status: 'blocked', pdfOpensCleanly: true, errors: [{ message: 'Low DPI' }] } },
        expectedMsg: /preflight validation failed/i,
      },
      {
        name: 'cover PDF fails pdfOpensCleanly check',
        opts: { coverPreflight: { status: 'passed', pdfOpensCleanly: false, errors: [] } },
        expectedMsg: /preflight validation failed/i,
      },
      {
        name: 'profile/format mismatch (hardcover profile vs paperback config)',
        opts: { publishingProfile: 'amazon_kdp_hardcover', bookFormat: 'paperback' },
        expectedMsg: /conflicts with book_format/i,
      },
      {
        name: 'KDP invalid hardcover page count (32 < 75)',
        opts: { publishingProfile: 'amazon_kdp_hardcover', bookFormat: 'hardcover', pageCount: 32 },
        expectedMsg: /outside valid KDP range/i,
      },
    ];

    for (const tc of blockedCases) {
      it(`blocks direct RPC ready_for_upload on: ${tc.name}`, async () => {
        const bookId = crypto.randomUUID();
        await seedBook(db, bookId, USER_A);
        await seedFullReadyState(db, bookId, USER_A, tc.opts);

        await assert.rejects(
          () =>
            asRole(db, 'authenticated', USER_A, () =>
              db.query(
                `select * from public.record_publishing_status_change($1, 'ready_for_upload', 'Attempt bypass')`,
                [bookId],
              ),
            ),
          (err: { code?: string; message?: string }) =>
            err.code === '22023' && tc.expectedMsg.test(String(err.message)),
        );
      });
    }
  });

  describe('PART D — Phase 8 invariant triggers (NULL-safety & ownership)', () => {
    it('hardens enforce_production_approval_invariants against NULL, blocked, short fingerprint, and cross-user QC reports', async () => {
      const db = await createDb(ALL_MIGRATIONS);
      try {
        await seedBook(db, BOOK_A, USER_A);
        await seedBook(db, BOOK_B, USER_B);

        const cleanQcA = await db.query<{ id: string }>(
          `insert into public.validation_reports (book_id, user_id, run_number, readiness_status, error_count)
           values ($1, $2, 1, 'ready', 0) returning id`,
          [BOOK_A, USER_A],
        );
        const blockedQcA = await db.query<{ id: string }>(
          `insert into public.validation_reports (book_id, user_id, run_number, readiness_status, error_count)
           values ($1, $2, 2, 'blocked', 1) returning id`,
          [BOOK_A, USER_A],
        );
        const cleanQcB = await db.query<{ id: string }>(
          `insert into public.validation_reports (book_id, user_id, run_number, readiness_status, error_count)
           values ($1, $2, 1, 'ready', 0) returning id`,
          [BOOK_B, USER_B],
        );

        // NULL qc_report_id rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.production_approvals (book_id, user_id, qc_report_id, source_fingerprint)
               values ($1, $2, null, $3)`,
              [BOOK_A, USER_A, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '23502',
        );

        // Short fingerprint rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.production_approvals (book_id, user_id, qc_report_id, source_fingerprint)
               values ($1, $2, $3, 'abc')`,
              [BOOK_A, USER_A, cleanQcA.rows[0].id],
            ),
          (err: { code?: string }) => err.code === '22023',
        );

        // Blocked QC report rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.production_approvals (book_id, user_id, qc_report_id, source_fingerprint)
               values ($1, $2, $3, $4)`,
              [BOOK_A, USER_A, blockedQcA.rows[0].id, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '22023',
        );

        // Cross-user QC report rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.production_approvals (book_id, user_id, qc_report_id, source_fingerprint)
               values ($1, $2, $3, $4)`,
              [BOOK_A, USER_A, cleanQcB.rows[0].id, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '42501',
        );
      } finally {
        await db.close();
      }
    });

    it('hardens enforce_final_export_approval_invariants against NULL approval_id, NULL qc_report_id, mismatched fingerprint, and cross-user approvals', async () => {
      const db = await createDb(ALL_MIGRATIONS);
      try {
        await seedBook(db, BOOK_A, USER_A);
        await seedBook(db, BOOK_B, USER_B);
        const fixA = await seedFullReadyState(db, BOOK_A, USER_A);
        const fixB = await seedFullReadyState(db, BOOK_B, USER_B);

        // NULL approval_id rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.exports (book_id, user_id, export_type, status, is_final, version_number, approval_id, qc_report_id, source_fingerprint)
               values ($1, $2, 'interior_pdf', 'completed', true, 2, null, $3, $4)`,
              [BOOK_A, USER_A, fixA.qcId, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '23502',
        );

        // NULL qc_report_id rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.exports (book_id, user_id, export_type, status, is_final, version_number, approval_id, qc_report_id, source_fingerprint)
               values ($1, $2, 'interior_pdf', 'completed', true, 2, $3, null, $4)`,
              [BOOK_A, USER_A, fixA.approvalId, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '23502',
        );

        // Mismatched source_fingerprint rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.exports (book_id, user_id, export_type, status, is_final, version_number, approval_id, qc_report_id, source_fingerprint)
               values ($1, $2, 'interior_pdf', 'completed', true, 2, $3, $4, $5)`,
              [BOOK_A, USER_A, fixA.approvalId, fixA.qcId, FINGERPRINT_OLD],
            ),
          (err: { code?: string }) => err.code === '22023',
        );

        // Cross-user approval_id rejected
        await assert.rejects(
          () =>
            db.query(
              `insert into public.exports (book_id, user_id, export_type, status, is_final, version_number, approval_id, qc_report_id, source_fingerprint)
               values ($1, $2, 'interior_pdf', 'completed', true, 2, $3, $4, $5)`,
              [BOOK_A, USER_A, fixB.approvalId, fixB.qcId, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '42501',
        );

        // Simulate a legacy approval row with NULL qc_report_id -> IS DISTINCT FROM catches it!
        await db.exec('alter table public.production_approvals disable trigger trg_enforce_production_approval_invariants');
        await db.exec('alter table public.production_approvals alter column qc_report_id drop not null');
        await db.query(`update public.production_approvals set qc_report_id = null where id = $1`, [fixA.approvalId]);
        await db.exec('alter table public.production_approvals enable trigger trg_enforce_production_approval_invariants');

        await assert.rejects(
          () =>
            db.query(
              `insert into public.exports (book_id, user_id, export_type, status, is_final, version_number, approval_id, qc_report_id, source_fingerprint)
               values ($1, $2, 'interior_pdf', 'completed', true, 2, $3, $4, $5)`,
              [BOOK_A, USER_A, fixA.approvalId, fixA.qcId, FINGERPRINT_VALID],
            ),
          (err: { code?: string }) => err.code === '22023',
        );
      } finally {
        await db.close();
      }
    });
  });
});
