import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBookSnapshot,
  computeArchivePatch,
  computeRestoreFromArchivePatch,
} from '../src/lib/bookRepository.ts';
import type { BookRecord } from '../src/types/studio.ts';

const sampleBook: BookRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'My First Pencil & Writing Skills Workbook',
  subtitle: 'Pre-Writing Practice',
  description: 'A starter workbook.',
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
  keywords: ['tracing', 'preschool'],
  author_name: 'MyBoo Editorial',
  publisher_name: 'MyBoo Publishing',
  isbn: null,
  status: 'designing',
  previous_status: null,
  progress_percent: 70,
  is_archived: false,
  is_sample: true,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('Archive Status Preservation & Snapshots', () => {
  it('preserves previous workflow status when archiving and restores it cleanly', () => {
    const archivePatch = computeArchivePatch(sampleBook);
    assert.equal(archivePatch.status, 'archived');
    assert.equal(archivePatch.previous_status, 'designing');
    assert.equal(archivePatch.is_archived, true);

    const archivedBook: BookRecord = { ...sampleBook, ...archivePatch };
    const restorePatch = computeRestoreFromArchivePatch(archivedBook);
    assert.equal(restorePatch.status, 'designing');
    assert.equal(restorePatch.previous_status, null);
    assert.equal(restorePatch.is_archived, false);
  });

  it('increments version numbers deterministically and isolates snapshot copies', () => {
    const v1 = buildBookSnapshot(sampleBook, [], 'Initial spec', 'Locked 90 pages', 'manual');
    assert.equal(v1.version_number, 1);
    assert.equal(v1.version_kind, 'manual');

    const v2 = buildBookSnapshot(
      { ...sampleBook, target_page_count: 100 },
      [v1],
      'Expanded to 100 pages',
      '',
      'auto_recovery',
    );
    assert.equal(v2.version_number, 2);
    assert.equal(v2.version_kind, 'auto_recovery');
    assert.equal(v1.snapshot.target_page_count, 90);
    assert.equal(v2.snapshot.target_page_count, 100);
  });
});
