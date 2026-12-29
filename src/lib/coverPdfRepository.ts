import {
  computeCoverWrapGeometry,
  createDefaultCoverElements,
  validateCoverDesign,
  type CoverBackgroundSpec,
  type CoverElement,
} from '../../shared/coverSchemas.ts';
import type { KdpSpecInput } from '../../shared/kdpSpecs.ts';
import type {
  ExportMode,
  PdfPreflightReport,
  ProductionApprovalForGate,
  ProductionConfig,
  ProductionGateEvaluation,
  ReadingDirection,
} from '../../shared/pdfProductionSchemas.ts';
import type { PdfGenerationWarning } from '../../server/pdfEngine.ts';
import { apiRequest } from './apiClient.ts';
import { loadIllustrationOverview } from './illustrationRepository.ts';
import { loadDesignerOverview } from './pageDesignerRepository.ts';
import {
  CoverRevisionConflictError,
  type BookCoverRecord,
  type CoverFinish,
  type CoverOverviewResponse,
  type CoverVersionRecord,
  type ExportRecord,
  type ExportType,
  type ProductionOverviewResponse,
} from '../types/phase7.ts';
import type { BookRecord } from '../types/studio.ts';

const LOCAL_COVERS_KEY = 'myboo_studio_local_covers_v1';
const LOCAL_COVER_VERSIONS_KEY = 'myboo_studio_local_cover_versions_v1';
const LOCAL_EXPORTS_KEY = 'myboo_studio_local_exports_v1';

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

function dataUrlToBase64Payload(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2].replace(/\s+/g, '') };
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SaveCoverPayload {
  expected_revision?: number | null;
  title?: string;
  finish?: CoverFinish;
  background_spec?: CoverBackgroundSpec;
  elements?: CoverElement[];
  page_count_override?: number | null;
  include_barcode_zone?: boolean;
}

export async function loadCoverOverview(
  book: BookRecord,
  isCloud: boolean,
  accessToken: string | null,
): Promise<CoverOverviewResponse> {
  if (isCloud && accessToken) {
    return apiRequest<CoverOverviewResponse>(`/api/books/${book.id}/cover`, {
      accessToken,
    });
  }

  const covers = readMap<BookCoverRecord>(LOCAL_COVERS_KEY);
  const existing = covers[book.id] ?? null;
  const spec = extractKdpSpec(book);
  const pageOverride = existing?.page_count_override ?? null;
  const geometry = computeCoverWrapGeometry(spec, pageOverride);
  const defaultElements = createDefaultCoverElements(
    {
      title: book.title,
      subtitle: book.subtitle ?? '',
      description: book.description ?? '',
      author_name: book.author_name ?? '',
      publisher_name: book.publisher_name ?? '',
    },
    geometry,
  );
  const validationReport = validateCoverDesign({
    spec,
    elements: existing?.elements ?? defaultElements,
    includeBarcodeZone: existing ? existing.include_barcode_zone : true,
    pageCountOverride: pageOverride,
  });

  const [illOverview, designerOverview] = await Promise.all([
    loadIllustrationOverview(null, book).catch(() => ({ illustrations: [] })),
    loadDesignerOverview(null, book).catch(() => ({ pages: [] })),
  ]);

  return {
    cover: existing,
    geometry,
    validationReport,
    illustrations: illOverview.illustrations ?? [],
    defaultElements,
    actualPageCount: designerOverview.pages?.length ?? 0,
  };
}

