-- MyBoo Book Studio — Optional Sample Seed Reference
-- Replace :USER_ID with an authenticated auth.users UUID before running manually.
-- This file is NOT executed automatically so real user accounts stay clean.

/*
insert into public.projects (id, user_id, name, description, status)
values (
  '00000000-0000-4000-8000-000000000101',
  ':USER_ID',
  'Early Writing Skills Series',
  'Introductory pencil control and handwriting workbooks for ages 3–5.',
  'planning'
);

insert into public.books (
  project_id, user_id, title, subtitle, description,
  target_age_group, language, category, book_format,
  interior_type, trim_size, target_page_count, paper_type, ink_type,
  bleed_config, target_marketplace, keywords, author_name, publisher_name,
  status, progress_percent, is_sample
) values (
  '00000000-0000-4000-8000-000000000101',
  ':USER_ID',
  'My First Pencil & Writing Skills Workbook',
  'Pre-Writing Lines, Curves, Shapes & Tracing Practice for Toddlers',
  'A gentle, structured black-and-white workbook introducing pencil grip, directional strokes, tracing paths, and early letter readiness for ages 3–5.',
  '3-5 years',
  'English',
  'tracing_handwriting',
  'paperback',
  'black_and_white',
  '8.5x11',
  90,
  'white',
  'black',
  'no_bleed',
  'Amazon.com',
  array['preschool workbook', 'pencil control', 'tracing lines', 'ages 3-5', 'handwriting practice'],
  'MyBoo Editorial',
  'MyBoo Publishing',
  'planning',
  15,
  true
);
*/
