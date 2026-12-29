import type {
  CoverBackgroundSpec,
  CoverElement,
  CoverValidationReport,
  CoverWrapGeometryPt,
} from '../../shared/coverSchemas.ts';
import type { KdpComputedGeometry } from '../../shared/kdpSpecs.ts';
import type {
  ExportMode,
  PdfPreflightReport,
  ProductionApprovalForGate,
  ProductionConfig,
  ProductionGateEvaluation,
  ProductionSourceRefs,
  QcReportForGate,
} from '../../shared/pdfProductionSchemas.ts';
import type { PdfGenerationWarning } from '../../server/pdfEngine.ts';
import type { IllustrationRecord } from './phase5.ts';

export type CoverFinish = 'matte' | 'glossy';
export type ExportType = 'interior_pdf' | 'cover_pdf' | 'proof_package';
export type ExportStatus = 'queued' | 'generating' | 'completed' | 'failed';

export interface BookCoverRecord {
  id: string;
  book_id: string;
  user_id?: string;
  title: string;
  finish: CoverFinish;
  background_spec: CoverBackgroundSpec;
  elements: CoverElement[];
  page_count_override: number | null;
  include_barcode_zone: boolean;
  validation_report: CoverValidationReport | null;
  revision_number: number;
  created_at: string;
  updated_at: string;
}

export interface CoverVersionRecord {
  id: string;
  cover_id: string;
  book_id: string;
  user_id?: string;
  version_number: number;
  version_kind: 'manual' | 'auto_recovery' | 'restored';
  label: string;
  summary: string;
  cover_revision: number;
  snapshot: Partial<BookCoverRecord>;
  created_at: string;
}

export interface CoverOverviewResponse {
  cover: BookCoverRecord | null;
  geometry: CoverWrapGeometryPt;
  validationReport: CoverValidationReport;
  illustrations: IllustrationRecord[];
  defaultElements: CoverElement[];
  actualPageCount: number;
}

export interface ExportRecord {
  id: string;
  book_id: string;
  user_id?: string;
  export_type: ExportType;
  version_number: number;
  file_name: string;
  storage_path: string;
  page_count: number | null;
  trim_size: string | null;
  file_size_bytes: number | null;
  checksum_sha256?: string | null;
  ruleset_version?: string | null;
  created_from_revision?: number | null;
  production_config?: ProductionConfig | null;
  source_fingerprint?: string | null;
  source_refs?: ProductionSourceRefs | null;
  qc_report_id?: string | null;
  approval_id?: string | null;
  preflight_report?: Partial<PdfPreflightReport> | null;
  is_final?: boolean;
  is_outdated?: boolean;
  failed_stage?: string | null;
  completed_at?: string | null;
  validation_report?: {
    warnings?: PdfGenerationWarning[];
    width_in?: number;
    height_in?: number;
    embedded_image_count?: number;
    skipped_image_count?: number;
    include_proof_guides?: boolean;
    reading_direction?: 'ltr' | 'rtl';
    mode?: ExportMode;
    [key: string]: unknown;
  } | null;
  metadata?: Record<string, unknown>;
  status: ExportStatus;
  error_message?: string | null;
  signed_url?: string | null;
  created_at: string;
}

export interface ProductionOverviewResponse {
  book: {
    id: string;
    title: string;
    subtitle: string;
    author_name: string;
    language: string;
    target_page_count: number;
    trim_size: string;
    book_format: string;
    bleed_config: string;
    updated_at: string | null;
  };
  config: ProductionConfig;
  configPersisted: boolean;
  configUpdatedAt: string | null;
  kdpEvaluation: KdpComputedGeometry;
  coverGeometry: CoverWrapGeometryPt;
  ruleset: {
    version: string;
    verifiedDate: string;
    sourceUrls: readonly string[];
  };
  sourceFingerprint: string;
  sourceRefs: ProductionSourceRefs;
  latestSourceChangeAt: string | null;
  latestQcReport: QcReportForGate | null;
  latestApproval: ProductionApprovalForGate | null;
  gate: ProductionGateEvaluation;
  interiorSummary: {
    pageCount: number;
    elementCount: number;
    illustrationCount: number;
    latestExport: ExportRecord | null;
  };
  coverSummary: {
    hasSavedCover: boolean;
    revisionNumber: number | null;
    updatedAt: string | null;
    latestExport: ExportRecord | null;
  };
  exports: ExportRecord[];
  disclaimer: string;
}

export class CoverRevisionConflictError extends Error {
  readonly currentCover: BookCoverRecord | null;

  constructor(message: string, currentCover: BookCoverRecord | null) {
    super(message);
    this.name = 'CoverRevisionConflictError';
    this.currentCover = currentCover;
  }
}
