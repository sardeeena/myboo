-- MyBoo Book Studio — Migration 0002: Phase 1 Hardening & Phase 2 Foundations
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in Supabase SQL Editor or via CLI.
--            Do NOT apply automatically to production without explicit approval.

-- =============================================================================
-- 1. HARDEN EXISTING DATABASE FUNCTIONS (explicit search_path)
-- =============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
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

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- =============================================================================
-- 2. ARCHIVE STATUS PRESERVATION & PHASE 2 VERSIONING COLUMNS
-- =============================================================================

alter table public.books
  add column if not exists previous_status public.project_status;

alter table public.books
  add constraint books_previous_status_not_archived
  check (previous_status is null or previous_status <> 'archived');

alter table public.project_versions
  add column if not exists version_number integer,
  add column if not exists version_kind text not null default 'manual'
    check (version_kind in ('manual', 'auto_recovery', 'restored')),
  add column if not exists created_by_label text not null default '';

-- Backfill any existing version_number rows deterministically per book
with numbered as (
  select
    id,
    row_number() over (partition by book_id order by created_at asc, id asc) as rn
  from public.project_versions
  where version_number is null
)
update public.project_versions pv
set version_number = numbered.rn
from numbered
where pv.id = numbered.id;

alter table public.project_versions
  alter column version_number set not null,
  alter column version_number set default 1;

create unique index if not exists idx_project_versions_book_number
  on public.project_versions (book_id, version_number);

-- =============================================================================
-- 3. PERSISTENT PROJECT ACTIVITY HISTORY
-- =============================================================================

