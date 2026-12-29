import {
  BUILT_IN_QC_PROFILES,
  type QcFindingState,
  type QcFindingStateRecord,
  type QcHistoryEntry,
  type QcModule,
  type QcProfileConfig,
  type QcSeverity,
  type QcSuggestionRecord,
  type QcSuggestionStatus,
} from '../../shared/qcSchemas.ts';
import {
  evaluateBookQuality,
  type QcCharacterInput,
  type QcCoverInput,
  type QcIllustrationInput,
  type QcPageInput,
  type QcPlanInput,
  type QcResearchInput,
  type QcVisualRefInput,
  type QcWriterDraftInput,
} from '../../shared/qcEngine.ts';
import { loadCoverOverview } from './coverPdfRepository.ts';
import { loadIllustrationOverview } from './illustrationRepository.ts';
import { loadDesignerOverview } from './pageDesignerRepository.ts';
import { loadBookPlan } from './planRepository.ts';
import { listResearchRecords } from './researchRepository.ts';
import { loadWriterOverview } from './writerRepository.ts';
import type { QcOverviewResponse, QcRunResponse } from '../types/qc.ts';
import type { BookRecord } from '../types/studio.ts';

const LOCAL_KEY_PREFIX = 'myboo_qc_v1_';

interface LocalQcStore {
  profile: QcProfileConfig;
  history: QcHistoryEntry[];
  findingStates: QcFindingStateRecord[];
  suggestions: QcSuggestionRecord[];
}

function readLocalStore(bookId: string): LocalQcStore {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_KEY_PREFIX}${bookId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalQcStore>;
      return {
        profile: parsed.profile ?? { ...BUILT_IN_QC_PROFILES.kdp_print_strict },
        history: Array.isArray(parsed.history) ? parsed.history : [],
        findingStates: Array.isArray(parsed.findingStates) ? parsed.findingStates : [],
        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    profile: { ...BUILT_IN_QC_PROFILES.kdp_print_strict },
    history: [],
    findingStates: [],
    suggestions: [],
  };
}

function writeLocalStore(bookId: string, store: LocalQcStore): void {
  try {
    window.localStorage.setItem(`${LOCAL_KEY_PREFIX}${bookId}`, JSON.stringify(store));
  } catch {
    // Ignore quota errors
  }
}

async function parseErrorJson(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { message?: string; error?: string };
    return json.message || json.error || fallback;
  } catch {
    return fallback;
  }
}

export async function loadQcOverview(
  book: BookRecord,
  isCloud: boolean,
  accessToken: string | null,
): Promise<QcOverviewResponse> {
  if (isCloud && accessToken) {
    const res = await fetch(`/api/books/${encodeURIComponent(book.id)}/qc/overview`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error(await parseErrorJson(res, 'Could not load Quality Control overview.'));
    }
    return (await res.json()) as QcOverviewResponse;
  }

  const store = readLocalStore(book.id);
  return {
    profile: store.profile,
    builtInProfiles: Object.values(BUILT_IN_QC_PROFILES),
    latestReport: store.history[0] ?? null,
    history: store.history,
    findingStates: store.findingStates,
    suggestions: store.suggestions,
    aiAdvisor: {
      provider: 'gemini',
      model: 'server-only',
      configured: false,
    },
  };
}

export async function saveQcProfile(
  bookId: string,
  profile: QcProfileConfig,
  isCloud: boolean,
  accessToken: string | null,
): Promise<QcProfileConfig> {
  if (isCloud && accessToken) {
    const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/qc/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(profile),
    });
    if (!res.ok) {
      throw new Error(await parseErrorJson(res, 'Could not save validation profile.'));
    }
    const data = (await res.json()) as { profile: QcProfileConfig };
    return data.profile;
  }

  const store = readLocalStore(bookId);
  store.profile = profile;
  writeLocalStore(bookId, store);
  return profile;
}

