import { getServerConfig } from './config.ts';
import type {
  StructuredPageGenerationRequest,
  StructuredPageGenerationResult,
  TextProviderAdapter,
} from './providers.ts';
import {
  validateChildrenContent,
  type ContentValidationReport,
} from '../shared/contentSafety.ts';
import {
  computeReadingMetrics,
  flattenWriterContentToText,
  type BookContinuity,
  type ReadingMetrics,
  type WriterAction,
  type WriterPageContent,
  type WriterTone,
} from '../shared/writerSchemas.ts';

export interface PlanPageSnapshot {
  id: string;
  page_number: number;
  section_id: string;
  title: string;
  purpose: string;
  learning_objective_id?: string | null;
  activity_type: string;
  difficulty: string;
  content_brief: string;
  illustration_requirements: string;
  requires_answer_key: boolean;
  density: 'light' | 'balanced' | 'dense';
}

export interface PlanSectionSnapshot {
  id: string;
  title: string;
  summary?: string;
}

export interface PlanObjectiveSnapshot {
  id: string;
  title: string;
  outcome?: string;
}

export interface BookPlanForGate {
  id?: string;
  book_id?: string;
  concept?: Record<string, unknown>;
  objectives?: PlanObjectiveSnapshot[];
  sections?: PlanSectionSnapshot[];
  pages?: PlanPageSnapshot[];
  approval_status?: string;
  revision_number?: number;
  approved_revision?: number | null;
}

/**
 * Pure helper evaluating whether structural changes require invalidating an approved book plan.
 */
export function hasSignificantPlanChanges(
  previous: { objectives?: unknown; sections?: unknown; pages?: unknown } | null,
  next: { objectives: unknown; sections: unknown; pages: unknown },
): boolean {
  if (!previous) return false;
  return (
    JSON.stringify(previous.objectives ?? []) !== JSON.stringify(next.objectives) ||
    JSON.stringify(previous.sections ?? []) !== JSON.stringify(next.sections) ||
    JSON.stringify(previous.pages ?? []) !== JSON.stringify(next.pages)
  );
}

/**
 * Pure helper enforcing the server-side AI Writer approval gate.
 */
export function evaluatePlanApprovalGate(
  plan: {
    approval_status?: string;
    revision_number?: number;
    approved_revision?: number | null;
    pages?: unknown[];
  } | null,
): {
  allowed: boolean;
  reason: string;
  approvalStatus: string;
  revisionNumber: number | null;
  approvedRevision: number | null;
  pageCount: number;
} {
  if (!plan) {
    return {
      allowed: false,
      reason:
        'No book plan exists yet. Return to Book Planner, create your outline, and approve the plan before AI writing.',
      approvalStatus: 'missing',
      revisionNumber: null,
      approvedRevision: null,
      pageCount: 0,
    };
  }
  const pageCount = Array.isArray(plan.pages) ? plan.pages.length : 0;
  if (pageCount === 0) {
    return {
      allowed: false,
      reason:
        'Book plan has no outlined pages yet. Return to Book Planner, add pages, and approve the plan before AI writing.',
      approvalStatus: plan.approval_status ?? 'draft',
      revisionNumber: typeof plan.revision_number === 'number' ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === 'number' ? plan.approved_revision : null,
      pageCount: 0,
    };
  }
  if (plan.approval_status !== 'approved') {
    return {
      allowed: false,
      reason: `Book plan status is "${plan.approval_status}". Return to Book Planner and explicitly approve the plan before AI Writer can generate content.`,
      approvalStatus: plan.approval_status ?? 'draft',
      revisionNumber: typeof plan.revision_number === 'number' ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === 'number' ? plan.approved_revision : null,
      pageCount,
    };
  }
  if (
    typeof plan.approved_revision !== 'number' ||
    typeof plan.revision_number !== 'number' ||
    plan.approved_revision !== plan.revision_number
  ) {
    return {
      allowed: false,
      reason:
        'Structural changes invalidated the previous approval. Return to Book Planner and re-approve the updated plan before AI writing.',
      approvalStatus: 'changes_requiring_reapproval',
      revisionNumber: typeof plan.revision_number === 'number' ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === 'number' ? plan.approved_revision : null,
      pageCount,
    };
  }
  return {
    allowed: true,
    reason: `Approved at revision ${plan.approved_revision}.`,
    approvalStatus: 'approved',
    revisionNumber: plan.revision_number,
    approvedRevision: plan.approved_revision,
    pageCount,
  };
}

