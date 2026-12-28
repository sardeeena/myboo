-- MyBoo Book Studio — Migration 0005: Phase 5 Illustration Lab
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.
--            Does NOT modify migrations 0001, 0002, 0003, or 0004.

-- =============================================================================
-- 1. ILLUSTRATION COLLECTIONS (Book-scoped organization)
-- =============================================================================

create table if not exists public.illustration_collections (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, book_id, user_id),
  constraint illustration_collections_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_illustration_collections_book
  on public.illustration_collections (book_id, user_id);

drop trigger if exists trg_illustration_collections_updated_at on public.illustration_collections;
create trigger trg_illustration_collections_updated_at
  before update on public.illustration_collections
  for each row execute function public.set_updated_at();

alter table public.illustration_collections enable row level security;
drop policy if exists "illustration_collections_all_own" on public.illustration_collections;
create policy "illustration_collections_all_own" on public.illustration_collections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 2. ILLUSTRATION STYLE PROFILES (Reusable book-level styles)
-- Changing a style never silently alters already-approved illustrations because
-- each illustration stores its own immutable style_snapshot JSON copy.
-- =============================================================================

create table if not exists public.illustration_styles (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  preset_key text not null default 'custom',
  color_palette text not null default '',
  line_weight text not null default 'medium',
  texture text not null default '',
  shading text not null default '',
  background_treatment text not null default '',
  complexity text not null default 'balanced'
    check (complexity in ('simple', 'balanced', 'detailed')),
  intended_age_group text not null default '',
  consistency_instructions text not null default '',
  is_default boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, book_id, user_id),
  constraint illustration_styles_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

create index if not exists idx_illustration_styles_book
  on public.illustration_styles (book_id, user_id);

drop trigger if exists trg_illustration_styles_updated_at on public.illustration_styles;
create trigger trg_illustration_styles_updated_at
  before update on public.illustration_styles
  for each row execute function public.set_updated_at();

alter table public.illustration_styles enable row level security;
drop policy if exists "illustration_styles_all_own" on public.illustration_styles;
create policy "illustration_styles_all_own" on public.illustration_styles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 3. CHARACTER VISUAL REFERENCES (Versioned, integrated with Continuity Bible)
-- =============================================================================

create table if not exists public.character_visual_references (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  character_id uuid,
  character_key text not null check (char_length(trim(character_key)) between 1 and 120),
  version_number integer not null default 1 check (version_number >= 1),
  parent_ref_id uuid references public.character_visual_references (id) on delete set null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null default '',
  physical_appearance text not null default '',
  clothing text not null default '',
  colors text not null default '',
  accessories text not null default '',
  personality text not null default '',
  visual_prompt text not null default '',
  reference_storage_path text,
  reference_illustration_id uuid,
  approval_status text not null default 'draft'
    check (approval_status in ('draft', 'in_review', 'approved', 'rejected', 'superseded')),
  is_current_approved boolean not null default false,
  provenance public.content_provenance not null default 'human_created',
  created_at timestamptz not null default timezone('utc', now()),
  unique (id, book_id, user_id),
  unique (book_id, character_key, version_number),
  constraint char_visual_refs_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint char_visual_refs_character_book_owner_fkey
    foreign key (character_id, book_id, user_id)
    references public.characters (id, book_id, user_id)
    on delete set null (character_id)
);

create unique index if not exists idx_char_visual_refs_single_approved
  on public.character_visual_references (book_id, character_key)
  where is_current_approved = true;

create index if not exists idx_char_visual_refs_book_char
  on public.character_visual_references (book_id, character_key, version_number desc);

alter table public.character_visual_references enable row level security;

drop policy if exists "char_visual_refs_select_own" on public.character_visual_references;
create policy "char_visual_refs_select_own" on public.character_visual_references
  for select using (auth.uid() = user_id);

drop policy if exists "char_visual_refs_insert_own" on public.character_visual_references;
create policy "char_visual_refs_insert_own" on public.character_visual_references
  for insert with check (auth.uid() = user_id);

drop policy if exists "char_visual_refs_update_own" on public.character_visual_references;
create policy "char_visual_refs_update_own" on public.character_visual_references
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- No delete policy on character_visual_references to preserve immutable reference history

-- =============================================================================
-- 4. EXTEND ILLUSTRATIONS TABLE (Non-destructive version history, QC, Placement)
-- =============================================================================

