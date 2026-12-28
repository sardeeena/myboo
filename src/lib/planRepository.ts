import { bookPlanUpsertSchema } from '../../shared/bookSchemas.ts';
import { apiRequest } from './apiClient.ts';
import type {
  BookPlanApprovalEntry,
  BookPlanConcept,
  BookPlanRecord,
  BookSection,
  LearningObjective,
  PlannedPage,
} from '../types/phase3.ts';

const LOCAL_PLANS_KEY = 'myboo_studio_local_plans_v1';
const LOCAL_APPROVALS_KEY = 'myboo_studio_local_plan_approvals_v1';

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export function createDefaultBookPlanConcept(): BookPlanConcept {
  return {
    educational_purpose: '',
    core_learning_promise: '',
    audience_notes: '',
    differentiation: '',
    reading_level: 'Pre-reader / Early Learner',
    front_matter_pages: 4,
    back_matter_pages: 2,
    answer_key_pages: 0,
  };
}

/** Ensures sequential 1..N page numbering after reordering, inserting, or deleting pages. */
export function renumberPlannedPages(pages: PlannedPage[]): PlannedPage[] {
  return pages.map((page, index) => ({
    ...page,
    page_number: index + 1,
  }));
}

export function hasSignificantLocalPlanChanges(
  previous: BookPlanRecord | null,
  next: { objectives: LearningObjective[]; sections: BookSection[]; pages: PlannedPage[] },
): boolean {
  if (!previous) return false;
  return (
    JSON.stringify(previous.objectives) !== JSON.stringify(next.objectives) ||
    JSON.stringify(previous.sections) !== JSON.stringify(next.sections) ||
    JSON.stringify(previous.pages) !== JSON.stringify(next.pages)
  );
}

export async function loadBookPlan(
  accessToken: string | null,
  bookId: string,
): Promise<{ plan: BookPlanRecord | null; approvals: BookPlanApprovalEntry[] }> {
  if (accessToken) {
    return apiRequest<{ plan: BookPlanRecord | null; approvals: BookPlanApprovalEntry[] }>(
      `/api/books/${encodeURIComponent(bookId)}/plan`,
      { accessToken },
    );
  }
  const plans = readJson<BookPlanRecord[]>(LOCAL_PLANS_KEY, []);
  const plan = plans.find((p) => p.book_id === bookId) ?? null;
  const approvals = readJson<BookPlanApprovalEntry[]>(LOCAL_APPROVALS_KEY, [])
    .filter((a) => a.book_id === bookId)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return { plan, approvals };
}

export async function saveBookPlan(
  accessToken: string | null,
  bookId: string,
  draft: {
    concept: BookPlanConcept;
    objectives: LearningObjective[];
    sections: BookSection[];
    pages: PlannedPage[];
    notes: string;
  },
): Promise<{ plan: BookPlanRecord; invalidatedApproval: boolean }> {
  const normalizedPages = renumberPlannedPages(draft.pages);
  const parsed = bookPlanUpsertSchema.safeParse({
    ...draft,
    pages: normalizedPages,
  });
  if (!parsed.success) {
    throw new Error('Please check your book plan fields and try again.');
  }

  if (accessToken) {
    return apiRequest<{ plan: BookPlanRecord; invalidatedApproval: boolean }>(
      `/api/books/${encodeURIComponent(bookId)}/plan`,
      { method: 'PUT', accessToken, body: parsed.data },
    );
  }

  const now = new Date().toISOString();
  const plans = readJson<BookPlanRecord[]>(LOCAL_PLANS_KEY, []);
  const existing = plans.find((p) => p.book_id === bookId) ?? null;

  const significant = hasSignificantLocalPlanChanges(existing, parsed.data);
  const invalidatedApproval = Boolean(
    existing && existing.approval_status === 'approved' && significant,
  );
  const nextRevision = existing ? existing.revision_number + 1 : 1;

  const saved: BookPlanRecord = {
    id: existing?.id ?? uid('plan'),
    book_id: bookId,
    concept: parsed.data.concept,
    objectives: parsed.data.objectives,
    sections: parsed.data.sections,
    pages: parsed.data.pages,
    notes: parsed.data.notes,
    revision_number: nextRevision,
    approval_status: invalidatedApproval
      ? 'changes_requiring_reapproval'
      : (existing?.approval_status ?? 'draft'),
    approved_revision: existing?.approved_revision ?? null,
    approved_at: existing?.approved_at ?? null,
    approval_note: existing?.approval_note ?? '',
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  const nextPlans = existing
    ? plans.map((p) => (p.book_id === bookId ? saved : p))
    : [saved, ...plans];
  writeJson(LOCAL_PLANS_KEY, nextPlans);

  if (invalidatedApproval) {
    const approvals = readJson<BookPlanApprovalEntry[]>(LOCAL_APPROVALS_KEY, []);
    writeJson(LOCAL_APPROVALS_KEY, [
      {
        id: uid('appr'),
        plan_id: saved.id,
        book_id: bookId,
        revision_number: nextRevision,
        action: 'invalidated_by_edit',
        note: 'Structural changes modified an approved plan; re-approval is required before AI writing.',
        created_at: now,
      },
      ...approvals,
    ]);
  }

  return { plan: saved, invalidatedApproval };
}

export async function transitionPlanApproval(
  accessToken: string | null,
  bookId: string,
  action: 'request_review' | 'approve' | 'reopen',
  note: string,
): Promise<BookPlanRecord> {
  if (accessToken) {
    const res = await apiRequest<{ plan: BookPlanRecord }>(
      `/api/books/${encodeURIComponent(bookId)}/plan/approval`,
      { method: 'POST', accessToken, body: { action, note } },
    );
    return res.plan;
  }

  const now = new Date().toISOString();
  const plans = readJson<BookPlanRecord[]>(LOCAL_PLANS_KEY, []);
  const existing = plans.find((p) => p.book_id === bookId);
  if (!existing) throw new Error('Save the book plan before updating approval status.');

  if (action === 'approve' && existing.pages.length === 0) {
    throw new Error('Cannot approve an empty page outline. Add at least one planned page first.');
  }

  const updated: BookPlanRecord = {
    ...existing,
    approval_status:
      action === 'approve'
        ? 'approved'
        : action === 'request_review'
          ? 'review_required'
          : 'draft',
    approved_revision: action === 'approve' ? existing.revision_number : null,
    approved_at: action === 'approve' ? now : null,
    approval_note: action === 'approve' ? note.trim() : existing.approval_note,
    updated_at: now,
  };

  writeJson(
    LOCAL_PLANS_KEY,
    plans.map((p) => (p.book_id === bookId ? updated : p)),
  );
  const approvals = readJson<BookPlanApprovalEntry[]>(LOCAL_APPROVALS_KEY, []);
  writeJson(LOCAL_APPROVALS_KEY, [
    {
      id: uid('appr'),
      plan_id: updated.id,
      book_id: bookId,
      revision_number: updated.revision_number,
      action,
      note: note.trim(),
      created_at: now,
    },
    ...approvals,
  ]);
  return updated;
}
