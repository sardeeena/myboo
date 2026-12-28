import {
  getPageGeometryPt,
  validatePageLayout,
  type DesignerElement,
  type PageElementInput,
  type PageLayoutValidationReport,
} from '../../shared/pageDesignerSchemas.ts';
import type { KdpSpecInput } from '../../shared/kdpSpecs.ts';
import { apiRequest } from './apiClient.ts';
import { loadIllustrationOverview } from './illustrationRepository.ts';
import {
  PageRevisionConflictError,
  type BookPageRecord,
  type CustomTemplateRecord,
  type DesignerOverviewResponse,
  type PageApprovalStatus,
  type PageVersionRecord,
  type RevisionConflictPayload,
} from '../types/phase6.ts';
import type { BookCategory, BookRecord } from '../types/studio.ts';

const LOCAL_PAGES_KEY = 'myboo_studio_local_pages_v1';
const LOCAL_ELEMENTS_KEY = 'myboo_studio_local_page_elements_v1';
const LOCAL_PAGE_VERSIONS_KEY = 'myboo_studio_local_page_versions_v1';
const LOCAL_TEMPLATES_KEY = 'myboo_studio_local_templates_v1';
const LOCAL_RECOVERY_KEY = 'myboo_studio_local_page_recovery_v1';

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

function readMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeMap<T>(key: string, data: Record<string, T>): void {
  localStorage.setItem(key, JSON.stringify(data));
}

function extractKdpSpec(book: BookRecord): KdpSpecInput {
  return {
    book_format: book.book_format,
    interior_type: book.interior_type,
    paper_type: book.paper_type,
    ink_type: book.ink_type,
    trim_size: book.trim_size,
    target_page_count: book.target_page_count,
    bleed_config: book.bleed_config,
  };
}

function renumberLocalPages(pages: BookPageRecord[]): BookPageRecord[] {
  return [...pages]
    .sort((a, b) => a.page_number - b.page_number)
    .map((p, idx) => ({ ...p, page_number: idx + 1 }));
}

export interface PageRecoverySnapshot {
  pageId: string;
  bookId: string;
  baseRevision: number;
  pagePatch: Partial<BookPageRecord>;
  elements: DesignerElement[];
  savedAt: string;
}

export function saveLocalRecoverySnapshot(snapshot: PageRecoverySnapshot): void {
  const map = readMap<PageRecoverySnapshot>(LOCAL_RECOVERY_KEY);
  map[snapshot.pageId] = snapshot;
  writeMap(LOCAL_RECOVERY_KEY, map);
}

export function loadLocalRecoverySnapshot(pageId: string): PageRecoverySnapshot | null {
  const map = readMap<PageRecoverySnapshot>(LOCAL_RECOVERY_KEY);
  return map[pageId] ?? null;
}

export function clearLocalRecoverySnapshot(pageId: string): void {
  const map = readMap<PageRecoverySnapshot>(LOCAL_RECOVERY_KEY);
  if (pageId in map) {
    delete map[pageId];
    writeMap(LOCAL_RECOVERY_KEY, map);
  }
}

