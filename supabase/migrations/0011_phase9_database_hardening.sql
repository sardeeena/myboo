-- =============================================================================
-- MyBoo Book Studio — Migration 0011: Phase 9 Database Hardening
-- =============================================================================
-- Sequential correction & hardening migration after 0010_phase9_publishing_manager.sql.
-- Do NOT modify migrations 0001-0009.
-- Do NOT auto-apply to production without explicit approval.
-- Do NOT introduce service-role credentials.
--
-- Addresses:
--   PART A — Legacy publishing_status compatibility:
--     * Inspects existing publishing_metadata.publishing_status values.
--     * Explicitly migrates known legacy 'not_submitted' -> 'draft'.
--     * Fails with a clear diagnostic if ANY unknown/unexpected status exists
--       (never silently overwrites or destroys information).
--     * Changes column DEFAULT from 'not_submitted' to 'draft'.
--     * Applies strict publishing_metadata_status_check AFTER data migration.
--     * Preserves all other publishing_metadata columns.
--
--   PART B — Publication status integrity (unforgeable column/table privileges):
--     * Removes direct INSERT RLS policy & revokes INSERT/UPDATE/DELETE on
--       public.publishing_status_history from PUBLIC, anon, authenticated.
--     * Adds immutable BEFORE UPDATE OR DELETE trigger on publishing_status_history.
--     * Replaces publishing_metadata_all_own (FOR ALL) with explicit per-command
--       owner-scoped policies.
--     * Revokes table-level INSERT/UPDATE on public.publishing_metadata from
--       authenticated and grants column-level INSERT/UPDATE EXCLUDING
--       publishing_status and published_at — direct status writes are rejected
--       by PostgreSQL privileges (no bypassable session GUCs).
--     * Promotes public.record_publishing_status_change(...) to narrowly scoped
--       SECURITY DEFINER with SET search_path = '', strict auth.uid() check,
--       explicit ownership check, fixed schema-qualified references, no dynamic
--       SQL, and restricted EXECUTE privileges (authenticated only).
--
--   PART C — Database-level readiness enforcement on 'ready_for_upload':
--     * Recomputes/validates readiness directly from database rows inside
--       record_publishing_status_change(...) — never trusts client booleans.
--     * Validates publishing profile + format compatibility, required core
--       metadata, persisted production_configs + KDP spec checks, latest clean
--       QC report, matching production approval, timestamp freshness, completed
--       final interior + cover PDFs matching approved fingerprint/qc/approval
--       and ruleset with zero blocking preflight errors.
--     * Validates p_interior_export_id / p_cover_export_id ownership on ALL
--       transitions when non-null.
--
--   PART D — Phase 8 invariant trigger hardening:
--     * Fixes NULL three-valued logic (<> NULL -> NULL) by switching to
--       IS DISTINCT FROM and explicit IS NULL / whitelist checks in both
--       enforce_production_approval_invariants() and
--       enforce_final_export_approval_invariants().
-- =============================================================================

-- =============================================================================
-- 1. PART A — LEGACY publishing_status INSPECTION, MIGRATION & DEFAULT
-- =============================================================================

do $$
declare
  v_con text;
  v_unknown text;
  v_unknown_count integer := 0;
  v_legacy_count integer := 0;
begin
  -- Temporarily drop any existing publishing_status CHECK constraint so we can
  -- inspect and safely migrate legacy rows (e.g. 'not_submitted').
  for v_con in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.publishing_metadata'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%publishing_status%'
  loop
    execute format('alter table public.publishing_metadata drop constraint %I', v_con);
  end loop;

  -- Detect any unknown or unexpected publishing_status values BEFORE mutating anything.
  select
    count(*)::integer,
    string_agg(distinct coalesce(quote_literal(publishing_status), 'NULL'), ', ' order by coalesce(quote_literal(publishing_status), 'NULL'))
  into v_unknown_count, v_unknown
  from public.publishing_metadata
  where publishing_status is null
     or publishing_status not in (
       'not_submitted',
       'draft',
       'preparing',
       'ready_for_upload',
       'uploaded_externally',
       'in_review',
       'published',
       'rejected',
       'unpublished',
       'ready'
     );

  if v_unknown_count > 0 then
    raise exception
      'Migration 0011 aborted: found % publishing_metadata row(s) with unknown publishing_status value(s): %. Resolve or map these values manually before re-running.',
      v_unknown_count,
      v_unknown
      using errcode = '22023';
  end if;

  -- Explicitly migrate known legacy default 'not_submitted' -> 'draft'.
  -- All other columns and timestamps are preserved.
  update public.publishing_metadata
  set publishing_status = 'draft'
  where publishing_status = 'not_submitted';

  get diagnostics v_legacy_count = row_count;
  if v_legacy_count > 0 then
    raise notice 'Migration 0011: migrated % legacy publishing_metadata row(s) from ''not_submitted'' to ''draft''.', v_legacy_count;
  end if;
