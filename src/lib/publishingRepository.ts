import {
  AMAZON_MARKETPLACES,
  KDP_LISTING_RULESET,
  PUBLISHING_PROFILES,
  analyzeDescriptionQuality,
  analyzeKeywords,
  evaluatePublishingReadiness,
  normalizeChecklist,
  validateIsbn,
} from '../../shared/publishingSchemas.ts';
import type {
  AiPublishingTaskType,
  PublishingMarketplaceRecord,
  PublishingMetadataRecord,
  PublishingOverviewResponse,
  PublishingStatus,
  PublishingStatusHistoryRecord,
} from '../types/phase9.ts';
import type { BookRecord } from '../types/studio.ts';

function localKey(bookId: string) {
  return `myboo:phase9:publishing:${bookId}`;
}

interface LocalPublishingStore {
  metadata: PublishingMetadataRecord;
  marketplaces: PublishingMarketplaceRecord[];
  statusHistory: PublishingStatusHistoryRecord[];
  versions: Array<{
    id: string;
    version_number: number;
    change_summary: string;
    description_text: string;
    source_kind: 'manual' | 'restore' | 'ai_approved';
    snapshot: PublishingMetadataRecord;
    created_at: string;
  }>;
}

function defaultLocalMetadata(book: BookRecord): PublishingMetadataRecord {
  return {
    publishing_profile:
      book.book_format === 'hardcover' ? 'amazon_kdp_hardcover' : 'amazon_kdp_paperback',
    title: book.title || '',
    subtitle: book.subtitle || '',
    author_name: book.author_name || '',
    contributors: [],
    publisher_imprint: book.publisher_name || '',
    description: book.description || '',
    reading_age_min: null,
    reading_age_max: null,
    grade_range: '',
    language: book.language || 'en',
    edition_number: 1,
    series_name: '',
    series_volume: '',
    planned_publication_date: null,
    isbn: book.isbn || '',
    isbn_source: book.isbn ? 'user_owned' : 'pending',
    isbn_format: validateIsbn(book.isbn).format ?? '',
    isbn_assigned_date: null,
    keywords: (book.keywords ?? []).map((term: string) => ({
      term,
      relevance: 'medium' as const,
      intent: '',
      sourceType: 'user_research' as const,
      sourceNote: '',
      researchedDate: '',
    })),
    categories_detail: [],
    subjects: [],
    primary_marketplace: 'amazon.com',
    pricing_notes: '',
    ai_disclosure_status: 'unknown',
    ai_disclosure_notes: '',
    external_book_url: '',
    external_identifier: '',
    publishing_status: 'draft',
    published_at: null,
    revision_number: 1,
    checklist: normalizeChecklist([]),
    updated_at: null,
  };
}

