# Supabase Setup Guide — MyBoo Book Studio

MyBoo Book Studio uses **Supabase** exclusively for PostgreSQL persistence, user authentication, and private file storage. Do not reuse unrelated Supabase projects; create a dedicated project for MyBoo.

## 1. Create a Dedicated Supabase Project

1. Sign in to [Supabase](https://supabase.com/) and create a new project named `myboo-book-studio`.
2. Choose a region close to your publishing team (e.g., `eu-west-2` or `us-east-1`).
3. Save the database password securely in your password manager.

## 2. Run the Initial Migration

1. Open **SQL Editor** in your Supabase dashboard (or use the Supabase CLI with `supabase db push`).
2. Paste and execute the contents of:
   `supabase/migrations/0001_initial_schema.sql`
3. Verify that all 14 tables exist in **Table Editor** with **RLS enabled**:
   `profiles`, `projects`, `books`, `templates`, `book_pages`, `page_elements`, `characters`, `illustrations`, `ai_generations`, `validation_reports`, `project_versions`, `exports`, `research_records`, `publishing_metadata`.
4. Verify in **Storage** that two **private** buckets exist:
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
# Keep service-role strictly server-side — never prefix with VITE_
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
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

- Confirm RLS is enabled on every table in `public`.
- Confirm `book-assets` and `book-exports` remain **Private**.
- Confirm `SUPABASE_SERVICE_ROLE_KEY` is never exposed to client code or committed to Git.
- Rotate any key immediately if it is accidentally leaked.
