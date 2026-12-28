-- MyBoo Book Studio — Initial Database Schema Migration
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- Version: 0001_initial_schema.sql
--
-- Design principles:
--   1. UUID primary keys for all user-owned entities.
--   2. Consistent created_at / updated_at timestamps with automatic update triggers.
--   3. Strict ownership via user_id (referencing auth.users) with explicit RLS policies.
--   4. No anonymous or cross-tenant access to private user projects or assets.
--   5. Provenance / AI-disclosure tracking built into content and illustration records.
--   6. Private Supabase Storage buckets for uploaded/generated assets and PDF exports.

-- Extensions
create extension if not exists "pgcrypto";

-- =============================================================================
-- HELPER FUNCTIONS
-- =============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- Automatically create a profile row when a new auth user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- =============================================================================
-- ENUMS
-- =============================================================================

do $$ begin
  create type public.project_status as enum (
    'idea',
    'research',
    'planning',
    'drafting',
    'illustrating',
    'designing',
    'validating',
    'ready_to_export',
    'completed',
    'archived'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.book_category as enum (
    'workbook',
    'tracing_handwriting',
    'activity_book',
    'coloring_book',
    'storybook',
    'alphabet_numbers',
    'preschool_learning',
    'other'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.content_provenance as enum (
    'human_created',
    'human_edited',
    'ai_assisted',
    'ai_generated'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.approval_status as enum (
    'draft',
    'in_review',
    'approved',
    'rejected'
  );
exception when duplicate_object then null;
end $$;

-- =============================================================================
-- 1. PROFILES
-- =============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  imprint_name text,
  default_language text not null default 'English',
  default_marketplace text not null default 'Amazon.com',
  default_trim_size text not null default '8.5x11',
  avatar_path text,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =============================================================================
-- 2. PROJECTS (Workspace container supporting multi-book series or standalone)
-- =============================================================================

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  description text not null default '',
  series_name text,
  status public.project_status not null default 'planning',
  is_archived boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_projects_user_id on public.projects (user_id);
create index if not exists idx_projects_status on public.projects (user_id, status);

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 3. BOOKS (Core KDP specifications & publishing metadata per book)
-- =============================================================================

create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 240),
  subtitle text not null default '',
  description text not null default '',
  target_age_group text not null default '3-5 years',
  language text not null default 'English',
  category public.book_category not null default 'workbook',
  book_format text not null default 'paperback',
  interior_type text not null default 'black_and_white',
  trim_size text not null default '8.5x11',
  target_page_count integer not null default 80 check (target_page_count between 24 and 828),
  paper_type text not null default 'white',
  ink_type text not null default 'black',
  bleed_config text not null default 'no_bleed',
  target_marketplace text not null default 'Amazon.com',
  keywords text[] not null default '{}',
  author_name text not null default '',
  publisher_name text not null default 'MyBoo Publishing',
  isbn text,
  status public.project_status not null default 'planning',
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  is_archived boolean not null default false,
  is_sample boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_books_user_id on public.books (user_id);
create index if not exists idx_books_project_id on public.books (project_id);
create index if not exists idx_books_status on public.books (user_id, status);

drop trigger if exists trg_books_updated_at on public.books;
create trigger trg_books_updated_at
  before update on public.books
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 4. TEMPLATES (Reusable deterministic page layout definitions)
-- =============================================================================

create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  name text not null,
  category public.book_category not null default 'workbook',
  trim_size text not null default '8.5x11',
  layout_schema jsonb not null default '{}'::jsonb,
  is_system boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_templates_user_id on public.templates (user_id);

drop trigger if exists trg_templates_updated_at on public.templates;
create trigger trg_templates_updated_at
  before update on public.templates
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 5. BOOK PAGES (Structured page records — never monolithic blobs)
-- =============================================================================

create table if not exists public.book_pages (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  template_id uuid references public.templates (id) on delete set null,
  page_number integer not null check (page_number >= 1),
  section_title text not null default '',
  title text not null default '',
  page_type text not null default 'activity',
  difficulty_level text not null default 'beginner',
  learning_objective text not null default '',
  background_spec jsonb not null default '{}'::jsonb,
  approval_status public.approval_status not null default 'draft',
  provenance public.content_provenance not null default 'human_created',
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (book_id, page_number)
);

create index if not exists idx_book_pages_book_id on public.book_pages (book_id, page_number);
create index if not exists idx_book_pages_user_id on public.book_pages (user_id);

drop trigger if exists trg_book_pages_updated_at on public.book_pages;
create trigger trg_book_pages_updated_at
  before update on public.book_pages
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 6. PAGE ELEMENTS (Deterministic SVG/structured layout atoms on each page)
-- =============================================================================

create table if not exists public.page_elements (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.book_pages (id) on delete cascade,
  book_id uuid not null references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  element_type text not null check (
    element_type in (
      'text', 'heading', 'instruction', 'image', 'writing_lines',
      'tracing_letters', 'shape', 'number_label', 'worksheet_grid', 'answer_area'
    )
  ),
  z_index integer not null default 0,
  x numeric(10,3) not null default 0,
  y numeric(10,3) not null default 0,
  width numeric(10,3) not null default 100,
  height numeric(10,3) not null default 40,
  rotation numeric(6,2) not null default 0,
  content jsonb not null default '{}'::jsonb,
  style jsonb not null default '{}'::jsonb,
  locked boolean not null default false,
  provenance public.content_provenance not null default 'human_created',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_page_elements_page_id on public.page_elements (page_id, z_index);
create index if not exists idx_page_elements_user_id on public.page_elements (user_id);

drop trigger if exists trg_page_elements_updated_at on public.page_elements;
create trigger trg_page_elements_updated_at
  before update on public.page_elements
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 7. CHARACTERS (Reusable character sheets for illustration consistency)
-- =============================================================================

create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  book_id uuid references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  role_description text not null default '',
  visual_traits jsonb not null default '{}'::jsonb,
  style_guide text not null default '',
  reference_image_path text,
  provenance public.content_provenance not null default 'human_created',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_characters_user_id on public.characters (user_id);
create index if not exists idx_characters_book_id on public.characters (book_id);

drop trigger if exists trg_characters_updated_at on public.characters;
create trigger trg_characters_updated_at
  before update on public.characters
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 8. ILLUSTRATIONS (Separate image assets — never full rendered book pages)
-- =============================================================================

create table if not exists public.illustrations (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  page_id uuid references public.book_pages (id) on delete set null,
  character_id uuid references public.characters (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  prompt text not null default '',
  style_preset text not null default '',
  provider text not null default '',
  model_name text not null default '',
  storage_path text not null,
  mime_type text not null default 'image/png',
  width_px integer,
  height_px integer,
  file_size_bytes bigint,
  estimated_cost_usd numeric(10,5),
  approval_status public.approval_status not null default 'draft',
  provenance public.content_provenance not null default 'ai_generated',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_illustrations_book_id on public.illustrations (book_id);
create index if not exists idx_illustrations_user_id on public.illustrations (user_id);

drop trigger if exists trg_illustrations_updated_at on public.illustrations;
create trigger trg_illustrations_updated_at
  before update on public.illustrations
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 9. AI GENERATIONS (Audit & cost-tracking ledger for AI calls)
-- =============================================================================

create table if not exists public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  page_id uuid references public.book_pages (id) on delete set null,
  task_type text not null,
  provider text not null,
  model_name text not null,
  prompt_summary text not null default '',
  input_tokens integer,
  output_tokens integer,
  estimated_cost_usd numeric(10,5),
  status text not null default 'completed',
  output_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_ai_generations_user_id on public.ai_generations (user_id, created_at desc);
create index if not exists idx_ai_generations_book_id on public.ai_generations (book_id);

-- =============================================================================
-- 10. VALIDATION REPORTS (KDP & editorial quality control runs)
-- =============================================================================

create table if not exists public.validation_reports (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  spec_version text not null default 'kdp-print-v1',
  passed_count integer not null default 0,
  warning_count integer not null default 0,
  error_count integer not null default 0,
  findings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_validation_reports_book_id on public.validation_reports (book_id, created_at desc);
create index if not exists idx_validation_reports_user_id on public.validation_reports (user_id);

-- =============================================================================
-- 11. PROJECT VERSIONS (Snapshots for rollback and history)
-- =============================================================================

create table if not exists public.project_versions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  version_label text not null,
  summary text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_project_versions_book_id on public.project_versions (book_id, created_at desc);
create index if not exists idx_project_versions_user_id on public.project_versions (user_id);

-- =============================================================================
-- 12. EXPORTS (Print-ready Interior & Cover PDF production history)
-- =============================================================================

create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  export_type text not null check (export_type in ('interior_pdf', 'cover_pdf', 'proof_package')),
  version_number integer not null default 1,
  storage_path text not null,
  page_count integer,
  trim_size text,
  file_size_bytes bigint,
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_exports_book_id on public.exports (book_id, created_at desc);
create index if not exists idx_exports_user_id on public.exports (user_id);

-- =============================================================================
-- 13. RESEARCH RECORDS (Sourced vs user-entered vs AI-estimated research)
-- =============================================================================

create table if not exists public.research_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  topic text not null,
  record_type text not null check (
    record_type in ('niche', 'audience', 'keyword', 'competitor', 'concept_note')
  ),
  source_kind text not null check (
    source_kind in ('sourced_fact', 'user_provided', 'ai_estimate')
  ),
  source_url text,
  content jsonb not null default '{}'::jsonb,
  notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_research_records_user_id on public.research_records (user_id);
create index if not exists idx_research_records_book_id on public.research_records (book_id);

drop trigger if exists trg_research_records_updated_at on public.research_records;
create trigger trg_research_records_updated_at
  before update on public.research_records
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 14. PUBLISHING METADATA (Manual KDP publishing checklist & disclosures)
-- =============================================================================

create table if not exists public.publishing_metadata (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null unique references public.books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kdp_categories text[] not null default '{}',
  pricing_notes text not null default '',
  primary_marketplace text not null default 'Amazon.com',
  ai_disclosure_status text not null default 'pending_review',
  ai_disclosure_notes text not null default '',
  checklist jsonb not null default '[]'::jsonb,
  publishing_status text not null default 'not_submitted',
  published_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_publishing_metadata_user_id on public.publishing_metadata (user_id);

drop trigger if exists trg_publishing_metadata_updated_at on public.publishing_metadata;
create trigger trg_publishing_metadata_updated_at
  before update on public.publishing_metadata
  for each row execute function public.set_updated_at();

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) — Enabled on EVERY table
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.books enable row level security;
alter table public.templates enable row level security;
alter table public.book_pages enable row level security;
alter table public.page_elements enable row level security;
alter table public.characters enable row level security;
alter table public.illustrations enable row level security;
alter table public.ai_generations enable row level security;
alter table public.validation_reports enable row level security;
alter table public.project_versions enable row level security;
alter table public.exports enable row level security;
alter table public.research_records enable row level security;
alter table public.publishing_metadata enable row level security;

-- Profiles
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Projects
create policy "projects_all_own" on public.projects
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Books
create policy "books_all_own" on public.books
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Templates (users can read system templates + manage their own)
create policy "templates_select_own_or_system" on public.templates
  for select using (is_system = true or auth.uid() = user_id);
create policy "templates_insert_own" on public.templates
  for insert with check (is_system = false and auth.uid() = user_id);
create policy "templates_update_own" on public.templates
  for update using (is_system = false and auth.uid() = user_id) with check (is_system = false and auth.uid() = user_id);
create policy "templates_delete_own" on public.templates
  for delete using (is_system = false and auth.uid() = user_id);

-- Book pages
create policy "book_pages_all_own" on public.book_pages
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Page elements
create policy "page_elements_all_own" on public.page_elements
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Characters
create policy "characters_all_own" on public.characters
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Illustrations
create policy "illustrations_all_own" on public.illustrations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- AI generations
create policy "ai_generations_select_own" on public.ai_generations
  for select using (auth.uid() = user_id);
create policy "ai_generations_insert_own" on public.ai_generations
  for insert with check (auth.uid() = user_id);

-- Validation reports
create policy "validation_reports_select_own" on public.validation_reports
  for select using (auth.uid() = user_id);
create policy "validation_reports_insert_own" on public.validation_reports
  for insert with check (auth.uid() = user_id);

-- Project versions
create policy "project_versions_all_own" on public.project_versions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Exports
create policy "exports_all_own" on public.exports
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Research records
create policy "research_records_all_own" on public.research_records
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Publishing metadata
create policy "publishing_metadata_all_own" on public.publishing_metadata
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- SUPABASE STORAGE BUCKETS (Private by default)
-- Path convention: {auth.uid()}/{book_id}/{filename}
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('book-assets', 'book-assets', false, 15728640, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  ('book-exports', 'book-exports', false, 104857600, array['application/pdf', 'application/zip'])
on conflict (id) do nothing;

-- Owner-scoped storage policies for book-assets
create policy "book_assets_select_own" on storage.objects
  for select using (
    bucket_id = 'book-assets' and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "book_assets_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'book-assets' and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "book_assets_delete_own" on storage.objects
  for delete using (
    bucket_id = 'book-assets' and auth.uid()::text = (storage.foldername(name))[1]
  );

-- Owner-scoped storage policies for book-exports
create policy "book_exports_select_own" on storage.objects
  for select using (
    bucket_id = 'book-exports' and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "book_exports_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'book-exports' and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "book_exports_delete_own" on storage.objects
  for delete using (
    bucket_id = 'book-exports' and auth.uid()::text = (storage.foldername(name))[1]
  );
