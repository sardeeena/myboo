-- =============================================================================
-- MyBoo Book Studio — Migration 0010: Phase 8 DB Invariants + Phase 9 Publishing Manager
-- =============================================================================
-- Safe for existing databases (non-destructive, idempotent).
-- Do NOT modify migrations 0001-0009.
-- Do NOT auto-apply to production without explicit approval.
-- Apply in staging/production via Supabase SQL editor or CLI after review.
--
-- PART A (Phase 8 Trust-Boundary Hardening):
--   Adds database-level BEFORE triggers enforcing:
--     1. production_approvals rows must reference a non-null, owner-scoped
--        validation_reports row with error_count = 0 and readiness_status <> 'blocked'.
--     2. exports rows with is_final = true must reference a non-null, owner-scoped
--        production_approvals row matching book_id, user_id, source_fingerprint,
--        and qc_report_id.
--
--   Honest trust-boundary note: Under user-scoped JWT + RLS (zero service-role
--   keys), RLS guarantees cross-user isolation. These triggers additionally prevent
--   inconsistent/unapproved writes even from direct PostgREST calls, while full
--   cryptographic non-repudiation against a malicious *self-owning* user would
--   require a privileged server-only signing authority.
--
-- PART B (Phase 9 Publishing Manager):
--   Non-destructively extends public.publishing_metadata and adds:
--     - public.publishing_metadata_versions (immutable metadata/description history)
--     - public.publishing_marketplaces      (multi-marketplace user-managed entries)
--     - public.publishing_status_history    (immutable auditable status transitions)
--     - public.publishing_ai_suggestions    (human-approved AI publishing proposals)
--     - public.record_publishing_status_change(...) atomic FOR UPDATE RPC
-- =============================================================================

-- =============================================================================
-- 1. PART A.3 — PHASE 8 DATABASE INVARIANT TRIGGERS
-- =============================================================================

create or replace function public.enforce_production_approval_invariants()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_report record;
begin
  if new.qc_report_id is null then
    raise exception 'production_approvals requires a non-null qc_report_id'
      using errcode = '23502';
  end if;

  select id, book_id, user_id, error_count, readiness_status
  into v_report
  from public.validation_reports
  where id = new.qc_report_id;

  if not found then
    raise exception 'Referenced QC report % does not exist', new.qc_report_id
      using errcode = '23503';
  end if;

  if v_report.book_id <> new.book_id or v_report.user_id <> new.user_id then
    raise exception 'QC report ownership does not match production approval'
      using errcode = '42501';
  end if;

  if coalesce(v_report.error_count, 0) > 0 or v_report.readiness_status = 'blocked' then
    raise exception 'Cannot approve production from a blocked QC report with errors'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_production_approval_invariants on public.production_approvals;
create trigger trg_enforce_production_approval_invariants
  before insert on public.production_approvals
  for each row execute function public.enforce_production_approval_invariants();

create or replace function public.enforce_final_export_approval_invariants()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_approval record;
begin
  if coalesce(new.is_final, false) = false then
    return new;
  end if;

  if new.approval_id is null then
    raise exception 'Final export requires a non-null approval_id'
      using errcode = '23502';
  end if;

  select id, book_id, user_id, source_fingerprint, qc_report_id
  into v_approval
  from public.production_approvals
  where id = new.approval_id;

  if not found then
    raise exception 'Referenced production approval % does not exist', new.approval_id
      using errcode = '23503';
  end if;

  if v_approval.book_id <> new.book_id or v_approval.user_id <> new.user_id then
    raise exception 'Production approval ownership does not match export'
      using errcode = '42501';
  end if;

  if new.source_fingerprint is null or new.source_fingerprint <> v_approval.source_fingerprint then
    raise exception 'Final export source_fingerprint does not match approved fingerprint'
      using errcode = '22023';
  end if;

  if new.qc_report_id is null or new.qc_report_id <> v_approval.qc_report_id then
    raise exception 'Final export qc_report_id does not match approved QC report'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_final_export_approval_invariants on public.exports;