create table if not exists public.project_activities (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (char_length(trim(action)) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 600),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_project_activities_book_created
  on public.project_activities (book_id, created_at desc);

create index if not exists idx_project_activities_user_created
  on public.project_activities (user_id, created_at desc);

alter table public.project_activities enable row level security;

drop policy if exists "project_activities_select_own" on public.project_activities;
create policy "project_activities_select_own" on public.project_activities
  for select using (auth.uid() = user_id);

drop policy if exists "project_activities_insert_own" on public.project_activities;
create policy "project_activities_insert_own" on public.project_activities
  for insert with check (auth.uid() = user_id);

-- =============================================================================
-- 4. CROSS-USER RELATIONSHIP INTEGRITY (Composite Unique Keys & Composite FKs)
-- Prevents a user from linking their child row to another user's parent row.
-- =============================================================================

do $$ begin
  alter table public.projects add constraint projects_id_user_unique unique (id, user_id);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.books add constraint books_id_user_unique unique (id, user_id);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.book_pages add constraint book_pages_id_user_unique unique (id, user_id);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.characters add constraint characters_id_user_unique unique (id, user_id);
exception when duplicate_object then null;
end $$;

-- books -> projects (same owner required)
alter table public.books drop constraint if exists books_project_id_fkey;
alter table public.books drop constraint if exists books_project_owner_fkey;
alter table public.books
  add constraint books_project_owner_fkey
  foreign key (project_id, user_id)
  references public.projects (id, user_id)
  on delete cascade;

-- book_pages -> books (same owner required)
alter table public.book_pages drop constraint if exists book_pages_book_id_fkey;
alter table public.book_pages drop constraint if exists book_pages_book_owner_fkey;
alter table public.book_pages
  add constraint book_pages_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- page_elements -> book_pages & books (same owner required)
alter table public.page_elements drop constraint if exists page_elements_page_id_fkey;
alter table public.page_elements drop constraint if exists page_elements_book_id_fkey;
alter table public.page_elements drop constraint if exists page_elements_page_owner_fkey;
alter table public.page_elements drop constraint if exists page_elements_book_owner_fkey;
alter table public.page_elements
  add constraint page_elements_page_owner_fkey
  foreign key (page_id, user_id)
  references public.book_pages (id, user_id)
  on delete cascade;
alter table public.page_elements
  add constraint page_elements_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- characters -> books (nullable book_id, same owner when set)
alter table public.characters drop constraint if exists characters_book_id_fkey;
alter table public.characters drop constraint if exists characters_book_owner_fkey;
alter table public.characters
  add constraint characters_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- illustrations -> books, book_pages, characters (same owner required)
alter table public.illustrations drop constraint if exists illustrations_book_id_fkey;
alter table public.illustrations drop constraint if exists illustrations_page_id_fkey;
alter table public.illustrations drop constraint if exists illustrations_character_id_fkey;
alter table public.illustrations drop constraint if exists illustrations_book_owner_fkey;
alter table public.illustrations drop constraint if exists illustrations_page_owner_fkey;
alter table public.illustrations drop constraint if exists illustrations_character_owner_fkey;
alter table public.illustrations
  add constraint illustrations_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;
alter table public.illustrations
  add constraint illustrations_page_owner_fkey
  foreign key (page_id, user_id)
  references public.book_pages (id, user_id)
  on delete set null (page_id);
alter table public.illustrations
  add constraint illustrations_character_owner_fkey
  foreign key (character_id, user_id)
  references public.characters (id, user_id)
  on delete set null (character_id);

-- ai_generations -> books, book_pages (same owner when set)
alter table public.ai_generations drop constraint if exists ai_generations_book_id_fkey;
alter table public.ai_generations drop constraint if exists ai_generations_page_id_fkey;
alter table public.ai_generations drop constraint if exists ai_generations_book_owner_fkey;
alter table public.ai_generations drop constraint if exists ai_generations_page_owner_fkey;
alter table public.ai_generations
  add constraint ai_generations_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete set null (book_id);
alter table public.ai_generations
  add constraint ai_generations_page_owner_fkey
  foreign key (page_id, user_id)
  references public.book_pages (id, user_id)
  on delete set null (page_id);

-- validation_reports -> books (same owner)
alter table public.validation_reports drop constraint if exists validation_reports_book_id_fkey;
alter table public.validation_reports drop constraint if exists validation_reports_book_owner_fkey;
alter table public.validation_reports
  add constraint validation_reports_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- project_versions -> books (same owner)
alter table public.project_versions drop constraint if exists project_versions_book_id_fkey;
alter table public.project_versions drop constraint if exists project_versions_book_owner_fkey;
alter table public.project_versions
  add constraint project_versions_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- exports -> books (same owner)
alter table public.exports drop constraint if exists exports_book_id_fkey;
alter table public.exports drop constraint if exists exports_book_owner_fkey;
alter table public.exports
  add constraint exports_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- research_records -> books (same owner when set)
alter table public.research_records drop constraint if exists research_records_book_id_fkey;
alter table public.research_records drop constraint if exists research_records_book_owner_fkey;
alter table public.research_records
  add constraint research_records_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete set null (book_id);

-- publishing_metadata -> books (same owner)
alter table public.publishing_metadata drop constraint if exists publishing_metadata_book_id_fkey;
alter table public.publishing_metadata drop constraint if exists publishing_metadata_book_owner_fkey;
alter table public.publishing_metadata
  add constraint publishing_metadata_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- project_activities -> books (same owner)
alter table public.project_activities drop constraint if exists project_activities_book_owner_fkey;
alter table public.project_activities
  add constraint project_activities_book_owner_fkey
  foreign key (book_id, user_id)
  references public.books (id, user_id)
  on delete cascade;

-- =============================================================================
-- 5. COMPLETE PRIVATE SUPABASE STORAGE POLICIES (including secure UPDATE / upsert)
-- Path convention: {auth.uid()}/{book_id}/{filename}
-- =============================================================================

drop policy if exists "book_assets_insert_own" on storage.objects;
create policy "book_assets_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'book-assets'
    and array_length(storage.foldername(name), 1) >= 2
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "book_assets_update_own" on storage.objects;
create policy "book_assets_update_own" on storage.objects
  for update
  using (
    bucket_id = 'book-assets'
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'book-assets'
    and array_length(storage.foldername(name), 1) >= 2
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "book_exports_insert_own" on storage.objects;
create policy "book_exports_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'book-exports'
    and array_length(storage.foldername(name), 1) >= 2
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "book_exports_update_own" on storage.objects;
create policy "book_exports_update_own" on storage.objects
  for update
  using (
    bucket_id = 'book-exports'
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'book-exports'
    and array_length(storage.foldername(name), 1) >= 2
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- =============================================================================
-- 6. ATOMIC RPC: CREATE PROJECT + BOOK + INITIAL ACTIVITY IN ONE TRANSACTION
-- Uses SECURITY INVOKER so RLS executes under the authenticated caller.
-- =============================================================================

create or replace function public.create_book_with_project(p_book jsonb)
returns public.books
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project_id uuid;
  v_status public.project_status;
  v_book public.books;
  v_keywords text[];
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_status := coalesce((p_book ->> 'status')::public.project_status, 'planning');

  select coalesce(array_agg(elem::text), '{}'::text[])
    into v_keywords
  from jsonb_array_elements_text(coalesce(p_book -> 'keywords', '[]'::jsonb)) as elem;

  insert into public.projects (user_id, name, description, status, is_archived)
  values (
    v_user_id,
    trim(p_book ->> 'title'),
    coalesce(p_book ->> 'description', ''),
    v_status,
    coalesce((p_book ->> 'is_archived')::boolean, false)
  )
  returning id into v_project_id;

  insert into public.books (
    project_id, user_id, title, subtitle, description,
    target_age_group, language, category, book_format, interior_type,
    trim_size, target_page_count, paper_type, ink_type, bleed_config,
    target_marketplace, keywords, author_name, publisher_name, isbn,
    status, previous_status, progress_percent, is_archived, is_sample
  )
  values (
    v_project_id,
    v_user_id,
    trim(p_book ->> 'title'),
    coalesce(p_book ->> 'subtitle', ''),
    coalesce(p_book ->> 'description', ''),
    coalesce(p_book ->> 'target_age_group', '3-5 years'),
    coalesce(p_book ->> 'language', 'English'),
    coalesce((p_book ->> 'category')::public.book_category, 'workbook'),
    coalesce(p_book ->> 'book_format', 'paperback'),
    coalesce(p_book ->> 'interior_type', 'black_and_white'),
    coalesce(p_book ->> 'trim_size', '8.5x11'),
    coalesce((p_book ->> 'target_page_count')::integer, 80),
    coalesce(p_book ->> 'paper_type', 'white'),
    coalesce(p_book ->> 'ink_type', 'black'),
    coalesce(p_book ->> 'bleed_config', 'no_bleed'),
    coalesce(p_book ->> 'target_marketplace', 'Amazon.com'),
    v_keywords,
    coalesce(p_book ->> 'author_name', ''),
    coalesce(nullif(trim(p_book ->> 'publisher_name'), ''), 'MyBoo Publishing'),
    nullif(trim(coalesce(p_book ->> 'isbn', '')), ''),
    v_status,
    nullif(p_book ->> 'previous_status', '')::public.project_status,
    coalesce((p_book ->> 'progress_percent')::integer, 0),
    coalesce((p_book ->> 'is_archived')::boolean, false),
    coalesce((p_book ->> 'is_sample')::boolean, false)
  )
  returning * into v_book;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    v_book.id,
    v_user_id,
    'Book created',
    format('%s · %s pages', v_book.trim_size, v_book.target_page_count),
    jsonb_build_object('category', v_book.category, 'format', v_book.book_format)
  );

  return v_book;
end;
$$;

revoke all on function public.create_book_with_project(jsonb) from public, anon;
grant execute on function public.create_book_with_project(jsonb) to authenticated;

-- =============================================================================
-- 7. ATOMIC RPC: ARCHIVE & RESTORE PRESERVING PREVIOUS STATUS
-- =============================================================================

create or replace function public.archive_book(p_book_id uuid)
returns public.books
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.books;
  v_updated public.books;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_existing
  from public.books
  where id = p_book_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  if v_existing.is_archived then
    return v_existing;
  end if;

  update public.books
  set
    previous_status = case when v_existing.status = 'archived' then coalesce(v_existing.previous_status, 'planning') else v_existing.status end,
    status = 'archived',
    is_archived = true
  where id = p_book_id and user_id = v_user_id
  returning * into v_updated;

  update public.projects
  set status = 'archived', is_archived = true
  where id = v_updated.project_id and user_id = v_user_id;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    v_updated.id,
    v_user_id,
    'Book archived',
    format('Previous status preserved: %s', v_updated.previous_status),
    jsonb_build_object('previous_status', v_updated.previous_status)
  );

  return v_updated;
end;
$$;

create or replace function public.restore_book_from_archive(p_book_id uuid)
returns public.books
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.books;
  v_target_status public.project_status;
  v_updated public.books;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_existing
  from public.books
  where id = p_book_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  v_target_status := case
    when v_existing.previous_status is not null and v_existing.previous_status <> 'archived'
      then v_existing.previous_status
    when v_existing.status <> 'archived'
      then v_existing.status
    else 'planning'
  end;

  update public.books
  set
    status = v_target_status,
    previous_status = null,
    is_archived = false
  where id = p_book_id and user_id = v_user_id
  returning * into v_updated;

  update public.projects
  set status = v_target_status, is_archived = false
  where id = v_updated.project_id and user_id = v_user_id;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    v_updated.id,
    v_user_id,
    'Book restored',
    format('Restored to status: %s', v_target_status),
    jsonb_build_object('restored_status', v_target_status)
  );

  return v_updated;