function readLocalStore(book: BookRecord): LocalPublishingStore {
  try {
    const raw = localStorage.getItem(localKey(book.id));
    if (raw) {
      const parsed = JSON.parse(raw) as LocalPublishingStore;
      return {
        ...parsed,
        metadata: {
          ...defaultLocalMetadata(book),
          ...parsed.metadata,
          checklist: normalizeChecklist(parsed.metadata?.checklist),
        },
        marketplaces: parsed.marketplaces ?? [],
        statusHistory: parsed.statusHistory ?? [],
        versions: parsed.versions ?? [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    metadata: defaultLocalMetadata(book),
    marketplaces: [],
    statusHistory: [],
    versions: [],
  };
}

function writeLocalStore(bookId: string, store: LocalPublishingStore) {
  localStorage.setItem(localKey(bookId), JSON.stringify(store));
}

async function apiJson<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) {
    throw new Error(body.message || body.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export async function loadPublishingOverview(
  book: BookRecord,
  isCloud: boolean,
  accessToken: string | null,
): Promise<PublishingOverviewResponse> {
  if (isCloud && accessToken) {
    return apiJson<PublishingOverviewResponse>(
      `/api/books/${book.id}/publishing/overview`,
      accessToken,
    );
  }
  const store = readLocalStore(book);
  const metadata = store.metadata;
  return {
    book: {
      id: book.id,
      title: book.title,
      subtitle: book.subtitle,
      book_format: book.book_format,
      trim_size: book.trim_size,
      interior_type: book.interior_type,
      paper_type: book.paper_type,
      ink_type: book.ink_type,
      bleed_config: book.bleed_config,
      target_page_count: book.target_page_count,
    },
    metadata,
    descriptionAnalysis: analyzeDescriptionQuality(
      metadata.description,
      metadata.reading_age_min,
      metadata.reading_age_max,
    ),
    keywordAnalysis: analyzeKeywords(metadata.keywords, metadata.title, metadata.subtitle),
    isbnValidation: validateIsbn(metadata.isbn),
    readiness: evaluatePublishingReadiness({
      publishingProfile: metadata.publishing_profile,
      bookFormat: book.book_format,
      title: metadata.title,
      authorName: metadata.author_name,
      description: metadata.description,
      language: metadata.language,
      readingAgeMin: metadata.reading_age_min,
      readingAgeMax: metadata.reading_age_max,
      isbn: metadata.isbn,
      isbnSource: metadata.isbn_source,
      keywords: metadata.keywords,
      categoriesDetail: metadata.categories_detail,
      aiDisclosureStatus: metadata.ai_disclosure_status,
      kdpValid: true,
      kdpErrorSummary: null,
      approvalGateState: 'qc_missing',
      currentSourceFingerprint: 'local-preview',
      exports: [],
    }),
    production: {
      sourceFingerprint: 'local-preview',
      approvalGateState: 'qc_missing',
      kdpValid: true,
      kdpErrors: [],
      latestQcReport: null,
      latestApproval: null,
      exports: [],
    },
    marketplaces: store.marketplaces,
    statusHistory: store.statusHistory,
    versions: store.versions,
    aiSuggestions: [],
    aiConfigured: false,
    ruleset: KDP_LISTING_RULESET,
    profiles: PUBLISHING_PROFILES,
    supportedMarketplaces: AMAZON_MARKETPLACES,
    manualSubmissionDisclaimer:
      'Local preview mode saves drafts in your browser only. Sign in with Supabase cloud storage to verify Phase 8 final PDFs, QC approvals, and use server-side AI publishing assistance.',
  };
}

export async function savePublishingMetadata(
  book: BookRecord,
  payload: Partial<PublishingMetadataRecord> & { change_summary?: string },
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(`/api/books/${book.id}/publishing/metadata`, accessToken, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return;
  }
  const store = readLocalStore(book);
  const isbnRes = payload.isbn !== undefined ? validateIsbn(payload.isbn) : null;
  if (isbnRes && !isbnRes.valid) throw new Error(isbnRes.error ?? 'Invalid ISBN.');
  const { change_summary, ...rest } = payload;
  const nextMeta: PublishingMetadataRecord = {
    ...store.metadata,
    ...rest,
    ...(isbnRes ? { isbn: isbnRes.normalized, isbn_format: isbnRes.format ?? '' } : {}),
    revision_number: store.metadata.revision_number + 1,
    updated_at: new Date().toISOString(),
  };
  store.metadata = nextMeta;
  store.versions.unshift({
    id: `local-v-${Date.now()}`,
    version_number: (store.versions[0]?.version_number ?? 0) + 1,
    change_summary: change_summary || 'Saved local draft',
    description_text: nextMeta.description,
    source_kind: 'manual',
    snapshot: structuredClone(nextMeta),
    created_at: new Date().toISOString(),
  });
  writeLocalStore(book.id, store);
}

export async function restorePublishingVersion(
  book: BookRecord,
  versionId: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(`/api/books/${book.id}/publishing/versions/${versionId}/restore`, accessToken, {
      method: 'POST',
    });
    return;
  }
  const store = readLocalStore(book);
  const target = store.versions.find((v) => v.id === versionId);
  if (!target) throw new Error('Version not found.');
  store.metadata = {
    ...target.snapshot,
    publishing_status: store.metadata.publishing_status,
    checklist: store.metadata.checklist,
    revision_number: store.metadata.revision_number + 1,
    updated_at: new Date().toISOString(),
  };
  store.versions.unshift({
    id: `local-v-${Date.now()}`,
    version_number: (store.versions[0]?.version_number ?? 0) + 1,
    change_summary: `Restored from v${target.version_number}`,
    description_text: store.metadata.description,
    source_kind: 'restore',
    snapshot: structuredClone(store.metadata),
    created_at: new Date().toISOString(),
  });
  writeLocalStore(book.id, store);
}

export async function savePublishingChecklist(
  book: BookRecord,
  items: Array<{ id: string; state: 'not_started' | 'in_progress' | 'completed' | 'needs_attention'; note: string }>,
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(`/api/books/${book.id}/publishing/checklist`, accessToken, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
    return;
  }
  const store = readLocalStore(book);
  const byId = new Map(items.map((i) => [i.id, i]));
  const nowIso = new Date().toISOString();
  store.metadata.checklist = store.metadata.checklist.map((item) => {
    const upd = byId.get(item.id);
    if (!upd) return item;
    return {
      ...item,
      state: upd.state,
      note: upd.note,
      completed_at: upd.state === 'completed' ? item.completed_at ?? nowIso : null,
    };
  });
  writeLocalStore(book.id, store);
}

export async function upsertMarketplace(
  book: BookRecord,
  marketplaceCode: string,
  payload: Omit<PublishingMarketplaceRecord, 'id' | 'book_id' | 'marketplace_code' | 'updated_at'>,
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(
      `/api/books/${book.id}/publishing/marketplaces/${encodeURIComponent(marketplaceCode)}`,
      accessToken,
      { method: 'PUT', body: JSON.stringify(payload) },
    );
    return;
  }
  const store = readLocalStore(book);
  const idx = store.marketplaces.findIndex((m) => m.marketplace_code === marketplaceCode);
  const rec: PublishingMarketplaceRecord = {
    id: idx >= 0 ? store.marketplaces[idx].id : `local-mp-${Date.now()}`,
    book_id: book.id,
    marketplace_code: marketplaceCode,
    ...payload,
    updated_at: new Date().toISOString(),
  };
  if (idx >= 0) store.marketplaces[idx] = rec;
  else store.marketplaces.push(rec);
  writeLocalStore(book.id, store);
}

export async function deleteMarketplace(
  book: BookRecord,
  marketplaceCode: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(
      `/api/books/${book.id}/publishing/marketplaces/${encodeURIComponent(marketplaceCode)}`,
      accessToken,
      { method: 'DELETE' },
    );
    return;
  }
  const store = readLocalStore(book);
  store.marketplaces = store.marketplaces.filter((m) => m.marketplace_code !== marketplaceCode);
  writeLocalStore(book.id, store);
}

export async function transitionPublishingStatus(
  book: BookRecord,
  payload: {
    to_status: PublishingStatus;
    note: string;
    marketplace_code: string;
    external_book_url: string;
    external_identifier: string;
  },
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiJson(`/api/books/${book.id}/publishing/status`, accessToken, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return;
  }
  const store = readLocalStore(book);
  const fromStatus = store.metadata.publishing_status;
  store.metadata.publishing_status = payload.to_status;
  if (payload.external_book_url) store.metadata.external_book_url = payload.external_book_url;
  if (payload.external_identifier) store.metadata.external_identifier = payload.external_identifier;
  store.statusHistory.unshift({
    id: `local-st-${Date.now()}`,
    from_status: fromStatus,
    to_status: payload.to_status,
    note: payload.note,
    isbn_snapshot: store.metadata.isbn,
    marketplace_code: payload.marketplace_code || store.metadata.primary_marketplace,
    edition_number: store.metadata.edition_number,
    interior_export_id: null,
    cover_export_id: null,
    external_book_url: payload.external_book_url,
    external_identifier: payload.external_identifier,
    created_at: new Date().toISOString(),
  });
  writeLocalStore(book.id, store);
}

export async function requestPublishingAiAssist(
  bookId: string,
  taskType: AiPublishingTaskType,
  focusNote: string,
  accessToken: string,
): Promise<void> {
  await apiJson(`/api/books/${bookId}/publishing/ai-assist`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ task_type: taskType, focus_note: focusNote }),
  });
}

export async function reviewPublishingAiSuggestion(
  bookId: string,
  suggestionId: string,
  decision: 'approved' | 'rejected',
  reviewNote: string,
  applyToDescription: boolean,
  accessToken: string,
): Promise<void> {
  await apiJson(
    `/api/books/${bookId}/publishing/ai-suggestions/${suggestionId}/review`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        decision,
        review_note: reviewNote,
        apply_to_description: applyToDescription,
      }),
    },
  );
}
