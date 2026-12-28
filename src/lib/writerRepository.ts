import { validateChildrenContent } from '../../shared/contentSafety.ts';
import {
  computeReadingMetrics,
  flattenWriterContentToText,
  type WriterAction,
  type WriterPageContent,
  type WriterTone,
} from '../../shared/writerSchemas.ts';
import { apiRequest } from './apiClient.ts';
import { loadBookPlan } from './planRepository.ts';
import type { BookPlanRecord } from '../types/phase3.ts';
import {
  createEmptyContinuity,
  type BookContinuity,
  type BookContinuityRecord,
  type ContentProvenance,
  type ContentValidationReport,
  type SectionBatchResultItem,
  type WriterDraftRecord,
  type WriterDraftSummary,
  type WriterOverviewResponse,
  type WriterUsageResponse,
} from '../types/phase4.ts';
import type { BookRecord } from '../types/studio.ts';

const LOCAL_DRAFTS_KEY = 'myboo_studio_local_writer_drafts_v1';
const LOCAL_CONTINUITY_KEY = 'myboo_studio_local_continuity_v1';

function evaluateLocalApprovalGate(plan: BookPlanRecord | null): { allowed: boolean; reason: string } {
  if (!plan) {
    return {
      allowed: false,
      reason:
        'No book plan exists yet. Return to Book Planner, create your outline, and approve the plan before AI writing.',
    };
  }
  if (plan.pages.length === 0) {
    return {
      allowed: false,
      reason:
        'Book plan has no outlined pages yet. Return to Book Planner, add pages, and approve the plan before AI writing.',
    };
  }
  if (plan.approval_status !== 'approved') {
    return {
      allowed: false,
      reason: `Book plan status is "${plan.approval_status}". Return to Book Planner and explicitly approve the plan before AI Writer can generate content.`,
    };
  }
  if (plan.approved_revision !== plan.revision_number) {
    return {
      allowed: false,
      reason:
        'Structural changes invalidated the previous approval. Return to Book Planner and re-approve the updated plan before AI writing.',
    };
  }
  return {
    allowed: true,
    reason: `Approved at revision ${plan.approved_revision}.`,
  };
}

function readJsonMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonMap<T>(key: string, data: Record<string, T>): void {
  localStorage.setItem(key, JSON.stringify(data));
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getLocalDraftsForBook(bookId: string): WriterDraftRecord[] {
  const map = readJsonMap<WriterDraftRecord[]>(LOCAL_DRAFTS_KEY);
  return Array.isArray(map[bookId]) ? map[bookId] : [];
}

function saveLocalDraftsForBook(bookId: string, drafts: WriterDraftRecord[]): void {
  const map = readJsonMap<WriterDraftRecord[]>(LOCAL_DRAFTS_KEY);
  map[bookId] = drafts;
  writeJsonMap(LOCAL_DRAFTS_KEY, map);
}

function toSummary(d: WriterDraftRecord): WriterDraftSummary {
  return {
    id: d.id,
    plan_page_id: d.plan_page_id,
    section_id: d.section_id,
    version_number: d.version_number,
    status: d.status,
    is_current_accepted: d.is_current_accepted,
    provenance: d.provenance,
    word_count: d.word_count,
    char_count: d.char_count,
    validation_report: d.validation_report,
    created_at: d.created_at,
  };
}

export async function loadWriterOverview(
  accessToken: string | null,
  book: BookRecord,
): Promise<WriterOverviewResponse> {
  if (accessToken) {
    return apiRequest<WriterOverviewResponse>(`/api/books/${book.id}/writer/overview`, {
      accessToken,
    });
  }

  const { plan } = await loadBookPlan(null, book.id);
  const gate = evaluateLocalApprovalGate(plan);
  const drafts = getLocalDraftsForBook(book.id).sort((a, b) => b.version_number - a.version_number);
  const contMap = readJsonMap<BookContinuityRecord>(LOCAL_CONTINUITY_KEY);

  return {
    book,
    gate: {
      allowed: gate.allowed,
      reason: gate.reason,
      approvalStatus: plan?.approval_status ?? 'none',
      revisionNumber: plan?.revision_number ?? 0,
      approvedRevision: plan?.approved_revision ?? null,
      pageCount: plan?.pages.length ?? 0,
    },
    plan,
    drafts: drafts.map(toSummary),
    continuity: contMap[book.id] ?? null,
    provider: {
      provider: 'gemini',
      model: 'server-configured',
      configured: false,
      pricingConfigured: false,
      costNotice:
        'AI generation runs exclusively through the Express server with GEMINI_API_KEY and an authenticated Supabase session. Local mode supports manual drafting, continuity notes, safety checks, versioning, and acceptance.',
      limits: {
        maxGenerationsPerUserDay: 120,
        maxGenerationsPerBookDay: 50,
        maxDailyCostUsd: 5,
        requestTimeoutMs: 45000,
      },
    },
    usage: {
      userGenerationsToday: 0,
      bookGenerationsToday: 0,
      userCostTodayUsd: 0,
      maxGenerationsPerUserDay: 120,
      maxGenerationsPerBookDay: 50,
      maxDailyCostUsd: 5,
      pricingConfigured: false,
    },
  };
}

export async function saveContinuityBible(
  accessToken: string | null,
  bookId: string,
  continuity: BookContinuity,
): Promise<BookContinuityRecord> {
  if (accessToken) {
    const res = await apiRequest<{ continuity: BookContinuityRecord }>(
      `/api/books/${bookId}/writer/continuity`,
      { method: 'PUT', accessToken, body: continuity },
    );
    return res.continuity;
  }

  const map = readJsonMap<BookContinuityRecord>(LOCAL_CONTINUITY_KEY);
  const saved: BookContinuityRecord = {
    ...createEmptyContinuity(),
    ...continuity,
    book_id: bookId,
    updated_at: new Date().toISOString(),
  };
  map[bookId] = saved;
  writeJsonMap(LOCAL_CONTINUITY_KEY, map);
  return saved;
}

export async function listPageDrafts(
  accessToken: string | null,
  bookId: string,
  planPageId: string,
): Promise<WriterDraftRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ drafts: WriterDraftRecord[] }>(
      `/api/books/${bookId}/writer/pages/${encodeURIComponent(planPageId)}/drafts`,
      { accessToken },
    );
    return res.drafts ?? [];
  }

  return getLocalDraftsForBook(bookId)
    .filter((d) => d.plan_page_id === planPageId)
    .sort((a, b) => b.version_number - a.version_number);
}

