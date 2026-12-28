import { z } from 'zod';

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

export const bookCreateSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(240),
  subtitle: z.string().trim().max(320).default(''),
  description: z.string().trim().max(4000).default(''),
  target_age_group: z.string().trim().min(1).max(60).default('3-5 years'),
  language: z.string().trim().min(1).max(60).default('English'),
  category: bookCategoryEnum.default('workbook'),
  book_format: z.enum(['paperback', 'hardcover', 'ebook']).default('paperback'),
  interior_type: z
    .enum(['black_and_white', 'standard_color', 'premium_color'])
    .default('black_and_white'),
  trim_size: z.string().trim().min(1).max(40).default('8.5x11'),
  target_page_count: z.coerce.number().int().min(24).max(828).default(80),
  paper_type: z.enum(['white', 'cream']).default('white'),
  ink_type: z.enum(['black', 'color']).default('black'),
  bleed_config: z.enum(['no_bleed', 'bleed']).default('no_bleed'),
  target_marketplace: z.string().trim().min(1).max(60).default('Amazon.com'),
  keywords: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  author_name: z.string().trim().max(160).default(''),
  publisher_name: z.string().trim().max(160).default('MyBoo Publishing'),
  isbn: z.string().trim().max(32).nullable().optional(),
  status: projectStatusEnum.default('planning'),
  progress_percent: z.coerce.number().int().min(0).max(100).default(0),
  is_archived: z.boolean().default(false),
  is_sample: z.boolean().default(false),
});

export const bookUpdateSchema = bookCreateSchema.partial();

export const uuidParamSchema = z.string().uuid('Invalid identifier format');
