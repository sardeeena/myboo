-- MyBoo Book Studio — Migration 0006: Phase 6 Page Designer
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.
--            Does NOT modify migrations 0001, 0002, 0003, 0004, or 0005.
--
-- Adds:
--   1. Optimistic concurrency control (`revision_number`) & geometry/validation metadata on `book_pages`.
--   2. Extended structured element types, visibility, grouping, display names, and illustration FK on `page_elements`.
--   3. Immutable `page_versions` table for non-destructive per-page version history (complete page + elements snapshot).
--   4. Optional `description` column on `templates` for custom reusable layouts.
--   5. Atomic SECURITY INVOKER RPCs with strict `SET search_path = ''`:
--      - save_page_layout (revision-checked optimistic locking; raises SQLSTATE 40001 on conflict)
--      - reorder_book_pages (collision-free two-phase page renumbering)
--      - duplicate_book_page (clones page + all elements atomically)
--      - create_page_version (immutable snapshot of page + elements)
--      - restore_page_version (auto-recovery snapshot first, then non-destructive restore)

-- =============================================================================
-- 1. EXTEND BOOK_PAGES (Optimistic Locking, Dimensions, Cached KDP Validation)
-- =============================================================================

alter table public.book_pages
  add column if not exists revision_number integer not null default 1 check (revision_number >= 1),
  add column if not exists page_width_pt numeric(10,3),
  add column if not exists page_height_pt numeric(10,3),
  add column if not exists bleed_enabled boolean,
  add column if not exists validation_report jsonb not null default '{}'::jsonb;

create index if not exists idx_book_pages_book_status
  on public.book_pages (book_id, approval_status);

-- =============================================================================
-- 2. EXTEND PAGE_ELEMENTS (New Element Types, Visibility, Grouping, Illustration FK)
-- =============================================================================

alter table public.page_elements
  add column if not exists visible boolean not null default true,
  add column if not exists group_id text,
  add column if not exists name text not null default '',
  add column if not exists illustration_id uuid;

alter table public.page_elements drop constraint if exists page_elements_element_type_check;
alter table public.page_elements
  add constraint page_elements_element_type_check
  check (
    element_type in (
      'text', 'heading', 'instruction', 'caption', 'page_number',
      'image', 'background', 'shape', 'number_label',
      'writing_lines', 'tracing_letters', 'worksheet_grid',
      'answer_area', 'matching_activity', 'qa_block', 'vocabulary_list'
    )
  );

-- Same-user, same-book composite FK when linking an illustration element to Illustration Lab
alter table public.page_elements drop constraint if exists page_elements_illustration_book_owner_fkey;
alter table public.page_elements
  add constraint page_elements_illustration_book_owner_fkey
  foreign key (illustration_id, book_id, user_id)
  references public.illustrations (id, book_id, user_id)
  on delete set null (illustration_id);

-- Ensure unique (id, book_id, user_id) exists on illustrations for composite FK safety
do $$ begin
  alter table public.illustrations
    add constraint illustrations_id_book_user_unique unique (id, book_id, user_id);
exception when duplicate_object then null;
end $$;

create index if not exists idx_page_elements_book_page_z
  on public.page_elements (book_id, page_id, z_index);

create index if not exists idx_page_elements_illustration
  on public.page_elements (illustration_id)
  where illustration_id is not null;

-- =============================================================================
-- 3. EXTEND TEMPLATES (Optional description & tags for custom layouts)
-- =============================================================================

alter table public.templates
  add column if not exists description text not null default '',
  add column if not exists page_type text not null default 'custom';

-- =============================================================================
-- 4. IMMUTABLE PAGE_VERSIONS (Non-destructive per-page version history)
-- =============================================================================

