import type { BookDraftInput, BookRecord } from '../types/studio.ts';

export function buildSampleWorkbookDraft(): BookDraftInput {
  return {
    title: 'My First Pencil & Writing Skills Workbook',
    subtitle: 'Pre-Writing Lines, Curves, Shapes & Tracing Practice for Toddlers',
    description:
      'A gentle black-and-white starter workbook designed to build pencil grip, hand-eye coordination, directional lines, shapes, and early writing readiness for children aged 3–5.',
    target_age_group: '3-5 years',
    language: 'English',
    category: 'tracing_handwriting',
    book_format: 'paperback',
    interior_type: 'black_and_white',
    trim_size: '8.5x11',
    target_page_count: 90,
    paper_type: 'white',
    ink_type: 'black',
    bleed_config: 'no_bleed',
    target_marketplace: 'Amazon.com',
    keywords: [
      'preschool workbook',
      'pencil control',
      'tracing lines',
      'ages 3-5',
      'handwriting practice',
    ],
    author_name: 'MyBoo Editorial',
    publisher_name: 'MyBoo Publishing',
    isbn: null,
    status: 'planning',
    previous_status: null,
    progress_percent: 15,
    is_archived: false,
    is_sample: true,
  };
}

export function createLocalBookRecord(draft: BookDraftInput): BookRecord {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  return {
    ...draft,
    id,
    project_id: id,
    created_at: now,
    updated_at: now,
  };
}