export async function runBookQualityCheck(
  book: BookRecord,
  isCloud: boolean,
  accessToken: string | null,
  options?: { profileId?: string; profileOverride?: Partial<QcProfileConfig> },
): Promise<QcRunResponse> {
  if (isCloud && accessToken) {
    const res = await fetch(`/api/books/${encodeURIComponent(book.id)}/qc/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        ...(options?.profileId ? { profile_id: options.profileId } : {}),
        ...(options?.profileOverride ? { profile_override: options.profileOverride } : {}),
      }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorJson(res, 'Quality Control run failed.'));
    }
    return (await res.json()) as QcRunResponse;
  }

  // Local Dev Mode: load real book data across all 6 studio modules
  const [researchRes, planRes, writerRes, illRes, designerRes, coverRes] = await Promise.all([
    listResearchRecords(null, book.id).catch(() => []),
    loadBookPlan(null, book.id).catch(() => null),
    loadWriterOverview(null, book).catch(() => null),
    loadIllustrationOverview(null, book).catch(() => null),
    loadDesignerOverview(null, book).catch(() => null),
    loadCoverOverview(book, false, null).catch(() => null),
  ]);

  const store = readLocalStore(book.id);
  const baseProfile = options?.profileId
    ? (Object.values(BUILT_IN_QC_PROFILES).find((p) => p.profile_id === options.profileId) ?? store.profile)
    : store.profile;
  const activeProfile: QcProfileConfig = options?.profileOverride
    ? { ...baseProfile, ...options.profileOverride }
    : baseProfile;

  const research: QcResearchInput[] = (Array.isArray(researchRes) ? researchRes : []).map((r) => ({
    id: r.id,
    title: r.topic || r.source_title || 'Research note',
    source_type: r.source_kind ?? null,
    source_url: r.source_url ?? null,
    verification_status: r.confidence === 'unverified' ? 'unverified' : r.source_kind ?? null,
    summary: r.notes ?? null,
  }));

  const planObj = planRes as Record<string, unknown> | null;
  const plan: QcPlanInput | null = planObj
    ? {
        id: typeof planObj.id === 'string' ? planObj.id : undefined,
        status: typeof planObj.status === 'string' ? planObj.status : null,
        approval_status: typeof planObj.approval_status === 'string' ? planObj.approval_status : null,
        sections: Array.isArray(planObj.sections) ? (planObj.sections as QcPlanInput['sections']) : [],
        target_page_count:
          typeof planObj.target_page_count === 'number' ? planObj.target_page_count : null,
      }
    : null;

  const writerObj = writerRes as Record<string, unknown> | null;
  const continuity = (writerObj?.continuity ?? null) as { characters?: QcCharacterInput[] } | null;
  const characters: QcCharacterInput[] = Array.isArray(continuity?.characters)
    ? continuity.characters
    : [];
  const rawDrafts = Array.isArray(writerObj?.drafts)
    ? (writerObj.drafts as Record<string, unknown>[])
    : [];
  const drafts: QcWriterDraftInput[] = rawDrafts.map((d) => ({
    id: String(d.id ?? ''),
    page_number: typeof d.page_number === 'number' ? d.page_number : null,
    page_id: typeof d.page_id === 'string' ? d.page_id : null,
    title: typeof d.title === 'string' ? d.title : null,
    status: typeof d.status === 'string' ? d.status : null,
    content: (d.content ?? null) as QcWriterDraftInput['content'],
    is_ai_generated: Boolean(d.is_ai_generated ?? d.provenance === 'ai_generated'),
  }));

  const illObj = illRes as Record<string, unknown> | null;
  const rawIlls = Array.isArray(illObj?.illustrations)
    ? (illObj.illustrations as Record<string, unknown>[])
    : [];
  const illustrations: QcIllustrationInput[] = rawIlls.map((ill) => ({
    id: String(ill.id ?? ''),
    title: typeof ill.title === 'string' ? ill.title : null,
    mime_type: typeof ill.mime_type === 'string' ? ill.mime_type : null,
    width_px: typeof ill.width_px === 'number' ? ill.width_px : null,
    height_px: typeof ill.height_px === 'number' ? ill.height_px : null,
    file_size_bytes: typeof ill.file_size_bytes === 'number' ? ill.file_size_bytes : null,
    sha256_hash: typeof ill.sha256_hash === 'string' ? ill.sha256_hash : null,
    placement_mode: (ill.placement_mode ?? 'half_page') as QcIllustrationInput['placement_mode'],
    status: typeof ill.status === 'string' ? ill.status : null,
    approval_status: typeof ill.approval_status === 'string' ? ill.approval_status : null,
    is_ai_generated: Boolean(ill.is_ai_generated),
    has_character_ref: Boolean(ill.character_ref_id),
    has_style_profile: Boolean(ill.style_id),
    page_id: typeof ill.page_id === 'string' ? ill.page_id : null,
    page_number: typeof ill.page_number === 'number' ? ill.page_number : null,
  }));

  const rawRefs = Array.isArray(illObj?.characterRefs)
    ? (illObj.characterRefs as Record<string, unknown>[])
    : [];
  const visualRefs: QcVisualRefInput[] = rawRefs.map((r) => ({
    id: String(r.id ?? ''),
    character_name: typeof r.character_name === 'string' ? r.character_name : null,
    status: typeof r.status === 'string' ? r.status : null,
    approval_status: typeof r.approval_status === 'string' ? r.approval_status : null,
  }));

  const designerPages = Array.isArray(designerRes?.pages) ? designerRes.pages : [];
  const elementsByPage = (designerRes?.elementsByPage ?? {}) as Record<string, QcPageInput['elements']>;
  const pages: QcPageInput[] = designerPages.map((p) => ({
    id: p.id,
    page_number: p.page_number,
    title: p.title,
    page_type: p.page_type ?? null,
    approval_status: p.approval_status ?? null,
    bleed_enabled: p.bleed_enabled ?? null,
    page_width_pt: p.page_width_pt ?? null,
    page_height_pt: p.page_height_pt ?? null,
    elements: elementsByPage[p.id] ?? [],
  }));

  const cover: QcCoverInput | null = coverRes?.cover
    ? {
        id: coverRes.cover.id,
        title: coverRes.cover.title,
        finish: coverRes.cover.finish,
        elements: coverRes.cover.elements,
        include_barcode_zone: coverRes.cover.include_barcode_zone,
        page_count_override: coverRes.cover.page_count_override,
      }
    : null;

  const report = evaluateBookQuality({
    book: {
      id: book.id,
      title: book.title,
      subtitle: book.subtitle,
      author_name: book.author_name,
      description: book.description,
      book_format: book.book_format,
      interior_type: book.interior_type,
      paper_type: book.paper_type,
      ink_type: book.ink_type,
      trim_size: book.trim_size,
      target_page_count: book.target_page_count,
      bleed_config: book.bleed_config,
      target_age_group: book.target_age_group,
      language: book.language,
      status: book.status,
    },
    research,
    plan,
    characters,
    visualRefs,
    drafts,
    illustrations,
    pages,
    cover,
    profile: activeProfile,
    findingStates: store.findingStates,
  });

  const nextRunNumber =
    store.history.reduce((max, entry) => Math.max(max, entry.run_number), 0) + 1;

  const historyEntry: QcHistoryEntry = {
    id: crypto.randomUUID(),
    book_id: book.id,
    run_number: nextRunNumber,
    spec_version: report.rulesetVersion,
    ruleset_version: report.rulesetVersion,
    profile_id: report.profileId,
    profile_config: report.profileConfig,
    readiness_status: report.readinessStatus,
    blocking_reasons: report.blockingReasons,
    passed_count: report.passedCount,
    warning_count: report.warningCount,
    error_count: report.errorCount,
    info_count: report.infoCount,
    summary: report.summary,
    findings: report.findings,
    source_snapshot_meta: report.sourceSnapshotMeta,
    created_at: report.checkedAt,
  };

  store.history = [historyEntry, ...store.history].slice(0, 30);
  writeLocalStore(book.id, store);

  return { report, historyEntry };
}

export async function updateFindingState(
  bookId: string,
  fingerprint: string,
  payload: {
    status: QcFindingState;
    reason?: string;
    resolution_note?: string;
    finding_title?: string;
    module?: QcModule;
    severity?: QcSeverity;
  },
  isCloud: boolean,
  accessToken: string | null,
): Promise<QcFindingStateRecord> {
  if (isCloud && accessToken) {
    const res = await fetch(
      `/api/books/${encodeURIComponent(bookId)}/qc/findings/${encodeURIComponent(fingerprint)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) {
      throw new Error(await parseErrorJson(res, 'Could not update finding status.'));
    }
    const data = (await res.json()) as { findingState: QcFindingStateRecord };
    return data.findingState;
  }

  const store = readLocalStore(bookId);
  const record: QcFindingStateRecord = {
    book_id: bookId,
    fingerprint,
    status: payload.status,
    dismiss_reason: payload.status === 'dismissed' ? payload.reason ?? '' : '',
    resolution_note: payload.resolution_note ?? '',
    finding_title: payload.finding_title ?? '',
    module: payload.module ?? null,
    severity: payload.severity ?? null,
    reviewed_at: payload.status === 'open' ? null : new Date().toISOString(),
  };
  const idx = store.findingStates.findIndex((s) => s.fingerprint === fingerprint);
  if (idx >= 0) store.findingStates[idx] = record;
  else store.findingStates.push(record);
  writeLocalStore(bookId, store);
  return record;
}

export async function requestQcSuggestion(
  bookId: string,
  fingerprint: string,
  payload: {
    finding_title: string;
    finding_message: string;
    module: QcModule;
    severity: QcSeverity;
    context_excerpt?: string;
    page_number?: number | null;
    page_id?: string | null;
    element_id?: string | null;
  },
  isCloud: boolean,
  accessToken: string | null,
): Promise<QcSuggestionRecord> {
  if (!isCloud || !accessToken) {
    throw new Error(
      'AI-assisted QC suggestions require authenticated Supabase mode and a configured server-side GEMINI_API_KEY.',
    );
  }
  const res = await fetch(
    `/api/books/${encodeURIComponent(bookId)}/qc/findings/${encodeURIComponent(fingerprint)}/suggest`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw new Error(await parseErrorJson(res, 'Could not generate AI improvement suggestion.'));
  }
  const data = (await res.json()) as { suggestion: QcSuggestionRecord };
  return data.suggestion;
}

export async function reviewQcSuggestion(
  bookId: string,
  suggestionId: string,
  decision: Extract<QcSuggestionStatus, 'approved' | 'rejected' | 'applied'>,
  note: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<QcSuggestionRecord> {
  if (isCloud && accessToken) {
    const res = await fetch(
      `/api/books/${encodeURIComponent(bookId)}/qc/suggestions/${encodeURIComponent(suggestionId)}/review`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ decision, note }),
      },
    );
    if (!res.ok) {
      throw new Error(await parseErrorJson(res, 'Could not save suggestion decision.'));
    }
    const data = (await res.json()) as { suggestion: QcSuggestionRecord };
    return data.suggestion;
  }

  const store = readLocalStore(bookId);
  const target = store.suggestions.find((s) => s.id === suggestionId);
  if (!target) throw new Error('Suggestion not found.');
  target.status = decision;
  target.decision_note = note;
  target.reviewed_at = new Date().toISOString();
  if (decision === 'applied') target.applied_at = target.reviewed_at;
  writeLocalStore(bookId, store);
  return target;
}
