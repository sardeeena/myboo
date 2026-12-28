import { z } from 'zod';

/**
 * Shared Zod validation schemas used by both Express API server and frontend.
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

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must start with http:// or https://.' },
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
    if (data.book_format === 'hardcover' && data.interior_type === 'standard_color') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['interior_type'],
        message: 'Standard Color is not supported for Amazon KDP hardcover books.',
      });
    }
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
    if (data.book_format === 'hardcover' && data.interior_type === 'standard_color') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['interior_type'],
        message: 'Standard Color is not supported for Amazon KDP hardcover books.',
      });
    }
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

// =============================================================================
// PHASE 3: RESEARCH LAB SCHEMAS
// =============================================================================

export const researchCategoryEnum = z.enum([
  'niche',
  'audience',
  'topic',
  'keyword',
  'competitor',
  'concept_comparison',
  'differentiation',
  'content_gap',
]);

export const researchProvenanceEnum = z.enum([
  'sourced_fact',
  'user_provided',
  'ai_estimate',
  'ai_suggestion',
]);

export const confidenceLevelEnum = z.enum(['high', 'medium', 'low', 'unverified']);

export const researchRecordCreateSchema = z
  .object({
    book_id: z.string().uuid().nullable().optional(),
    collection_id: z.string().uuid().nullable().optional(),
    topic: z.string().trim().min(1, 'Topic or title is required').max(200),
    record_type: researchCategoryEnum,
    source_kind: researchProvenanceEnum,
    source_title: z.string().trim().max(240).default(''),
    source_url: optionalHttpUrlSchema,
    source_author: z.string().trim().max(160).default(''),
    retrieved_at: z.string().trim().max(40).nullable().optional(),
    confidence: confidenceLevelEnum.default('unverified'),
    notes: z.string().trim().max(5000).default(''),
    content: z.record(z.string(), z.unknown()).default({}),
  })
  .superRefine((data, ctx) => {
    if (data.source_kind === 'sourced_fact' && !data.source_url && !data.source_title.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['source_title'],
        message: 'A sourced fact must include a source title or source URL.',
      });
    }
  });

export const researchRecordUpdateSchema = z
  .object({
    collection_id: z.string().uuid().nullable().optional(),
    topic: z.string().trim().min(1).max(200).optional(),
    record_type: researchCategoryEnum.optional(),
    source_kind: researchProvenanceEnum.optional(),
    source_title: z.string().trim().max(240).optional(),
    source_url: optionalHttpUrlSchema,
    source_author: z.string().trim().max(160).optional(),
    retrieved_at: z.string().trim().max(40).nullable().optional(),
    confidence: confidenceLevelEnum.optional(),
    notes: z.string().trim().max(5000).optional(),
    content: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const researchCollectionCreateSchema = z.object({
  book_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1, 'Collection name is required').max(140),
  description: z.string().trim().max(600).default(''),
});

// =============================================================================
// PHASE 3: BOOK PLANNER & APPROVAL GATE SCHEMAS
// =============================================================================

export const planApprovalStatusEnum = z.enum([
  'draft',
  'review_required',
  'approved',
  'changes_requiring_reapproval',
]);

export const sectionKindEnum = z.enum([
  'front_matter',
  'introduction',
  'chapter',
  'unit',
  'section',
  'activity_block',
  'review',
  'answer_key',
  'back_matter',
]);

export const activityTypeEnum = z.enum([
  'tracing',
  'handwriting',
  'matching',
  'counting',
  'coloring',
  'observation',
  'puzzles',
  'word_recognition',
  'drawing',
  'reading_comprehension',
  'review_exercise',
  'story_spread',
  'title_intro',
  'answer_key',
]);

export const difficultyLevelEnum = z.enum(['introductory', 'beginner', 'developing', 'confident', 'challenge']);
export const contentDensityEnum = z.enum(['light', 'balanced', 'dense']);
export const pageApprovalStatusEnum = z.enum(['draft', 'in_review', 'approved', 'rejected']);

export const bookPlanConceptSchema = z.object({
  educational_purpose: z.string().trim().max(2000).default(''),
  core_learning_promise: z.string().trim().max(1000).default(''),
  audience_notes: z.string().trim().max(1500).default(''),
  differentiation: z.string().trim().max(1500).default(''),
  reading_level: z.string().trim().max(120).default(''),
  front_matter_pages: z.coerce.number().int().min(0).max(40).default(4),
  back_matter_pages: z.coerce.number().int().min(0).max(40).default(2),
  answer_key_pages: z.coerce.number().int().min(0).max(120).default(0),
});

export const learningObjectiveSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['main', 'supporting']),
  title: z.string().trim().min(1).max(240),
  skills: z.string().trim().max(400).default(''),
  outcome: z.string().trim().max(600).default(''),
  difficulty: difficultyLevelEnum.default('beginner'),
  age_appropriate_note: z.string().trim().max(300).default(''),
});

export const bookSectionSchema = z.object({
  id: z.string().min(1).max(80),
  order_index: z.number().int().min(0),
  title: z.string().trim().min(1).max(160),
  kind: sectionKindEnum.default('section'),
  allocated_pages: z.coerce.number().int().min(0).max(828).default(8),
  summary: z.string().trim().max(600).default(''),
});

export const plannedPageSchema = z.object({
  id: z.string().min(1).max(80),
  page_number: z.number().int().min(1).max(828),
  section_id: z.string().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  purpose: z.string().trim().max(500).default(''),
  learning_objective_id: z.string().max(80).nullable().optional(),
  activity_type: activityTypeEnum.default('tracing'),
  difficulty: difficultyLevelEnum.default('beginner'),
  content_brief: z.string().trim().max(1500).default(''),
  illustration_requirements: z.string().trim().max(1000).default(''),
  requires_answer_key: z.boolean().default(false),
  density: contentDensityEnum.default('balanced'),
  approval_status: pageApprovalStatusEnum.default('draft'),
});

export const bookPlanUpsertSchema = z.object({
  concept: bookPlanConceptSchema,
  objectives: z.array(learningObjectiveSchema).max(60).default([]),
  sections: z.array(bookSectionSchema).max(80).default([]),
  pages: z.array(plannedPageSchema).max(828).default([]),
  notes: z.string().trim().max(3000).default(''),
});

export const planApprovalActionSchema = z.object({
  action: z.enum(['request_review', 'approve', 'reopen']),
  note: z.string().trim().max(500).default(''),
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
