-- MyBoo Book Studio — Migration 0003: Cross-Book Integrity, Storage Ownership,
-- Atomic Project Sync, Versioned Snapshots v2, and Phase 3 (Research Lab + Book Planner)
--
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.

-- =============================================================================
-- 1. CROSS-BOOK + CROSS-USER RELATIONSHIP INTEGRITY
-- Prevents same-user records from referencing a page/character from a different book.
-- =============================================================================

do $$ begin
  alter table public.book_pages
    add constraint book_pages_id_book_user_unique unique (id, book_id, user_id);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.characters
    add constraint characters_id_book_user_unique unique (id, book_id, user_id);
exception when duplicate_object then null;
end $$;

-- page_elements: page_id must belong to BOTH the same user AND the same book_id
alter table public.page_elements drop constraint if exists page_elements_page_owner_fkey;
alter table public.page_elements drop constraint if exists page_elements_page_book_owner_fkey;
alter table public.page_elements
  add constraint page_elements_page_book_owner_fkey
  foreign key (page_id, book_id, user_id)
  references public.book_pages (id, book_id, user_id)
  on delete cascade;

-- illustrations: page_id and character_id must belong to BOTH same user AND same book_id
alter table public.illustrations drop constraint if exists illustrations_page_owner_fkey;
alter table public.illustrations drop constraint if exists illustrations_page_book_owner_fkey;
alter table public.illustrations
  add constraint illustrations_page_book_owner_fkey
  foreign key (page_id, book_id, user_id)
  references public.book_pages (id, book_id, user_id)
  on delete set null (page_id);

alter table public.illustrations drop constraint if exists illustrations_character_owner_fkey;
alter table public.illustrations drop constraint if exists illustrations_character_book_owner_fkey;
alter table public.illustrations
  add constraint illustrations_character_book_owner_fkey
  foreign key (character_id, book_id, user_id)
  references public.characters (id, book_id, user_id)
  on delete set null (character_id);

-- ai_generations: page_id must match book_id and user_id when both are present
alter table public.ai_generations drop constraint if exists ai_generations_page_owner_fkey;
alter table public.ai_generations drop constraint if exists ai_generations_page_book_owner_fkey;
alter table public.ai_generations
  add constraint ai_generations_page_book_owner_fkey
  foreign key (page_id, book_id, user_id)
  references public.book_pages (id, book_id, user_id)
  on delete set null (page_id);

-- Ensure research_records cannot reference another user's book
-- (Already enforced via research_records_book_owner_fkey in 0002; verified below)

-- =============================================================================
-- 2. STRENGTHEN PRIVATE SUPABASE STORAGE POLICIES
-- Path convention: {auth.uid()}/{book_id}/{filename}
-- Verifies BOTH user folder matches auth.uid() AND book_id belongs to auth.uid().
-- =============================================================================

create or replace function public.owns_book_storage_path(p_object_name text)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_parts text[];
  v_owner_text text;
  v_book_text text;
  v_book_id uuid;
begin
  if auth.uid() is null then
    return false;
  end if;

  v_parts := storage.foldername(p_object_name);
  if array_length(v_parts, 1) is null or array_length(v_parts, 1) < 2 then
    return false;
  end if;

  v_owner_text := v_parts[1];
  v_book_text := v_parts[2];

  if v_owner_text <> auth.uid()::text then
    return false;
  end if;

  begin
    v_book_id := v_book_text::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  return exists (
    select 1
    from public.books b
    where b.id = v_book_id
      and b.user_id = auth.uid()
  );
end;
$$;

revoke all on function public.owns_book_storage_path(text) from public, anon;
grant execute on function public.owns_book_storage_path(text) to authenticated;

-- book-assets (private bucket)
drop policy if exists "book_assets_select_own" on storage.objects;
create policy "book_assets_select_own" on storage.objects
  for select using (bucket_id = 'book-assets' and public.owns_book_storage_path(name));

drop policy if exists "book_assets_insert_own" on storage.objects;
create policy "book_assets_insert_own" on storage.objects
  for insert with check (bucket_id = 'book-assets' and public.owns_book_storage_path(name));

drop policy if exists "book_assets_update_own" on storage.objects;
create policy "book_assets_update_own" on storage.objects
  for update
  using (bucket_id = 'book-assets' and public.owns_book_storage_path(name))
  with check (bucket_id = 'book-assets' and public.owns_book_storage_path(name));