alter table public.illustrations
  add column if not exists plan_page_id text,
  add column if not exists collection_id uuid,
  add column if not exists style_id uuid,
  add column if not exists style_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists character_ref_id uuid,
  add column if not exists character_key text,
  add column if not exists asset_kind text not null default 'page_illustration',
  add column if not exists placement_mode text not null default 'half_page',
  add column if not exists aspect_ratio text not null default '1:1',
  add column if not exists image_size text not null default '1K',
  add column if not exists resolution_dpi integer,
  add column if not exists version_group_id uuid not null default gen_random_uuid(),
  add column if not exists version_number integer not null default 1,
  add column if not exists parent_illustration_id uuid references public.illustrations (id) on delete set null,
  add column if not exists action_type text not null default 'upload',
  add column if not exists prompt_spec jsonb not null default '{}'::jsonb,
  add column if not exists negative_prompt text not null default '',
  add column if not exists is_current_approved boolean not null default false,
  add column if not exists validation_report jsonb not null default '{}'::jsonb,
  add column if not exists sha256_hash text,
  add column if not exists generation_id uuid references public.ai_generations (id) on delete set null,
  add column if not exists error_message text,
  add column if not exists tags text[] not null default '{}';

do $$ begin
  alter table public.illustrations
    add constraint illustrations_asset_kind_check
    check (asset_kind in ('page_illustration', 'character_reference', 'scene', 'background', 'decorative'));
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.illustrations
    add constraint illustrations_placement_mode_check
    check (placement_mode in ('full_page', 'half_page', 'decorative', 'background', 'character_spot'));
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.illustrations
    add constraint illustrations_action_type_check
    check (
      action_type in (
        'upload', 'generate', 'regenerate', 'alternative', 'change_style',
        'change_background', 'change_composition', 'change_pose',
        'adjust_colors', 'simplify_details', 'restore'
      )
    );
exception when duplicate_object then null;
end $$;

alter table public.illustrations drop constraint if exists illustrations_collection_book_owner_fkey;
alter table public.illustrations
  add constraint illustrations_collection_book_owner_fkey
  foreign key (collection_id, book_id, user_id)
  references public.illustration_collections (id, book_id, user_id)
  on delete set null (collection_id);

alter table public.illustrations drop constraint if exists illustrations_style_book_owner_fkey;
alter table public.illustrations
  add constraint illustrations_style_book_owner_fkey
  foreign key (style_id, book_id, user_id)
  references public.illustration_styles (id, book_id, user_id)
  on delete set null (style_id);

alter table public.illustrations drop constraint if exists illustrations_char_ref_book_owner_fkey;
alter table public.illustrations
  add constraint illustrations_char_ref_book_owner_fkey
  foreign key (character_ref_id, book_id, user_id)
  references public.character_visual_references (id, book_id, user_id)
  on delete set null (character_ref_id);

create index if not exists idx_illustrations_book_plan_page
  on public.illustrations (book_id, plan_page_id, created_at desc);

create index if not exists idx_illustrations_version_group
  on public.illustrations (book_id, version_group_id, version_number desc);

create index if not exists idx_illustrations_sha256
  on public.illustrations (book_id, sha256_hash)
  where sha256_hash is not null;

-- Prevent silent deletion of approved illustrations via RLS safeguards
drop policy if exists "illustrations_all_own" on public.illustrations;
drop policy if exists "illustrations_select_own" on public.illustrations;
drop policy if exists "illustrations_insert_own" on public.illustrations;
drop policy if exists "illustrations_update_own" on public.illustrations;
drop policy if exists "illustrations_delete_own_drafts" on public.illustrations;

create policy "illustrations_select_own" on public.illustrations
  for select using (auth.uid() = user_id);

create policy "illustrations_insert_own" on public.illustrations
  for insert with check (auth.uid() = user_id);

create policy "illustrations_update_own" on public.illustrations
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "illustrations_delete_own_drafts" on public.illustrations
  for delete using (auth.uid() = user_id and approval_status <> 'approved' and is_current_approved = false);

-- =============================================================================
-- 5. ATOMIC RPC: APPROVE CHARACTER VISUAL REFERENCE (Version-safe)
-- =============================================================================

create or replace function public.approve_character_reference(
  p_book_id uuid,
  p_ref_id uuid
)
returns public.character_visual_references
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_ref public.character_visual_references;
  v_updated public.character_visual_references;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_ref
  from public.character_visual_references
  where id = p_ref_id
    and book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Character reference not found or access denied' using errcode = 'P0002';
  end if;

  update public.character_visual_references
  set
    approval_status = case when approval_status = 'approved' then 'superseded' else approval_status end,
    is_current_approved = false
  where book_id = p_book_id
    and character_key = v_ref.character_key
    and user_id = v_user_id
    and id <> v_ref.id
    and is_current_approved = true;

  update public.character_visual_references
  set
    approval_status = 'approved',
    is_current_approved = true
  where id = v_ref.id
    and user_id = v_user_id
  returning * into v_updated;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Character reference approved',
    format('Approved %s visual reference v%s', v_updated.name, v_updated.version_number),
    jsonb_build_object(
      'character_key', v_updated.character_key,
      'ref_id', v_updated.id,
      'version_number', v_updated.version_number
    )
  );

  return v_updated;