export async function saveBookCover(
  book: BookRecord,
  payload: SaveCoverPayload,
  isCloud: boolean,
  accessToken: string | null,
): Promise<{
  cover: BookCoverRecord;
  validationReport: CoverOverviewResponse['validationReport'];
  geometry: CoverOverviewResponse['geometry'];
}> {
  if (isCloud && accessToken) {
    const res = await fetch(`/api/books/${book.id}/cover`, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      throw new CoverRevisionConflictError(
        data.message || 'Cover was modified in another session.',
        (data.currentCover as BookCoverRecord | null) ?? null,
      );
    }
    if (!res.ok) {
      throw new Error(data.message || data.error || `Could not save cover (${res.status}).`);
    }
    return data as {
      cover: BookCoverRecord;
      validationReport: CoverOverviewResponse['validationReport'];
      geometry: CoverOverviewResponse['geometry'];
    };
  }

  const covers = readMap<BookCoverRecord>(LOCAL_COVERS_KEY);
  const existing = covers[book.id] ?? null;
  if (
    existing &&
    typeof payload.expected_revision === 'number' &&
    existing.revision_number !== payload.expected_revision
  ) {
    throw new CoverRevisionConflictError(
      'Local cover revision conflict detected. Refresh to see the latest saved state.',
      existing,
    );
  }

  const now = new Date().toISOString();
  const spec = extractKdpSpec(book);
  const pageOverride =
    payload.page_count_override !== undefined
      ? payload.page_count_override
      : (existing?.page_count_override ?? null);
  const geometry = computeCoverWrapGeometry(spec, pageOverride);
  const nextElements =
    payload.elements ??
    existing?.elements ??
    createDefaultCoverElements(
      {
        title: book.title,
        subtitle: book.subtitle ?? '',
        description: book.description ?? '',
        author_name: book.author_name ?? '',
        publisher_name: book.publisher_name ?? '',
      },
      geometry,
    );
  const includeBarcode =
    payload.include_barcode_zone ?? (existing ? existing.include_barcode_zone : true);
  const validationReport = validateCoverDesign({
    spec,
    elements: nextElements,
    includeBarcodeZone: includeBarcode,
    pageCountOverride: pageOverride,
  });

  const saved: BookCoverRecord = {
    id: existing?.id ?? makeId(),
    book_id: book.id,
    title: payload.title ?? existing?.title ?? 'Primary Cover',
    finish: payload.finish ?? existing?.finish ?? 'matte',
    background_spec: payload.background_spec ??
      existing?.background_spec ?? {
        front: '#FAF7F1',
        spine: '#1F1D1A',
        back: '#FAF7F1',
      },
    elements: nextElements,
    page_count_override: pageOverride,
    include_barcode_zone: includeBarcode,
    validation_report: validationReport,
    revision_number: existing ? existing.revision_number + 1 : 1,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  covers[book.id] = saved;
  writeMap(LOCAL_COVERS_KEY, covers);
  return { cover: saved, validationReport, geometry };
}

export async function listCoverVersions(
  bookId: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<CoverVersionRecord[]> {
  if (isCloud && accessToken) {
    const res = await apiRequest<{ versions: CoverVersionRecord[] }>(
      `/api/books/${bookId}/cover/versions`,
      { accessToken },
    );
    return res.versions ?? [];
  }
  const map = readMap<CoverVersionRecord[]>(LOCAL_COVER_VERSIONS_KEY);
  return [...(map[bookId] ?? [])].sort((a, b) => b.version_number - a.version_number);
}

export async function createCoverVersionSnapshot(
  book: BookRecord,
  label: string,
  summary: string,
  isCloud: boolean,
  accessToken: string | null,
  versionKind: CoverVersionRecord['version_kind'] = 'manual',
): Promise<CoverVersionRecord> {
  if (isCloud && accessToken) {
    const res = await apiRequest<{ version: CoverVersionRecord }>(
      `/api/books/${book.id}/cover/versions`,
      {
        method: 'POST',
        accessToken,
        body: { label, summary, version_kind: versionKind },
      },
    );
    return res.version;
  }

  const covers = readMap<BookCoverRecord>(LOCAL_COVERS_KEY);
  const current = covers[book.id];
  if (!current) {
    throw new Error('Save the cover at least once before creating a version snapshot.');
  }
  const map = readMap<CoverVersionRecord[]>(LOCAL_COVER_VERSIONS_KEY);
  const existing = map[book.id] ?? [];
  const nextVer = existing.reduce((m, v) => Math.max(m, v.version_number), 0) + 1;
  const created: CoverVersionRecord = {
    id: makeId(),
    cover_id: current.id,
    book_id: book.id,
    version_number: nextVer,
    version_kind: versionKind,
    label: label.trim() || `Cover v${nextVer}`,
    summary: summary.trim(),
    cover_revision: current.revision_number,
    snapshot: JSON.parse(JSON.stringify(current)) as Partial<BookCoverRecord>,
    created_at: new Date().toISOString(),
  };
  map[book.id] = [created, ...existing];
  writeMap(LOCAL_COVER_VERSIONS_KEY, map);
  return created;
}

export async function restoreCoverVersionSnapshot(
  book: BookRecord,
  versionId: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<{
  cover: BookCoverRecord;
  recovery_version: CoverVersionRecord;
  restored_version: CoverVersionRecord;
}> {
  if (isCloud && accessToken) {
    return apiRequest(`/api/books/${book.id}/cover/versions/${versionId}/restore`, {
      method: 'POST',
      accessToken,
    });
  }

  const map = readMap<CoverVersionRecord[]>(LOCAL_COVER_VERSIONS_KEY);
  const versions = map[book.id] ?? [];
  const target = versions.find((v) => v.id === versionId);
  if (!target) {
    throw new Error('Cover version snapshot not found.');
  }

  const recovery = await createCoverVersionSnapshot(
    book,
    `Auto-recovery before restoring v${target.version_number}`,
    'Automatic safety snapshot created before restoring an earlier cover version.',
    false,
    null,
    'auto_recovery',
  );

  const savedResult = await saveBookCover(
    book,
    {
      title: target.snapshot.title,
      finish: target.snapshot.finish,
      background_spec: target.snapshot.background_spec,
      elements: target.snapshot.elements,
      page_count_override: target.snapshot.page_count_override,
      include_barcode_zone: target.snapshot.include_barcode_zone,
    },
    false,
    null,
  );

  const restoredVer = await createCoverVersionSnapshot(
    book,
    `Restored from v${target.version_number}`,
    `Restored "${target.label}" without destroying prior history.`,
    false,
    null,
    'restored',
  );

  return {
    cover: savedResult.cover,
    recovery_version: recovery,
    restored_version: restoredVer,
  };
}

export async function listBookExports(
  bookId: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<ExportRecord[]> {
  if (isCloud && accessToken) {
    const res = await apiRequest<{ exports: ExportRecord[] }>(`/api/books/${bookId}/exports`, {
      accessToken,
    });
    return res.exports ?? [];
  }
  const map = readMap<ExportRecord[]>(LOCAL_EXPORTS_KEY);
  return [...(map[bookId] ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
}

export async function loadProductionOverview(
  bookId: string,
  accessToken: string,
): Promise<ProductionOverviewResponse> {
  return apiRequest<ProductionOverviewResponse>(`/api/books/${bookId}/production/overview`, {
    accessToken,
  });
}

export async function saveProductionConfig(
  bookId: string,
  config: ProductionConfig,
  accessToken: string,
): Promise<{
  config: ProductionConfig;
  sourceFingerprint: string | null;
  gate: ProductionGateEvaluation | null;
}> {
  return apiRequest(`/api/books/${bookId}/production/config`, {
    method: 'PUT',
    accessToken,
    body: config,
  });
}

export async function approveBookProduction(
  bookId: string,
  payload: {
    acknowledged_kdp_previewer: true;
    acknowledged_human_review: true;
    approval_note?: string;
    qc_report_id?: string | null;
  },
  accessToken: string,
): Promise<{
  approval: ProductionApprovalForGate;
  gate: ProductionGateEvaluation | null;
  sourceFingerprint: string;
}> {
  return apiRequest(`/api/books/${bookId}/production/approve`, {
    method: 'POST',
    accessToken,
    body: payload,
  });
}

export async function getAuthorizedExportDownloadUrl(
  bookId: string,
  exportId: string,
  accessToken: string,
): Promise<{
  exportId: string;
  fileName: string;
  signedUrl: string;
  expiresInSeconds: number;
  checksumSha256: string | null;
}> {
  return apiRequest(`/api/books/${bookId}/exports/${exportId}/download`, {
    accessToken,
  });
}

export async function generateCloudPdfExport(
  bookId: string,
  payload: {
    export_type: 'interior_pdf' | 'cover_pdf';
    mode?: ExportMode;
    include_proof_guides: boolean;
    page_count_override?: number | null;
    reading_direction?: ReadingDirection;
  },
  accessToken: string,
): Promise<{
  exportRecord: ExportRecord;
  signedUrl: string | null;
  warnings: PdfGenerationWarning[];
  preflight?: PdfPreflightReport;
}> {
  return apiRequest(`/api/books/${bookId}/exports`, {
    method: 'POST',
    accessToken,
    body: payload,
  });
}

export async function deleteBookExport(
  bookId: string,
  exportId: string,
  isCloud: boolean,
  accessToken: string | null,
): Promise<void> {
  if (isCloud && accessToken) {
    await apiRequest(`/api/books/${bookId}/exports/${exportId}`, {
      method: 'DELETE',
      accessToken,
    });
    return;
  }
  const map = readMap<ExportRecord[]>(LOCAL_EXPORTS_KEY);
  map[bookId] = (map[bookId] ?? []).filter((row) => row.id !== exportId);
  writeMap(LOCAL_EXPORTS_KEY, map);
}

export async function generateAndDownloadLocalPdf(
  book: BookRecord,
  options: {
    export_type: 'interior_pdf' | 'cover_pdf';
    include_proof_guides: boolean;
    page_count_override?: number | null;
    reading_direction?: ReadingDirection;
  },
): Promise<{
  exportRecord: ExportRecord;
  warnings: PdfGenerationWarning[];
  preflight: Partial<PdfPreflightReport> | null;
}> {
  const [designerOverview, coverOverview] = await Promise.all([
    loadDesignerOverview(null, book).catch(() => ({ pages: [], elementsByPage: {} })),
    loadCoverOverview(book, false, null),
  ]);

  const neededIllustrationIds = new Set<string>();
  if (options.export_type === 'interior_pdf') {
    for (const els of Object.values(designerOverview.elementsByPage ?? {})) {
      for (const el of els) {
        if (el.illustration_id) neededIllustrationIds.add(el.illustration_id);
      }
    }
  } else {
    const coverEls = coverOverview.cover?.elements ?? coverOverview.defaultElements;
    for (const el of coverEls) {
      if (el.illustration_id) neededIllustrationIds.add(el.illustration_id);
    }
  }

  const images: Array<{
    id: string;
    mimeType: string;
    base64: string;
    widthPx?: number | null;
    heightPx?: number | null;
    title?: string;
  }> = [];

  for (const ill of coverOverview.illustrations) {
    if (!neededIllustrationIds.has(ill.id)) continue;
    const rawUrl = ill.signed_url || ill.local_preview_url;
    if (!rawUrl || !rawUrl.startsWith('data:')) continue;
    const decoded = dataUrlToBase64Payload(rawUrl);
    if (!decoded) continue;
    images.push({
      id: ill.id,
      mimeType: ill.mime_type || decoded.mimeType,
      base64: decoded.base64,
      widthPx: ill.width_px ?? null,
      heightPx: ill.height_px ?? null,
      title: ill.title,
    });
  }

  const requestBody = {
    export_type: options.export_type,
    include_proof_guides: options.include_proof_guides,
    page_count_override:
      options.page_count_override ?? coverOverview.cover?.page_count_override ?? null,
    reading_direction: options.reading_direction ?? 'ltr',
    book: {
      title: book.title,
      subtitle: book.subtitle ?? '',
      description: book.description ?? '',
      author_name: book.author_name ?? '',
      publisher_name: book.publisher_name ?? '',
      keywords: book.keywords ?? [],
      book_format: book.book_format,
      interior_type: book.interior_type,
      paper_type: book.paper_type,
      ink_type: book.ink_type,
      trim_size: book.trim_size,
      target_page_count: book.target_page_count,
      bleed_config: book.bleed_config,
    },
    pages: (designerOverview.pages ?? []).map((p) => ({
      id: p.id,
      page_number: p.page_number,
      title: p.title,
      bleed_enabled: p.bleed_enabled,
      background_spec: p.background_spec ?? null,
    })),
    elementsByPage: designerOverview.elementsByPage ?? {},
    cover: {
      background_spec: coverOverview.cover?.background_spec ?? {
        front: '#FAF7F1',
        spine: '#1F1D1A',
        back: '#FAF7F1',
      },
      elements: coverOverview.cover?.elements ?? coverOverview.defaultElements,
      include_barcode_zone: coverOverview.cover ? coverOverview.cover.include_barcode_zone : true,
    },
    images,
  };

  const res = await fetch('/api/exports/local-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new Error(errBody.message || errBody.error || `PDF export failed (${res.status})`);
  }

  const blob = await res.blob();
  const fileName =
    res.headers.get('X-MyBoo-Export-Filename') ||
    `${options.export_type === 'cover_pdf' ? 'cover' : 'interior'}-proof.pdf`;
  const sha256 = res.headers.get('X-MyBoo-Export-Sha256') || '';
  const pageCount = Number(res.headers.get('X-MyBoo-Export-Page-Count') || '1');
  const widthIn = Number(res.headers.get('X-MyBoo-Export-Width-In') || '0');
  const heightIn = Number(res.headers.get('X-MyBoo-Export-Height-In') || '0');
  const rulesetVersion = res.headers.get('X-MyBoo-Export-Ruleset') || '';
  let warnings: PdfGenerationWarning[] = [];
  const rawWarnings = res.headers.get('X-MyBoo-Export-Warnings');
  if (rawWarnings) {
    try {
      warnings = JSON.parse(decodeURIComponent(rawWarnings)) as PdfGenerationWarning[];
    } catch {
      warnings = [];
    }
  }

  let preflight: Partial<PdfPreflightReport> | null = null;
  const rawPreflight = res.headers.get('X-MyBoo-Export-Preflight');
  if (rawPreflight) {
    try {
      preflight = JSON.parse(decodeURIComponent(rawPreflight)) as Partial<PdfPreflightReport>;
    } catch {
      preflight = null;
    }
  }

  triggerBlobDownload(blob, fileName);

  const map = readMap<ExportRecord[]>(LOCAL_EXPORTS_KEY);
  const existing = map[book.id] ?? [];
  const nextVer =
    existing
      .filter((e) => e.export_type === options.export_type)
      .reduce((m, e) => Math.max(m, e.version_number), 0) + 1;

  const exportRecord: ExportRecord = {
    id: makeId(),
    book_id: book.id,
    export_type: options.export_type as ExportType,
    version_number: nextVer,
    file_name: fileName,
    storage_path: `local-download://${fileName}`,
    page_count: pageCount,
    trim_size: book.trim_size,
    file_size_bytes: blob.size,
    checksum_sha256: sha256,
    ruleset_version: rulesetVersion,
    preflight_report: preflight,
    is_final: false,
    validation_report: {
      warnings,
      width_in: widthIn,
      height_in: heightIn,
      include_proof_guides: options.include_proof_guides,
      reading_direction: options.reading_direction ?? 'ltr',
      mode: 'proof',
    },
    status: 'completed',
    signed_url: null,
    created_at: new Date().toISOString(),
  };

  map[book.id] = [exportRecord, ...existing].slice(0, 50);
  writeMap(LOCAL_EXPORTS_KEY, map);

  return { exportRecord, warnings, preflight };
}