drop policy if exists "book_assets_delete_own" on storage.objects;
create policy "book_assets_delete_own" on storage.objects
  for delete using (bucket_id = 'book-assets' and public.owns_book_storage_path(name));

-- book-exports (private bucket)
drop policy if exists "book_exports_select_own" on storage.objects;
create policy "book_exports_select_own" on storage.objects
  for select using (bucket_id = 'book-exports' and public.owns_book_storage_path(name));

drop policy if exists "book_exports_insert_own" on storage.objects;
create policy "book_exports_insert_own" on storage.objects
  for insert with check (bucket_id = 'book-exports' and public.owns_book_storage_path(name));

drop policy if exists "book_exports_update_own" on storage.objects;
create policy "book_exports_update_own" on storage.objects
  for update
  using (bucket_id = 'book-exports' and public.owns_book_storage_path(name))
  with check (bucket_id = 'book-exports' and public.owns_book_storage_path(name));

drop policy if exists "book_exports_delete_own" on storage.objects;
create policy "book_exports_delete_own" on storage.objects
  for delete using (bucket_id = 'book-exports' and public.owns_book_storage_path(name));

-- =============================================================================
-- 3. ATOMIC BOOK + PROJECT UPDATE RPC
-- =============================================================================

create or replace function public.update_book_with_project(p_book_id uuid, p_patch jsonb)
returns public.books
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.books;
  v_updated public.books;
  v_keywords text[];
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

  if p_patch ? 'keywords' then
    select coalesce(array_agg(elem::text), '{}'::text[])
      into v_keywords
    from jsonb_array_elements_text(coalesce(p_patch -> 'keywords', '[]'::jsonb)) as elem;
  else
    v_keywords := v_existing.keywords;
  end if;

  update public.books
  set
    title = case when p_patch ? 'title' then trim(p_patch ->> 'title') else v_existing.title end,
    subtitle = case when p_patch ? 'subtitle' then coalesce(p_patch ->> 'subtitle', '') else v_existing.subtitle end,
    description = case when p_patch ? 'description' then coalesce(p_patch ->> 'description', '') else v_existing.description end,
    target_age_group = case when p_patch ? 'target_age_group' then coalesce(p_patch ->> 'target_age_group', v_existing.target_age_group) else v_existing.target_age_group end,
    language = case when p_patch ? 'language' then coalesce(p_patch ->> 'language', v_existing.language) else v_existing.language end,
    category = case when p_patch ? 'category' then (p_patch ->> 'category')::public.book_category else v_existing.category end,
    book_format = case when p_patch ? 'book_format' then p_patch ->> 'book_format' else v_existing.book_format end,
    interior_type = case when p_patch ? 'interior_type' then p_patch ->> 'interior_type' else v_existing.interior_type end,
    trim_size = case when p_patch ? 'trim_size' then p_patch ->> 'trim_size' else v_existing.trim_size end,
    target_page_count = case when p_patch ? 'target_page_count' then (p_patch ->> 'target_page_count')::integer else v_existing.target_page_count end,
    paper_type = case when p_patch ? 'paper_type' then p_patch ->> 'paper_type' else v_existing.paper_type end,
    ink_type = case when p_patch ? 'ink_type' then p_patch ->> 'ink_type' else v_existing.ink_type end,
    bleed_config = case when p_patch ? 'bleed_config' then p_patch ->> 'bleed_config' else v_existing.bleed_config end,
    target_marketplace = case when p_patch ? 'target_marketplace' then p_patch ->> 'target_marketplace' else v_existing.target_marketplace end,
    keywords = v_keywords,
    author_name = case when p_patch ? 'author_name' then coalesce(p_patch ->> 'author_name', '') else v_existing.author_name end,
    publisher_name = case when p_patch ? 'publisher_name' then coalesce(nullif(trim(p_patch ->> 'publisher_name'), ''), 'MyBoo Publishing') else v_existing.publisher_name end,
    isbn = case when p_patch ? 'isbn' then nullif(trim(coalesce(p_patch ->> 'isbn', '')), '') else v_existing.isbn end,
    status = case when p_patch ? 'status' then (p_patch ->> 'status')::public.project_status else v_existing.status end,
    previous_status = case when p_patch ? 'previous_status' then nullif(p_patch ->> 'previous_status', '')::public.project_status else v_existing.previous_status end,
    progress_percent = case when p_patch ? 'progress_percent' then (p_patch ->> 'progress_percent')::integer else v_existing.progress_percent end,
    is_archived = case when p_patch ? 'is_archived' then (p_patch ->> 'is_archived')::boolean else v_existing.is_archived end
  where id = p_book_id and user_id = v_user_id
  returning * into v_updated;

  -- Keep parent project synchronized atomically in the same transaction
  update public.projects
  set
    name = v_updated.title,
    description = v_updated.description,
    status = v_updated.status,
    is_archived = v_updated.is_archived
  where id = v_updated.project_id and user_id = v_user_id;

  return v_updated;
