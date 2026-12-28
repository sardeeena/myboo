import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bookCreateSchema,
  bookUpdateSchema,
  createVersionSchema,
  researchRecordCreateSchema,
} from '../shared/bookSchemas.ts';

describe('Unified Book & Research Validation', () => {
  it('validates and normalizes a complete book payload', () => {
    const result = bookCreateSchema.safeParse({
      title: '  My First Pencil Workbook  ',
      interior_type: 'standard_color',
      paper_type: 'white',
      ink_type: 'black',
      keywords: ['Tracing', 'tracing', '  Preschool  '],
      isbn: '978-0-123456-78-9',
    });
    assert.equal(result.success, true);
    if (result.success) {
      assert.equal(result.data.title, 'My First Pencil Workbook');
      assert.equal(result.data.ink_type, 'color');
      assert.deepEqual(result.data.keywords, ['Tracing', 'Preschool']);
    }
  });

  it('rejects color interior on cream paper and hardcover standard color', () => {
    const creamColor = bookCreateSchema.safeParse({
      title: 'Color Test',
      book_format: 'paperback',
      interior_type: 'premium_color',
      paper_type: 'cream',
    });
    assert.equal(creamColor.success, false);

    const hcStd = bookCreateSchema.safeParse({
      title: 'Hardcover Std Color',
      book_format: 'hardcover',
      interior_type: 'standard_color',
      paper_type: 'white',
    });
    assert.equal(hcStd.success, false);
  });

  it('rejects invalid ISBN formats and unknown fields on update', () => {
    const badIsbn = bookUpdateSchema.safeParse({ isbn: '12345' });
    assert.equal(badIsbn.success, false);

    const injectedOwner = bookUpdateSchema.safeParse({
      title: 'Valid',
      user_id: '00000000-0000-0000-0000-000000000001',
    });
    assert.equal(injectedOwner.success, false);
  });

  it('enforces snapshot label requirement', () => {
    assert.equal(createVersionSchema.safeParse({ version_label: '  ' }).success, false);
    assert.equal(
      createVersionSchema.safeParse({ version_label: 'Locked print spec' }).success,
      true,
    );
  });

  it('enforces research citation rules and rejects javascript: URLs', () => {
    const missingSource = researchRecordCreateSchema.safeParse({
      book_id: '11111111-1111-4111-8111-111111111111',
      topic: 'CDC preschool milestones',
      record_type: 'audience',
      source_kind: 'sourced_fact',
      source_title: '',
      source_url: null,
    });
    assert.equal(missingSource.success, false);

    const badProtocol = researchRecordCreateSchema.safeParse({
      book_id: '11111111-1111-4111-8111-111111111111',
      topic: 'XSS attempt',
      record_type: 'niche',
      source_kind: 'sourced_fact',
      source_title: 'Test',
      source_url: 'javascript:alert(1)',
    });
    assert.equal(badProtocol.success, false);

    const validSourced = researchRecordCreateSchema.safeParse({
      book_id: '11111111-1111-4111-8111-111111111111',
      topic: 'KDP trim guide',
      record_type: 'niche',
      source_kind: 'sourced_fact',
      source_title: 'Amazon KDP Help',
      source_url: 'https://kdp.amazon.com/en_US/help/topic/G201834180',
    });
    assert.equal(validSourced.success, true);
  });
});
