import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildCanonicalProductionPayload,
  buildDefaultProductionConfigFromBook,
  buildProductionSourceRefs,
  deriveDeterministicPdfDate,
  evaluateProductionApprovalGate,
  productionConfigSchema,
  type ProductionApprovalForGate,
  type ProductionConfig,
  type ProductionGateEvaluation,
  type ProductionSourceRefs,
  type ProductionSourceSnapshotInput,
  type QcReportForGate,
} from '../shared/pdfProductionSchemas.ts';
import { KDP_RULESET_METADATA, evaluateKdpSpecs } from '../shared/kdpSpecs.ts';
import { productionConfigToKdpSpec } from '../shared/pdfProductionSchemas.ts';

/**
 * Compute authoritative server-side SHA-256 source fingerprint over canonical
 * book + production config + pages + elements + cover + illustrations snapshot.
 */
export function computeServerSourceFingerprint(snapshot: ProductionSourceSnapshotInput): string {
  const payload = buildCanonicalProductionPayload(snapshot);
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function findLatestTimestamp(values: Array<string | null | undefined>): string | null {
  let maxMs = 0;
  let maxIso: string | null = null;
  for (const raw of values) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
      maxIso = raw;
    }
  }
  return maxIso;
}

export function resolveProductionConfig(
  book: Record<string, unknown>,
  configRow: Record<string, unknown> | null | undefined,
): ProductionConfig {
  const fallback = buildDefaultProductionConfigFromBook({
    book_format: String(book.book_format ?? 'paperback'),
    trim_size: String(book.trim_size ?? '8.5x11'),
    interior_type: String(book.interior_type ?? 'black_and_white'),
    paper_type: String(book.paper_type ?? 'white'),
    ink_type: String(book.ink_type ?? 'black'),
    bleed_config: String(book.bleed_config ?? 'no_bleed'),
    language: typeof book.language === 'string' ? book.language : null,
  });
  if (!configRow) return fallback;

  const parsed = productionConfigSchema.safeParse({
    book_format: configRow.book_format ?? fallback.book_format,
    trim_size: configRow.trim_size ?? fallback.trim_size,
    interior_type: configRow.interior_type ?? fallback.interior_type,
    paper_type: configRow.paper_type ?? fallback.paper_type,
    ink_type: configRow.ink_type ?? fallback.ink_type,
    bleed_config: configRow.bleed_config ?? fallback.bleed_config,
    page_count_override:
      configRow.page_count_override === null || configRow.page_count_override === undefined
        ? null
        : Number(configRow.page_count_override),
    reading_direction: configRow.reading_direction ?? fallback.reading_direction,
    target_platform: configRow.target_platform ?? fallback.target_platform,
    production_profile: configRow.production_profile ?? fallback.production_profile,
    cover_finish: configRow.cover_finish ?? fallback.cover_finish,
    include_barcode_zone:
      configRow.include_barcode_zone !== undefined
        ? Boolean(configRow.include_barcode_zone)
        : fallback.include_barcode_zone,
    include_proof_guides_default:
      configRow.include_proof_guides_default !== undefined
        ? Boolean(configRow.include_proof_guides_default)
        : fallback.include_proof_guides_default,
  });
  return parsed.success ? parsed.data : fallback;
}

export interface LoadedProductionState {
  book: Record<string, unknown>;
  config: ProductionConfig;
  configPersisted: boolean;
  configUpdatedAt: string | null;
  pages: Array<Record<string, unknown>>;
  elements: Array<Record<string, unknown>>;
  cover: Record<string, unknown> | null;
  illustrations: Array<Record<string, unknown>>;
  latestQcReport: QcReportForGate | null;
  latestApproval: ProductionApprovalForGate | null;
  sourceFingerprint: string;
  sourceRefs: ProductionSourceRefs;
  latestSourceChangeAt: string | null;
  deterministicDate: Date;
  kdpEvaluation: ReturnType<typeof evaluateKdpSpecs>;
  gate: ProductionGateEvaluation;
}