export async function saveManualDraft(
  accessToken: string | null,
  book: BookRecord,
  planPageId: string,
  payload: {
    structured_content: WriterPageContent;
    tone: WriterTone;
    instructions_used?: string;
    parent_draft_id?: string | null;
    provenance?: ContentProvenance;
    section_id?: string | null;
  },
): Promise<WriterDraftRecord> {
  if (accessToken) {
    const res = await apiRequest<{ draft: WriterDraftRecord }>(
      `/api/books/${book.id}/writer/pages/${encodeURIComponent(planPageId)}/drafts`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.draft;
  }

  const { plan } = await loadBookPlan(null, book.id);
  const planPage = plan?.pages.find((p) => p.id === planPageId);
  if (!planPage) {
    throw new Error('This page does not belong to the book plan.');
  }

  const all = getLocalDraftsForBook(book.id);
  const pageDrafts = all
    .filter((d) => d.plan_page_id === planPageId)
    .sort((a, b) => b.version_number - a.version_number);
  const latest = pageDrafts[0] ?? null;
  const nextVersion = latest ? latest.version_number + 1 : 1;

  const provenance: ContentProvenance =
    payload.provenance ??
    (latest && (latest.provenance === 'ai_generated' || latest.provenance === 'ai_assisted')
      ? 'human_edited'
      : 'human_created');

  const metrics = computeReadingMetrics(payload.structured_content);
  const validationReport = validateChildrenContent(payload.structured_content, {
    targetAgeGroup: book.target_age_group,
    targetDensity: planPage.density,
    requiresAnswerKey: planPage.requires_answer_key,
    learningObjectiveTitle: planPage.learning_objective_id ?? undefined,
    pagePurpose: planPage.purpose,
    activityType: planPage.activity_type,
    bookFormat: book.book_format,
    interiorType: book.interior_type,
    isAiGenerated: false,
  });

  const created: WriterDraftRecord = {
    id: makeId('draft'),
    book_id: book.id,
    plan_page_id: planPageId,
    section_id: payload.section_id ?? planPage.section_id ?? null,
    version_number: nextVersion,
    parent_draft_id: payload.parent_draft_id ?? latest?.id ?? null,
    generation_id: null,
    plan_revision: plan?.revision_number ?? null,
    action_type: 'manual',
    status: 'draft',
    is_current_accepted: false,
    provenance,
    tone: payload.tone,
    instructions_used: payload.instructions_used ?? '',
    structured_content: payload.structured_content,
    plain_text_summary: flattenWriterContentToText(payload.structured_content).slice(0, 500),
    word_count: metrics.wordCount,
    char_count: metrics.charCount,
    reading_metrics: metrics,
    validation_report: validationReport,
    created_at: new Date().toISOString(),
  };

  all.push(created);
  saveLocalDraftsForBook(book.id, all);
  return created;
}

export async function generatePageDraft(
  accessToken: string | null,
  bookId: string,
  planPageId: string,
  payload: {
    action: WriterAction;
    tone: WriterTone;
    custom_instructions?: string;
    vocabulary_limit?: string;
    source_draft_id?: string | null;
    target_word_count?: number;
    section_id?: string | null;
  },
): Promise<{ draft: WriterDraftRecord; validationReport: ContentValidationReport }> {
  if (!accessToken) {
    throw new Error(
      'AI generation requires a signed-in Supabase session and a server-side GEMINI_API_KEY. Local mode does not fabricate AI output — write or edit content manually instead.',
    );
  }

  return apiRequest<{ draft: WriterDraftRecord; validationReport: ContentValidationReport }>(
    `/api/books/${bookId}/writer/pages/${encodeURIComponent(planPageId)}/generate`,
    { method: 'POST', accessToken, body: payload },
  );
}

export async function generateSectionDrafts(
  accessToken: string | null,
  bookId: string,
  sectionId: string,
  payload: {
    tone: WriterTone;
    custom_instructions?: string;
    max_pages?: number;
    skip_accepted?: boolean;
  },
): Promise<{ processed: number; results: SectionBatchResultItem[] }> {
  if (!accessToken) {
    throw new Error(
      'Section AI drafting requires a signed-in Supabase session and a server-side GEMINI_API_KEY. Local mode does not simulate AI generation.',
    );
  }

  return apiRequest<{ processed: number; results: SectionBatchResultItem[] }>(
    `/api/books/${bookId}/writer/sections/${encodeURIComponent(sectionId)}/generate`,
    { method: 'POST', accessToken, body: payload },
  );
}

export async function updateDraftStatus(
  accessToken: string | null,
  bookId: string,
  draftId: string,
  action: 'accept' | 'reject' | 'in_review',
): Promise<{ draft?: WriterDraftRecord; accepted?: boolean }> {
  if (accessToken) {
    return apiRequest<{ draft?: WriterDraftRecord; accepted?: boolean }>(
      `/api/books/${bookId}/writer/drafts/${draftId}/status`,
      { method: 'POST', accessToken, body: { action, override_warnings: true } },
    );
  }

  const all = getLocalDraftsForBook(bookId);
  const target = all.find((d) => d.id === draftId);
  if (!target) throw new Error('Draft version not found.');

  if (action === 'accept') {
    if ((target.validation_report?.errorCount ?? 0) > 0) {
      throw new Error(
        'This draft contains unresolved hard safety or quality errors. Edit manually to fix them before accepting.',
      );
    }
    const updated = all.map((d) => {
      if (d.plan_page_id !== target.plan_page_id) return d;
      if (d.id === target.id) {
        return { ...d, status: 'accepted' as const, is_current_accepted: true };
      }
      if (d.is_current_accepted) {
        return { ...d, status: 'superseded' as const, is_current_accepted: false };
      }
      return d;
    });
    saveLocalDraftsForBook(bookId, updated);
    const saved = updated.find((d) => d.id === draftId);
    return { draft: saved, accepted: true };
  }

  const nextStatus = action === 'reject' ? 'rejected' : 'in_review';
  const updated = all.map((d) =>
    d.id === draftId ? { ...d, status: nextStatus as 'rejected' | 'in_review', is_current_accepted: false } : d,
  );
  saveLocalDraftsForBook(bookId, updated);
  return { draft: updated.find((d) => d.id === draftId) };
}

export async function restoreDraftVersion(
  accessToken: string | null,
  bookId: string,
  draftId: string,
): Promise<WriterDraftRecord> {
  if (accessToken) {
    const res = await apiRequest<{ draft: WriterDraftRecord }>(
      `/api/books/${bookId}/writer/drafts/${draftId}/restore`,
      { method: 'POST', accessToken },
    );
    return res.draft;
  }

  const all = getLocalDraftsForBook(bookId);
  const target = all.find((d) => d.id === draftId);
  if (!target) throw new Error('Draft version not found.');

  const maxVersion = all
    .filter((d) => d.plan_page_id === target.plan_page_id)
    .reduce((max, d) => Math.max(max, d.version_number), 0);

  const restored: WriterDraftRecord = {
    ...target,
    id: makeId('draft'),
    version_number: maxVersion + 1,
    parent_draft_id: target.id,
    action_type: 'restore',
    status: 'draft',
    is_current_accepted: false,
    instructions_used: `Restored from v${target.version_number}`,
    created_at: new Date().toISOString(),
  };

  all.push(restored);
  saveLocalDraftsForBook(bookId, all);
  return restored;
}

export async function loadWriterUsage(
  accessToken: string | null,
  bookId: string,
): Promise<WriterUsageResponse> {
  if (accessToken) {
    return apiRequest<WriterUsageResponse>(`/api/books/${bookId}/writer/usage`, { accessToken });
  }

  return {
    usage: {
      userGenerationsToday: 0,
      bookGenerationsToday: 0,
      userCostTodayUsd: 0,
      maxGenerationsPerUserDay: 120,
      maxGenerationsPerBookDay: 50,
      maxDailyCostUsd: 5,
      pricingConfigured: false,
    },
    provider: {
      provider: 'gemini',
      model: 'server-configured',
      configured: false,
      pricingConfigured: false,
      costNotice:
        'AI usage tracking and server-side generation require an authenticated Supabase session and server-side GEMINI_API_KEY.',
    },
    history: [],
  };
}

export async function validateDraftContent(
  accessToken: string | null,
  book: BookRecord,
  content: WriterPageContent,
  planPageId?: string,
): Promise<ContentValidationReport> {
  if (accessToken) {
    const res = await apiRequest<{ report: ContentValidationReport }>(
      `/api/books/${book.id}/writer/validate`,
      {
        method: 'POST',
        accessToken,
        body: { structured_content: content, plan_page_id: planPageId },
      },
    );
    return res.report;
  }

  const { plan } = await loadBookPlan(null, book.id);
  const planPage = planPageId ? plan?.pages.find((p) => p.id === planPageId) : undefined;
  return validateChildrenContent(content, {
    targetAgeGroup: book.target_age_group,
    targetDensity: planPage?.density,
    requiresAnswerKey: planPage?.requires_answer_key,
    learningObjectiveTitle: planPage?.learning_objective_id ?? undefined,
    pagePurpose: planPage?.purpose,
    activityType: planPage?.activity_type,
    bookFormat: book.book_format,
    interiorType: book.interior_type,
    isAiGenerated: false,
  });
}