/**
 * Pure check ensuring a requested plan page (and optional section) exists inside this book's approved plan.
 */
export function verifyPageBelongsToApprovedPlan(
  plan: BookPlanForGate | null,
  planPageId: string,
  sectionId?: string | null,
):
  | { ok: true; page: PlanPageSnapshot; section: PlanSectionSnapshot | null; objectives: PlanObjectiveSnapshot[] }
  | { ok: false; statusCode: number; error: string; message: string } {
  const gate = evaluatePlanApprovalGate(plan);
  if (!gate.allowed || !plan) {
    return {
      ok: false,
      statusCode: 403,
      error: 'plan_approval_required',
      message: gate.reason,
    };
  }

  const pages = Array.isArray(plan.pages) ? plan.pages : [];
  const page = pages.find((p) => p.id === planPageId);
  if (!page) {
    return {
      ok: false,
      statusCode: 404,
      error: 'plan_page_not_found',
      message: 'The requested page does not belong to this book’s approved plan.',
    };
  }

  const sections = Array.isArray(plan.sections) ? plan.sections : [];
  if (sectionId && sectionId !== page.section_id) {
    return {
      ok: false,
      statusCode: 400,
      error: 'section_page_mismatch',
      message: 'The requested section does not match this page in the approved plan.',
    };
  }

  const section = sections.find((s) => s.id === page.section_id) ?? null;
  const objectives = Array.isArray(plan.objectives) ? plan.objectives : [];
  return { ok: true, page, section, objectives };
}

export interface UsageSnapshot {
  userGenerationsToday: number;
  bookGenerationsToday: number;
  userCostTodayUsd: number;
}

export interface UsageLimitDecision {
  allowed: boolean;
  error?: string;
  message?: string;
  limits: {
    maxGenerationsPerUserDay: number;
    maxGenerationsPerBookDay: number;
    maxDailyCostUsd: number;
  };
}

export function evaluateUsageLimits(
  usage: UsageSnapshot,
  overrides?: {
    maxGenerationsPerUserDay?: number;
    maxGenerationsPerBookDay?: number;
    maxDailyCostUsd?: number;
  },
): UsageLimitDecision {
  const cfg = getServerConfig();
  const maxUser = overrides?.maxGenerationsPerUserDay ?? cfg.aiMaxGenerationsPerUserDay;
  const maxBook = overrides?.maxGenerationsPerBookDay ?? cfg.aiMaxGenerationsPerBookDay;
  const maxCost = overrides?.maxDailyCostUsd ?? cfg.aiMaxDailyCostUsd;

  const limits = {
    maxGenerationsPerUserDay: maxUser,
    maxGenerationsPerBookDay: maxBook,
    maxDailyCostUsd: maxCost,
  };

  if (usage.userGenerationsToday >= maxUser) {
    return {
      allowed: false,
      error: 'user_daily_limit_reached',
      message: `Daily AI generation limit reached for your account (${maxUser}/day).`,
      limits,
    };
  }
  if (usage.bookGenerationsToday >= maxBook) {
    return {
      allowed: false,
      error: 'book_daily_limit_reached',
      message: `Daily AI generation limit reached for this book (${maxBook}/day).`,
      limits,
    };
  }
  if (maxCost > 0 && usage.userCostTodayUsd >= maxCost) {
    return {
      allowed: false,
      error: 'daily_spending_limit_reached',
      message: `Daily estimated spending cap reached ($${maxCost.toFixed(2)}/day).`,
      limits,
    };
  }

  return { allowed: true, limits };
}

/**
 * Computes estimated cost strictly from configured server rates.
 * Returns null when pricing rates are not configured (never invents pricing or claims free).
 */
