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
6. Verify that all **20 tables** exist in **Table Editor** with **RLS enabled**:
   `profiles`, `projects`, `books`, `templates`, `book_pages`, `page_elements`, `characters`, `illustrations`, `ai_generations`, `validation_reports`, `project_versions`, `project_activities`, `exports`, `research_collections`, `research_records`, `book_plans`, `book_plan_approvals`, `book_continuity`, `writer_drafts`, `publishing_metadata`.
7. Verify in **Storage** that two **private** buckets exist with `SELECT`, `INSERT`, `UPDATE`, and `DELETE` owner policies using `public.owns_book_storage_path(name)`:
   - `book-assets` (images up to 15 MB)
   - `book-exports` (PDF/ZIP files up to 100 MB)

## 3. Configure Authentication

1. In **Authentication → Providers**, keep **Email** enabled.
2. In **Authentication → URL Configuration**, set your Site URL and allowed Redirect URLs to match your development and production URLs (`APP_URL`).

## 4. Configure Environment Variables

Copy `.env.example` to `.env` locally (or add secrets in your hosting environment):

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY

SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_ANON_KEY
# Keep service-role and AI keys strictly server-side — never prefix with VITE_
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
AI_TEXT_MODEL=gemini-helium
AI_MAX_GENERATIONS_PER_USER_DAY=120
AI_MAX_GENERATIONS_PER_BOOK_DAY=50
AI_MAX_DAILY_COST_USD=5.00
```

Restart the development server after updating environment variables.

## 5. Verify Connection

Open **Settings** inside MyBoo Book Studio:
- Status should switch from **Local Development Mode** to **Supabase Connected**.
- Create an account or sign in using the Authentication panel.
- Create a book project and verify it appears inside `public.books` in Supabase.

## 6. Optional Sample Data

Do not run `supabase/seed.sql` in production without replacing `:USER_ID` with a real user UUID from `auth.users`. Inside the app, users can also click **Load Sample Workbook** in Settings or the Dashboard empty state to explore with *My First Pencil & Writing Skills Workbook*.

## 7. Security Checklist Before Launch

- Confirm RLS is enabled on all 20 tables in `public`.
- Confirm `book-assets` and `book-exports` remain **Private**.
- Confirm `SUPABASE_SERVICE_ROLE_KEY` is never exposed to client code or committed to Git.
- Rotate any key immediately if it is accidentally leaked.
