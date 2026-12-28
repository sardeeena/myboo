import type { ContentValidationReport, SafetySeverity } from '../../shared/contentSafety.ts';
import type {
  BookContinuity,
  ContentProvenance,
  ContinuityCharacter,
  ContinuityEntry,
  ReadingMetrics,
  WriterAction,
  WriterContentBlock,
  WriterContentBlockType,
  WriterDraftAction,
  WriterDraftStatus,
  WriterPageContent,
  WriterTone,
} from '../../shared/writerSchemas.ts';
import type { BookPlanRecord } from './phase3.ts';
import type { BookRecord } from './studio.ts';

export type {
  BookContinuity,
  ContentProvenance,
  ContentValidationReport,
  ContinuityCharacter,
  ContinuityEntry,
  ReadingMetrics,
  SafetySeverity,
  WriterAction,
  WriterContentBlock,
  WriterContentBlockType,
  WriterDraftAction,
  WriterDraftStatus,
  WriterPageContent,
  WriterTone,
};

export interface BookContinuityRecord extends BookContinuity {
  id?: string;
  book_id: string;
  user_id?: string;
  updated_at?: string;
}

export interface WriterDraftRecord {
  id: string;
  book_id: string;
  user_id?: string;
  plan_page_id: string;
  section_id: string | null;
  version_number: number;
  parent_draft_id: string | null;
  generation_id: string | null;
  plan_revision: number | null;
  action_type: WriterDraftAction;
  status: WriterDraftStatus;
  is_current_accepted: boolean;
  provenance: ContentProvenance;
  tone: WriterTone;
  instructions_used: string;
  structured_content: WriterPageContent;
  plain_text_summary: string;
  word_count: number;
  char_count: number;
  reading_metrics: ReadingMetrics | null;
  validation_report: ContentValidationReport | null;
  created_at: string;
}

export interface WriterDraftSummary {
  id: string;
  plan_page_id: string;
  section_id: string | null;
  version_number: number;
  status: WriterDraftStatus;
  is_current_accepted: boolean;
  provenance: ContentProvenance;
  word_count: number;
  char_count: number;
  validation_report: ContentValidationReport | null;
  created_at: string;
}

export interface AiGenerationLogEntry {
  id: string;
  book_id: string;
  task_type: string;
  action_type: string;
  plan_page_id: string | null;
  section_id: string | null;
  plan_revision: number | null;
  provider: string;
  model_name: string;
  prompt_summary: string;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_input_tokens: number | null;
  estimated_output_tokens: number | null;
  estimated_cost_usd: number | null;
  duration_ms: number | null;
  safety_status: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export interface WriterGateStatus {
  allowed: boolean;
  reason: string;
  approvalStatus: string;
  revisionNumber: number;
  approvedRevision: number | null;
  pageCount: number;
}

export interface WriterProviderInfo {
  provider: string;
  model: string;
  configured: boolean;
  costNotice: string;
  pricingConfigured?: boolean;
  limits?: {
    maxGenerationsPerUserDay: number;
    maxGenerationsPerBookDay: number;
    maxDailyCostUsd: number;
    requestTimeoutMs: number;
  };
}

export interface WriterUsageSummary {
  userGenerationsToday: number;
  bookGenerationsToday: number;
  userCostTodayUsd: number;
  maxGenerationsPerUserDay: number;
  maxGenerationsPerBookDay: number;
  maxDailyCostUsd: number;
  pricingConfigured?: boolean;
}

export interface WriterOverviewResponse {
  book: BookRecord;
  gate: WriterGateStatus;
  plan: BookPlanRecord | null;
  drafts: WriterDraftSummary[];
  continuity: BookContinuityRecord | null;
  provider: WriterProviderInfo;
  usage: WriterUsageSummary;
}

export interface WriterUsageResponse {
  usage: WriterUsageSummary;
  provider: WriterProviderInfo;
  history: AiGenerationLogEntry[];
}

export interface SectionBatchResultItem {
  planPageId: string;
  ok: boolean;
  draftId?: string;
  error?: string;
}

export const WRITER_ACTIONS: { value: WriterAction; label: string; description: string }[] = [
  { value: 'generate', label: 'Generate', description: 'Draft fresh page content from the approved plan.' },
  { value: 'regenerate', label: 'Regenerate', description: 'Create a brand-new draft without deleting history.' },
  { value: 'expand', label: 'Expand', description: 'Add helpful detail, prompts, or richer storytelling.' },
  { value: 'shorten', label: 'Shorten', description: 'Tighten text for cleaner page density.' },
  { value: 'simplify', label: 'Simplify', description: 'Use shorter sentences and simpler vocabulary.' },
  { value: 'engage', label: 'More engaging', description: 'Boost warmth, curiosity, and playful pacing.' },
  { value: 'change_tone', label: 'Change tone', description: 'Rewrite using the selected voice and tone.' },
  { value: 'improve_instructions', label: 'Improve instructions', description: 'Make child-facing directions crystal clear.' },
  { value: 'add_examples', label: 'Add examples', description: 'Include concrete worked examples or warm-ups.' },
  { value: 'alternative', label: 'Alternative', description: 'Offer a distinct creative angle for the same goal.' },
];

export const WRITER_TONES: { value: WriterTone; label: string }[] = [
  { value: 'warm_encouraging', label: 'Warm & encouraging' },
  { value: 'playful_curious', label: 'Playful & curious' },
  { value: 'calm_gentle', label: 'Calm & gentle' },
  { value: 'clear_instructional', label: 'Clear & instructional' },
  { value: 'storytelling_vivid', label: 'Vivid storytelling' },
  { value: 'confident_challenge', label: 'Confident challenge' },
];

export const CONTENT_BLOCK_TYPES: { value: WriterContentBlockType; label: string }[] = [
  { value: 'heading', label: 'Heading' },
  { value: 'body', label: 'Body copy' },
  { value: 'instruction', label: 'Instruction' },
  { value: 'question', label: 'Question' },
  { value: 'activity', label: 'Activity' },
  { value: 'example', label: 'Worked example' },
  { value: 'vocabulary', label: 'Vocabulary' },
  { value: 'callout', label: 'Callout / Tip' },
  { value: 'answer_key', label: 'Answer key' },
];

export const PROVENANCE_LABELS: Record<ContentProvenance, string> = {
  human_created: 'Human-created',
  human_edited: 'Human-edited',
  ai_assisted: 'AI-assisted',
  ai_generated: 'AI-generated',
};

export const DRAFT_STATUS_LABELS: Record<WriterDraftStatus, { label: string; toneClass: string }> = {
  draft: { label: 'Draft', toneClass: 'text-ink-secondary' },
  in_review: { label: 'In review', toneClass: 'text-amber-accent' },
  accepted: { label: 'Accepted', toneClass: 'text-status-ok' },
  rejected: { label: 'Rejected', toneClass: 'text-status-err' },
  superseded: { label: 'Superseded', toneClass: 'text-ink-muted' },
};

export function createEmptyContinuity(): BookContinuity {
  return {
    characters: [],
    locations: [],
    vocabulary: [],
    terminology: [],
    narrative_events: [],
    learning_concepts: [],
    style_notes: '',
  };
}

export function createEmptyPageContent(title: string): WriterPageContent {
  return {
    heading: title || 'Untitled Page',
    blocks: [
      {
        id: `blk-${Date.now().toString(36)}`,
        type: 'instruction',
        label: 'Instructions',
        text: '',
        items: [],
      },
    ],
    answer_key: '',
    illustration_cue: '',
    reading_level_note: '',
    continuity_notes: '',
  };
}
