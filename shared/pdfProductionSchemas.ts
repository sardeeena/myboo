import { z } from 'zod';
import {
  evaluateKdpSpecs,
  KDP_RULESET_METADATA,
  type KdpSpecInput,
} from './kdpSpecs.ts';
import {
  getPageGeometryPt,
  roundPt,
  type PageGeometryPt,
} from './pageDesignerSchemas.ts';

/**
 * Phase 8 — PDF Production Schemas, Source Fingerprinting, RTL Geometry,
 * Preflight Result Types, and Server-Enforced Production Approval Gate.
 */

export const READING_DIRECTIONS = ['ltr', 'rtl'] as const;
export type ReadingDirection = (typeof READING_DIRECTIONS)[number];

export const TARGET_PLATFORMS = ['amazon_kdp', 'generic_print_pdf'] as const;
export type TargetPlatform = (typeof TARGET_PLATFORMS)[number];

export const PRODUCTION_PROFILES = ['kdp_print_ready', 'review_proof'] as const;
export type ProductionProfile = (typeof PRODUCTION_PROFILES)[number];

export const EXPORT_MODES = ['proof', 'final'] as const;
export type ExportMode = (typeof EXPORT_MODES)[number];

export const readingDirectionEnum = z.enum(READING_DIRECTIONS);
export const targetPlatformEnum = z.enum(TARGET_PLATFORMS);
export const productionProfileEnum = z.enum(PRODUCTION_PROFILES);
export const exportModeEnum = z.enum(EXPORT_MODES);

export const productionConfigSchema = z
  .object({
    book_format: z.enum(['paperback', 'hardcover', 'ebook']).default('paperback'),
    trim_size: z.string().trim().min(1, 'Trim size is required').max(40).default('8.5x11'),
    interior_type: z
      .enum(['black_and_white', 'standard_color', 'premium_color'])
      .default('black_and_white'),
    paper_type: z.enum(['white', 'cream']).default('white'),
    ink_type: z.enum(['black', 'color']).default('black'),
    bleed_config: z.enum(['no_bleed', 'bleed']).default('no_bleed'),
    page_count_override: z.number().int().min(24).max(828).nullable().optional().default(null),
    reading_direction: readingDirectionEnum.default('ltr'),
    target_platform: targetPlatformEnum.default('amazon_kdp'),
    production_profile: productionProfileEnum.default('kdp_print_ready'),
    cover_finish: z.enum(['matte', 'glossy']).default('matte'),
    include_barcode_zone: z.boolean().default(true),
    include_proof_guides_default: z.boolean().default(false),
  })
  .strict();

export type ProductionConfig = z.infer<typeof productionConfigSchema>;

export const productionApprovalRequestSchema = z
  .object({
    acknowledged_kdp_previewer: z.literal(true, {
      message: 'Confirm that final files must also be checked in Amazon KDP Print Previewer.',
    }),
    acknowledged_human_review: z.literal(true, {
      message: 'Confirm that you have personally reviewed the book and QC report.',
    }),
    approval_note: z.string().trim().max(1000).optional().default(''),
    qc_report_id: z.string().uuid().optional().nullable(),
  })
  .strict();

export type ProductionApprovalRequest = z.infer<typeof productionApprovalRequestSchema>;

export const productionExportRequestSchema = z
  .object({
    export_type: z.enum(['interior_pdf', 'cover_pdf']),
    mode: exportModeEnum.optional().default('proof'),
    include_proof_guides: z.boolean().optional().default(false),
    page_count_override: z.number().int().min(24).max(828).nullable().optional(),
    allow_warnings: z.boolean().optional().default(true),
    reading_direction: readingDirectionEnum.optional(),
  })
  .strict();

export type ProductionExportRequest = z.infer<typeof productionExportRequestSchema>;

// =============================================================================
// PREFLIGHT RESULT TYPES (Shared between server preflight & UI)
// =============================================================================

export type PreflightStatus = 'passed' | 'passed_with_warnings' | 'blocked';
export type PreflightSeverity = 'error' | 'warning' | 'info' | 'human_review';