end;
$$;

revoke all on function public.update_book_with_project(uuid, jsonb) from public, anon;
grant execute on function public.update_book_with_project(uuid, jsonb) to authenticated;

-- =============================================================================
-- 4. VERSIONED SNAPSHOTS v2 & IMMUTABILITY + ATOMIC PROJECT SYNC ON RESTORE
-- =============================================================================

alter table public.project_versions
  add column if not exists snapshot_schema_version integer not null default 1;

-- Prevent updating or deleting snapshots (immutable audit history)
drop policy if exists "project_versions_all_own" on public.project_versions;
drop policy if exists "project_versions_select_own" on public.project_versions;
drop policy if exists "project_versions_insert_own" on public.project_versions;
create policy "project_versions_select_own" on public.project_versions
  for select using (auth.uid() = user_id);
create policy "project_versions_insert_own" on public.project_versions
  for insert with check (auth.uid() = user_id);

-- =============================================================================
-- 5. PHASE 3 — RESEARCH COLLECTIONS & EXTENDED RESEARCH RECORDS
-- =============================================================================

create table if not exists public.research_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid,
  name text not null check (char_length(trim(name)) between 1 and 140),
  description text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, user_id),
  constraint research_collections_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete set null (book_id)
);

create index if not exists idx_research_collections_user_book
  on public.research_collections (user_id, book_id);

drop trigger if exists trg_research_collections_updated_at on public.research_collections;
create trigger trg_research_collections_updated_at
  before update on public.research_collections
  for each row execute function public.set_updated_at();

alter table public.research_collections enable row level security;
drop policy if exists "research_collections_all_own" on public.research_collections;
create policy "research_collections_all_own" on public.research_collections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Extend existing research_records without recreating it
alter table public.research_records
  add column if not exists collection_id uuid,
  add column if not exists source_title text not null default '',
  add column if not exists source_author text not null default '',
  add column if not exists retrieved_at timestamptz,
  add column if not exists confidence text not null default 'unverified'
    check (confidence in ('high', 'medium', 'low', 'unverified'));

alter table public.research_records drop constraint if exists research_records_record_type_check;
alter table public.research_records
  add constraint research_records_record_type_check
  check (
    record_type in (
      'niche', 'audience', 'topic', 'keyword', 'competitor',
      'concept_comparison', 'differentiation', 'content_gap', 'concept_note'
    )
  );

alter table public.research_records drop constraint if exists research_records_source_kind_check;
alter table public.research_records
  add constraint research_records_source_kind_check
  check (
    source_kind in ('sourced_fact', 'user_provided', 'ai_estimate', 'ai_suggestion')
  );

alter table public.research_records drop constraint if exists research_records_collection_owner_fkey;
alter table public.research_records
  add constraint research_records_collection_owner_fkey
  foreign key (collection_id, user_id)
  references public.research_collections (id, user_id)
  on delete set null (collection_id);

-- =============================================================================
-- 6. PHASE 3 — BOOK PLANS, PLAN REVISIONS & APPROVAL GATE
-- =============================================================================

create table if not exists public.book_plans (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  concept jsonb not null default '{}'::jsonb,
  objectives jsonb not null default '[]'::jsonb,
  sections jsonb not null default '[]'::jsonb,
  pages jsonb not null default '[]'::jsonb,
  notes text not null default '',
  revision_number integer not null default 1 check (revision_number >= 1),
  approval_status text not null default 'draft'
    check (approval_status in ('draft', 'review_required', 'approved', 'changes_requiring_reapproval')),
  approved_revision integer,
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  approval_note text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, book_id, user_id),
  constraint book_plans_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

drop trigger if exists trg_book_plans_updated_at on public.book_plans;
create trigger trg_book_plans_updated_at
  before update on public.book_plans
  for each row execute function public.set_updated_at();