end $$;

-- Update column default so new inserts without publishing_status default to 'draft'.
alter table public.publishing_metadata
  alter column publishing_status set default 'draft';

-- Ensure NOT NULL remains enforced.
alter table public.publishing_metadata
  alter column publishing_status set not null;

-- Apply the strict status constraint ONLY after legacy rows are normalized.
-- Note: 'ready' is retained only for backwards compatibility with any pre-existing
-- 0010 rows; new transitions via record_publishing_status_change do not accept 'ready'.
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

-- =============================================================================
-- 2. PART D — HARDENED PHASE 8 INVARIANT TRIGGERS (NULL-SAFE)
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

  if new.source_fingerprint is null or length(trim(new.source_fingerprint)) < 8 then
    raise exception 'production_approvals requires a valid source_fingerprint (>= 8 chars)'
      using errcode = '22023';
  end if;

  select id, book_id, user_id, error_count, readiness_status
  into v_report
  from public.validation_reports
  where id = new.qc_report_id;

  if not found then
    raise exception 'Referenced QC report % does not exist or is not accessible', new.qc_report_id
      using errcode = '23503';
  end if;

  if v_report.book_id is distinct from new.book_id
     or v_report.user_id is distinct from new.user_id then
    raise exception 'QC report ownership does not match production approval'
      using errcode = '42501';
  end if;

  if v_report.error_count is null or v_report.error_count > 0 then
    raise exception 'Cannot approve production from a QC report with missing or non-zero error_count'
      using errcode = '22023';
  end if;

  if v_report.readiness_status is null
     or v_report.readiness_status not in ('ready', 'ready_with_warnings') then
    raise exception 'Cannot approve production from a QC report with readiness_status=%',
      coalesce(v_report.readiness_status, 'NULL')
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_production_approval_invariants on public.production_approvals;
create trigger trg_enforce_production_approval_invariants
  before insert or update on public.production_approvals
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
  if new.is_final is not true then
    return new;
  end if;

  if new.approval_id is null then
    raise exception 'Final export requires a non-null approval_id'
      using errcode = '23502';
  end if;

  if new.source_fingerprint is null or length(trim(new.source_fingerprint)) < 8 then
    raise exception 'Final export requires a non-null source_fingerprint (>= 8 chars)'
      using errcode = '23502';
  end if;

  if new.qc_report_id is null then
    raise exception 'Final export requires a non-null qc_report_id'
      using errcode = '23502';
  end if;

  select id, book_id, user_id, source_fingerprint, qc_report_id
  into v_approval
  from public.production_approvals
  where id = new.approval_id;

  if not found then
    raise exception 'Referenced production approval % does not exist or is not accessible', new.approval_id
      using errcode = '23503';
  end if;

  if v_approval.book_id is distinct from new.book_id
     or v_approval.user_id is distinct from new.user_id then
    raise exception 'Production approval ownership does not match export'
      using errcode = '42501';
  end if;

  if v_approval.source_fingerprint is null
     or new.source_fingerprint is distinct from v_approval.source_fingerprint then
    raise exception 'Final export source_fingerprint does not match approved fingerprint'
      using errcode = '22023';
  end if;

  if v_approval.qc_report_id is null
     or new.qc_report_id is distinct from v_approval.qc_report_id then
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
-- 3. PART B — DIRECT-WRITE RESTRICTIONS & APPEND-ONLY HISTORY
-- =============================================================================

-- 3a. publishing_status_history: read-only for authenticated users; writes ONLY
--     via the SECURITY DEFINER record_publishing_status_change RPC.
drop policy if exists "pub_status_history_insert_own" on public.publishing_status_history;
drop policy if exists "pub_status_history_select_own" on public.publishing_status_history;
create policy "pub_status_history_select_own" on public.publishing_status_history
  for select using (auth.uid() = user_id);

revoke insert, update, delete on table public.publishing_status_history from public, anon, authenticated;
grant select on table public.publishing_status_history to authenticated;