export interface PreflightFinding {
  id: string;
  code: string;
  severity: PreflightSeverity;
  category:
    | 'pdf_integrity'
    | 'page_count'
    | 'dimensions'
    | 'boxes'
    | 'fonts'
    | 'images'
    | 'blank_page'
    | 'layout'
    | 'cover'
    | 'config_consistency'
    | 'reading_direction'
    | 'kdp_review';
  message: string;
  pageNumber?: number;
  elementId?: string;
}

export interface PreflightBoxMeasurement {
  widthPt: number;
  heightPt: number;
  widthIn: number;
  heightIn: number;
  xPt: number;
  yPt: number;
}

export interface PdfPreflightReport {
  status: PreflightStatus;
  rulesetVersion: string;
  checkedAt: string;
  exportType: 'interior_pdf' | 'cover_pdf';
  pdfOpensCleanly: boolean;
  pageCount: number;
  expectedPageCount: number;
  pageSizeConsistent: boolean;
  hasEmbeddedFonts: boolean;
  embeddedFontNames: string[];
  hasRtlText: boolean;
  mediaBox: PreflightBoxMeasurement | null;
  trimBox: PreflightBoxMeasurement | null;
  bleedBox: PreflightBoxMeasurement | null;
  expectedWidthPt: number;
  expectedHeightPt: number;
  errors: PreflightFinding[];
  warnings: PreflightFinding[];
  infos: PreflightFinding[];
  humanReview: PreflightFinding[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  humanReviewCount: number;
  disclaimer: string;
}

// =============================================================================
// SOURCE FINGERPRINTING (Deterministic, isomorphic Node + browser)
// =============================================================================

export interface ProductionSourceRefs {
  book_updated_at?: string | null;
  page_count: number;
  page_revisions: Array<{ id: string; page_number: number; revision_number: number; updated_at?: string | null }>;
  element_count: number;
  cover_revision?: number | null;
  cover_updated_at?: string | null;
  illustration_count: number;
  qc_report_id?: string | null;
  qc_run_number?: number | null;
  ruleset_version: string;
}

export interface ProductionSourceSnapshotInput {
  book: {
    id: string;
    title: string;
    subtitle?: string | null;
    author_name?: string | null;
    publisher_name?: string | null;
    description?: string | null;
    book_format: string;
    interior_type: string;
    paper_type: string;
    ink_type: string;
    trim_size: string;
    target_page_count: number;
    bleed_config: string;
    language?: string | null;
    target_age_group?: string | null;
  };
  config: ProductionConfig;
  pages: Array<{
    id: string;
    page_number: number;
    revision_number?: number | null;
    updated_at?: string | null;
    bleed_enabled?: boolean | null;
    background_spec?: Record<string, unknown> | null;
  }>;
  elements: Array<{
    id: string;
    page_id?: string | null;
    element_type: string;
    z_index: number;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number | null;
    visible?: boolean | null;
    illustration_id?: string | null;
    content?: Record<string, unknown> | null;
    style?: Record<string, unknown> | null;
  }>;
  cover?: {
    id?: string | null;
    revision_number?: number | null;
    updated_at?: string | null;
    finish?: string | null;
    include_barcode_zone?: boolean | null;
    page_count_override?: number | null;
    background_spec?: Record<string, unknown> | null;
    elements?: unknown[] | null;
  } | null;
  illustrations?: Array<{
    id: string;
    sha256?: string | null;
    updated_at?: string | null;
    status?: string | null;
    width_px?: number | null;
    height_px?: number | null;
  }>;
}

/** Deterministic canonical JSON serialization with sorted keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** Pure JS FNV-1a 64-bit pair (128-bit hex) fallback; server also provides SHA-256. */
export function hashCanonicalString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const a = (h2 >>> 0).toString(16).padStart(8, '0');
  const b = (h1 >>> 0).toString(16).padStart(8, '0');
  const c = ((h1 ^ input.length) >>> 0).toString(16).padStart(8, '0');
  const d = ((h2 ^ (input.length * 31)) >>> 0).toString(16).padStart(8, '0');
  return `fp-${a}${b}${c}${d}`;
}