create trigger trg_enforce_final_export_approval_invariants
  before insert or update on public.exports
  for each row execute function public.enforce_final_export_approval_invariants();

-- =============================================================================
-- 2. EXTEND EXISTING public.publishing_metadata (non-destructive)
-- =============================================================================

alter table public.publishing_metadata
  add column if not exists publishing_profile text not null default 'amazon_kdp_paperback'
    check (publishing_profile in ('amazon_kdp_paperback', 'amazon_kdp_hardcover', 'generic_print')),
  add column if not exists title text not null default '',
  add column if not exists subtitle text not null default '',
  add column if not exists author_name text not null default '',
  add column if not exists contributors jsonb not null default '[]'::jsonb,
  add column if not exists publisher_imprint text not null default '',
  add column if not exists description text not null default '',
  add column if not exists reading_age_min integer
    check (reading_age_min is null or (reading_age_min >= 0 and reading_age_min <= 18)),
  add column if not exists reading_age_max integer
    check (reading_age_max is null or (reading_age_max >= 0 and reading_age_max <= 18)),
  add column if not exists grade_range text not null default '',
  add column if not exists language text not null default 'en',
  add column if not exists edition_number integer not null default 1
    check (edition_number >= 1 and edition_number <= 999),
  add column if not exists series_name text not null default '',
  add column if not exists series_volume text not null default '',
  add column if not exists planned_publication_date date,
  add column if not exists isbn text not null default '',
  add column if not exists isbn_source text not null default 'pending'
    check (isbn_source in ('user_owned', 'platform_assigned', 'pending', 'not_required')),
  add column if not exists isbn_format text not null default ''
    check (isbn_format in ('', 'ISBN-10', 'ISBN-13')),
  add column if not exists isbn_assigned_date date,
  add column if not exists keywords jsonb not null default '[]'::jsonb,
  add column if not exists categories_detail jsonb not null default '[]'::jsonb,
  add column if not exists subjects text[] not null default '{}',
  add column if not exists external_book_url text not null default '',
  add column if not exists external_identifier text not null default '',
  add column if not exists revision_number integer not null default 1;

-- Expand allowed publishing_status values cleanly if constrained
do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'public.publishing_metadata'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ilike '%publishing_status%';

  if v_con is not null then
    execute format('alter table public.publishing_metadata drop constraint %I', v_con);
  end if;

  alter table public.publishing_metadata
    add constraint publishing_metadata_status_check
    check (publishing_status in (
      'draft',
      'preparing',
      'ready_for_upload',
      'uploaded_externally',
      'in_review',
      'published',
      'rejected',
      'unpublished',
      'ready'
    ));
end $$;

-- Ensure composite owner-scoped FK on publishing_metadata
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'publishing_metadata_book_owner_fk'
      and conrelid = 'public.publishing_metadata'::regclass
  ) then
    alter table public.publishing_metadata
      add constraint publishing_metadata_book_owner_fk
      foreign key (book_id, user_id)
      references public.books (id, user_id)
      on delete cascade;
  end if;
end $$;

-- =============================================================================
-- 3. IMMUTABLE METADATA & DESCRIPTION VERSION HISTORY
-- =============================================================================

create table if not exists public.publishing_metadata_versions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  change_summary text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  description_text text not null default '',
  source_kind text not null default 'manual'
    check (source_kind in ('manual', 'restore', 'ai_approved')),
  created_at timestamptz not null default now(),
  constraint publishing_metadata_versions_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint publishing_metadata_versions_book_ver_unique
    unique (book_id, version_number)
);

create index if not exists idx_pub_meta_versions_book_created
  on public.publishing_metadata_versions (book_id, user_id, created_at desc);

alter table public.publishing_metadata_versions enable row level security;

drop policy if exists "pub_meta_versions_select_own" on public.publishing_metadata_versions;
create policy "pub_meta_versions_select_own" on public.publishing_metadata_versions
  for select using (auth.uid() = user_id);