end;
$$;

revoke all on function public.archive_book(uuid) from public, anon;
grant execute on function public.archive_book(uuid) to authenticated;

revoke all on function public.restore_book_from_archive(uuid) from public, anon;
grant execute on function public.restore_book_from_archive(uuid) to authenticated;

-- =============================================================================
-- 8. ATOMIC RPC: CREATE VERSION SNAPSHOT & RESTORE WITH AUTO-RECOVERY SNAPSHOT
-- =============================================================================

create or replace function public.create_book_version(
  p_book_id uuid,
  p_version_label text,
  p_summary text default '',
  p_version_kind text default 'manual'
)
returns public.project_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_book public.books;
  v_next_num integer;
  v_version public.project_versions;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_book
  from public.books
  where id = p_book_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next_num
  from public.project_versions
  where book_id = p_book_id and user_id = v_user_id;

  insert into public.project_versions (
    book_id, user_id, version_number, version_kind, version_label, summary, snapshot
  )
  values (
    p_book_id,
    v_user_id,
    v_next_num,
    case when p_version_kind in ('manual', 'auto_recovery', 'restored') then p_version_kind else 'manual' end,
    coalesce(nullif(trim(p_version_label), ''), format('Snapshot v%s', v_next_num)),
    coalesce(p_summary, ''),
    to_jsonb(v_book)
  )
  returning * into v_version;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    case when v_version.version_kind = 'auto_recovery' then 'Recovery snapshot saved' else 'Snapshot created' end,
    format('v%s · %s', v_version.version_number, v_version.version_label),
    jsonb_build_object('version_id', v_version.id, 'version_number', v_version.version_number)
  );

  return v_version;