create or replace function public.prevent_publishing_status_history_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'publishing_status_history is append-only and cannot be modified or deleted'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_prevent_publishing_status_history_mutation on public.publishing_status_history;
create trigger trg_prevent_publishing_status_history_mutation
  before update or delete on public.publishing_status_history
  for each row execute function public.prevent_publishing_status_history_mutation();

-- 3b. publishing_metadata: replace broad FOR ALL policy with explicit per-command
--     policies and revoke INSERT/UPDATE on status columns (publishing_status,
--     published_at) so direct authenticated writes cannot bypass the workflow RPC.
drop policy if exists "publishing_metadata_all_own" on public.publishing_metadata;
drop policy if exists "publishing_metadata_select_own" on public.publishing_metadata;
drop policy if exists "publishing_metadata_insert_own" on public.publishing_metadata;
drop policy if exists "publishing_metadata_update_own" on public.publishing_metadata;
drop policy if exists "publishing_metadata_delete_own" on public.publishing_metadata;

create policy "publishing_metadata_select_own" on public.publishing_metadata
  for select using (auth.uid() = user_id);

create policy "publishing_metadata_insert_own" on public.publishing_metadata
  for insert with check (auth.uid() = user_id);

create policy "publishing_metadata_update_own" on public.publishing_metadata
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "publishing_metadata_delete_own" on public.publishing_metadata
  for delete using (auth.uid() = user_id);

-- Enforce column-level write restrictions at PostgreSQL privilege level (unforgeable
-- under authenticated JWT sessions — no custom session GUC bypass possible).
revoke insert, update on table public.publishing_metadata from public, anon, authenticated;
grant select, delete on table public.publishing_metadata to authenticated;

grant insert (
  book_id,
  user_id,
  publishing_profile,
  title,
  subtitle,
  author_name,
  contributors,
  publisher_imprint,
  description,
  reading_age_min,
  reading_age_max,
  grade_range,
  language,
  edition_number,
  series_name,
  series_volume,
  planned_publication_date,
  isbn,
  isbn_source,
  isbn_format,
  isbn_assigned_date,
  keywords,
  categories_detail,
  kdp_categories,
  subjects,
  primary_marketplace,
  pricing_notes,
  ai_disclosure_status,
  ai_disclosure_notes,
  external_book_url,
  external_identifier,
  checklist,
  revision_number
) on table public.publishing_metadata to authenticated;

grant update (
  publishing_profile,
  title,
  subtitle,
  author_name,
  contributors,
  publisher_imprint,
  description,
  reading_age_min,
  reading_age_max,
  grade_range,
  language,
  edition_number,
  series_name,
  series_volume,
  planned_publication_date,
  isbn,
  isbn_source,
  isbn_format,
  isbn_assigned_date,
  keywords,
  categories_detail,
  kdp_categories,
  subjects,
  primary_marketplace,
  pricing_notes,
  ai_disclosure_status,
  ai_disclosure_notes,
  external_book_url,
  external_identifier,
  checklist,
  revision_number,
  updated_at
) on table public.publishing_metadata to authenticated;