drop policy if exists "pub_meta_versions_insert_own" on public.publishing_metadata_versions;
create policy "pub_meta_versions_insert_own" on public.publishing_metadata_versions
  for insert with check (auth.uid() = user_id);

-- Intentionally NO update or delete policy: metadata history is immutable.

-- =============================================================================
-- 4. MULTI-MARKETPLACE MANAGEMENT (user-provided metadata & pricing notes)
-- =============================================================================

create table if not exists public.publishing_marketplaces (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  marketplace_code text not null,
  marketplace_label text not null default '',
  platform_type text not null default 'amazon_kdp'
    check (platform_type in ('amazon_kdp', 'generic_print')),
  status text not null default 'planned'
    check (status in ('planned', 'preparing', 'submitted_externally', 'live', 'paused', 'rejected')),
  currency text not null default 'USD',
  list_price_note text not null default '',
  distribution_notes text not null default '',
  external_listing_url text not null default '',
  external_asin_or_id text not null default '',
  marketplace_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint publishing_marketplaces_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint publishing_marketplaces_book_code_unique
    unique (book_id, marketplace_code)
);

create index if not exists idx_pub_marketplaces_book
  on public.publishing_marketplaces (book_id, user_id);

alter table public.publishing_marketplaces enable row level security;

drop policy if exists "pub_marketplaces_select_own" on public.publishing_marketplaces;
create policy "pub_marketplaces_select_own" on public.publishing_marketplaces
  for select using (auth.uid() = user_id);

drop policy if exists "pub_marketplaces_insert_own" on public.publishing_marketplaces;
create policy "pub_marketplaces_insert_own" on public.publishing_marketplaces
  for insert with check (auth.uid() = user_id);

drop policy if exists "pub_marketplaces_update_own" on public.publishing_marketplaces;
create policy "pub_marketplaces_update_own" on public.publishing_marketplaces
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "pub_marketplaces_delete_own" on public.publishing_marketplaces;
create policy "pub_marketplaces_delete_own" on public.publishing_marketplaces
  for delete using (auth.uid() = user_id);

drop trigger if exists publishing_marketplaces_set_updated_at on public.publishing_marketplaces;
create trigger publishing_marketplaces_set_updated_at
  before update on public.publishing_marketplaces
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 5. IMMUTABLE PUBLICATION STATUS HISTORY
-- =============================================================================