create table if not exists public.page_versions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null,
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  version_kind text not null default 'manual'
    check (version_kind in ('manual', 'auto_checkpoint', 'auto_recovery', 'restored')),
  label text not null check (char_length(trim(label)) between 1 and 140),
  summary text not null default '',
  page_revision integer not null default 1 check (page_revision >= 1),
  element_count integer not null default 0 check (element_count >= 0),
  snapshot jsonb not null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (page_id, version_number),
  constraint page_versions_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint page_versions_page_book_owner_fkey
    foreign key (page_id, book_id, user_id)
    references public.book_pages (id, book_id, user_id)
    on delete cascade
);

create index if not exists idx_page_versions_page_created
  on public.page_versions (page_id, version_number desc);

create index if not exists idx_page_versions_book
  on public.page_versions (book_id, user_id, created_at desc);

alter table public.page_versions enable row level security;

drop policy if exists "page_versions_select_own" on public.page_versions;
create policy "page_versions_select_own" on public.page_versions
  for select using (auth.uid() = user_id);

drop policy if exists "page_versions_insert_own" on public.page_versions;
create policy "page_versions_insert_own" on public.page_versions
  for insert with check (auth.uid() = user_id);

-- Intentionally NO update or delete policy: page version history is immutable.

-- =============================================================================
-- 5. ATOMIC RPC: SAVE PAGE LAYOUT (Optimistic Concurrency Control)
-- Raises SQLSTATE '40001' when p_expected_revision does not match DB revision.
-- =============================================================================