export function buildCanonicalProductionPayload(input: ProductionSourceSnapshotInput): string {
  const sortedPages = [...input.pages].sort((a, b) => a.page_number - b.page_number || a.id.localeCompare(b.id));
  const sortedElements = [...input.elements].sort(
    (a, b) =>
      String(a.page_id ?? '').localeCompare(String(b.page_id ?? '')) ||
      a.z_index - b.z_index ||
      a.id.localeCompare(b.id),
  );
  const sortedIllustrations = [...(input.illustrations ?? [])].sort((a, b) => a.id.localeCompare(b.id));

  return canonicalJson({
    ruleset: KDP_RULESET_METADATA.version,
    book: {
      id: input.book.id,
      title: input.book.title,
      subtitle: input.book.subtitle ?? '',
      author_name: input.book.author_name ?? '',
      publisher_name: input.book.publisher_name ?? '',
      description: input.book.description ?? '',
      book_format: input.book.book_format,
      interior_type: input.book.interior_type,
      paper_type: input.book.paper_type,
      ink_type: input.book.ink_type,
      trim_size: input.book.trim_size,
      target_page_count: input.book.target_page_count,
      bleed_config: input.book.bleed_config,
      language: input.book.language ?? '',
      target_age_group: input.book.target_age_group ?? '',
    },
    config: input.config,
    pages: sortedPages.map((p) => ({
      id: p.id,
      page_number: p.page_number,
      revision_number: p.revision_number ?? 1,
      bleed_enabled: p.bleed_enabled ?? null,
      background_spec: p.background_spec ?? null,
    })),
    elements: sortedElements.map((e) => ({
      id: e.id,
      page_id: e.page_id ?? null,
      element_type: e.element_type,
      z_index: e.z_index,
      x: e.x,
      y: e.y,
      width: e.width,
      height: e.height,
      rotation: e.rotation ?? 0,
      visible: e.visible !== false,
      illustration_id: e.illustration_id ?? null,
      content: e.content ?? {},
      style: e.style ?? {},
    })),
    cover: input.cover
      ? {
          id: input.cover.id ?? null,
          revision_number: input.cover.revision_number ?? null,
          finish: input.cover.finish ?? null,
          include_barcode_zone: input.cover.include_barcode_zone ?? true,
          page_count_override: input.cover.page_count_override ?? null,
          background_spec: input.cover.background_spec ?? null,
          elements: input.cover.elements ?? [],
        }
      : null,
    illustrations: sortedIllustrations.map((i) => ({
      id: i.id,
      sha256: i.sha256 ?? null,
      status: i.status ?? null,
      width_px: i.width_px ?? null,
      height_px: i.height_px ?? null,
    })),
  });
}

export function buildProductionSourceRefs(
  input: ProductionSourceSnapshotInput,
  extras?: {
    bookUpdatedAt?: string | null;
    qcReportId?: string | null;
    qcRunNumber?: number | null;
  },
): ProductionSourceRefs {
  return {
    book_updated_at: extras?.bookUpdatedAt ?? null,
    page_count: input.pages.length,
    page_revisions: [...input.pages]
      .sort((a, b) => a.page_number - b.page_number)
      .map((p) => ({
        id: p.id,
        page_number: p.page_number,
        revision_number: Number(p.revision_number ?? 1),
        updated_at: p.updated_at ?? null,
      })),
    element_count: input.elements.length,
    cover_revision: input.cover?.revision_number ?? null,
    cover_updated_at: input.cover?.updated_at ?? null,
    illustration_count: (input.illustrations ?? []).length,
    qc_report_id: extras?.qcReportId ?? null,
    qc_run_number: extras?.qcRunNumber ?? null,
    ruleset_version: KDP_RULESET_METADATA.version,
  };
}

/**
 * Derive a deterministic Date from source timestamps so repeated exports of
 * unchanged content always produce byte-identical PDFs and identical SHA-256 hashes.
 */
export function deriveDeterministicPdfDate(timestamps: Array<string | null | undefined>): Date {
  let maxMs = 0;
  for (const ts of timestamps) {
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
    }
  }
  return maxMs > 0 ? new Date(maxMs) : new Date('2026-01-01T00:00:00.000Z');
}

// =============================================================================
// READING-DIRECTION AWARE PAGE GEOMETRY (LTR / RTL mirrored gutters)
// =============================================================================