export function calculateEstimatedCostUsd(
  inputTokens: number,
  outputTokens: number,
  rates?: { inputPer1kUsd: number | null; outputPer1kUsd: number | null },
): number | null {
  const cfg = getServerConfig();
  const inRate = rates ? rates.inputPer1kUsd : cfg.aiInputCostPer1kUsd;
  const outRate = rates ? rates.outputPer1kUsd : cfg.aiOutputCostPer1kUsd;
  if (inRate === null || outRate === null) return null;
  const cost = (inputTokens / 1000) * inRate + (outputTokens / 1000) * outRate;
  return Math.round(cost * 100000) / 100000;
}

export interface RunPageGenerationInput {
  adapter: TextProviderAdapter;
  book: {
    id: string;
    title: string;
    subtitle?: string;
    category: string;
    target_age_group: string;
    language: string;
    book_format: string;
    interior_type: string;
    trim_size: string;
  };
  planConcept?: Record<string, unknown>;
  page: PlanPageSnapshot;
  section: PlanSectionSnapshot | null;
  objectives: PlanObjectiveSnapshot[];
  continuity: BookContinuity | null;
  action: WriterAction;
  tone: WriterTone;
  customInstructions?: string;
  vocabularyLimit?: string;
  targetWordCount?: number;
  existingContent?: WriterPageContent | null;
  otherPagesText?: string[];
  otherPageActivities?: string[];
}

export interface RunPageGenerationOutput {
  generation: StructuredPageGenerationResult;
  readingMetrics: ReadingMetrics;
  plainTextSummary: string;
  validationReport: ContentValidationReport;
  estimatedCostUsd: number | null;
}

export async function runPageGeneration(
  input: RunPageGenerationInput,
): Promise<RunPageGenerationOutput> {
  const linkedObj = input.page.learning_objective_id
    ? input.objectives.find((o) => o.id === input.page.learning_objective_id)
    : undefined;

  const learningObjectives = linkedObj
    ? [linkedObj.title, linkedObj.outcome].filter((v): v is string => Boolean(v))
    : input.objectives.map((o) => o.title).filter(Boolean).slice(0, 4);

  const req: StructuredPageGenerationRequest = {
    action: input.action,
    tone: input.tone,
    bookTitle: input.book.title,
    bookSubtitle: input.book.subtitle,
    bookCategory: input.book.category,
    targetAgeGroup: input.book.target_age_group,
    language: input.book.language,
    interiorType: input.book.interior_type,
    trimSize: input.book.trim_size,
    readingLevel:
      typeof input.planConcept?.reading_level === 'string'
        ? input.planConcept.reading_level
        : undefined,
    sectionTitle: input.section?.title ?? 'Main Content',
    sectionSummary: input.section?.summary,
    learningObjectives,
    pageNumber: input.page.page_number,
    pageTitle: input.page.title,
    pagePurpose: input.page.purpose,
    activityType: input.page.activity_type,
    difficulty: input.page.difficulty,
    contentBrief: input.page.content_brief,
    illustrationRequirements: input.page.illustration_requirements,
    requiresAnswerKey: input.page.requires_answer_key,
    density: input.page.density,
    customInstructions: input.customInstructions,
    vocabularyLimit: input.vocabularyLimit,
    targetWordCount: input.targetWordCount,
    continuity: input.continuity,
    existingContent: input.existingContent,
  };

  const generation = await input.adapter.generateStructuredPage(req);
  const readingMetrics = computeReadingMetrics(generation.content);
  const plainTextSummary = flattenWriterContentToText(generation.content).slice(0, 500);
  const validationReport = validateChildrenContent(generation.content, {
    targetAgeGroup: input.book.target_age_group,
    targetDensity: input.page.density,
    requiresAnswerKey: input.page.requires_answer_key,
    learningObjectiveTitle: linkedObj?.title,
    pagePurpose: input.page.purpose,
    activityType: input.page.activity_type,
    bookFormat: input.book.book_format,
    interiorType: input.book.interior_type,
    otherPagesText: input.otherPagesText,
    otherPageActivities: input.otherPageActivities,
    isAiGenerated: true,
  });

  const billableIn = generation.inputTokens ?? generation.estimatedInputTokens;
  const billableOut = generation.outputTokens ?? generation.estimatedOutputTokens;
  const estimatedCostUsd = calculateEstimatedCostUsd(billableIn, billableOut);

  return {
    generation,
    readingMetrics,
    plainTextSummary,
    validationReport,
    estimatedCostUsd,
  };
}
