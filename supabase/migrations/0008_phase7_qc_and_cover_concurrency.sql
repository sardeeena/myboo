-- MyBoo Book Studio — Migration 0008: Phase 7 Quality Control & Cover Concurrency Fix
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.
--            Does NOT modify migrations 0001–0007.
--
-- Adds:
--   1. Concurrency-safe replacement for `public.create_cover_version(...)`:
--      Acquires a row-level lock (`FOR UPDATE`) on `public.book_covers` before computing
--      `coalesce(max(version_number), 0) + 1`, preventing duplicate `version_number`
--      collisions under parallel version-creation requests. Includes bounded retry on
--      SQLSTATE 23505 (`unique_violation`).
--   2. Non-destructive extension of immutable `public.validation_reports` (preserving
--      SELECT/INSERT-only RLS — NO UPDATE or DELETE policies are added).
--   3. `public.qc_profiles` (configurable validation profiles per book, owner-scoped RLS).
--   4. `public.qc_finding_states` (review / dismiss with reason / resolve workflow state,
--      keyed by deterministic finding fingerprint, owner-scoped RLS).
--   5. `public.qc_suggestions` (AI-assisted improvement proposals requiring explicit human
--      approval before applying, owner-scoped RLS).
--   6. Atomic SECURITY INVOKER RPC `public.record_validation_report(uuid, jsonb)` that locks
--      `public.books` `FOR UPDATE` to assign strictly sequential immutable `run_number` values.

-- =============================================================================
-- 1. CONCURRENCY-SAFE COVER VERSION CREATION (replaces 0007 definition)
-- =============================================================================

create or replace function public.create_cover_version(
  p_book_id uuid,
  p_label text,
  p_summary text default '',
  p_version_kind text default 'manual'
)
returns public.cover_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_cover public.book_covers;
  v_next_ver integer;
  v_kind text;
  v_created public.cover_versions;
  v_attempt integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Acquire row-level lock on the parent cover row so concurrent calls serialize cleanly
  -- before computing max(version_number) + 1.
  select * into v_cover
  from public.book_covers
  where book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Cover not found or access denied' using errcode = 'P0002';
  end if;

  v_kind := case
    when p_version_kind in ('manual', 'auto_recovery', 'restored') then p_version_kind
    else 'manual'
  end;

  loop
    v_attempt := v_attempt + 1;

    select coalesce(max(version_number), 0) + 1 into v_next_ver
    from public.cover_versions
    where cover_id = v_cover.id
      and book_id = p_book_id
      and user_id = v_user_id;

    begin
      insert into public.cover_versions (
        cover_id,
        book_id,
        user_id,
        version_number,
        version_kind,
        label,
        summary,
        cover_revision,
        snapshot
      )
      values (
        v_cover.id,
        p_book_id,
        v_user_id,
        v_next_ver,
        v_kind,
        left(coalesce(nullif(trim(p_label), ''), format('Cover v%s', v_next_ver)), 140),
        coalesce(p_summary, ''),
        v_cover.revision_number,
        to_jsonb(v_cover)
      )
      returning * into v_created;

      return v_created;
    exception
      when unique_violation then
        if v_attempt >= 3 then
          raise exception 'Concurrent cover version collision persisted after % attempts', v_attempt
            using errcode = '40001';
        end if;
    end;
  end loop;
end;
$$;

revoke all on function public.create_cover_version(uuid, text, text, text) from public, anon;
grant execute on function public.create_cover_version(uuid, text, text, text) to authenticated;

-- =============================================================================
-- 2. EXTEND IMMUTABLE VALIDATION REPORTS (Keep SELECT/INSERT-only RLS intact)
-- =============================================================================

-- Step 1: Add run_number as nullable integer with NO default so existing historical
-- reports for the same book do not collide on value 1 before backfilling.
alter table public.validation_reports
  add column if not exists run_number integer;