export function getMirroredPageGeometryPt(
  spec: KdpSpecInput,
  pageNumber = 1,
  bleedOverride?: boolean | null,
  readingDirection: ReadingDirection = 'ltr',
): PageGeometryPt & { readingDirection: ReadingDirection; gutterSide: 'left' | 'right' } {
  const base = getPageGeometryPt(spec, pageNumber, bleedOverride);
  if (readingDirection !== 'rtl') {
    return {
      ...base,
      readingDirection: 'ltr',
      gutterSide: base.isOddPage ? 'left' : 'right',
    };
  }
  // RTL binding (e.g. Arabic/Hebrew): odd pages sit on the LEFT side of a spread,
  // so the binding gutter is on the RIGHT edge for odd pages and LEFT edge for even pages.
  const leftMarginPt = base.rightMarginPt;
  const rightMarginPt = base.leftMarginPt;
  return {
    ...base,
    leftMarginPt,
    rightMarginPt,
    readingDirection: 'rtl',
    gutterSide: base.isOddPage ? 'right' : 'left',
    safeRectPt: {
      x: leftMarginPt,
      y: base.topMarginPt,
      width: Math.max(36, roundPt(base.trimWidthPt - leftMarginPt - rightMarginPt)),
      height: Math.max(36, roundPt(base.trimHeightPt - base.topMarginPt - base.bottomMarginPt)),
    },
  };
}

// =============================================================================
// PRODUCTION CONFIG TO KDP SPEC HELPER
// =============================================================================

export function buildDefaultProductionConfigFromBook(book: {
  book_format?: string | null;
  trim_size?: string | null;
  interior_type?: string | null;
  paper_type?: string | null;
  ink_type?: string | null;
  bleed_config?: string | null;
  language?: string | null;
}): ProductionConfig {
  const lang = String(book.language ?? '').toLowerCase();
  const isRtlLang = /^(ar|he|fa|ur)(-|$)/.test(lang) || /arabic|hebrew|persian|urdu/.test(lang);
  return productionConfigSchema.parse({
    book_format: book.book_format ?? 'paperback',
    trim_size: book.trim_size ?? '8.5x11',
    interior_type: book.interior_type ?? 'black_and_white',
    paper_type: book.paper_type ?? 'white',
    ink_type: book.ink_type ?? 'black',
    bleed_config: book.bleed_config ?? 'no_bleed',
    page_count_override: null,
    reading_direction: isRtlLang ? 'rtl' : 'ltr',
    target_platform: 'amazon_kdp',
    production_profile: 'kdp_print_ready',
    cover_finish: 'matte',
    include_barcode_zone: true,
    include_proof_guides_default: false,
  });
}

export function productionConfigToKdpSpec(
  config: ProductionConfig,
  fallbackPageCount: number,
): KdpSpecInput {
  const effectivePages =
    typeof config.page_count_override === 'number' && config.page_count_override >= 24
      ? config.page_count_override
      : Math.max(1, Math.floor(fallbackPageCount || 1));
  return {
    book_format: config.book_format,
    interior_type: config.interior_type,
    paper_type: config.paper_type,
    ink_type: config.ink_type,
    trim_size: config.trim_size,
    target_page_count: effectivePages,
    bleed_config: config.bleed_config,
  };
}

// =============================================================================
// SERVER-ENFORCED PRODUCTION APPROVAL GATE
// =============================================================================

export interface QcReportForGate {
  id: string;
  run_number?: number | null;
  readiness_status?: string | null;
  error_count?: number | null;
  warning_count?: number | null;
  blocking_reasons?: string[] | null;
  created_at: string;
  source_snapshot_meta?: Record<string, unknown> | null;
}

export interface ProductionApprovalForGate {
  id: string;
  qc_report_id?: string | null;
  source_fingerprint: string;
  ruleset_version?: string | null;
  approval_note?: string | null;
  approved_by_label?: string | null;
  created_at: string;
}

export type ProductionReadinessState =
  | 'ready_for_final_export'
  | 'awaiting_approval'
  | 'approval_stale'
  | 'qc_stale'
  | 'qc_blocked'
  | 'qc_missing'
  | 'config_invalid';

export interface ProductionGateEvaluation {
  state: ProductionReadinessState;
  canApprove: boolean;
  canExportFinal: boolean;
  canExportProof: boolean;
  isQcFresh: boolean;
  isApprovalValid: boolean;
  isApprovalStale: boolean;
  kdpValid: boolean;
  blockingReasons: string[];
  warnings: string[];
  latestSourceChangeAt: string | null;
}