end;
$$;

create or replace function public.restore_book_version(
  p_book_id uuid,
  p_version_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_book public.books;
  v_target public.project_versions;
  v_recovery public.project_versions;
  v_snap jsonb;
  v_updated public.books;
  v_keywords text[];
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_book
  from public.books
  where id = p_book_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select * into v_target
  from public.project_versions
  where id = p_version_id and book_id = p_book_id and user_id = v_user_id;

  if not found then
    raise exception 'Snapshot not found or access denied' using errcode = 'P0002';
  end if;

  -- Save automatic recovery snapshot of the current live state before overwriting
  v_recovery := public.create_book_version(
    p_book_id,
    format('Pre-restore recovery (before v%s)', v_target.version_number),
    'Automatically saved before restoring an earlier snapshot.',
    'auto_recovery'
  );

  v_snap := v_target.snapshot;

  select coalesce(array_agg(elem::text), '{}'::text[])
    into v_keywords
  from jsonb_array_elements_text(coalesce(v_snap -> 'keywords', '[]'::jsonb)) as elem;

  update public.books
  set
    title = coalesce(nullif(trim(v_snap ->> 'title'), ''), v_book.title),
    subtitle = coalesce(v_snap ->> 'subtitle', ''),
    description = coalesce(v_snap ->> 'description', ''),
    target_age_group = coalesce(v_snap ->> 'target_age_group', v_book.target_age_group),
    language = coalesce(v_snap ->> 'language', v_book.language),
    category = coalesce((v_snap ->> 'category')::public.book_category, v_book.category),
    book_format = coalesce(v_snap ->> 'book_format', v_book.book_format),
    interior_type = coalesce(v_snap ->> 'interior_type', v_book.interior_type),
    trim_size = coalesce(v_snap ->> 'trim_size', v_book.trim_size),
    target_page_count = coalesce((v_snap ->> 'target_page_count')::integer, v_book.target_page_count),
    paper_type = coalesce(v_snap ->> 'paper_type', v_book.paper_type),
    ink_type = coalesce(v_snap ->> 'ink_type', v_book.ink_type),
    bleed_config = coalesce(v_snap ->> 'bleed_config', v_book.bleed_config),
    target_marketplace = coalesce(v_snap ->> 'target_marketplace', v_book.target_marketplace),
    keywords = v_keywords,
    author_name = coalesce(v_snap ->> 'author_name', ''),
    publisher_name = coalesce(nullif(trim(v_snap ->> 'publisher_name'), ''), 'MyBoo Publishing'),
    isbn = nullif(trim(coalesce(v_snap ->> 'isbn', '')), ''),
    status = coalesce((v_snap ->> 'status')::public.project_status, v_book.status),
    previous_status = nullif(v_snap ->> 'previous_status', '')::public.project_status,
    progress_percent = coalesce((v_snap ->> 'progress_percent')::integer, v_book.progress_percent),
    is_archived = coalesce((v_snap ->> 'is_archived')::boolean, false)
  where id = p_book_id and user_id = v_user_id
  returning * into v_updated;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Snapshot restored',
    format('Restored v%s (%s) · Recovery saved as v%s', v_target.version_number, v_target.version_label, v_recovery.version_number),
    jsonb_build_object(
      'restored_version_id', v_target.id,
      'restored_version_number', v_target.version_number,
      'recovery_version_id', v_recovery.id,
      'recovery_version_number', v_recovery.version_number
    )
  );

  return jsonb_build_object(
    'book', to_jsonb(v_updated),
    'recovery_version', to_jsonb(v_recovery)
  );
end;
$$;

revoke all on function public.create_book_version(uuid, text, text, text) from public, anon;
grant execute on function public.create_book_version(uuid, text, text, text) to authenticated;

revoke all on function public.restore_book_version(uuid, uuid) from public, anon;
grant execute on function public.restore_book_version(uuid, uuid) to authenticated;