create or replace function public.save_page_layout(
  p_book_id uuid,
  p_page_id uuid,
  p_expected_revision integer,
  p_page_patch jsonb default '{}'::jsonb,
  p_elements jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_page public.book_pages;
  v_updated public.book_pages;
  v_elem jsonb;
  v_saved_elements jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_page
  from public.book_pages
  where id = p_page_id
    and book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Page not found or access denied' using errcode = 'P0002';
  end if;

  if p_expected_revision is not null and v_page.revision_number <> p_expected_revision then
    raise exception 'Revision conflict: expected %, current %', p_expected_revision, v_page.revision_number
      using errcode = '40001';
  end if;

  update public.book_pages
  set
    title = coalesce(nullif(trim(p_page_patch ->> 'title'), ''), title),
    section_title = coalesce(p_page_patch ->> 'section_title', section_title),
    page_type = coalesce(nullif(trim(p_page_patch ->> 'page_type'), ''), page_type),
    difficulty_level = coalesce(nullif(trim(p_page_patch ->> 'difficulty_level'), ''), difficulty_level),
    learning_objective = coalesce(p_page_patch ->> 'learning_objective', learning_objective),
    background_spec = case
      when p_page_patch ? 'background_spec' then coalesce(p_page_patch -> 'background_spec', '{}'::jsonb)
      else background_spec
    end,
    approval_status = case
      when p_page_patch ? 'approval_status' and (p_page_patch ->> 'approval_status') in ('draft', 'in_review', 'approved', 'rejected')
        then (p_page_patch ->> 'approval_status')::public.approval_status
      else approval_status
    end,
    notes = coalesce(p_page_patch ->> 'notes', notes),
    page_width_pt = case
      when p_page_patch ? 'page_width_pt' and p_page_patch ->> 'page_width_pt' is not null
        then (p_page_patch ->> 'page_width_pt')::numeric
      else page_width_pt
    end,
    page_height_pt = case
      when p_page_patch ? 'page_height_pt' and p_page_patch ->> 'page_height_pt' is not null
        then (p_page_patch ->> 'page_height_pt')::numeric
      else page_height_pt
    end,
    bleed_enabled = case
      when p_page_patch ? 'bleed_enabled' then (p_page_patch ->> 'bleed_enabled')::boolean
      else bleed_enabled
    end,
    validation_report = case
      when p_page_patch ? 'validation_report' then coalesce(p_page_patch -> 'validation_report', '{}'::jsonb)
      else validation_report
    end,
    revision_number = v_page.revision_number + 1
  where id = v_page.id
    and book_id = p_book_id
    and user_id = v_user_id
  returning * into v_updated;

  -- Replace page elements strictly scoped to this page, book, and user
  delete from public.page_elements
  where page_id = v_page.id
    and book_id = p_book_id
    and user_id = v_user_id;

  if jsonb_typeof(coalesce(p_elements, '[]'::jsonb)) = 'array' then
    for v_elem in select * from jsonb_array_elements(coalesce(p_elements, '[]'::jsonb))
    loop
      insert into public.page_elements (
        id,
        page_id,
        book_id,
        user_id,
        element_type,
        z_index,
        x,
        y,
        width,
        height,
        rotation,
        content,
        style,
        locked,
        visible,
        group_id,
        name,
        illustration_id,
        provenance
      )
      values (
        coalesce(nullif(v_elem ->> 'id', '')::uuid, gen_random_uuid()),
        v_page.id,
        p_book_id,
        v_user_id,
        v_elem ->> 'element_type',
        coalesce((v_elem ->> 'z_index')::integer, 0),
        coalesce((v_elem ->> 'x')::numeric, 0),
        coalesce((v_elem ->> 'y')::numeric, 0),
        greatest(1, coalesce((v_elem ->> 'width')::numeric, 100)),
        greatest(1, coalesce((v_elem ->> 'height')::numeric, 40)),
        coalesce((v_elem ->> 'rotation')::numeric, 0),
        coalesce(v_elem -> 'content', '{}'::jsonb),
        coalesce(v_elem -> 'style', '{}'::jsonb),
        coalesce((v_elem ->> 'locked')::boolean, false),
        coalesce((v_elem ->> 'visible')::boolean, true),
        nullif(trim(coalesce(v_elem ->> 'group_id', '')), ''),
        coalesce(v_elem ->> 'name', ''),
        nullif(trim(coalesce(v_elem ->> 'illustration_id', '')), '')::uuid,
        case
          when (v_elem ->> 'provenance') in ('human_created', 'human_edited', 'ai_assisted', 'ai_generated')
            then (v_elem ->> 'provenance')::public.content_provenance
          else 'human_created'::public.content_provenance
        end
      );
    end loop;
  end if;

  select coalesce(jsonb_agg(to_jsonb(pe) order by pe.z_index asc, pe.created_at asc), '[]'::jsonb)
  into v_saved_elements
  from public.page_elements pe
  where pe.page_id = v_page.id
    and pe.book_id = p_book_id
    and pe.user_id = v_user_id;

  return jsonb_build_object(
    'page', to_jsonb(v_updated),
    'elements', v_saved_elements
  );
end;
$$;

revoke all on function public.save_page_layout(uuid, uuid, integer, jsonb, jsonb) from public, anon;
grant execute on function public.save_page_layout(uuid, uuid, integer, jsonb, jsonb) to authenticated;

-- =============================================================================
-- 6. ATOMIC RPC: REORDER BOOK PAGES (Collision-free two-phase renumbering)
-- =============================================================================

create or replace function public.reorder_book_pages(
  p_book_id uuid,
  p_page_ids uuid[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_owned_count integer;
  v_total_count integer;
  v_id uuid;
  v_idx integer := 0;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select count(*) into v_total_count
  from public.book_pages
  where book_id = p_book_id
    and user_id = v_user_id;

  select count(*) into v_owned_count
  from public.book_pages
  where book_id = p_book_id
    and user_id = v_user_id
    and id = any(p_page_ids);

  if v_owned_count <> array_length(p_page_ids, 1) or v_owned_count <> v_total_count then
    raise exception 'Page reorder list must contain every page owned by this book exactly once'
      using errcode = '22023';
  end if;

  -- Phase 1: shift out of range to satisfy unique (book_id, page_number)
  v_idx := 0;
  foreach v_id in array p_page_ids loop
    v_idx := v_idx + 1;
    update public.book_pages
    set page_number = 100000 + v_idx
    where id = v_id
      and book_id = p_book_id
      and user_id = v_user_id;
  end loop;

  -- Phase 2: apply final sequential page numbers
  v_idx := 0;
  foreach v_id in array p_page_ids loop
    v_idx := v_idx + 1;
    update public.book_pages
    set page_number = v_idx
    where id = v_id
      and book_id = p_book_id
      and user_id = v_user_id;
  end loop;

  select coalesce(jsonb_agg(to_jsonb(bp) order by bp.page_number asc), '[]'::jsonb)
  into v_result
  from public.book_pages bp
  where bp.book_id = p_book_id
    and bp.user_id = v_user_id;

  return jsonb_build_object('pages', v_result);
end;
$$;

revoke all on function public.reorder_book_pages(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_book_pages(uuid, uuid[]) to authenticated;

-- =============================================================================
-- 7. ATOMIC RPC: DUPLICATE BOOK PAGE (Clones page & all structured elements)
-- =============================================================================

create or replace function public.duplicate_book_page(
  p_book_id uuid,
  p_page_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_src public.book_pages;
  v_next_num integer;
  v_new_page public.book_pages;
  v_elements jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_src
  from public.book_pages
  where id = p_page_id
    and book_id = p_book_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Page not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(max(page_number), 0) + 1 into v_next_num
  from public.book_pages
  where book_id = p_book_id
    and user_id = v_user_id;

  insert into public.book_pages (
    book_id,
    user_id,
    template_id,
    page_number,
    section_title,
    title,
    page_type,
    difficulty_level,
    learning_objective,
    background_spec,
    approval_status,
    provenance,
    notes,
    page_width_pt,
    page_height_pt,
    bleed_enabled,
    revision_number
  )
  values (
    p_book_id,
    v_user_id,
    v_src.template_id,
    v_next_num,
    v_src.section_title,
    left(coalesce(nullif(v_src.title, ''), 'Untitled Page') || ' (Copy)', 200),
    v_src.page_type,
    v_src.difficulty_level,
    v_src.learning_objective,
    v_src.background_spec,
    'draft',
    v_src.provenance,
    v_src.notes,
    v_src.page_width_pt,
    v_src.page_height_pt,
    v_src.bleed_enabled,
    1
  )
  returning * into v_new_page;

  insert into public.page_elements (
    page_id,
    book_id,
    user_id,
    element_type,
    z_index,
    x,
    y,
    width,
    height,
    rotation,
    content,
    style,
    locked,
    visible,
    group_id,
    name,
    illustration_id,
    provenance
  )
  select
    v_new_page.id,
    p_book_id,
    v_user_id,
    pe.element_type,
    pe.z_index,
    pe.x,
    pe.y,
    pe.width,
    pe.height,
    pe.rotation,
    pe.content,
    pe.style,
    pe.locked,
    pe.visible,
    pe.group_id,
    pe.name,
    pe.illustration_id,
    pe.provenance
  from public.page_elements pe
  where pe.page_id = v_src.id
    and pe.book_id = p_book_id
    and pe.user_id = v_user_id;

  select coalesce(jsonb_agg(to_jsonb(pe) order by pe.z_index asc, pe.created_at asc), '[]'::jsonb)
  into v_elements
  from public.page_elements pe
  where pe.page_id = v_new_page.id
    and pe.book_id = p_book_id
    and pe.user_id = v_user_id;

  return jsonb_build_object(
    'page', to_jsonb(v_new_page),
    'elements', v_elements
  );
end;
$$;

revoke all on function public.duplicate_book_page(uuid, uuid) from public, anon;
grant execute on function public.duplicate_book_page(uuid, uuid) to authenticated;

-- =============================================================================
-- 8. ATOMIC RPC: CREATE & RESTORE PAGE VERSIONS (Non-destructive)
-- =============================================================================

create or replace function public.create_page_version(
  p_book_id uuid,
  p_page_id uuid,
  p_label text,
  p_summary text default '',
  p_version_kind text default 'manual'
)
returns public.page_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_page public.book_pages;
  v_elements jsonb;
  v_next_ver integer;
  v_kind text;
  v_created public.page_versions;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_page
  from public.book_pages
  where id = p_page_id
    and book_id = p_book_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Page not found or access denied' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(to_jsonb(pe) order by pe.z_index asc, pe.created_at asc), '[]'::jsonb)
  into v_elements
  from public.page_elements pe
  where pe.page_id = v_page.id
    and pe.book_id = p_book_id
    and pe.user_id = v_user_id;

  select coalesce(max(version_number), 0) + 1 into v_next_ver
  from public.page_versions
  where page_id = v_page.id
    and book_id = p_book_id
    and user_id = v_user_id;

  v_kind := case
    when p_version_kind in ('manual', 'auto_checkpoint', 'auto_recovery', 'restored') then p_version_kind
    else 'manual'
  end;

  insert into public.page_versions (
    page_id,
    book_id,
    user_id,
    version_number,
    version_kind,
    label,
    summary,
    page_revision,
    element_count,
    snapshot
  )
  values (
    v_page.id,
    p_book_id,
    v_user_id,
    v_next_ver,
    v_kind,
    left(coalesce(nullif(trim(p_label), ''), format('Version %s', v_next_ver)), 140),
    coalesce(p_summary, ''),
    v_page.revision_number,
    jsonb_array_length(v_elements),
    jsonb_build_object(
      'page', to_jsonb(v_page),
      'elements', v_elements
    )
  )
  returning * into v_created;

  return v_created;
end;
$$;

revoke all on function public.create_page_version(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.create_page_version(uuid, uuid, text, text, text) to authenticated;

create or replace function public.restore_page_version(
  p_book_id uuid,
  p_page_id uuid,
  p_version_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_target public.page_versions;
  v_snap_page jsonb;
  v_snap_elements jsonb;
  v_saved jsonb;
  v_recovery public.page_versions;
  v_restored_ver public.page_versions;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_target
  from public.page_versions
  where id = p_version_id
    and page_id = p_page_id
    and book_id = p_book_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Page version not found or access denied' using errcode = 'P0002';
  end if;

  -- Preserve current state as auto_recovery before restoring
  v_recovery := public.create_page_version(
    p_book_id,
    p_page_id,
    format('Auto-recovery before restoring v%s', v_target.version_number),
    'Automatic safety snapshot created before restoring an earlier page version.',
    'auto_recovery'
  );

  v_snap_page := coalesce(v_target.snapshot -> 'page', '{}'::jsonb);
  v_snap_elements := coalesce(v_target.snapshot -> 'elements', '[]'::jsonb);

  v_saved := public.save_page_layout(
    p_book_id,
    p_page_id,
    null,
    v_snap_page,
    v_snap_elements
  );

  v_restored_ver := public.create_page_version(
    p_book_id,
    p_page_id,
    format('Restored from v%s', v_target.version_number),
    format('Restored "%s" without destroying prior history.', v_target.label),
    'restored'
  );

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Page version restored',
    format('Restored page version v%s (%s)', v_target.version_number, v_target.label),
    jsonb_build_object(
      'page_id', p_page_id,
      'restored_from_version_id', v_target.id,
      'recovery_version_id', v_recovery.id,
      'new_version_id', v_restored_ver.id
    )
  );

  return jsonb_build_object(
    'page', v_saved -> 'page',
    'elements', v_saved -> 'elements',
    'recovery_version', to_jsonb(v_recovery),
    'restored_version', to_jsonb(v_restored_ver)
  );
end;
$$;

revoke all on function public.restore_page_version(uuid, uuid, uuid) from public, anon;
grant execute on function public.restore_page_version(uuid, uuid, uuid) to authenticated;