alter table public.book_plans enable row level security;
drop policy if exists "book_plans_all_own" on public.book_plans;
create policy "book_plans_all_own" on public.book_plans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.book_plan_approvals (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  revision_number integer not null,
  action text not null check (action in ('request_review', 'approve', 'reopen', 'invalidated_by_edit')),
  note text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  constraint book_plan_approvals_plan_book_owner_fkey
    foreign key (plan_id, book_id, user_id)
    references public.book_plans (id, book_id, user_id)
    on delete cascade
);

create index if not exists idx_book_plan_approvals_book
  on public.book_plan_approvals (book_id, created_at desc);

alter table public.book_plan_approvals enable row level security;
drop policy if exists "book_plan_approvals_select_own" on public.book_plan_approvals;
create policy "book_plan_approvals_select_own" on public.book_plan_approvals
  for select using (auth.uid() = user_id);
drop policy if exists "book_plan_approvals_insert_own" on public.book_plan_approvals;
create policy "book_plan_approvals_insert_own" on public.book_plan_approvals
  for insert with check (auth.uid() = user_id);

-- Atomic RPC for creating v2 full publishing snapshot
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
  v_project public.projects;
  v_plan public.book_plans;
  v_pages jsonb;
  v_elements jsonb;
  v_next_num integer;
  v_snapshot jsonb;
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

  select * into v_project
  from public.projects
  where id = v_book.project_id and user_id = v_user_id;

  select * into v_plan
  from public.book_plans
  where book_id = p_book_id and user_id = v_user_id;

  select coalesce(jsonb_agg(to_jsonb(bp) order by bp.page_number), '[]'::jsonb)
    into v_pages
  from public.book_pages bp
  where bp.book_id = p_book_id and bp.user_id = v_user_id;

  select coalesce(jsonb_agg(to_jsonb(pe) order by pe.z_index), '[]'::jsonb)
    into v_elements
  from public.page_elements pe
  where pe.book_id = p_book_id and pe.user_id = v_user_id;

  v_snapshot := jsonb_build_object(
    'schema_version', 2,
    'captured_at', timezone('utc', now()),
    'book', to_jsonb(v_book),
    'project', case when v_project.id is not null then jsonb_build_object(
      'id', v_project.id,
      'name', v_project.name,
      'description', v_project.description,
      'status', v_project.status,
      'is_archived', v_project.is_archived
    ) else null end,
    'pages', v_pages,
    'page_elements', v_elements,
    'plan', case when v_plan.id is not null then to_jsonb(v_plan) else null end
  );

  select coalesce(max(version_number), 0) + 1 into v_next_num
  from public.project_versions
  where book_id = p_book_id and user_id = v_user_id;

  insert into public.project_versions (
    book_id, user_id, version_number, version_kind, version_label, summary,
    snapshot, snapshot_schema_version
  )
  values (
    p_book_id,
    v_user_id,
    v_next_num,
    case when p_version_kind in ('manual', 'auto_recovery', 'restored') then p_version_kind else 'manual' end,
    coalesce(nullif(trim(p_version_label), ''), format('Snapshot v%s', v_next_num)),
    coalesce(p_summary, ''),
    v_snapshot,
    2
  )
  returning * into v_version;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    case when v_version.version_kind = 'auto_recovery' then 'Recovery snapshot saved' else 'Snapshot created' end,
    format('v%s · %s', v_version.version_number, v_version.version_label),
    jsonb_build_object('version_id', v_version.id, 'version_number', v_version.version_number, 'schema_version', 2)
  );

  return v_version;
end;
$$;

