-- MyBoo Book Studio — Migration 0007: Phase 7 Cover Studio & PDF Production
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.
--            Does NOT modify migrations 0001–0006.
--
-- Adds:
--   1. `public.book_covers` (one current editable wraparound cover per book, RLS owner-scoped,
--      composite owner FK, optimistic concurrency via `revision_number`).
--   2. Immutable `public.cover_versions` (SELECT/INSERT own only; no UPDATE/DELETE policy).
--   3. Extended `public.exports` columns for vector PDF metadata, checksums, ruleset version,
--      file name, revision link, pre-flight validation report, and error messages.
--   4. Atomic SECURITY INVOKER RPCs with strict `SET search_path = ''`:
--      - save_book_cover (raises SQLSTATE 40001 on revision conflict)
--      - create_cover_version (immutable snapshot of current cover)
--      - restore_cover_version (creates auto_recovery snapshot first, then restores)

-- =============================================================================
-- 1. BOOK COVERS (Wraparound front/spine/back structured layout)
-- =============================================================================

create table if not exists public.book_covers (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'Primary Cover',
  finish text not null default 'matte' check (finish in ('matte', 'glossy')),
  background_spec jsonb not null default '{"front":"#FAF7F1","spine":"#1F1D1A","back":"#FAF7F1"}'::jsonb,
  elements jsonb not null default '[]'::jsonb,
  page_count_override integer check (page_count_override is null or page_count_override between 24 and 828),
  include_barcode_zone boolean not null default true,
  validation_report jsonb not null default '{}'::jsonb,
  revision_number integer not null default 1 check (revision_number >= 1),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (book_id),
  unique (id, book_id, user_id),
  constraint book_covers_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_book_covers_user_id on public.book_covers (user_id);

drop trigger if exists trg_book_covers_updated_at on public.book_covers;
create trigger trg_book_covers_updated_at
  before update on public.book_covers
  for each row execute function public.set_updated_at();

alter table public.book_covers enable row level security;

drop policy if exists "book_covers_all_own" on public.book_covers;
create policy "book_covers_all_own" on public.book_covers
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 2. IMMUTABLE COVER VERSIONS (Non-destructive cover history)
-- =============================================================================

create table if not exists public.cover_versions (
  id uuid primary key default gen_random_uuid(),
  cover_id uuid not null,
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  version_kind text not null default 'manual'
    check (version_kind in ('manual', 'auto_recovery', 'restored')),
  label text not null check (char_length(trim(label)) between 1 and 140),
  summary text not null default '',
  cover_revision integer not null default 1 check (cover_revision >= 1),
  snapshot jsonb not null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (cover_id, version_number),
  constraint cover_versions_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint cover_versions_cover_book_owner_fkey
    foreign key (cover_id, book_id, user_id)
    references public.book_covers (id, book_id, user_id)
    on delete cascade
);

create index if not exists idx_cover_versions_cover_num
  on public.cover_versions (cover_id, version_number desc);

create index if not exists idx_cover_versions_book
  on public.cover_versions (book_id, user_id, created_at desc);

alter table public.cover_versions enable row level security;

drop policy if exists "cover_versions_select_own" on public.cover_versions;
create policy "cover_versions_select_own" on public.cover_versions
  for select using (auth.uid() = user_id);

drop policy if exists "cover_versions_insert_own" on public.cover_versions;
create policy "cover_versions_insert_own" on public.cover_versions
  for insert with check (auth.uid() = user_id);

-- Intentionally NO update or delete policy: cover version history is immutable.

-- =============================================================================
-- 3. EXTEND EXPORTS TABLE (Vector PDF metadata, checksums, validation reports)
-- =============================================================================

alter table public.exports
  add column if not exists file_name text not null default '',
  add column if not exists checksum_sha256 text,
  add column if not exists ruleset_version text,
  add column if not exists validation_report jsonb not null default '{}'::jsonb,
  add column if not exists error_message text,
  add column if not exists created_from_revision integer;

alter table public.exports drop constraint if exists exports_status_check;
alter table public.exports
  add constraint exports_status_check
  check (status in ('queued', 'generating', 'completed', 'failed'));

create index if not exists idx_exports_book_type_ver
  on public.exports (book_id, export_type, version_number desc);

-- =============================================================================
-- 4. ATOMIC RPC: SAVE BOOK COVER (Optimistic Concurrency Control)
-- =============================================================================

create or replace function public.save_book_cover(
  p_book_id uuid,
  p_expected_revision integer,
  p_payload jsonb
)
returns public.book_covers
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.book_covers;
  v_saved public.book_covers;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Verify book ownership
  if not exists (
    select 1 from public.books where id = p_book_id and user_id = v_user_id
  ) then
    raise exception 'Book not found or access denied' using errcode = 'P0002';
  end if;

  select * into v_existing
  from public.book_covers
  where book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    insert into public.book_covers (
      book_id,
      user_id,
      title,
      finish,
      background_spec,
      elements,
      page_count_override,
      include_barcode_zone,
      validation_report,
      revision_number
    )
    values (
      p_book_id,
      v_user_id,
      coalesce(nullif(trim(p_payload ->> 'title'), ''), 'Primary Cover'),
      case when (p_payload ->> 'finish') in ('matte', 'glossy') then p_payload ->> 'finish' else 'matte' end,
      coalesce(p_payload -> 'background_spec', '{"front":"#FAF7F1","spine":"#1F1D1A","back":"#FAF7F1"}'::jsonb),
      coalesce(p_payload -> 'elements', '[]'::jsonb),
      case
        when p_payload ? 'page_count_override' and p_payload ->> 'page_count_override' is not null
          then (p_payload ->> 'page_count_override')::integer
        else null
      end,
      coalesce((p_payload ->> 'include_barcode_zone')::boolean, true),
      coalesce(p_payload -> 'validation_report', '{}'::jsonb),
      1
    )
    returning * into v_saved;
    return v_saved;
  end if;

  if p_expected_revision is not null and v_existing.revision_number <> p_expected_revision then
    raise exception 'Cover revision conflict: expected %, current %', p_expected_revision, v_existing.revision_number
      using errcode = '40001';
  end if;

  update public.book_covers
  set
    title = coalesce(nullif(trim(p_payload ->> 'title'), ''), title),
    finish = case
      when p_payload ? 'finish' and (p_payload ->> 'finish') in ('matte', 'glossy') then p_payload ->> 'finish'
      else finish
    end,
    background_spec = case
      when p_payload ? 'background_spec' then coalesce(p_payload -> 'background_spec', background_spec)
      else background_spec
    end,
    elements = case
      when p_payload ? 'elements' then coalesce(p_payload -> 'elements', elements)
      else elements
    end,
    page_count_override = case
      when p_payload ? 'page_count_override' then
        case when p_payload ->> 'page_count_override' is null then null else (p_payload ->> 'page_count_override')::integer end
      else page_count_override
    end,
    include_barcode_zone = case
      when p_payload ? 'include_barcode_zone' then coalesce((p_payload ->> 'include_barcode_zone')::boolean, include_barcode_zone)
      else include_barcode_zone
    end,
    validation_report = case
      when p_payload ? 'validation_report' then coalesce(p_payload -> 'validation_report', validation_report)
      else validation_report
    end,
    revision_number = v_existing.revision_number + 1
  where id = v_existing.id
    and book_id = p_book_id
    and user_id = v_user_id
  returning * into v_saved;

  return v_saved;
end;
$$;

revoke all on function public.save_book_cover(uuid, integer, jsonb) from public, anon;
grant execute on function public.save_book_cover(uuid, integer, jsonb) to authenticated;

-- =============================================================================
-- 5. ATOMIC RPC: CREATE & RESTORE COVER VERSIONS (Non-destructive)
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
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_cover
  from public.book_covers
  where book_id = p_book_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Cover not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next_ver
  from public.cover_versions
  where cover_id = v_cover.id
    and book_id = p_book_id
    and user_id = v_user_id;

  v_kind := case
    when p_version_kind in ('manual', 'auto_recovery', 'restored') then p_version_kind
    else 'manual'
  end;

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
end;
$$;

revoke all on function public.create_cover_version(uuid, text, text, text) from public, anon;
grant execute on function public.create_cover_version(uuid, text, text, text) to authenticated;

create or replace function public.restore_cover_version(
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
  v_target public.cover_versions;
  v_recovery public.cover_versions;
  v_saved public.book_covers;
  v_restored_ver public.cover_versions;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_target
  from public.cover_versions
  where id = p_version_id
    and book_id = p_book_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Cover version not found or access denied' using errcode = 'P0002';
  end if;

  v_recovery := public.create_cover_version(
    p_book_id,
    format('Auto-recovery before restoring v%s', v_target.version_number),
    'Automatic safety snapshot created before restoring an earlier cover version.',
    'auto_recovery'
  );

  v_saved := public.save_book_cover(
    p_book_id,
    null,
    v_target.snapshot
  );

  v_restored_ver := public.create_cover_version(
    p_book_id,
    format('Restored from v%s', v_target.version_number),
    format('Restored "%s" without destroying prior history.', v_target.label),
    'restored'
  );

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Cover version restored',
    format('Restored cover version v%s (%s)', v_target.version_number, v_target.label),
    jsonb_build_object(
      'restored_from_version_id', v_target.id,
      'recovery_version_id', v_recovery.id,
      'new_version_id', v_restored_ver.id
    )
  );

  return jsonb_build_object(
    'cover', to_jsonb(v_saved),
    'recovery_version', to_jsonb(v_recovery),
    'restored_version', to_jsonb(v_restored_ver)
  );
end;
$$;

revoke all on function public.restore_cover_version(uuid, uuid) from public, anon;
grant execute on function public.restore_cover_version(uuid, uuid) to authenticated;
