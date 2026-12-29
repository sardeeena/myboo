-- =============================================================================
-- MyBoo Book Studio — Migration 0009: Phase 8 PDF Production
-- =============================================================================
-- Safe for existing databases (non-destructive, idempotent).
-- Enforces strict owner-scoped RLS, composite foreign keys, immutable
-- production approval records, and serialized export version allocation.
--
-- DO NOT auto-apply to production without explicit approval.
-- Apply in staging/production via Supabase SQL editor or CLI after review.
-- =============================================================================

-- =============================================================================
-- 1. PRODUCTION CONFIGURATIONS (per-book persisted print production settings)
-- =============================================================================

create table if not exists public.production_configs (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  book_format text not null default 'paperback'
    check (book_format in ('paperback', 'hardcover', 'ebook')),
  trim_size text not null default '8.5x11',
  interior_type text not null default 'black_and_white'
    check (interior_type in ('black_and_white', 'standard_color', 'premium_color')),
  paper_type text not null default 'white'
    check (paper_type in ('white', 'cream')),
  ink_type text not null default 'black'
    check (ink_type in ('black', 'color')),
  bleed_config text not null default 'no_bleed'
    check (bleed_config in ('no_bleed', 'bleed')),
  page_count_override integer
    check (page_count_override is null or (page_count_override >= 24 and page_count_override <= 828)),
  reading_direction text not null default 'ltr'
    check (reading_direction in ('ltr', 'rtl')),
  target_platform text not null default 'amazon_kdp'
    check (target_platform in ('amazon_kdp', 'generic_print_pdf')),
  production_profile text not null default 'kdp_print_ready'
    check (production_profile in ('kdp_print_ready', 'review_proof')),
  cover_finish text not null default 'matte'
    check (cover_finish in ('matte', 'glossy')),
  include_barcode_zone boolean not null default true,
  include_proof_guides_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint production_configs_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_production_configs_user_book
  on public.production_configs (user_id, book_id);

alter table public.production_configs enable row level security;

drop policy if exists "production_configs_select_own" on public.production_configs;
create policy "production_configs_select_own" on public.production_configs
  for select using (auth.uid() = user_id);

drop policy if exists "production_configs_insert_own" on public.production_configs;
create policy "production_configs_insert_own" on public.production_configs
  for insert with check (auth.uid() = user_id);

drop policy if exists "production_configs_update_own" on public.production_configs;
create policy "production_configs_update_own" on public.production_configs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "production_configs_delete_own" on public.production_configs;
create policy "production_configs_delete_own" on public.production_configs
  for delete using (auth.uid() = user_id);

drop trigger if exists production_configs_set_updated_at on public.production_configs;
create trigger production_configs_set_updated_at
  before update on public.production_configs
  for each row execute function public.set_updated_at();

-- =============================================================================
-- 2. IMMUTABLE PRODUCTION APPROVALS (auditable human sign-off records)
-- =============================================================================

create table if not exists public.production_approvals (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  qc_report_id uuid references public.validation_reports (id) on delete set null,
  source_fingerprint text not null
    check (length(trim(source_fingerprint)) >= 8),
  production_config_snapshot jsonb not null default '{}'::jsonb,
  source_refs jsonb not null default '{}'::jsonb,
  ruleset_version text not null,
  approval_note text not null default '',
  approved_by_label text not null default '',
  created_at timestamptz not null default now(),
  constraint production_approvals_book_owner_fk
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_production_approvals_book_created
  on public.production_approvals (book_id, user_id, created_at desc);

create index if not exists idx_production_approvals_fingerprint
  on public.production_approvals (book_id, source_fingerprint);

alter table public.production_approvals enable row level security;

drop policy if exists "production_approvals_select_own" on public.production_approvals;
create policy "production_approvals_select_own" on public.production_approvals
  for select using (auth.uid() = user_id);

drop policy if exists "production_approvals_insert_own" on public.production_approvals;
create policy "production_approvals_insert_own" on public.production_approvals
  for insert with check (auth.uid() = user_id);

-- Intentionally NO update or delete policy: production approval history is immutable.

-- =============================================================================
-- 3. EXTEND EXPORTS TABLE (Phase 8 preflight, fingerprints, approval links)
-- =============================================================================

alter table public.exports
  add column if not exists production_config jsonb,
  add column if not exists source_fingerprint text,
  add column if not exists qc_report_id uuid references public.validation_reports (id) on delete set null,
  add column if not exists approval_id uuid,
  add column if not exists source_refs jsonb not null default '{}'::jsonb,
  add column if not exists preflight_report jsonb not null default '{}'::jsonb,
  add column if not exists is_final boolean not null default false,
  add column if not exists paired_export_id uuid,
  add column if not exists failed_stage text,
  add column if not exists completed_at timestamptz;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'exports_approval_id_fkey'
      and conrelid = 'public.exports'::regclass
  ) then
    alter table public.exports
      add constraint exports_approval_id_fkey
      foreign key (approval_id)
      references public.production_approvals (id)
      on delete set null;
  end if;
end $$;

create index if not exists idx_exports_book_fingerprint
  on public.exports (book_id, source_fingerprint);

create index if not exists idx_exports_book_final_created
  on public.exports (book_id, is_final, created_at desc);

-- =============================================================================
-- 4. ATOMIC RPC: START PRODUCTION EXPORT (serialized version allocation)
-- =============================================================================

create or replace function public.start_production_export(
  p_book_id uuid,
  p_export_type text,
  p_trim_size text,
  p_production_config jsonb default null,
  p_source_fingerprint text default null,
  p_source_refs jsonb default '{}'::jsonb,
  p_qc_report_id uuid default null,
  p_approval_id uuid default null,
  p_is_final boolean default false,
  p_ruleset_version text default null,
  p_created_from_revision integer default null
)
returns public.exports
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_next_version integer;
  v_row public.exports;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_export_type not in ('interior_pdf', 'cover_pdf', 'proof_package') then
    raise exception 'Invalid export type' using errcode = '22023';
  end if;

  -- Lock parent book row to serialize concurrent export version numbering per book.
  perform 1
  from public.books
  where id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(max(version_number), 0) + 1
  into v_next_version
  from public.exports
  where book_id = p_book_id
    and user_id = v_user_id
    and export_type = p_export_type;

  insert into public.exports (
    book_id,
    user_id,
    export_type,
    version_number,
    file_name,
    storage_path,
    trim_size,
    status,
    production_config,
    source_fingerprint,
    source_refs,
    qc_report_id,
    approval_id,
    is_final,
    ruleset_version,
    created_from_revision
  )
  values (
    p_book_id,
    v_user_id,
    p_export_type,
    v_next_version,
    '',
    v_user_id::text || '/' || p_book_id::text || '/exports/' || p_export_type || '-v' || v_next_version::text || '.pdf',
    coalesce(nullif(trim(p_trim_size), ''), '8.5x11'),
    'generating',
    p_production_config,
    p_source_fingerprint,
    coalesce(p_source_refs, '{}'::jsonb),
    p_qc_report_id,
    p_approval_id,
    coalesce(p_is_final, false),
    p_ruleset_version,
    p_created_from_revision
  )
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.start_production_export(
  uuid, text, text, jsonb, text, jsonb, uuid, uuid, boolean, text, integer
) to authenticated;