alter table public.validation_reports
  add column if not exists profile_id text not null default 'kdp_print_strict',
  add column if not exists profile_config jsonb not null default '{}'::jsonb,
  add column if not exists readiness_status text not null default 'ready_with_warnings'
    check (readiness_status in ('ready', 'ready_with_warnings', 'blocked')),
  add column if not exists blocking_reasons jsonb not null default '[]'::jsonb,
  add column if not exists info_count integer not null default 0 check (info_count >= 0),
  add column if not exists summary text not null default '',
  add column if not exists ruleset_version text not null default 'kdp-print-rules-2026-12-28',
  add column if not exists source_snapshot_meta jsonb not null default '{}'::jsonb;

-- Step 2: Deterministically backfill run_number independently per book ordered by
-- (created_at, id) as a stable tie-breaker, preserving all historical report rows.
-- Offset by each book's existing max(run_number) so re-running is safe/idempotent.
with existing_max as (
  select book_id, coalesce(max(run_number), 0) as max_run
  from public.validation_reports
  group by book_id
),
numbered as (
  select
    vr.id,
    coalesce(em.max_run, 0) + row_number() over (
      partition by vr.book_id
      order by vr.created_at, vr.id
    ) as assigned_run_number
  from public.validation_reports vr
  left join existing_max em on em.book_id = vr.book_id
  where vr.run_number is null
)
update public.validation_reports vr
set run_number = n.assigned_run_number
from numbered n
where vr.id = n.id;

-- Step 3: Apply default and NOT NULL only after backfilling is complete.
alter table public.validation_reports
  alter column run_number set default 1;

alter table public.validation_reports
  alter column run_number set not null;

-- Ensure positive run_number constraint exists idempotently.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'validation_reports_run_number_check'
      and conrelid = 'public.validation_reports'::regclass
  ) then
    alter table public.validation_reports
      add constraint validation_reports_run_number_check check (run_number >= 1);
  end if;
end;
$$;

-- Step 4: Create lookup and unique indexes only after backfill and constraints complete.
create index if not exists idx_validation_reports_book_run
  on public.validation_reports (book_id, run_number desc);

create unique index if not exists uidx_validation_reports_book_run
  on public.validation_reports (book_id, run_number);

-- Enforce composite ownership consistency on future inserts while keeping existing RLS immutable.
-- No UPDATE or DELETE policies exist on public.validation_reports.
drop policy if exists "validation_reports_insert_own" on public.validation_reports;
create policy "validation_reports_insert_own" on public.validation_reports
  for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.books b
      where b.id = book_id and b.user_id = auth.uid()
    )
  );

-- =============================================================================
-- 3. QC PROFILES (Per-book configurable validation profile)
-- =============================================================================