export async function loadDesignerOverview(
  accessToken: string | null,
  book: BookRecord,
): Promise<DesignerOverviewResponse> {
  if (accessToken) {
    return apiRequest<DesignerOverviewResponse>(`/api/books/${book.id}/designer/overview`, {
      accessToken,
    });
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const tplMap = readMap<CustomTemplateRecord[]>(LOCAL_TEMPLATES_KEY);
  const pages = renumberLocalPages(pagesMap[book.id] ?? []);
  const elementsByPage: Record<string, DesignerElement[]> = {};
  for (const p of pages) {
    elementsByPage[p.id] = elMap[p.id] ?? [];
  }
  const illOverview = await loadIllustrationOverview(null, book);

  return {
    book,
    pages,
    elementsByPage,
    illustrations: illOverview.illustrations ?? [],
    templates: tplMap.__all ?? [],
    geometry: getPageGeometryPt(extractKdpSpec(book), 1),
  };
}

export async function createDesignerPage(
  accessToken: string | null,
  book: BookRecord,
  payload: {
    title: string;
    section_title?: string;
    page_type?: string;
    difficulty_level?: string;
    learning_objective?: string;
    template_id?: string | null;
    notes?: string;
    background_spec?: Record<string, unknown>;
    elements?: PageElementInput[];
    bleed_enabled?: boolean | null;
  },
): Promise<{ page: BookPageRecord; elements: DesignerElement[] }> {
  if (accessToken) {
    return apiRequest<{ page: BookPageRecord; elements: DesignerElement[] }>(
      `/api/books/${book.id}/pages`,
      { method: 'POST', accessToken, body: payload },
    );
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const existing = pagesMap[book.id] ?? [];
  const nextNum = existing.length + 1;
  const now = new Date().toISOString();
  const geom = getPageGeometryPt(extractKdpSpec(book), nextNum, payload.bleed_enabled);
  const pageId = makeId();

  const elements: DesignerElement[] = (payload.elements ?? []).map((el, idx) => ({
    ...el,
    id: el.id ?? makeId(),
    page_id: pageId,
    book_id: book.id,
    z_index: el.z_index ?? idx,
  }));

  const page: BookPageRecord = {
    id: pageId,
    book_id: book.id,
    template_id: payload.template_id ?? null,
    page_number: nextNum,
    section_title: payload.section_title ?? '',
    title: payload.title,
    page_type: payload.page_type ?? 'activity',
    difficulty_level: payload.difficulty_level ?? 'beginner',
    learning_objective: payload.learning_objective ?? '',
    background_spec: (payload.background_spec ?? { backgroundColor: '#ffffff' }) as BookPageRecord['background_spec'],
    approval_status: 'draft',
    provenance: 'human_created',
    notes: payload.notes ?? '',
    revision_number: 1,
    page_width_pt: geom.trimWidthPt,
    page_height_pt: geom.trimHeightPt,
    bleed_enabled: payload.bleed_enabled ?? book.bleed_config === 'bleed',
    validation_report: validatePageLayout({
      spec: extractKdpSpec(book),
      pageNumber: nextNum,
      bleedOverride: payload.bleed_enabled,
      storedWidthPt: geom.trimWidthPt,
      storedHeightPt: geom.trimHeightPt,
      elements,
    }),
    created_at: now,
    updated_at: now,
  };

  pagesMap[book.id] = [...existing, page];
  elMap[pageId] = elements;
  writeMap(LOCAL_PAGES_KEY, pagesMap);
  writeMap(LOCAL_ELEMENTS_KEY, elMap);
  return { page, elements };
}

export async function saveDesignerPageLayout(
  accessToken: string | null,
  book: BookRecord,
  pageId: string,
  payload: {
    expected_revision: number | null;
    page_patch: Partial<
      Pick<
        BookPageRecord,
        | 'title'
        | 'section_title'
        | 'page_type'
        | 'difficulty_level'
        | 'learning_objective'
        | 'notes'
        | 'approval_status'
        | 'background_spec'
        | 'page_width_pt'
        | 'page_height_pt'
        | 'bleed_enabled'
      >
    >;
    elements: DesignerElement[];
  },
): Promise<{
  page: BookPageRecord;
  elements: DesignerElement[];
  validationReport: PageLayoutValidationReport;
}> {
  const cleanElements: PageElementInput[] = payload.elements.map((el, idx) => ({
    id: el.id,
    element_type: el.element_type,
    name: el.name ?? '',
    z_index: Number.isInteger(el.z_index) ? el.z_index : idx,
    x: el.x,
    y: el.y,
    width: Math.max(4, el.width),
    height: Math.max(4, el.height),
    rotation: el.rotation ?? 0,
    content: el.content ?? {},
    style: el.style ?? {},
    locked: Boolean(el.locked),
    visible: el.visible !== false,
    group_id: el.group_id ?? null,
    illustration_id: el.illustration_id ?? null,
    provenance: el.provenance ?? 'human_created',
  }));

  if (accessToken) {
    const res = await fetch(`/api/books/${book.id}/pages/${pageId}/layout`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        expected_revision: payload.expected_revision,
        page_patch: payload.page_patch,
        elements: cleanElements,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 409 && json?.error === 'revision_conflict') {
      throw new PageRevisionConflictError(json as RevisionConflictPayload);
    }
    if (!res.ok) {
      throw new Error(json?.message || `Failed to save page layout (${res.status}).`);
    }
    return json as {
      page: BookPageRecord;
      elements: DesignerElement[];
      validationReport: PageLayoutValidationReport;
    };
  }

  // Local dev mode with optimistic concurrency control
  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const pages = pagesMap[book.id] ?? [];
  const idx = pages.findIndex((p) => p.id === pageId);
  if (idx === -1) throw new Error('Page not found.');
  const current = pages[idx];

  if (
    payload.expected_revision !== null &&
    current.revision_number !== payload.expected_revision
  ) {
    throw new PageRevisionConflictError({
      error: 'revision_conflict',
      message: 'This page was modified in another tab or session. Reload the latest version to avoid overwriting newer edits.',
      currentPage: current,
      currentElements: elMap[pageId] ?? [],
    });
  }

  const normalized: DesignerElement[] = cleanElements.map((el) => ({
    ...el,
    id: el.id ?? makeId(),
    page_id: pageId,
    book_id: book.id,
  }));
  const bleedOverride =
    payload.page_patch.bleed_enabled !== undefined
      ? payload.page_patch.bleed_enabled
      : current.bleed_enabled;
  const geom = getPageGeometryPt(extractKdpSpec(book), current.page_number, bleedOverride);
  const validationReport = validatePageLayout({
    spec: extractKdpSpec(book),
    pageNumber: current.page_number,
    bleedOverride,
    storedWidthPt: payload.page_patch.page_width_pt ?? geom.trimWidthPt,
    storedHeightPt: payload.page_patch.page_height_pt ?? geom.trimHeightPt,
    elements: normalized,
  });

  const updated: BookPageRecord = {
    ...current,
    ...payload.page_patch,
    page_width_pt: payload.page_patch.page_width_pt ?? geom.trimWidthPt,
    page_height_pt: payload.page_patch.page_height_pt ?? geom.trimHeightPt,
    revision_number: current.revision_number + 1,
    validation_report: validationReport,
    updated_at: new Date().toISOString(),
  };

  const nextPages = [...pages];
  nextPages[idx] = updated;
  pagesMap[book.id] = nextPages;
  elMap[pageId] = normalized;
  writeMap(LOCAL_PAGES_KEY, pagesMap);
  writeMap(LOCAL_ELEMENTS_KEY, elMap);
  return { page: updated, elements: normalized, validationReport };
}

export async function duplicateDesignerPage(
  accessToken: string | null,
  bookId: string,
  pageId: string,
): Promise<{ page: BookPageRecord; elements: DesignerElement[] }> {
  if (accessToken) {
    return apiRequest<{ page: BookPageRecord; elements: DesignerElement[] }>(
      `/api/books/${bookId}/pages/${pageId}/duplicate`,
      { method: 'POST', accessToken },
    );
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const pages = pagesMap[bookId] ?? [];
  const src = pages.find((p) => p.id === pageId);
  if (!src) throw new Error('Page not found.');
  const now = new Date().toISOString();
  const newId = makeId();
  const copyPage: BookPageRecord = {
    ...src,
    id: newId,
    page_number: pages.length + 1,
    title: `${src.title || 'Untitled Page'} (Copy)`,
    approval_status: 'draft',
    revision_number: 1,
    created_at: now,
    updated_at: now,
  };
  const copyElements: DesignerElement[] = (elMap[pageId] ?? []).map((el) => ({
    ...structuredClone(el),
    id: makeId(),
    page_id: newId,
  }));
  pagesMap[bookId] = [...pages, copyPage];
  elMap[newId] = copyElements;
  writeMap(LOCAL_PAGES_KEY, pagesMap);
  writeMap(LOCAL_ELEMENTS_KEY, elMap);
  return { page: copyPage, elements: copyElements };
}

export async function deleteDesignerPage(
  accessToken: string | null,
  bookId: string,
  pageId: string,
): Promise<void> {
  if (accessToken) {
    await apiRequest<{ ok: boolean }>(`/api/books/${bookId}/pages/${pageId}`, {
      method: 'DELETE',
      accessToken,
    });
    return;
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const verMap = readMap<PageVersionRecord[]>(LOCAL_PAGE_VERSIONS_KEY);
  pagesMap[bookId] = renumberLocalPages((pagesMap[bookId] ?? []).filter((p) => p.id !== pageId));
  delete elMap[pageId];
  delete verMap[pageId];
  writeMap(LOCAL_PAGES_KEY, pagesMap);
  writeMap(LOCAL_ELEMENTS_KEY, elMap);
  writeMap(LOCAL_PAGE_VERSIONS_KEY, verMap);
}

export async function reorderDesignerPages(
  accessToken: string | null,
  bookId: string,
  pageIds: string[],
): Promise<BookPageRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ pages: BookPageRecord[] }>(
      `/api/books/${bookId}/pages/reorder`,
      { method: 'POST', accessToken, body: { page_ids: pageIds } },
    );
    return res.pages;
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const existing = pagesMap[bookId] ?? [];
  const byId = new Map(existing.map((p) => [p.id, p]));
  const reordered: BookPageRecord[] = [];
  pageIds.forEach((id, idx) => {
    const p = byId.get(id);
    if (p) reordered.push({ ...p, page_number: idx + 1 });
  });
  pagesMap[bookId] = reordered;
  writeMap(LOCAL_PAGES_KEY, pagesMap);
  return reordered;
}

export async function runBulkPageAction(
  accessToken: string | null,
  bookId: string,
  payload: {
    action: 'delete' | 'duplicate' | 'set_status';
    page_ids: string[];
    approval_status?: PageApprovalStatus;
  },
): Promise<void> {
  if (accessToken) {
    await apiRequest(`/api/books/${bookId}/pages/bulk`, {
      method: 'POST',
      accessToken,
      body: payload,
    });
    return;
  }

  if (payload.action === 'delete') {
    for (const id of payload.page_ids) {
      await deleteDesignerPage(null, bookId, id);
    }
    return;
  }
  if (payload.action === 'duplicate') {
    for (const id of payload.page_ids) {
      await duplicateDesignerPage(null, bookId, id);
    }
    return;
  }
  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const idSet = new Set(payload.page_ids);
  pagesMap[bookId] = (pagesMap[bookId] ?? []).map((p) =>
    idSet.has(p.id) && payload.approval_status
      ? { ...p, approval_status: payload.approval_status, updated_at: new Date().toISOString() }
      : p,
  );
  writeMap(LOCAL_PAGES_KEY, pagesMap);
}

export async function listPageVersions(
  accessToken: string | null,
  bookId: string,
  pageId: string,
): Promise<PageVersionRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ versions: PageVersionRecord[] }>(
      `/api/books/${bookId}/pages/${pageId}/versions`,
      { accessToken },
    );
    return res.versions ?? [];
  }
  const verMap = readMap<PageVersionRecord[]>(LOCAL_PAGE_VERSIONS_KEY);
  return (verMap[pageId] ?? []).sort((a, b) => b.version_number - a.version_number);
}