create table if not exists public.publishing_status_history (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  from_status text not null default 'draft',
  to_status text not null
    check (to_status in (
      'draft',
      'preparing',
      'ready_for_upload',
      'uploaded_externally',
      'in_review',
      'published',
      'rejected',
      'unpublished'
    )),
  note text not null default '',
  isbn_snapshot text not null default '',
  marketplace_code text not null default '',
  edition_number integer not null default 1,
  interior_export_id uuid references public.exports (id) on delete set null,
  cover_export_id uuid references public.exports (id) on delete set null,
  external_book_url text not null default '',
  external_identifier text not null default '',
  created_at timestamptz not null default now(),
  constraint publishing_status_history_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_pub_status_history_book_created
  on public.publishing_status_history (book_id, user_id, created_at desc);

alter table public.publishing_status_history enable row level security;

drop policy if exists "pub_status_history_select_own" on public.publishing_status_history;
create policy "pub_status_history_select_own" on public.publishing_status_history
  for select using (auth.uid() = user_id);

drop policy if exists "pub_status_history_insert_own" on public.publishing_status_history;
create policy "pub_status_history_insert_own" on public.publishing_status_history
  for insert with check (auth.uid() = user_id);

-- Intentionally NO update or delete policy: publication status history is immutable.

-- =============================================================================
-- 6. AI PUBLISHING SUGGESTIONS (strict human approval before applying)
-- =============================================================================

create table if not exists public.publishing_ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  task_type text not null
    check (task_type in (
      'description_improve',
      'keyword_ideas',
      'category_suggestions',
      'metadata_review',
      'consistency_check',
      'age_review',
      'checklist_help'
    )),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  provider text not null default '',
  model text not null default '',
  proposal jsonb not null default '{}'::jsonb,
  review_note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint publishing_ai_suggestions_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_pub_ai_suggestions_book_created
  on public.publishing_ai_suggestions (book_id, user_id, created_at desc);

alter table public.publishing_ai_suggestions enable row level security;

drop policy if exists "pub_ai_suggestions_select_own" on public.publishing_ai_suggestions;
create policy "pub_ai_suggestions_select_own" on public.publishing_ai_suggestions
  for select using (auth.uid() = user_id);

drop policy if exists "pub_ai_suggestions_insert_own" on public.publishing_ai_suggestions;
create policy "pub_ai_suggestions_insert_own" on public.publishing_ai_suggestions
  for insert with check (auth.uid() = user_id);

drop policy if exists "pub_ai_suggestions_update_own" on public.publishing_ai_suggestions;
create policy "pub_ai_suggestions_update_own" on public.publishing_ai_suggestions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 7. ATOMIC RPC: RECORD PUBLISHING STATUS CHANGE
-- =============================================================================

create or replace function public.record_publishing_status_change(
  p_book_id uuid,
  p_to_status text,
  p_note text default '',
  p_isbn_snapshot text default '',
  p_marketplace_code text default '',
  p_edition_number integer default 1,
  p_interior_export_id uuid default null,
  p_cover_export_id uuid default null,
  p_external_book_url text default '',
  p_external_identifier text default ''
)
returns public.publishing_status_history
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_from_status text := 'draft';
  v_row public.publishing_status_history;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_to_status not in (
    'draft', 'preparing', 'ready_for_upload', 'uploaded_externally',
    'in_review', 'published', 'rejected', 'unpublished'
  ) then
    raise exception 'Invalid publishing status: %', p_to_status using errcode = '22023';
  end if;

  -- Serialize status changes per book.
  perform 1
  from public.books
  where id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(publishing_status, 'draft')
  into v_from_status
  from public.publishing_metadata
  where book_id = p_book_id
    and user_id = v_user_id;

  insert into public.publishing_metadata (
    book_id,
    user_id,
    publishing_status,
    published_at,
    external_book_url,
    external_identifier
  )
  values (
    p_book_id,
    v_user_id,
    p_to_status,
    case when p_to_status = 'published' then now() else null end,
    coalesce(p_external_book_url, ''),
    coalesce(p_external_identifier, '')
  )
  on conflict (book_id) do update
  set publishing_status = excluded.publishing_status,
      published_at = case
        when excluded.publishing_status = 'published' then coalesce(public.publishing_metadata.published_at, now())
        else public.publishing_metadata.published_at
      end,
      external_book_url = case
        when excluded.external_book_url <> '' then excluded.external_book_url
        else public.publishing_metadata.external_book_url
      end,
      external_identifier = case
        when excluded.external_identifier <> '' then excluded.external_identifier
        else public.publishing_metadata.external_identifier
      end,
      updated_at = now();

  insert into public.publishing_status_history (
    book_id,
    user_id,
    from_status,
    to_status,
    note,
    isbn_snapshot,
    marketplace_code,
    edition_number,
    interior_export_id,
    cover_export_id,
    external_book_url,
    external_identifier
  )
  values (
    p_book_id,
    v_user_id,
    coalesce(v_from_status, 'draft'),
    p_to_status,
    coalesce(p_note, ''),
    coalesce(p_isbn_snapshot, ''),
    coalesce(p_marketplace_code, ''),
    greatest(coalesce(p_edition_number, 1), 1),
    p_interior_export_id,
    p_cover_export_id,
    coalesce(p_external_book_url, ''),
    coalesce(p_external_identifier, '')
  )
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.record_publishing_status_change(
  uuid, text, text, text, text, integer, uuid, uuid, text, text
) to authenticated;
