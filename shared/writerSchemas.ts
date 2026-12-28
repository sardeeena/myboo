import { z } from 'zod';
import { findTrimDefinition } from './kdpSpecs.ts';

export const writerActionEnum = z.enum([
  'generate',
  'regenerate',
  'expand',
  'shorten',
  'simplify',
  'engage',
  'change_tone',
  'improve_instructions',
  'add_examples',
  'alternative',
]);

export const writerDraftActionEnum = z.enum([
  'manual',
  'generate',
  'regenerate',
  'expand',
  'shorten',
  'simplify',
  'engage',
  'change_tone',
  'improve_instructions',
  'add_examples',
  'alternative',
  'restore',
]);

export const writerToneEnum = z.enum([
  'warm_encouraging',
  'playful_curious',
  'calm_gentle',
  'clear_instructional',
  'storytelling_vivid',
  'confident_challenge',
]);

export const contentProvenanceEnum = z.enum([
  'human_created',
  'human_edited',
  'ai_assisted',
  'ai_generated',
]);

export const writerDraftStatusEnum = z.enum([
  'draft',
  'in_review',
  'accepted',
  'rejected',
  'superseded',
]);

export const contentBlockTypeEnum = z.enum([
  'heading',
  'body',
  'instruction',
  'question',
  'activity',
  'example',
  'answer_key',
  'callout',
  'vocabulary',
]);

export const writerContentBlockSchema = z.object({
  id: z.string().trim().min(1).max(80),
  type: contentBlockTypeEnum,
  label: z.string().trim().max(120).optional().default(''),
  text: z.string().trim().max(6000),
  items: z.array(z.string().trim().max(600)).max(30).optional().default([]),
});

export const writerPageContentSchema = z.object({
  heading: z.string().trim().min(1).max(200),
  blocks: z.array(writerContentBlockSchema).min(1).max(40),
  answer_key: z.string().trim().max(4000).optional().default(''),
  illustration_cue: z.string().trim().max(1200).optional().default(''),
  reading_level_note: z.string().trim().max(400).optional().default(''),
  continuity_notes: z.string().trim().max(1200).optional().default(''),
});

export type WriterAction = z.infer<typeof writerActionEnum>;
export type WriterDraftAction = z.infer<typeof writerDraftActionEnum>;
export type WriterTone = z.infer<typeof writerToneEnum>;
export type ContentProvenance = z.infer<typeof contentProvenanceEnum>;
export type WriterDraftStatus = z.infer<typeof writerDraftStatusEnum>;
export type WriterContentBlockType = z.infer<typeof contentBlockTypeEnum>;
export type WriterContentBlock = z.infer<typeof writerContentBlockSchema>;
export type WriterPageContent = z.infer<typeof writerPageContentSchema>;

// Continuity Bible schemas
export const continuityCharacterSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(200).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  traits: z.string().trim().max(500).optional().default(''),
  important_facts: z.string().trim().max(1000).optional().default(''),
});

export const continuityEntrySchema = z.object({
  id: z.string().trim().min(1).max(80),
  term: z.string().trim().min(1).max(160),
  definition: z.string().trim().max(1000).optional().default(''),
});

export const bookContinuitySchema = z
  .object({
    characters: z.array(continuityCharacterSchema).max(60).default([]),
    locations: z.array(continuityEntrySchema).max(60).default([]),
    vocabulary: z.array(continuityEntrySchema).max(200).default([]),
    terminology: z.array(continuityEntrySchema).max(120).default([]),
    narrative_events: z.array(continuityEntrySchema).max(120).default([]),
    learning_concepts: z.array(continuityEntrySchema).max(120).default([]),
    style_notes: z.string().trim().max(3000).default(''),
  })
  .strict();

export type ContinuityCharacter = z.infer<typeof continuityCharacterSchema>;
export type ContinuityEntry = z.infer<typeof continuityEntrySchema>;
export type BookContinuity = z.infer<typeof bookContinuitySchema>;

export const writerGenerateRequestSchema = z
  .object({
    action: writerActionEnum.default('generate'),
    tone: writerToneEnum.default('warm_encouraging'),
    custom_instructions: z.string().trim().max(2500).optional().default(''),
    vocabulary_limit: z.string().trim().max(400).optional().default(''),
    source_draft_id: z.string().uuid().optional().nullable(),
    target_word_count: z.number().int().min(10).max(1500).optional(),
    section_id: z.string().trim().max(120).optional().nullable(),
  })
  .strict();

export const writerSectionGenerateRequestSchema = z
  .object({
    tone: writerToneEnum.default('warm_encouraging'),
    custom_instructions: z.string().trim().max(2500).optional().default(''),
    max_pages: z.number().int().min(1).max(5).optional().default(3),
    skip_accepted: z.boolean().optional().default(true),
  })
  .strict();

export const writerManualSaveSchema = z
  .object({
    structured_content: writerPageContentSchema,
    tone: writerToneEnum.optional().default('warm_encouraging'),
    instructions_used: z.string().trim().max(2500).optional().default(''),
    parent_draft_id: z.string().uuid().optional().nullable(),
    provenance: contentProvenanceEnum.optional(),
    section_id: z.string().trim().max(120).optional().nullable(),
  })
  .strict();

export const writerDraftStatusActionSchema = z
  .object({
    action: z.enum(['accept', 'reject', 'in_review']),
    override_warnings: z.boolean().optional().default(true),
  })
  .strict();

export const writerValidateSchema = z
  .object({
    structured_content: writerPageContentSchema,
    plan_page_id: z.string().trim().max(120).optional(),
  })
  .strict();

