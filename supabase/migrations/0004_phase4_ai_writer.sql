-- MyBoo Book Studio — Migration 0004: Phase 4 AI Writer
-- Target: Dedicated MyBoo Supabase PostgreSQL Project
-- IMPORTANT: Review and apply manually in staging first. Never auto-apply to production.
--            Does NOT modify migrations 0001, 0002, or 0003.

-- =============================================================================
-- 1. LINK BOOK PAGES BACK TO BOOK PLANNER PAGE IDS (for Writer -> Page Designer)
-- =============================================================================

alter table public.book_pages
  add column if not exists plan_page_id text;

create unique index if not exists idx_book_pages_book_plan_page
  on public.book_pages (book_id, plan_page_id)
  where plan_page_id is not null;

-- =============================================================================
-- 2. EXTEND IMMUTABLE AI GENERATIONS LEDGER
-- =============================================================================

alter table public.ai_generations
  add column if not exists action_type text not null default 'generate',
  add column if not exists plan_page_id text,
  add column if not exists section_id text,
  add column if not exists plan_revision integer,
  add column if not exists estimated_input_tokens integer,
  add column if not exists estimated_output_tokens integer,
  add column if not exists duration_ms integer,
  add column if not exists safety_status text not null default 'pending'
    check (safety_status in ('pending', 'pass', 'warning', 'error')),
  add column if not exists error_code text,
  add column if not exists error_message text;

-- Ensure ai_generations stays append-only (no update/delete policies)
drop policy if exists "ai_generations_update_own" on public.ai_generations;
drop policy if exists "ai_generations_delete_own" on public.ai_generations;

create index if not exists idx_ai_generations_user_day
  on public.ai_generations (user_id, created_at desc);

create index if not exists idx_ai_generations_book_day
  on public.ai_generations (book_id, created_at desc);

-- =============================================================================
-- 3. BOOK CONTINUITY BIBLE (Characters, Locations, Vocabulary, Concepts)
-- =============================================================================

create table if not exists public.book_continuity (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  characters jsonb not null default '[]'::jsonb,
  locations jsonb not null default '[]'::jsonb,
  vocabulary jsonb not null default '[]'::jsonb,
  terminology jsonb not null default '[]'::jsonb,
  narrative_events jsonb not null default '[]'::jsonb,
  learning_concepts jsonb not null default '[]'::jsonb,
  style_notes text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint book_continuity_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade
);

drop trigger if exists trg_book_continuity_updated_at on public.book_continuity;
create trigger trg_book_continuity_updated_at
  before update on public.book_continuity
  for each row execute function public.set_updated_at();

alter table public.book_continuity enable row level security;
drop policy if exists "book_continuity_all_own" on public.book_continuity;
create policy "book_continuity_all_own" on public.book_continuity
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- =============================================================================
-- 4. WRITER DRAFTS (Versioned, Non-Destructive Content History per Planned Page)
-- =============================================================================

create table if not exists public.writer_drafts (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_page_id text not null,
  section_id text,
  book_page_id uuid,
  version_number integer not null check (version_number >= 1),
  parent_draft_id uuid references public.writer_drafts (id) on delete set null,
  generation_id uuid references public.ai_generations (id) on delete set null,
  plan_revision integer,
  action_type text not null default 'manual'
    check (
      action_type in (
        'manual', 'generate', 'regenerate', 'expand', 'shorten',
        'simplify', 'engage', 'change_tone', 'improve_instructions',
        'add_examples', 'alternative', 'restore'
      )
    ),
  status text not null default 'draft'
    check (status in ('draft', 'in_review', 'accepted', 'rejected', 'superseded')),
  is_current_accepted boolean not null default false,
  provenance public.content_provenance not null default 'ai_generated',
  tone text not null default 'warm_encouraging',
  instructions_used text not null default '',
  structured_content jsonb not null default '{}'::jsonb,
  plain_text_summary text not null default '',
  word_count integer not null default 0 check (word_count >= 0),
  char_count integer not null default 0 check (char_count >= 0),
  reading_metrics jsonb not null default '{}'::jsonb,
  validation_report jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  unique (book_id, plan_page_id, version_number),
  constraint writer_drafts_book_owner_fkey
    foreign key (book_id, user_id)
    references public.books (id, user_id)
    on delete cascade,
  constraint writer_drafts_book_page_owner_fkey
    foreign key (book_page_id, book_id, user_id)
    references public.book_pages (id, book_id, user_id)
    on delete set null (book_page_id)
);

create index if not exists idx_writer_drafts_book_page
  on public.writer_drafts (book_id, plan_page_id, version_number desc);

create index if not exists idx_writer_drafts_user_book
  on public.writer_drafts (user_id, book_id);

-- Enforce at most one currently accepted draft per (book_id, plan_page_id)
create unique index if not exists idx_writer_drafts_single_accepted
  on public.writer_drafts (book_id, plan_page_id)
  where is_current_accepted = true;

alter table public.writer_drafts enable row level security;

drop policy if exists "writer_drafts_select_own" on public.writer_drafts;
create policy "writer_drafts_select_own" on public.writer_drafts
  for select using (auth.uid() = user_id);

drop policy if exists "writer_drafts_insert_own" on public.writer_drafts;
create policy "writer_drafts_insert_own" on public.writer_drafts
  for insert with check (auth.uid() = user_id);

