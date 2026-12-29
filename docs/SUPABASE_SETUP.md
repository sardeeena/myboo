# Supabase Setup Guide — MyBoo Book Studio

MyBoo Book Studio uses **Supabase** exclusively for PostgreSQL persistence, user authentication, and private file storage. Do not reuse unrelated Supabase projects; create a dedicated project for MyBoo.

## 1. Create a Dedicated Supabase Project

1. Sign in to [Supabase](https://supabase.com/) and create a new project named `myboo-book-studio`.
2. Choose a region close to your publishing team (e.g., `eu-west-2` or `us-east-1`).
3. Save the database password securely in your password manager.

## 2. Run the Database Migrations (In Order)

1. Open **SQL Editor** in your Supabase dashboard (or use the Supabase CLI with `supabase db push` in a staging/development environment first). Never auto-apply migrations directly to production without explicit review.
2. Paste and execute **`supabase/migrations/0001_initial_schema.sql`**.
3. Paste and execute **`supabase/migrations/0002_hardening_and_phase2.sql`**. This hardens cross-user composite foreign keys, database function `search_path`, private Storage `UPDATE`/upsert policies, archive status preservation (`previous_status`), `project_activities`, and atomic RPCs (`create_book_with_project`, `archive_book`, `restore_book_from_archive`, `create_book_version`, `restore_book_version`).
4. Paste and execute **`supabase/migrations/0003_integrity_storage_and_phase3.sql`**. This adds:
   - Same-user **cross-book** composite foreign keys on `page_elements`, `illustrations`, and `ai_generations`.
   - `public.owns_book_storage_path(text)` (`SECURITY INVOKER`, `SET search_path = ''`) verifying both `auth.uid()` prefix AND book ownership in `public.books` on `SELECT`, `INSERT`, `UPDATE`, and `DELETE` for both private buckets.
   - Atomic `public.update_book_with_project(uuid, jsonb)` RPC.
   - Immutable `project_versions` with `snapshot_schema_version = 2` (full envelope: book, project, pages, elements, plan) and atomic project-syncing restore.
   - Phase 3 tables with RLS and composite owner FKs: `public.research_collections`, extended `public.research_records`, `public.book_plans`, `public.book_plan_approvals`, and atomic `public.transition_book_plan_approval(...)` RPC.
5. Paste and execute **`supabase/migrations/0004_phase4_ai_writer.sql`**. This adds:
   - `public.book_pages.plan_page_id` linking outlined Book Planner pages to deterministic Page Designer pages.
   - Extended append-only `public.ai_generations` ledger columns (`action_type`, `plan_page_id`, `section_id`, `plan_revision`, `estimated_input_tokens`, `estimated_output_tokens`, `duration_ms`, `safety_status`, `error_code`, `error_message`) and daily usage indexes.
   - `public.book_continuity` (Continuity Bible with composite owner FK and RLS).
   - `public.writer_drafts` (immutable versioned page drafts with single-accepted unique partial index, safety reports, reading metrics, provenance, composite owner FKs, and no DELETE policy).
   - Atomic `public.accept_writer_draft_to_page(...)` RPC (`SECURITY INVOKER`, `SET search_path = ''`) syncing accepted drafts into deterministic `public.book_pages` + `public.page_elements` rows.
6. Paste and execute **`supabase/migrations/0005_phase5_illustration_lab.sql`**. This adds:
   - `public.illustration_collections` (book-scoped asset folders with RLS).
   - `public.illustration_styles` (book-level style profiles with RLS).
   - `public.character_visual_references` (immutable versioned character references linked to the Continuity Bible, single-approved partial unique index, no DELETE policy).
   - Extended `public.illustrations` columns (`plan_page_id`, `collection_id`, `style_id`, `style_snapshot`, `character_ref_id`, `character_key`, `asset_kind`, `placement_mode`, `aspect_ratio`, `image_size`, `resolution_dpi`, `version_group_id`, `version_number`, `parent_illustration_id`, `action_type`, `prompt_spec`, `negative_prompt`, `is_current_approved`, `validation_report`, `sha256_hash`, `generation_id`, `error_message`, `tags`) plus composite same-user/same-book FKs and DELETE policy refusing approved assets.
   - Atomic `public.approve_character_reference(uuid, uuid)` and `public.accept_illustration_to_page(...)` RPCs (`SECURITY INVOKER`, `SET search_path = ''`) preserving editable text layers in `page_elements`.
7. Paste and execute **`supabase/migrations/0006_phase6_page_designer.sql`**. This adds:
   - Extended `public.book_pages` (`revision_number`, `page_width_pt`, `page_height_pt`, `bleed_enabled`, `validation_report`).
   - Extended `public.page_elements` (16 structured element types, `visible`, `group_id`, `name`, composite same-book `illustration_id` FK).
   - Extended `public.templates` (`description`, `page_type`).
   - Immutable `public.page_versions` (SELECT/INSERT own only, no UPDATE/DELETE policy) with composite owner FKs.
   - Five `SECURITY INVOKER` (`SET search_path = ''`) RPCs: `save_page_layout` (optimistic concurrency raising SQLSTATE `40001`), `reorder_book_pages`, `duplicate_book_page`, `create_page_version`, and `restore_page_version` (saves `auto_recovery` snapshot before restoring).
8. Paste and execute **`supabase/migrations/0007_phase7_cover_and_pdf.sql`**. This adds:
   - `public.book_covers` (one current wraparound cover per book, RLS owner-scoped, composite FK, `revision_number`).
   - Immutable `public.cover_versions` (SELECT/INSERT own only, no UPDATE/DELETE policy) with composite owner FKs.
   - Extended `public.exports` columns (`file_name`, `checksum_sha256`, `ruleset_version`, `validation_report`, `error_message`, `created_from_revision`) and updated status constraint.
   - Three `SECURITY INVOKER` (`SET search_path = ''`) RPCs: `save_book_cover` (raises SQLSTATE `40001` on conflict), `create_cover_version`, and `restore_cover_version` (creates `auto_recovery` snapshot before restoring + activity log).
9. Paste and execute **`supabase/migrations/0008_phase7_qc_and_cover_concurrency.sql`**. This adds:
   - Concurrency-safe replacement for `public.create_cover_version(...)` using `FOR UPDATE` row-level locking on `public.book_covers` plus bounded retry on `unique_violation`.
   - Non-destructive extensions to immutable `public.validation_reports` (adding `run_number` as nullable, deterministically backfilling via `ROW_NUMBER() OVER (PARTITION BY book_id ORDER BY created_at, id)`, then setting `DEFAULT 1`, `NOT NULL`, check constraint, and unique index) while keeping SELECT/INSERT-only RLS.
   - Owner-scoped RLS tables: `public.qc_profiles`, `public.qc_finding_states`, and `public.qc_suggestions`.
   - Atomic `SECURITY INVOKER` (`SET search_path = ''`) RPC `public.record_validation_report(uuid, jsonb)` locking `public.books` `FOR UPDATE` to assign sequential `run_number` values.
10. Paste and execute **`supabase/migrations/0009_phase8_pdf_production.sql`**. This adds:
    - Owner-scoped `public.production_configs` (per-book persisted print production settings with composite `(book_id, user_id)` FK).
    - Immutable `public.production_approvals` (SELECT/INSERT own only, NO UPDATE/DELETE policies) linked to `validation_reports` and canonical `source_fingerprint`.
    - Non-destructive extensions to `public.exports` (`production_config`, `source_fingerprint`, `qc_report_id`, `approval_id`, `source_refs`, `preflight_report`, `is_final`, `paired_export_id`, `failed_stage`, `completed_at`).
    - Atomic `SECURITY INVOKER` (`SET search_path = ''`) RPC `public.start_production_export(...)` locking `public.books` `FOR UPDATE` to serialize sequential export version numbering.
11. Paste and execute **`supabase/migrations/0010_phase9_publishing_manager.sql`**. This adds:
    - Phase 8 DB-level `BEFORE` invariant triggers on `public.production_approvals` and `public.exports` preventing inconsistent or unapproved writes even via direct PostgREST requests.
    - Non-destructive extensions to `public.publishing_metadata` (profiles, structured metadata, reading age, edition, series, ISBN fields, structured keywords/categories, external listing info, `revision_number`).
    - Owner-scoped RLS tables: `public.publishing_marketplaces` and `public.publishing_ai_suggestions`.
    - Immutable history tables (SELECT/INSERT own only, NO UPDATE/DELETE policies): `public.publishing_metadata_versions` and `public.publishing_status_history`.
    - Atomic `SECURITY INVOKER` (`SET search_path = ''`) RPC `public.record_publishing_status_change(...)` locking `public.books` `FOR UPDATE`.
12. Paste and execute **`supabase/migrations/0011_phase9_database_hardening.sql`**. This is the sequential hardening & correction migration after `0010` (do NOT modify `0001`–`0009`; do NOT apply directly to production without staging review):
    - **Legacy status compatibility:** Drops any existing `publishing_status` CHECK constraint, aborts loudly (`SQLSTATE 22023`) listing distinct unknown/NULL values if unexpected statuses exist, explicitly migrates known legacy `'not_submitted'` rows to `'draft'`, updates the column default to `'draft'`, preserves all other metadata (and retains pre-existing `'ready'` rows without auto-elevating them to `'ready_for_upload'`), and re-applies `publishing_metadata_status_check`.
      - *If `0010` has not yet been applied on an existing populated database containing `'not_submitted'` rows*, `0010`'s CHECK constraint will reject those rows before `0011` runs. Run the read-only inspection query below in staging first, normalize only known `'not_submitted'` rows to `'draft'` (preserving unknown rows for manual review), then run `0010` followed immediately by `0011`.
    - **Direct-write restrictions:** Drops `pub_status_history_insert_own`, revokes `INSERT`/`UPDATE`/`DELETE` on `public.publishing_status_history` from `PUBLIC`, `anon`, and `authenticated`, and adds an append-only `BEFORE UPDATE OR DELETE` trigger. Replaces `publishing_metadata_all_own` with explicit per-command policies, revokes table-level `INSERT`/`UPDATE` on `public.publishing_metadata`, and grants column-level `INSERT`/`UPDATE` **excluding `publishing_status`, `published_at`** (and excluding `book_id`/`user_id` on `UPDATE`).
    - **Hardened `record_publishing_status_change` RPC:** Narrowly scoped `SECURITY DEFINER` (`SET search_path = ''`, strict `auth.uid()` check, `FOR UPDATE` book ownership lock, zero dynamic SQL, fixed schema-qualified references, `EXECUTE` granted only to `authenticated`) that validates export ownership on all transitions and independently verifies `ready_for_upload` readiness from authoritative database rows (never trusting client booleans).
    - **Hardened Phase 8 invariant triggers:** Fixes SQL NULL three-valued logic bugs (`IS DISTINCT FROM` + explicit `IS NULL` and status whitelist checks) in `enforce_production_approval_invariants()` and `enforce_final_export_approval_invariants()`.
    - *Fresh-database caveat discovered in local PGlite testing:* Historical migration `0006_phase6_page_designer.sql:59` declares a composite FK referencing `public.illustrations (id, book_id, user_id)` without a matching `UNIQUE (id, book_id, user_id)` constraint in `0001`–`0005`. On a brand-new database, add that unique constraint before executing `0006` (or verify it exists in staging).
13. Verify that all **35 tables** exist in **Table Editor** with **RLS enabled**:
    `profiles`, `projects`, `books`, `templates`, `book_pages`, `page_elements`, `page_versions`, `book_covers`, `cover_versions`, `characters`, `illustrations`, `illustration_collections`, `illustration_styles`, `character_visual_references`, `ai_generations`, `validation_reports`, `qc_profiles`, `qc_finding_states`, `qc_suggestions`, `production_configs`, `production_approvals`, `project_versions`, `project_activities`, `exports`, `research_collections`, `research_records`, `book_plans`, `book_plan_approvals`, `book_continuity`, `writer_drafts`, `publishing_metadata`, `publishing_metadata_versions`, `publishing_marketplaces`, `publishing_status_history`, `publishing_ai_suggestions`.
14. Verify in **Storage** that two **private** buckets exist with `SELECT`, `INSERT`, `UPDATE`, and `DELETE` owner policies using `public.owns_book_storage_path(name)`:
    - `book-assets` (images up to 15 MB)
    - `book-exports` (PDF/ZIP files up to 100 MB)

## 3. Configure Authentication

1. In **Authentication → Providers**, keep **Email** enabled.
2. In **Authentication → URL Configuration**, set your Site URL and allowed Redirect URLs to match your development and production URLs (`APP_URL`).

## 4. Configure Environment Variables

MyBoo Book Studio uses **user-scoped Supabase JWTs + PostgreSQL RLS** exclusively — no `SUPABASE_SERVICE_ROLE_KEY` is required or read by the server.

Copy `.env.example` to `.env` locally (or add secrets in your hosting environment):

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY

SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_ANON_KEY

# Keep AI keys strictly server-side — never prefix with VITE_
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
AI_TEXT_PROVIDER=gemini
AI_TEXT_MODEL=gemini-helium
AI_MAX_GENERATIONS_PER_USER_DAY=120
AI_MAX_GENERATIONS_PER_BOOK_DAY=50
AI_MAX_DAILY_COST_USD=5.00

# Optional paid server-side image provider (leave unconfigured for manual upload only)
AI_IMAGE_PROVIDER=unconfigured
AI_IMAGE_MODEL=gemini-3.1-flash-lite-image
AI_IMAGE_API_KEY=YOUR_PAID_IMAGE_API_KEY
AI_MAX_IMAGES_PER_USER_DAY=60
AI_MAX_IMAGES_PER_BOOK_DAY=30
AI_MAX_DAILY_IMAGE_COST_USD=10.00
# Optional per-image estimate in USD (leave unset if unknown — never guessed)
# AI_IMAGE_COST_PER_IMAGE_USD=0.04
AI_IMAGE_TIMEOUT_MS=90000
AI_IMAGE_MAX_RETRIES=1
AI_IMAGE_MAX_UPLOAD_BYTES=15728640
```

Restart the development server after updating environment variables.

## 5. Verify Connection & Staging Checks

Open **Settings** inside MyBoo Book Studio:
- Status should switch from **Local Development Mode** to **Supabase Connected**.
- Auth model should display **User JWT + RLS**.
- Create an account or sign in using the Authentication panel.
- Create a book project and verify it appears inside `public.books` in Supabase.
- In staging, test uploading a PNG in Illustration Lab, confirm the object lands under `{user_id}/{book_id}/illustrations/...` in private `book-assets`, verify a signed URL loads, and verify a second user cannot read or delete it.

### Phase 9 Database Hardening Staging Verification SQL

Run these read-only / transactional checks against a **staging** Supabase database after applying `0011`:

```sql
-- 1. Pre-check legacy publishing_status values (run BEFORE 0010/0011 on populated DBs)
select coalesce(publishing_status, 'NULL') as status, count(*)
from public.publishing_metadata
group by 1
order by 1;

-- 2. Confirm default is 'draft' and constraint is active
select column_default, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'publishing_metadata' and column_name = 'publishing_status';

-- 3. Confirm authenticated cannot directly write status columns or history
select privilege_type, column_name
from information_schema.column_privileges
where grantee = 'authenticated' and table_schema = 'public'
  and table_name = 'publishing_metadata'
  and column_name in ('publishing_status', 'published_at');
-- Expected: 0 rows

select privilege_type
from information_schema.role_table_grants
where grantee = 'authenticated' and table_schema = 'public'
  and table_name = 'publishing_status_history';
-- Expected: SELECT only

-- 4. Confirm SECURITY DEFINER RPC configuration & execute privileges
select p.proname, p.prosecdef, p.proconfig
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'record_publishing_status_change';
-- Expected: prosecdef = true, proconfig = {search_path=""}

select has_function_privilege('anon', 'public.record_publishing_status_change(uuid,text,text,text,text,integer,uuid,uuid,text,text)', 'execute') as anon_can_exec,
       has_function_privilege('authenticated', 'public.record_publishing_status_change(uuid,text,text,text,text,integer,uuid,uuid,text,text)', 'execute') as auth_can_exec;
-- Expected: anon_can_exec = false, auth_can_exec = true
```

Also verify multi-connection concurrency in staging by firing two simultaneous `record_publishing_status_change` RPC calls for the same book from two authenticated sessions and confirming both serialize cleanly via `FOR UPDATE`, leaving exactly 2 ordered rows in `publishing_status_history`.

## 6. Optional Sample Data

Do not run `supabase/seed.sql` in production without replacing `:USER_ID` with a real user UUID from `auth.users`. Inside the app, users can also click **Load Sample Workbook** in Settings or the Dashboard empty state to explore with *My First Pencil & Writing Skills Workbook*.

## 7. Security Checklist Before Launch

- Confirm RLS is enabled on all 35 tables in `public`.
- Confirm `book-assets` and `book-exports` remain **Private**.
- Confirm AI keys (`GEMINI_API_KEY`, `AI_IMAGE_API_KEY`) are never exposed to client code or committed to Git.
- Verify no unused service-role keys are placed in app hosting environment variables.
- Rotate any key immediately if it is accidentally leaked.