// Pure helpers shared between server, frontend, and tests
export function flattenWriterContentToText(content: WriterPageContent): string {
  const parts: string[] = [content.heading];
  for (const b of content.blocks) {
    if (b.label) parts.push(b.label);
    if (b.text) parts.push(b.text);
    if (b.items && b.items.length > 0) parts.push(...b.items);
  }
  if (content.answer_key) parts.push(content.answer_key);
  return parts.filter(Boolean).join('\n');
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export interface ReadingMetrics {
  wordCount: number;
  charCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  polysyllableCount: number;
  polysyllableRatio: number;
  fleschKincaidGrade: number;
  estimatedAgeBand: string;
}

export function computeReadingMetrics(content: WriterPageContent): ReadingMetrics {
  const text = flattenWriterContentToText(content);
  const charCount = text.length;
  const words = text.match(/[A-Za-z0-9'-]+/g) ?? [];
  const wordCount = words.length;
  const sentences = text
    .split(/[.!?]+(?:\s|$)|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const sentenceCount = Math.max(1, sentences.length);
  const avgWordsPerSentence = wordCount > 0 ? Math.round((wordCount / sentenceCount) * 10) / 10 : 0;

  let totalSyllables = 0;
  let polysyllableCount = 0;
  for (const w of words) {
    const syl = countSyllables(w);
    totalSyllables += syl;
    if (syl >= 3) polysyllableCount += 1;
  }

  const polysyllableRatio =
    wordCount > 0 ? Math.round((polysyllableCount / wordCount) * 1000) / 1000 : 0;

  const fkRaw =
    wordCount > 0
      ? 0.39 * (wordCount / sentenceCount) + 11.8 * (totalSyllables / wordCount) - 15.59
      : 0;
  const fleschKincaidGrade = Math.max(0, Math.round(fkRaw * 10) / 10);

  let estimatedAgeBand = '3–5 years';
  if (fleschKincaidGrade > 6) estimatedAgeBand = '11+ years';
  else if (fleschKincaidGrade > 4) estimatedAgeBand = '9–11 years';
  else if (fleschKincaidGrade > 2.5) estimatedAgeBand = '7–9 years';
  else if (fleschKincaidGrade > 1.2) estimatedAgeBand = '5–7 years';

  return {
    wordCount,
    charCount,
    sentenceCount,
    avgWordsPerSentence,
    polysyllableCount,
    polysyllableRatio,
    fleschKincaidGrade,
    estimatedAgeBand,
  };
}

/**
 * Deterministic layout descriptor compatible with `public.page_elements`
 * (Page Designer + vector PDF Production). Never produces raster page screenshots.
 */
export interface PageElementDraft {
  element_type:
    | 'text'
    | 'heading'
    | 'instruction'
    | 'image'
    | 'writing_lines'
    | 'tracing_letters'
    | 'shape'
    | 'number_label'
    | 'worksheet_grid'
    | 'answer_area';
  z_index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  content: Record<string, unknown>;
  style: Record<string, unknown>;
}

const BLOCK_TYPE_TO_ELEMENT: Record<WriterContentBlockType, PageElementDraft['element_type']> = {
  heading: 'heading',
  body: 'text',
  instruction: 'instruction',
  question: 'text',
  activity: 'worksheet_grid',
  example: 'text',
  answer_key: 'answer_area',
  callout: 'text',
  vocabulary: 'text',
};

export function convertWriterContentToPageElements(
  content: WriterPageContent,
  trimSize: string,
  marginIn = 0.625,
): PageElementDraft[] {
  const trim = findTrimDefinition(trimSize);
  const pageW = trim?.widthIn ?? 8.5;
  const pageH = trim?.heightIn ?? 11;
  // Convert inches to PDF points (72 pt/in) for deterministic vector positioning
  const pt = (inches: number) => Math.round(inches * 72 * 100) / 100;
  const usableW = Math.max(200, pt(pageW - marginIn * 2));
  const startX = pt(marginIn);
  const maxY = pt(pageH - marginIn);

  const elements: PageElementDraft[] = [];
  let cursorY = pt(marginIn);
  let z = 0;

  elements.push({
    element_type: 'heading',
    z_index: z++,
    x: startX,
    y: cursorY,
    width: usableW,
    height: 44,
    content: {
      block_type: 'heading',
      text: content.heading,
    },
    style: { fontFamily: 'serif', fontSize: 22, fontWeight: '600', align: 'left' },
  });
  cursorY += 54;

  for (const block of content.blocks) {
    const linesEstimate = Math.max(
      1,
      Math.ceil((block.text.length + block.items.join(' ').length) / 62) + block.items.length,
    );
    const height = Math.min(220, Math.max(36, 20 + linesEstimate * 16));
    const yPos = Math.min(cursorY, Math.max(pt(marginIn), maxY - height));

    elements.push({
      element_type: BLOCK_TYPE_TO_ELEMENT[block.type],
      z_index: z++,
      x: startX,
      y: yPos,
      width: usableW,
      height,
      content: {
        block_id: block.id,
        block_type: block.type,
        label: block.label || undefined,
        text: block.text,
        items: block.items.length > 0 ? block.items : undefined,
      },
      style: {
        fontFamily: 'sans',
        fontSize: block.type === 'instruction' ? 12 : 11,
        fontWeight: block.type === 'instruction' ? '600' : '400',
      },
    });
    cursorY = yPos + height + 12;
  }

  if (content.answer_key) {
    const height = 56;
    const yPos = Math.min(cursorY, Math.max(pt(marginIn), maxY - height));
    elements.push({
      element_type: 'answer_area',
      z_index: z++,
      x: startX,
      y: yPos,
      width: usableW,
      height,
      content: {
        block_type: 'answer_key',
        label: 'Answer Key',
        text: content.answer_key,
      },
      style: { fontFamily: 'mono', fontSize: 9.5 },
    });
  }

  return elements;
}