end;
$$;

revoke all on function public.approve_character_reference(uuid, uuid) from public, anon;
grant execute on function public.approve_character_reference(uuid, uuid) to authenticated;

-- =============================================================================
-- 6. ATOMIC RPC: ACCEPT ILLUSTRATION -> ATTACH TO BOOK_PAGES / PAGE_ELEMENTS
-- Never touches text layers! Strictly inserts/updates an unlocked image element.
-- =============================================================================

create or replace function public.accept_illustration_to_page(
  p_book_id uuid,
  p_illustration_id uuid,
  p_plan_page_id text default null,
  p_page_number integer default 1,
  p_page_title text default 'Untitled Page',
  p_placement_mode text default 'half_page',
  p_element jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_ill public.illustrations;
  v_page public.book_pages;
  v_updated public.illustrations;
  v_target_plan_page text;
  v_element_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_ill
  from public.illustrations
  where id = p_illustration_id
    and book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Illustration not found or access denied' using errcode = 'P0002';
  end if;

  if coalesce((v_ill.validation_report ->> 'errorCount')::integer, 0) > 0 then
    raise exception 'Illustration contains unresolved technical QC errors and cannot be approved' using errcode = '22023';
  end if;

  v_target_plan_page := coalesce(nullif(trim(p_plan_page_id), ''), v_ill.plan_page_id);

  -- Mark previous approved version in the same version group as non-current (history preserved)
  update public.illustrations
  set is_current_approved = false
  where book_id = p_book_id
    and user_id = v_user_id
    and version_group_id = v_ill.version_group_id
    and id <> v_ill.id
    and is_current_approved = true;

  if v_target_plan_page is not null then
    insert into public.book_pages (
      book_id,
      user_id,
      plan_page_id,
      page_number,
      title,
      approval_status,
      provenance,
      notes
    )
    values (
      p_book_id,
      v_user_id,
      v_target_plan_page,
      greatest(1, coalesce(p_page_number, 1)),
      coalesce(nullif(trim(p_page_title), ''), 'Untitled Page'),
      'draft',
      v_ill.provenance,
      format('Illustration attached: %s', v_ill.title)
    )
    on conflict (book_id, plan_page_id) where plan_page_id is not null
    do nothing;

    select * into v_page
    from public.book_pages
    where book_id = p_book_id
      and user_id = v_user_id
      and plan_page_id = v_target_plan_page;

    -- Replace only unlocked image element owned by the same version_group_id (never touches text!)
    if p_element is not null and v_page.id is not null then
      delete from public.page_elements
      where page_id = v_page.id
        and book_id = p_book_id
        and user_id = v_user_id
        and element_type = 'image'
        and locked = false
        and coalesce(content ->> 'version_group_id', '') = v_ill.version_group_id::text;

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
        provenance
      )
      values (
        v_page.id,
        p_book_id,
        v_user_id,
        'image',
        coalesce((p_element ->> 'z_index')::integer, 0),
        coalesce((p_element ->> 'x')::numeric, 0),
        coalesce((p_element ->> 'y')::numeric, 0),
        coalesce((p_element ->> 'width')::numeric, 200),
        coalesce((p_element ->> 'height')::numeric, 200),
        0,
        coalesce(p_element -> 'content', '{}'::jsonb) || jsonb_build_object(
          'source', 'illustration_lab',
          'illustration_id', v_ill.id,
          'version_group_id', v_ill.version_group_id,
          'storage_path', v_ill.storage_path,
          'mime_type', v_ill.mime_type
        ),
        coalesce(p_element -> 'style', '{}'::jsonb),
        false,
        v_ill.provenance
      )
      returning id into v_element_id;
    end if;
  end if;

  update public.illustrations
  set
    approval_status = 'approved',
    is_current_approved = true,
    placement_mode = coalesce(nullif(trim(p_placement_mode), ''), placement_mode),
    page_id = coalesce(v_page.id, page_id),
    plan_page_id = coalesce(v_target_plan_page, plan_page_id)
  where id = v_ill.id
    and user_id = v_user_id
  returning * into v_updated;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Illustration approved',
    format('Approved "%s" v%s (%s)', v_updated.title, v_updated.version_number, v_updated.placement_mode),
    jsonb_build_object(
      'illustration_id', v_updated.id,
      'page_id', v_updated.page_id,
      'plan_page_id', v_updated.plan_page_id,
      'element_id', v_element_id
    )
  );

  return jsonb_build_object(
    'illustration', to_jsonb(v_updated),
    'page_id', v_updated.page_id,
    'element_id', v_element_id
  );
end;
$$;

revoke all on function public.accept_illustration_to_page(uuid, uuid, text, integer, text, text, jsonb) from public, anon;
grant execute on function public.accept_illustration_to_page(uuid, uuid, text, integer, text, text, jsonb) to authenticated;