export async function createPageVersionSnapshot(
  accessToken: string | null,
  bookId: string,
  pageId: string,
  payload: {
    label: string;
    summary?: string;
    version_kind?: 'manual' | 'auto_checkpoint' | 'auto_recovery' | 'restored';
  },
): Promise<PageVersionRecord> {
  if (accessToken) {
    const res = await apiRequest<{ version: PageVersionRecord }>(
      `/api/books/${bookId}/pages/${pageId}/versions`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.version;
  }

  const pagesMap = readMap<BookPageRecord[]>(LOCAL_PAGES_KEY);
  const elMap = readMap<DesignerElement[]>(LOCAL_ELEMENTS_KEY);
  const verMap = readMap<PageVersionRecord[]>(LOCAL_PAGE_VERSIONS_KEY);
  const page = (pagesMap[bookId] ?? []).find((p) => p.id === pageId);
  if (!page) throw new Error('Page not found.');
  const elements = elMap[pageId] ?? [];
  const existing = verMap[pageId] ?? [];
  const nextNum = existing.length > 0 ? Math.max(...existing.map((v) => v.version_number)) + 1 : 1;
  const created: PageVersionRecord = {
    id: makeId(),
    page_id: pageId,
    book_id: bookId,
    version_number: nextNum,
    version_kind: payload.version_kind ?? 'manual',
    label: payload.label,
    summary: payload.summary ?? '',
    page_revision: page.revision_number,
    element_count: elements.length,
    snapshot: {
      page: structuredClone(page),
      elements: structuredClone(elements),
    },
    created_at: new Date().toISOString(),
  };
  verMap[pageId] = [created, ...existing];
  writeMap(LOCAL_PAGE_VERSIONS_KEY, verMap);
  return created;
}

export async function restorePageVersionSnapshot(
  accessToken: string | null,
  book: BookRecord,
  pageId: string,
  versionId: string,
): Promise<{
  page: BookPageRecord;
  elements: DesignerElement[];
  recovery_version: PageVersionRecord;
  restored_version: PageVersionRecord;
}> {
  if (accessToken) {
    return apiRequest(
      `/api/books/${book.id}/pages/${pageId}/versions/${versionId}/restore`,
      { method: 'POST', accessToken },
    );
  }

  const verMap = readMap<PageVersionRecord[]>(LOCAL_PAGE_VERSIONS_KEY);
  const target = (verMap[pageId] ?? []).find((v) => v.id === versionId);
  if (!target) throw new Error('Page version not found.');

  const recovery = await createPageVersionSnapshot(null, book.id, pageId, {
    label: `Auto-recovery before restoring v${target.version_number}`,
    summary: 'Automatic safety snapshot created before restoring an earlier page version.',
    version_kind: 'auto_recovery',
  });

  const saved = await saveDesignerPageLayout(null, book, pageId, {
    expected_revision: null,
    page_patch: {
      title: target.snapshot.page.title,
      section_title: target.snapshot.page.section_title,
      page_type: target.snapshot.page.page_type,
      difficulty_level: target.snapshot.page.difficulty_level,
      learning_objective: target.snapshot.page.learning_objective,
      notes: target.snapshot.page.notes,
      approval_status: target.snapshot.page.approval_status,
      background_spec: target.snapshot.page.background_spec,
      bleed_enabled: target.snapshot.page.bleed_enabled,
    },
    elements: structuredClone(target.snapshot.elements),
  });

  const restoredVer = await createPageVersionSnapshot(null, book.id, pageId, {
    label: `Restored from v${target.version_number}`,
    summary: `Restored "${target.label}" without destroying prior history.`,
    version_kind: 'restored',
  });

  return {
    page: saved.page,
    elements: saved.elements,
    recovery_version: recovery,
    restored_version: restoredVer,
  };
}

export async function saveCustomTemplate(
  accessToken: string | null,
  payload: {
    name: string;
    description?: string;
    category: BookCategory;
    page_type?: string;
    trim_size: string;
    layout_schema: {
      background_spec?: Record<string, unknown>;
      elements: PageElementInput[];
    };
  },
): Promise<CustomTemplateRecord> {
  if (accessToken) {
    const res = await apiRequest<{ template: CustomTemplateRecord }>('/api/templates', {
      method: 'POST',
      accessToken,
      body: payload,
    });
    return res.template;
  }

  const tplMap = readMap<CustomTemplateRecord[]>(LOCAL_TEMPLATES_KEY);
  const now = new Date().toISOString();
  const created: CustomTemplateRecord = {
    id: makeId(),
    name: payload.name,
    description: payload.description ?? '',
    category: payload.category,
    page_type: payload.page_type ?? 'custom',
    trim_size: payload.trim_size,
    layout_schema: payload.layout_schema,
    is_system: false,
    created_at: now,
    updated_at: now,
  };
  tplMap.__all = [created, ...(tplMap.__all ?? [])];
  writeMap(LOCAL_TEMPLATES_KEY, tplMap);
  return created;
}

export async function deleteCustomTemplate(
  accessToken: string | null,
  templateId: string,
): Promise<void> {
  if (accessToken) {
    await apiRequest(`/api/templates/${templateId}`, { method: 'DELETE', accessToken });
    return;
  }
  const tplMap = readMap<CustomTemplateRecord[]>(LOCAL_TEMPLATES_KEY);
  tplMap.__all = (tplMap.__all ?? []).filter((t) => t.id !== templateId);
  writeMap(LOCAL_TEMPLATES_KEY, tplMap);
}