-- =============================================================================
-- 4. PART B & C — HARDENED SECURITY DEFINER RPC WITH DB-LEVEL READINESS GATE
-- =============================================================================
-- Security properties:
--   - SECURITY DEFINER solely to write publishing_metadata.publishing_status,
--     publishing_metadata.published_at, and append to publishing_status_history.
--   - SET search_path = '' with fixed schema-qualified references.
--   - Strict auth.uid() verification + explicit public.books ownership check
--     with FOR UPDATE row lock (serializes concurrent transitions per book).
--   - Zero dynamic SQL / zero EXECUTE strings.
--   - EXECUTE revoked from PUBLIC and anon; granted ONLY to authenticated.
--   - Recomputes readiness from authoritative database tables on 'ready_for_upload'
--     (never trusts client-provided booleans or status flags).
--
-- Honest limitation (documented in ARCHITECTURE.md):
--   - The canonical SHA-256 source_fingerprint over normalized JSON of pages,
--     elements, cover, and illustrations is computed in Node.js. Inside SQL,
--     this RPC verifies exact fingerprint & qc_report_id & approval_id equality
--     across production_approvals and both exports, ruleset_version consistency,
--     and timestamp freshness against the latest source row updated_at.
--   - Binary PDF parsing is performed during export generation; SQL checks the
--     persisted preflight_report JSON structure (status, pdfOpensCleanly, errors=[]).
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
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_book public.books;
  v_meta public.publishing_metadata;
  v_has_meta boolean := false;
  v_cfg public.production_configs;
  v_qc public.validation_reports;
  v_approval public.production_approvals;
  v_interior public.exports;
  v_cover public.exports;
  v_from_status text := 'draft';
  v_effective_format text;
  v_effective_pages integer;
  v_latest_source_change timestamptz;
  v_effective_title text;
  v_effective_author text;
  v_effective_language text;
  v_int_errors integer;
  v_cov_errors integer;
  v_chosen_interior_id uuid := null;
  v_chosen_cover_id uuid := null;
  v_row public.publishing_status_history;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_to_status is null or p_to_status not in (
    'draft',
    'preparing',
    'ready_for_upload',
    'uploaded_externally',
    'in_review',
    'published',
    'rejected',
    'unpublished'
  ) then
    raise exception 'Invalid publishing status: %', coalesce(p_to_status, 'NULL')
      using errcode = '22023';
  end if;

  -- Lock parent book row strictly scoped to caller to serialize concurrent transitions
  -- and enforce cross-user ownership isolation.
  select *
  into v_book
  from public.books
  where id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  -- Validate explicitly supplied export references belong to same (book_id, user_id)
  if p_interior_export_id is not null then
    select *
    into v_interior
    from public.exports
    where id = p_interior_export_id
      and book_id = p_book_id
      and user_id = v_user_id
      and export_type = 'interior_pdf';

    if not found then
      raise exception 'Referenced interior export not found or belongs to another book/user'
        using errcode = '42501';
    end if;
    v_chosen_interior_id := v_interior.id;
  end if;

  if p_cover_export_id is not null then
    select *
    into v_cover
    from public.exports
    where id = p_cover_export_id
      and book_id = p_book_id
      and user_id = v_user_id
      and export_type = 'cover_pdf';

    if not found then
      raise exception 'Referenced cover export not found or belongs to another book/user'
        using errcode = '42501';
    end if;
    v_chosen_cover_id := v_cover.id;
  end if;

  select *
  into v_meta
  from public.publishing_metadata
  where book_id = p_book_id
    and user_id = v_user_id;

  if found then
    v_has_meta := true;
    v_from_status := coalesce(v_meta.publishing_status, 'draft');
  end if;

  -- ===========================================================================
  -- AUTHORITATIVE DATABASE-LEVEL READINESS GATE FOR 'ready_for_upload'
  -- ===========================================================================
  if p_to_status = 'ready_for_upload' then
    if not v_has_meta then
      raise exception 'Readiness blocked: publishing_metadata record does not exist for this book'
        using errcode = '22023';
    end if;

    -- 1. Core listing metadata completeness
    v_effective_title := coalesce(nullif(trim(v_meta.title), ''), nullif(trim(v_book.title), ''));
    v_effective_author := coalesce(nullif(trim(v_meta.author_name), ''), nullif(trim(v_book.author_name), ''));
    v_effective_language := coalesce(nullif(trim(v_meta.language), ''), nullif(trim(v_book.language), ''));

    if v_effective_title is null or v_effective_author is null or v_effective_language is null then
      raise exception 'Readiness blocked: title, author_name, and language are required'
        using errcode = '22023';
    end if;

    -- 2. Persisted production configuration & basic KDP spec validity
    select *
    into v_cfg
    from public.production_configs
    where book_id = p_book_id
      and user_id = v_user_id;

    if not found then
      raise exception 'Readiness blocked: persisted production_configs record is required'
        using errcode = '22023';
    end if;

    if v_cfg.trim_size is null or length(trim(v_cfg.trim_size)) = 0 then
      raise exception 'Readiness blocked: production_configs.trim_size is empty'
        using errcode = '22023';
    end if;

    v_effective_format := v_cfg.book_format;
    v_effective_pages := coalesce(v_cfg.page_count_override, v_book.target_page_count, 0);

    -- Publishing profile vs production format compatibility
    if v_meta.publishing_profile = 'amazon_kdp_paperback' and v_effective_format <> 'paperback' then
      raise exception 'Readiness blocked: publishing_profile amazon_kdp_paperback conflicts with book_format=%', v_effective_format
        using errcode = '22023';
    end if;
    if v_meta.publishing_profile = 'amazon_kdp_hardcover' and v_effective_format <> 'hardcover' then
      raise exception 'Readiness blocked: publishing_profile amazon_kdp_hardcover conflicts with book_format=%', v_effective_format
        using errcode = '22023';
    end if;

    -- KDP print compatibility checks
    if v_cfg.paper_type = 'cream' and v_cfg.interior_type <> 'black_and_white' then
      raise exception 'Readiness blocked: color interior is incompatible with cream paper'
        using errcode = '22023';
    end if;
    if v_effective_format = 'hardcover' and v_cfg.interior_type = 'standard_color' then
      raise exception 'Readiness blocked: standard_color interior is incompatible with hardcover format'
        using errcode = '22023';
    end if;
    if v_effective_format = 'paperback' and (v_effective_pages < 24 or v_effective_pages > 828) then
      raise exception 'Readiness blocked: paperback page count (%) is outside valid KDP range (24-828)', v_effective_pages
        using errcode = '22023';
    end if;
    if v_effective_format = 'hardcover' and (v_effective_pages < 75 or v_effective_pages > 550) then
      raise exception 'Readiness blocked: hardcover page count (%) is outside valid KDP range (75-550)', v_effective_pages
        using errcode = '22023';
    end if;

    -- Compute latest source change timestamp across authoritative tables
    select greatest(
      v_book.updated_at,
      v_cfg.updated_at,
      (select max(bp.updated_at) from public.book_pages bp where bp.book_id = p_book_id and bp.user_id = v_user_id),
      (select max(pe.updated_at) from public.page_elements pe where pe.book_id = p_book_id and pe.user_id = v_user_id),
      (select max(bc.updated_at) from public.book_covers bc where bc.book_id = p_book_id and bc.user_id = v_user_id),
      (select max(il.updated_at) from public.illustrations il where il.book_id = p_book_id and il.user_id = v_user_id)
    )
    into v_latest_source_change;

    -- 3. Latest clean QC report (non-null, zero errors, not blocked, fresh)
    select *
    into v_qc
    from public.validation_reports
    where book_id = p_book_id
      and user_id = v_user_id
    order by created_at desc, run_number desc, id desc
    limit 1;

    if not found then
      raise exception 'Readiness blocked: no QC validation report exists for this book'
        using errcode = '22023';
    end if;

    if v_qc.error_count is null or v_qc.error_count > 0
       or v_qc.readiness_status is null
       or v_qc.readiness_status not in ('ready', 'ready_with_warnings') then
      raise exception 'Readiness blocked: latest QC report is blocked or contains errors'
        using errcode = '22023';
    end if;

    if v_latest_source_change is not null
       and v_qc.created_at + interval '2 seconds' < v_latest_source_change then
      raise exception 'Readiness blocked: latest QC report is stale relative to newer book/layout/cover changes'
        using errcode = '22023';
    end if;

    -- 4. Matching latest production approval (links latest clean QC report & fingerprint)
    select *
    into v_approval
    from public.production_approvals
    where book_id = p_book_id
      and user_id = v_user_id
    order by created_at desc, id desc
    limit 1;

    if not found then
      raise exception 'Readiness blocked: no production approval record exists for this book'
        using errcode = '22023';
    end if;

    if v_approval.qc_report_id is distinct from v_qc.id then
      raise exception 'Readiness blocked: latest production approval does not match the latest clean QC report'
        using errcode = '22023';
    end if;

    if v_approval.source_fingerprint is null or length(trim(v_approval.source_fingerprint)) < 8 then
      raise exception 'Readiness blocked: production approval has invalid source_fingerprint'
        using errcode = '22023';
    end if;

    if v_latest_source_change is not null
       and v_approval.created_at + interval '2 seconds' < v_latest_source_change then
      raise exception 'Readiness blocked: production approval is stale relative to newer book/layout/cover changes'
        using errcode = '22023';
    end if;

    -- 5. Completed, current, non-outdated, preflight-clean final Interior PDF
    if p_interior_export_id is null then
      select *
      into v_interior
      from public.exports
      where book_id = p_book_id
        and user_id = v_user_id
        and export_type = 'interior_pdf'
        and status = 'completed'
        and is_final = true
        and approval_id = v_approval.id
        and qc_report_id = v_qc.id
        and source_fingerprint = v_approval.source_fingerprint
      order by created_at desc, version_number desc, id desc
      limit 1;

      if not found then
        raise exception 'Readiness blocked: no completed final interior PDF matches the current approved fingerprint'
          using errcode = '22023';
      end if;
    end if;

    if v_interior.status is distinct from 'completed'
       or v_interior.is_final is not true
       or v_interior.approval_id is distinct from v_approval.id
       or v_interior.qc_report_id is distinct from v_qc.id
       or v_interior.source_fingerprint is distinct from v_approval.source_fingerprint
       or coalesce(v_interior.file_size_bytes, 0) <= 0
       or length(trim(coalesce(v_interior.storage_path, ''))) = 0 then
      raise exception 'Readiness blocked: interior PDF export is incomplete, outdated, or does not match current approval'
        using errcode = '22023';
    end if;

    if v_interior.ruleset_version is not null
       and v_approval.ruleset_version is not null
       and v_interior.ruleset_version is distinct from v_approval.ruleset_version then
      raise exception 'Readiness blocked: interior PDF ruleset_version does not match approved ruleset'
        using errcode = '22023';
    end if;

    if v_latest_source_change is not null
       and v_interior.created_at + interval '2 seconds' < v_latest_source_change then
      raise exception 'Readiness blocked: interior PDF export is outdated relative to newer book/layout/cover changes'
        using errcode = '22023';
    end if;

    v_int_errors := case
      when jsonb_typeof(v_interior.preflight_report->'errors') = 'array'
        then jsonb_array_length(v_interior.preflight_report->'errors')
      else 0
    end;

    if coalesce(v_interior.preflight_report->>'status', '') not in ('passed', 'passed_with_warnings')
       or coalesce(v_interior.preflight_report->'pdfOpensCleanly', 'false'::jsonb) is distinct from 'true'::jsonb
       or v_int_errors > 0 then
      raise exception 'Readiness blocked: interior PDF preflight validation failed or contains blocking errors'
        using errcode = '22023';
    end if;
    v_chosen_interior_id := v_interior.id;

    -- 6. Completed, current, non-outdated, preflight-clean final Cover PDF
    if p_cover_export_id is null then
      select *
      into v_cover
      from public.exports
      where book_id = p_book_id
        and user_id = v_user_id
        and export_type = 'cover_pdf'
        and status = 'completed'
        and is_final = true
        and approval_id = v_approval.id
        and qc_report_id = v_qc.id
        and source_fingerprint = v_approval.source_fingerprint
      order by created_at desc, version_number desc, id desc
      limit 1;

      if not found then
        raise exception 'Readiness blocked: no completed final cover PDF matches the current approved fingerprint'
          using errcode = '22023';
      end if;
    end if;

    if v_cover.status is distinct from 'completed'
       or v_cover.is_final is not true
       or v_cover.approval_id is distinct from v_approval.id
       or v_cover.qc_report_id is distinct from v_qc.id
       or v_cover.source_fingerprint is distinct from v_approval.source_fingerprint
       or coalesce(v_cover.file_size_bytes, 0) <= 0
       or length(trim(coalesce(v_cover.storage_path, ''))) = 0 then
      raise exception 'Readiness blocked: cover PDF export is incomplete, outdated, or does not match current approval'
        using errcode = '22023';
    end if;

    if v_cover.ruleset_version is not null
       and v_approval.ruleset_version is not null
       and v_cover.ruleset_version is distinct from v_approval.ruleset_version then
      raise exception 'Readiness blocked: cover PDF ruleset_version does not match approved ruleset'
        using errcode = '22023';
    end if;

    if v_latest_source_change is not null
       and v_cover.created_at + interval '2 seconds' < v_latest_source_change then
      raise exception 'Readiness blocked: cover PDF export is outdated relative to newer book/layout/cover changes'
        using errcode = '22023';
    end if;

    v_cov_errors := case
      when jsonb_typeof(v_cover.preflight_report->'errors') = 'array'
        then jsonb_array_length(v_cover.preflight_report->'errors')
      else 0
    end;

    if coalesce(v_cover.preflight_report->>'status', '') not in ('passed', 'passed_with_warnings')
       or coalesce(v_cover.preflight_report->'pdfOpensCleanly', 'false'::jsonb) is distinct from 'true'::jsonb
       or v_cov_errors > 0 then
      raise exception 'Readiness blocked: cover PDF preflight validation failed or contains blocking errors'
        using errcode = '22023';
    end if;
    v_chosen_cover_id := v_cover.id;
  end if;

  -- Atomic status update + single history append (under parent book FOR UPDATE lock)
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
        when excluded.publishing_status = 'published'
          then coalesce(public.publishing_metadata.published_at, now())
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
    v_chosen_interior_id,
    v_chosen_cover_id,
    coalesce(p_external_book_url, ''),
    coalesce(p_external_identifier, '')
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.record_publishing_status_change(
  uuid, text, text, text, text, integer, uuid, uuid, text, text
) from public, anon;

grant execute on function public.record_publishing_status_change(
  uuid, text, text, text, text, integer, uuid, uuid, text, text
) to authenticated;