export function evaluateProductionApprovalGate(input: {
  config: ProductionConfig;
  targetPageCount: number;
  sourceFingerprint: string;
  latestSourceChangeAt: string | null;
  latestQcReport: QcReportForGate | null;
  latestApproval: ProductionApprovalForGate | null;
}): ProductionGateEvaluation {
  const blockingReasons: string[] = [];
  const warnings: string[] = [];
  const spec = productionConfigToKdpSpec(input.config, input.targetPageCount);
  const kdp = evaluateKdpSpecs(spec);

  const requireKdpStrict = input.config.target_platform === 'amazon_kdp';
  const kdpValid = !requireKdpStrict || kdp.isEligible;

  if (!kdpValid) {
    for (const err of kdp.errors) {
      blockingReasons.push(`KDP configuration error: ${err.message}`);
    }
  } else {
    for (const w of kdp.warnings) {
      warnings.push(w.message);
    }
  }

  if (input.config.book_format === 'ebook') {
    blockingReasons.push('Print PDF production requires Paperback or Hardcover format.');
  }

  const qc = input.latestQcReport;
  const qcCreatedMs = qc ? Date.parse(qc.created_at) : 0;
  const latestChangeMs = input.latestSourceChangeAt ? Date.parse(input.latestSourceChangeAt) : 0;
  const hasQcReport = Boolean(qc);
  const qcHasBlockingErrors = Boolean(
    qc && ((qc.error_count ?? 0) > 0 || qc.readiness_status === 'blocked'),
  );
  // Allow a 2-second grace window for same-request timestamp skew.
  const isQcFresh = Boolean(
    hasQcReport &&
      (!Number.isFinite(latestChangeMs) ||
        latestChangeMs === 0 ||
        qcCreatedMs + 2000 >= latestChangeMs),
  );

  if (!hasQcReport) {
    blockingReasons.push('No completed Quality Control report found. Run Quality Control first.');
  } else if (qcHasBlockingErrors) {
    blockingReasons.push(
      `Latest Quality Control report (#${qc?.run_number ?? '?'}) has ${qc?.error_count ?? 0} blocking error(s). Resolve them and re-run Quality Control.`,
    );
  } else if (!isQcFresh) {
    blockingReasons.push(
      'Book content, layout, or cover changed after the latest Quality Control report. Re-run Quality Control before approving.',
    );
  }

  const canApprove =
    kdpValid &&
    input.config.book_format !== 'ebook' &&
    hasQcReport &&
    !qcHasBlockingErrors &&
    isQcFresh;

  const approval = input.latestApproval;
  const hasApproval = Boolean(approval);
  const approvalMatchesFingerprint = Boolean(
    approval && approval.source_fingerprint === input.sourceFingerprint,
  );
  const approvalMatchesQc = Boolean(approval && qc && approval.qc_report_id === qc.id);
  const isApprovalValid = Boolean(canApprove && approvalMatchesFingerprint && approvalMatchesQc);
  const isApprovalStale = Boolean(hasApproval && !isApprovalValid);

  if (canApprove && !hasApproval) {
    blockingReasons.push('Explicit human production approval is required before final print export.');
  } else if (canApprove && isApprovalStale) {
    blockingReasons.push(
      'Previous production approval is stale because the book, configuration, cover, or QC report changed. Re-approve before final export.',
    );
  }

  let state: ProductionReadinessState = 'ready_for_final_export';
  if (!kdpValid || input.config.book_format === 'ebook') {
    state = 'config_invalid';
  } else if (!hasQcReport) {
    state = 'qc_missing';
  } else if (qcHasBlockingErrors) {
    state = 'qc_blocked';
  } else if (!isQcFresh) {
    state = 'qc_stale';
  } else if (!hasApproval) {
    state = 'awaiting_approval';
  } else if (isApprovalStale) {
    state = 'approval_stale';
  }

  return {
    state,
    canApprove,
    canExportFinal: isApprovalValid,
    canExportProof: input.config.book_format !== 'ebook',
    isQcFresh,
    isApprovalValid,
    isApprovalStale,
    kdpValid,
    blockingReasons,
    warnings,
    latestSourceChangeAt: input.latestSourceChangeAt,
  };
}