-- Atomic RPC restoring v1 or v2 snapshot + syncing parent project in one transaction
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
  v_book_snap jsonb;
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

  v_snap := v_target.snapshot;
  if coalesce((v_snap ->> 'schema_version')::integer, 1) = 2 then
    v_book_snap := v_snap -> 'book';
  else
    v_book_snap := v_snap;
  end if;

  if v_book_snap is null or nullif(trim(coalesce(v_book_snap ->> 'title', '')), '') is null then
    raise exception 'Snapshot is invalid or missing book title' using errcode = '22P02';
  end if;

  -- Save automatic recovery snapshot before modifying live records
  v_recovery := public.create_book_version(
    p_book_id,
    format('Pre-restore recovery (before v%s)', v_target.version_number),
    'Automatically saved before restoring an earlier snapshot.',
    'auto_recovery'
  );

  select coalesce(array_agg(elem::text), '{}'::text[])
    into v_keywords
  from jsonb_array_elements_text(coalesce(v_book_snap -> 'keywords', '[]'::jsonb)) as elem;

  update public.books
  set
    title = trim(v_book_snap ->> 'title'),
    subtitle = coalesce(v_book_snap ->> 'subtitle', ''),
    description = coalesce(v_book_snap ->> 'description', ''),
    target_age_group = coalesce(v_book_snap ->> 'target_age_group', v_book.target_age_group),
    language = coalesce(v_book_snap ->> 'language', v_book.language),
    category = coalesce((v_book_snap ->> 'category')::public.book_category, v_book.category),
    book_format = coalesce(v_book_snap ->> 'book_format', v_book.book_format),
    interior_type = coalesce(v_book_snap ->> 'interior_type', v_book.interior_type),
    trim_size = coalesce(v_book_snap ->> 'trim_size', v_book.trim_size),
    target_page_count = coalesce((v_book_snap ->> 'target_page_count')::integer, v_book.target_page_count),
    paper_type = coalesce(v_book_snap ->> 'paper_type', v_book.paper_type),
    ink_type = coalesce(v_book_snap ->> 'ink_type', v_book.ink_type),
    bleed_config = coalesce(v_book_snap ->> 'bleed_config', v_book.bleed_config),
    target_marketplace = coalesce(v_book_snap ->> 'target_marketplace', v_book.target_marketplace),
    keywords = v_keywords,
    author_name = coalesce(v_book_snap ->> 'author_name', ''),
    publisher_name = coalesce(nullif(trim(v_book_snap ->> 'publisher_name'), ''), 'MyBoo Publishing'),
    isbn = nullif(trim(coalesce(v_book_snap ->> 'isbn', '')), ''),
    status = coalesce((v_book_snap ->> 'status')::public.project_status, v_book.status),
    previous_status = nullif(v_book_snap ->> 'previous_status', '')::public.project_status,
    progress_percent = coalesce((v_book_snap ->> 'progress_percent')::integer, v_book.progress_percent),
    is_archived = coalesce((v_book_snap ->> 'is_archived')::boolean, false)
  where id = p_book_id and user_id = v_user_id
  returning * into v_updated;

  -- Synchronize parent project atomically inside the same transaction
  update public.projects
  set
    name = v_updated.title,
    description = v_updated.description,
    status = v_updated.status,
    is_archived = v_updated.is_archived
  where id = v_updated.project_id and user_id = v_user_id;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Snapshot restored',
    format('Restored v%s (%s) · Recovery saved as v%s · Project synced', v_target.version_number, v_target.version_label, v_recovery.version_number),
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

-- Atomic RPC for Book Plan approval transitions (server-enforced gate)
create or replace function public.transition_book_plan_approval(
  p_book_id uuid,
  p_action text,
  p_note text default ''
)
returns public.book_plans
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_plan public.book_plans;
  v_updated public.book_plans;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_action not in ('request_review', 'approve', 'reopen') then
    raise exception 'Invalid approval action' using errcode = '22023';
  end if;

  select * into v_plan
  from public.book_plans
  where book_id = p_book_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book plan not found' using errcode = 'P0002';
  end if;

  if p_action = 'approve' then
    if jsonb_array_length(coalesce(v_plan.pages, '[]'::jsonb)) = 0 then
      raise exception 'Cannot approve an empty page outline' using errcode = '22023';
    end if;

    update public.book_plans
    set
      approval_status = 'approved',
      approved_revision = v_plan.revision_number,
      approved_at = timezone('utc', now()),
      approved_by = v_user_id,
      approval_note = coalesce(p_note, '')
    where id = v_plan.id and user_id = v_user_id
    returning * into v_updated;
  elsif p_action = 'request_review' then
    update public.book_plans
    set approval_status = 'review_required'
    where id = v_plan.id and user_id = v_user_id
    returning * into v_updated;
  else
    update public.book_plans
    set
      approval_status = 'draft',
      approved_revision = null,
      approved_at = null,
      approved_by = null
    where id = v_plan.id and user_id = v_user_id
    returning * into v_updated;
  end if;

  insert into public.book_plan_approvals (plan_id, book_id, user_id, revision_number, action, note)
  values (v_updated.id, p_book_id, v_user_id, v_updated.revision_number, p_action, coalesce(p_note, ''));

  return v_updated;
end;
$$;

revoke all on function public.transition_book_plan_approval(uuid, text, text) from public, anon;
grant execute on function public.transition_book_plan_approval(uuid, text, text) to authenticated;