drop policy if exists "writer_drafts_update_own" on public.writer_drafts;
create policy "writer_drafts_update_own" on public.writer_drafts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- No delete policy on writer_drafts to preserve immutable writing history

-- =============================================================================
-- 5. ATOMIC RPC: ACCEPT WRITER DRAFT -> SYNC BOOK_PAGES & PAGE_ELEMENTS
-- Deterministic structured blocks compatible with Page Designer & PDF Production.
-- =============================================================================

create or replace function public.accept_writer_draft_to_page(
  p_book_id uuid,
  p_draft_id uuid,
  p_page_number integer,
  p_section_title text,
  p_page_title text,
  p_page_type text,
  p_difficulty_level text,
  p_learning_objective text,
  p_elements jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_draft public.writer_drafts;
  v_accepted public.writer_drafts;
  v_page public.book_pages;
  v_elem jsonb;
  v_idx integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_draft
  from public.writer_drafts
  where id = p_draft_id
    and book_id = p_book_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Writer draft not found or access denied' using errcode = 'P0002';
  end if;

  if coalesce((v_draft.validation_report ->> 'errorCount')::integer, 0) > 0 then
    raise exception 'Draft contains unresolved safety or quality errors and cannot be accepted' using errcode = '22023';
  end if;

  -- Upsert deterministic book_pages record linked to plan_page_id
  insert into public.book_pages (
    book_id,
    user_id,
    plan_page_id,
    page_number,
    section_title,
    title,
    page_type,
    difficulty_level,
    learning_objective,
    approval_status,
    provenance,
    notes
  )
  values (
    p_book_id,
    v_user_id,
    v_draft.plan_page_id,
    greatest(1, coalesce(p_page_number, 1)),
    coalesce(p_section_title, ''),
    coalesce(nullif(trim(p_page_title), ''), 'Untitled Page'),
    coalesce(nullif(trim(p_page_type), ''), 'activity'),
    coalesce(nullif(trim(p_difficulty_level), ''), 'beginner'),
    coalesce(p_learning_objective, ''),
    'approved',
    v_draft.provenance,
    format('Accepted from AI Writer draft v%s', v_draft.version_number)
  )
  on conflict (book_id, plan_page_id) where plan_page_id is not null
  do update set
    page_number = excluded.page_number,
    section_title = excluded.section_title,
    title = excluded.title,
    page_type = excluded.page_type,
    difficulty_level = excluded.difficulty_level,
    learning_objective = excluded.learning_objective,
    approval_status = 'approved',
    provenance = excluded.provenance,
    notes = excluded.notes
  returning * into v_page;

  -- Replace only unlocked AI-Writer-managed elements for this page (preserve manual locked elements)
  delete from public.page_elements
  where page_id = v_page.id
    and book_id = p_book_id
    and user_id = v_user_id
    and locked = false
    and coalesce(content ->> 'source', '') = 'ai_writer';

  for v_elem in select * from jsonb_array_elements(coalesce(p_elements, '[]'::jsonb))
  loop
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
      coalesce(v_elem ->> 'element_type', 'text'),
      coalesce((v_elem ->> 'z_index')::integer, v_idx),
      coalesce((v_elem ->> 'x')::numeric, 0),
      coalesce((v_elem ->> 'y')::numeric, 0),
      coalesce((v_elem ->> 'width')::numeric, 100),
      coalesce((v_elem ->> 'height')::numeric, 40),
      0,
      coalesce(v_elem -> 'content', '{}'::jsonb) || jsonb_build_object('source', 'ai_writer', 'draft_id', v_draft.id),
      coalesce(v_elem -> 'style', '{}'::jsonb),
      false,
      v_draft.provenance
    );
    v_idx := v_idx + 1;
  end loop;

  -- Supersede previous accepted draft for this planned page
  update public.writer_drafts
  set
    status = case when status = 'accepted' then 'superseded' else status end,
    is_current_accepted = false
  where book_id = p_book_id
    and plan_page_id = v_draft.plan_page_id
    and user_id = v_user_id
    and id <> v_draft.id
    and is_current_accepted = true;

  update public.writer_drafts
  set
    status = 'accepted',
    is_current_accepted = true,
    book_page_id = v_page.id
  where id = v_draft.id
    and user_id = v_user_id
  returning * into v_accepted;

  insert into public.project_activities (book_id, user_id, action, summary, metadata)
  values (
    p_book_id,
    v_user_id,
    'Writer draft accepted',
    format('Page %s · v%s synced to Page Designer (%s elements)', v_page.page_number, v_accepted.version_number, v_idx),
    jsonb_build_object(
      'draft_id', v_accepted.id,
      'book_page_id', v_page.id,
      'plan_page_id', v_accepted.plan_page_id,
      'provenance', v_accepted.provenance,
      'element_count', v_idx
    )
  );

  return jsonb_build_object(
    'draft', to_jsonb(v_accepted),
    'book_page', to_jsonb(v_page),
    'element_count', v_idx
  );
end;
$$;

revoke all on function public.accept_writer_draft_to_page(uuid, uuid, integer, text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.accept_writer_draft_to_page(uuid, uuid, integer, text, text, text, text, text, jsonb) to authenticated;