export async function loadBookProductionState(
  client: SupabaseClient,
  bookId: string,
  userId: string,
  overrideConfig?: ProductionConfig,
): Promise<LoadedProductionState | null> {
  const { data: book, error: bookErr } = await client
    .from('books')
    .select('*')
    .eq('id', bookId)
    .eq('user_id', userId)
    .maybeSingle();

  if (bookErr || !book) return null;

  const [configRes, pagesRes, elementsRes, coverRes, illsRes, qcRes, approvalRes] =
    await Promise.all([
      client
        .from('production_configs')
        .select('*')
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .maybeSingle(),
      client
        .from('book_pages')
        .select('*')
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .order('page_number', { ascending: true }),
      client
        .from('page_elements')
        .select('*')
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .order('z_index', { ascending: true }),
      client
        .from('book_covers')
        .select('*')
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .maybeSingle(),
      client
        .from('illustrations')
        .select('id, title, sha256, updated_at, status, width_px, height_px, mime_type')
        .eq('book_id', bookId)
        .eq('user_id', userId),
      client
        .from('validation_reports')
        .select(
          'id, run_number, readiness_status, error_count, warning_count, blocking_reasons, created_at, source_snapshot_meta',
        )
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      client
        .from('production_approvals')
        .select(
          'id, qc_report_id, source_fingerprint, ruleset_version, approval_note, approved_by_label, created_at',
        )
        .eq('book_id', bookId)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  // Note: If migration 0009 hasn't been applied yet, production_configs / production_approvals
  // return a relation-not-found error which we treat safely as empty/unpersisted.
  const configRow = configRes?.error ? null : (configRes?.data as Record<string, unknown> | null);
  const config = overrideConfig ?? resolveProductionConfig(book as Record<string, unknown>, configRow);
  const pages = (Array.isArray(pagesRes?.data) ? pagesRes.data : []) as Array<Record<string, unknown>>;
  const elements = (Array.isArray(elementsRes?.data) ? elementsRes.data : []) as Array<
    Record<string, unknown>
  >;
  const cover = (coverRes?.data ?? null) as Record<string, unknown> | null;
  const illustrations = (Array.isArray(illsRes?.data) ? illsRes.data : []) as Array<
    Record<string, unknown>
  >;
  const latestQcReport = qcRes?.error ? null : ((qcRes?.data ?? null) as QcReportForGate | null);
  const latestApproval = approvalRes?.error
    ? null
    : ((approvalRes?.data ?? null) as ProductionApprovalForGate | null);

  const snapshotInput: ProductionSourceSnapshotInput = {
    book: {
      id: String(book.id),
      title: String(book.title ?? ''),
      subtitle: typeof book.subtitle === 'string' ? book.subtitle : null,
      author_name: typeof book.author_name === 'string' ? book.author_name : null,
      publisher_name: typeof book.publisher_name === 'string' ? book.publisher_name : null,
      description: typeof book.description === 'string' ? book.description : null,
      book_format: String(book.book_format ?? 'paperback'),
      interior_type: String(book.interior_type ?? 'black_and_white'),
      paper_type: String(book.paper_type ?? 'white'),
      ink_type: String(book.ink_type ?? 'black'),
      trim_size: String(book.trim_size ?? '8.5x11'),
      target_page_count: Number(book.target_page_count ?? 24),
      bleed_config: String(book.bleed_config ?? 'no_bleed'),
      language: typeof book.language === 'string' ? book.language : null,
      target_age_group: typeof book.target_age_group === 'string' ? book.target_age_group : null,
    },
    config,
    pages: pages.map((p) => ({
      id: String(p.id),
      page_number: Number(p.page_number ?? 1),
      revision_number: typeof p.revision_number === 'number' ? p.revision_number : 1,
      updated_at: typeof p.updated_at === 'string' ? p.updated_at : null,
      bleed_enabled: typeof p.bleed_enabled === 'boolean' ? p.bleed_enabled : null,
      background_spec:
        p.background_spec && typeof p.background_spec === 'object'
          ? (p.background_spec as Record<string, unknown>)
          : null,
    })),
    elements: elements.map((e) => ({
      id: String(e.id),
      page_id: typeof e.page_id === 'string' ? e.page_id : null,
      element_type: String(e.element_type ?? 'text'),
      z_index: Number(e.z_index ?? 0),
      x: Number(e.x ?? 0),
      y: Number(e.y ?? 0),
      width: Number(e.width ?? 100),
      height: Number(e.height ?? 40),
      rotation: Number(e.rotation ?? 0),
      visible: e.visible !== false,
      illustration_id: typeof e.illustration_id === 'string' ? e.illustration_id : null,
      content:
        e.content && typeof e.content === 'object' ? (e.content as Record<string, unknown>) : {},
      style: e.style && typeof e.style === 'object' ? (e.style as Record<string, unknown>) : {},
    })),
    cover: cover
      ? {
          id: typeof cover.id === 'string' ? cover.id : null,
          revision_number: typeof cover.revision_number === 'number' ? cover.revision_number : null,
          updated_at: typeof cover.updated_at === 'string' ? cover.updated_at : null,
          finish: typeof cover.finish === 'string' ? cover.finish : null,
          include_barcode_zone: Boolean(cover.include_barcode_zone ?? true),
          page_count_override:
            typeof cover.page_count_override === 'number' ? cover.page_count_override : null,
          background_spec:
            cover.background_spec && typeof cover.background_spec === 'object'
              ? (cover.background_spec as Record<string, unknown>)
              : null,
          elements: Array.isArray(cover.elements) ? cover.elements : [],
        }
      : null,
    illustrations: illustrations.map((i) => ({
      id: String(i.id),
      sha256: typeof i.sha256 === 'string' ? i.sha256 : null,
      updated_at: typeof i.updated_at === 'string' ? i.updated_at : null,
      status: typeof i.status === 'string' ? i.status : null,
      width_px: typeof i.width_px === 'number' ? i.width_px : null,
      height_px: typeof i.height_px === 'number' ? i.height_px : null,
    })),
  };

  const sourceFingerprint = computeServerSourceFingerprint(snapshotInput);
  const sourceRefs = buildProductionSourceRefs(snapshotInput, {
    bookUpdatedAt: typeof book.updated_at === 'string' ? book.updated_at : null,
    qcReportId: latestQcReport?.id ?? null,
    qcRunNumber: latestQcReport?.run_number ?? null,
  });

  const allTimestamps = [
    typeof book.updated_at === 'string' ? book.updated_at : null,
    typeof configRow?.updated_at === 'string' ? configRow.updated_at : null,
    typeof cover?.updated_at === 'string' ? cover.updated_at : null,
    ...pages.map((p) => (typeof p.updated_at === 'string' ? p.updated_at : null)),
    ...elements.map((e) => (typeof e.updated_at === 'string' ? e.updated_at : null)),
    ...illustrations.map((i) => (typeof i.updated_at === 'string' ? i.updated_at : null)),
  ];
  const latestSourceChangeAt = findLatestTimestamp(allTimestamps);
  const deterministicDate = deriveDeterministicPdfDate(allTimestamps);

  const effectivePageCount =
    typeof config.page_count_override === 'number' && config.page_count_override >= 24
      ? config.page_count_override
      : Number(book.target_page_count ?? Math.max(24, pages.length || 24));

  const kdpEvaluation = evaluateKdpSpecs(
    productionConfigToKdpSpec(config, effectivePageCount),
  );

  const gate = evaluateProductionApprovalGate({
    config,
    targetPageCount: effectivePageCount,
    sourceFingerprint,
    latestSourceChangeAt,
    latestQcReport,
    latestApproval,
  });

  return {
    book: book as Record<string, unknown>,
    config,
    configPersisted: Boolean(configRow),
    configUpdatedAt: typeof configRow?.updated_at === 'string' ? configRow.updated_at : null,
    pages,
    elements,
    cover,
    illustrations,
    latestQcReport,
    latestApproval,
    sourceFingerprint,
    sourceRefs,
    latestSourceChangeAt,
    deterministicDate,
    kdpEvaluation,
    gate,
  };
}

export function isExportOutdated(
  exportRow: { source_fingerprint?: string | null; ruleset_version?: string | null; created_at?: string | null },
  currentFingerprint: string,
  latestSourceChangeAt: string | null,
): boolean {
  if (exportRow.ruleset_version && exportRow.ruleset_version !== KDP_RULESET_METADATA.version) {
    return true;
  }
  if (typeof exportRow.source_fingerprint === 'string' && exportRow.source_fingerprint.length > 0) {
    return exportRow.source_fingerprint !== currentFingerprint;
  }
  if (latestSourceChangeAt && exportRow.created_at) {
    const expMs = Date.parse(exportRow.created_at);
    const chgMs = Date.parse(latestSourceChangeAt);
    if (Number.isFinite(expMs) && Number.isFinite(chgMs) && chgMs > expMs + 2000) {
      return true;
    }
  }
  return false;
}