create table if not exists public.qc_profiles (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  profile_id text not null default 'kdp_print_strict',
  profile_name text not null default 'KDP Print Strict',
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (book_id),
  constraint qc_profiles_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_qc_profiles_user_id on public.qc_profiles (user_id);

drop trigger if exists trg_qc_profiles_updated_at on public.qc_profiles;
create trigger trg_qc_profiles_updated_at
  before update on public.qc_profiles
  for each row execute function public.set_updated_at();

alter table public.qc_profiles enable row level security;

drop policy if exists "qc_profiles_all_own" on public.qc_profiles;
create policy "qc_profiles_all_own" on public.qc_profiles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 4. QC FINDING STATES (Review / Dismiss with reason / Resolve lifecycle)
-- =============================================================================

create table if not exists public.qc_finding_states (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  fingerprint text not null check (char_length(trim(fingerprint)) between 3 and 240),
  status text not null default 'open'
    check (status in ('open', 'reviewed', 'dismissed', 'resolved')),
  dismiss_reason text not null default '',
  resolution_note text not null default '',
  finding_title text not null default '',
  module text,
  severity text check (severity is null or severity in ('error', 'warning', 'info')),
  reviewed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (book_id, fingerprint),
  constraint qc_finding_states_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_qc_finding_states_book_id on public.qc_finding_states (book_id);
create index if not exists idx_qc_finding_states_user_id on public.qc_finding_states (user_id);

drop trigger if exists trg_qc_finding_states_updated_at on public.qc_finding_states;
create trigger trg_qc_finding_states_updated_at
  before update on public.qc_finding_states
  for each row execute function public.set_updated_at();

alter table public.qc_finding_states enable row level security;

drop policy if exists "qc_finding_states_all_own" on public.qc_finding_states;
create policy "qc_finding_states_all_own" on public.qc_finding_states
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 5. QC AI SUGGESTIONS (Human-approval workflow; never auto-applied)
-- =============================================================================

create table if not exists public.qc_suggestions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  finding_fingerprint text not null check (char_length(trim(finding_fingerprint)) between 3 and 240),
  finding_title text not null default '',
  module text not null,
  severity text not null check (severity in ('error', 'warning', 'info')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'applied')),
  proposal jsonb not null default '{}'::jsonb,
  provider text not null default 'gemini',
  model text not null default '',
  decision_note text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  reviewed_at timestamptz,
  applied_at timestamptz,
  constraint qc_suggestions_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_qc_suggestions_book_id on public.qc_suggestions (book_id, created_at desc);
create index if not exists idx_qc_suggestions_user_id on public.qc_suggestions (user_id);
create index if not exists idx_qc_suggestions_fingerprint on public.qc_suggestions (book_id, finding_fingerprint);

alter table public.qc_suggestions enable row level security;

drop policy if exists "qc_suggestions_all_own" on public.qc_suggestions;
create policy "qc_suggestions_all_own" on public.qc_suggestions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 6. ATOMIC RPC: RECORD IMMUTABLE VALIDATION REPORT (Concurrency-safe run_number)
-- =============================================================================

create or replace function public.record_validation_report(
  p_book_id uuid,
  p_report jsonb
)
returns public.validation_reports
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_book_id uuid;
  v_next_run integer;
  v_inserted public.validation_reports;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Lock parent book row to serialize concurrent QC runs and guarantee sequential run_number.
  select id into v_book_id
  from public.books
  where id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(max(run_number), 0) + 1 into v_next_run
  from public.validation_reports
  where book_id = p_book_id
    and user_id = v_user_id;

  insert into public.validation_reports (
    book_id,
    user_id,
    run_number,
    spec_version,
    ruleset_version,
    profile_id,
    profile_config,
    readiness_status,
    blocking_reasons,
    passed_count,
    warning_count,
    error_count,
    info_count,
    summary,
    findings,
    source_snapshot_meta
  )
  values (
    p_book_id,
    v_user_id,
    v_next_run,
    coalesce(nullif(trim(p_report->>'ruleset_version'), ''), 'kdp-print-rules-2026-12-28'),
    coalesce(nullif(trim(p_report->>'ruleset_version'), ''), 'kdp-print-rules-2026-12-28'),
    coalesce(nullif(trim(p_report->>'profile_id'), ''), 'kdp_print_strict'),
    coalesce(p_report->'profile_config', '{}'::jsonb),
    case
      when p_report->>'readiness_status' in ('ready', 'ready_with_warnings', 'blocked')
        then p_report->>'readiness_status'
      else 'ready_with_warnings'
    end,
    coalesce(p_report->'blocking_reasons', '[]'::jsonb),
    greatest(0, coalesce((p_report->>'passed_count')::integer, 0)),
    greatest(0, coalesce((p_report->>'warning_count')::integer, 0)),
    greatest(0, coalesce((p_report->>'error_count')::integer, 0)),
    greatest(0, coalesce((p_report->>'info_count')::integer, 0)),
    coalesce(p_report->>'summary', ''),
    coalesce(p_report->'findings', '[]'::jsonb),
    coalesce(p_report->'source_snapshot_meta', '{}'::jsonb)
  )
  returning * into v_inserted;

  return v_inserted;
end;
$$;

revoke all on function public.record_validation_report(uuid, jsonb) from public, anon;
grant execute on function public.record_validation_report(uuid, jsonb) to authenticated;
