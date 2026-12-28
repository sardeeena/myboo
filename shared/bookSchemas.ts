import { z } from 'zod';

/**
 * Shared Zod validation schemas used by both the Express API server and frontend.
 * Guarantees consistent validation and sanitization rules across all CRUD boundaries.
 */

export const projectStatusEnum = z.enum([
  'idea',
  'research',
  'planning',
  'drafting',
  'illustrating',
  'designing',
  'validating',
  'ready_to_export',
  'completed',
  'archived',
]);

export const bookCategoryEnum = z.enum([
  'workbook',
  'tracing_handwriting',
  'activity_book',
  'coloring_book',
  'storybook',
  'alphabet_numbers',
  'preschool_learning',
  'other',
]);

export const bookFormatEnum = z.enum(['paperback', 'hardcover', 'ebook']);
export const interiorTypeEnum = z.enum(['black_and_white', 'standard_color', 'premium_color']);
export const paperTypeEnum = z.enum(['white', 'cream']);
export const inkTypeEnum = z.enum(['black', 'color']);
export const bleedConfigEnum = z.enum(['no_bleed', 'bleed']);
export const versionKindEnum = z.enum(['manual', 'auto_recovery', 'restored']);

const optionalIsbnSchema = z
  .string()
  .trim()
  .max(32)
  .refine(
    (val) => {
      if (!val) return true;
      const digits = val.replace(/[-\s]/g, '');
      return /^(?:\d{10}|\d{13})$/.test(digits);
    },
    { message: 'ISBN must be 10 or 13 digits (hyphens allowed).' },
  )
  .nullable()
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null || val.trim() === '') return null;
    return val.trim();
  });

export const keywordsArraySchema = z
  .array(z.string().trim().min(1).max(80))
  .max(20, 'Maximum 20 keywords allowed')
  .transform((list) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const normalized = item.trim();
      const key = normalized.toLowerCase();
      if (normalized && !seen.has(key)) {
        seen.add(key);
        out.push(normalized);
      }
    }
    return out;
  });

export const bookBaseSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(240, 'Title must be 240 characters or less'),
  subtitle: z.string().trim().max(320).default(''),
  description: z.string().trim().max(4000).default(''),
  target_age_group: z.string().trim().min(1).max(60).default('3-5 years'),
  language: z.string().trim().min(1).max(60).default('English'),
  category: bookCategoryEnum.default('workbook'),
  book_format: bookFormatEnum.default('paperback'),
  interior_type: interiorTypeEnum.default('black_and_white'),
  trim_size: z.string().trim().min(1).max(40).default('8.5x11'),
  target_page_count: z.coerce.number().int().min(1).max(828).default(80),
  paper_type: paperTypeEnum.default('white'),
  ink_type: inkTypeEnum.default('black'),
  bleed_config: bleedConfigEnum.default('no_bleed'),
  target_marketplace: z.string().trim().min(1).max(60).default('Amazon.com'),
  keywords: keywordsArraySchema.default([]),
  author_name: z.string().trim().max(160).default(''),
  publisher_name: z.string().trim().max(160).default('MyBoo Publishing'),
  isbn: optionalIsbnSchema,
  status: projectStatusEnum.default('planning'),
  previous_status: projectStatusEnum.exclude(['archived']).nullable().optional(),
  progress_percent: z.coerce.number().int().min(0).max(100).default(0),
  is_archived: z.boolean().default(false),
  is_sample: z.boolean().default(false),
});

export function normalizeBookInk(
  interiorType: z.infer<typeof interiorTypeEnum>,
): z.infer<typeof inkTypeEnum> {
  return interiorType === 'black_and_white' ? 'black' : 'color';
}

export const bookCreateSchema = bookBaseSchema
  .superRefine((data, ctx) => {
    if (
      data.book_format !== 'ebook' &&
      (data.interior_type === 'standard_color' || data.interior_type === 'premium_color') &&
      data.paper_type !== 'white'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paper_type'],
        message: 'Color interiors require white paper on Amazon KDP.',
      });
    }
    if (data.status === 'archived' && !data.is_archived) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['is_archived'],
        message: 'Archived status requires is_archived=true.',
      });
    }
  })
  .transform((data) => ({
    ...data,
    ink_type: normalizeBookInk(data.interior_type),
    publisher_name: data.publisher_name.trim() || 'MyBoo Publishing',
    previous_status: data.is_archived ? (data.previous_status ?? 'planning') : null,
  }));

export const bookUpdateSchema = bookBaseSchema
  .partial()
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.interior_type &&
      data.paper_type &&
      data.book_format !== 'ebook' &&
      (data.interior_type === 'standard_color' || data.interior_type === 'premium_color') &&
      data.paper_type !== 'white'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paper_type'],
        message: 'Color interiors require white paper on Amazon KDP.',
      });
    }
  })
  .transform((data) => {
    const out = { ...data };
    if (out.interior_type) {
      out.ink_type = normalizeBookInk(out.interior_type);
    }
    if (typeof out.publisher_name === 'string' && !out.publisher_name.trim()) {
      out.publisher_name = 'MyBoo Publishing';
    }
    return out;
  });

export const createVersionSchema = z.object({
  version_label: z.string().trim().min(1, 'Snapshot label is required').max(120),
  summary: z.string().trim().max(500).default(''),
});

export const createActivitySchema = z.object({
  action: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(600).default(''),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const uuidParamSchema = z.string().uuid('Invalid identifier format');
