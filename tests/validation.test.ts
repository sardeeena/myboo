import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bookCreateSchema, bookUpdateSchema, createVersionSchema } from '../shared/bookSchemas.ts';

describe('Unified Book CRUD Validation', () => {
  it('validates and normalizes a complete book payload', () => {
    const result = bookCreateSchema.safeParse({
      title: '  My First Pencil Workbook  ',
      interior_type: 'standard_color',
      paper_type: 'white',
      ink_type: 'black', // should normalize to 'color'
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

  it('rejects color interior on cream paper for print books', () => {
    const result = bookCreateSchema.safeParse({
      title: 'Color Test',
      book_format: 'paperback',
      interior_type: 'premium_color',
      paper_type: 'cream',
    });
    assert.equal(result.success, false);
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
});
