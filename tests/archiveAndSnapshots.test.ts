import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseVersionSnapshot } from '../shared/snapshotSchema.ts';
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

describe('Archive Status Preservation & Versioned Snapshots', () => {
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

  it('writes schema v2 snapshot envelopes and isolates copies across versions', () => {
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

    const parsed1 = parseVersionSnapshot(v1.snapshot);
    const parsed2 = parseVersionSnapshot(v2.snapshot);
    assert.equal(parsed1.schemaVersion, 2);
    assert.equal(parsed2.schemaVersion, 2);
    assert.equal(parsed1.bookFields.target_page_count, 90);
    assert.equal(parsed2.bookFields.target_page_count, 100);
  });

  it('maintains backward compatibility with legacy v1 flat snapshots and rejects corrupted payloads', () => {
    const legacy = parseVersionSnapshot({
      title: 'Legacy Workbook',
      trim_size: '6x9',
      target_page_count: 72,
    });
    assert.equal(legacy.schemaVersion, 1);
    assert.equal(legacy.bookFields.title, 'Legacy Workbook');
    assert.equal(legacy.bookFields.target_page_count, 72);

    assert.throws(() => parseVersionSnapshot(null));
    assert.throws(() => parseVersionSnapshot('invalid-string'));
    assert.throws(() => parseVersionSnapshot({ schema_version: 2, book: 'bad' }));
  });
});
