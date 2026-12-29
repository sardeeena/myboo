import type {
  AiPublishingTaskType,
  CategoryDetail,
  ChecklistItemState,
  Contributor,
  DescriptionAnalysis,
  IsbnSource,
  IsbnValidationResult,
  KeywordAnalysis,
  KeywordItem,
  PublishingChecklistItem,
  PublishingProfileId,
  PublishingReadinessResult,
  PublishingStatus,
} from '../../shared/publishingSchemas.ts';

export type {
  AiPublishingTaskType,
  CategoryDetail,
  ChecklistItemState,
  Contributor,
  DescriptionAnalysis,
  IsbnSource,
  IsbnValidationResult,
  KeywordAnalysis,
  KeywordItem,
  PublishingChecklistItem,
  PublishingProfileId,
  PublishingReadinessResult,
  PublishingStatus,
};

export interface PublishingMetadataRecord {
  publishing_profile: PublishingProfileId;
  title: string;
  subtitle: string;
  author_name: string;
  contributors: Contributor[];
  publisher_imprint: string;
  description: string;
  reading_age_min: number | null;
  reading_age_max: number | null;
  grade_range: string;
  language: string;
  edition_number: number;
  series_name: string;
  series_volume: string;
  planned_publication_date: string | null;
  isbn: string;
  isbn_source: IsbnSource;
  isbn_format: string;
  isbn_assigned_date: string | null;
  keywords: KeywordItem[];
  categories_detail: CategoryDetail[];
  subjects: string[];
  primary_marketplace: string;
  pricing_notes: string;
  ai_disclosure_status: 'unknown' | 'no_ai' | 'ai_assisted' | 'ai_generated';
  ai_disclosure_notes: string;
  external_book_url: string;
  external_identifier: string;
  publishing_status: PublishingStatus;
  published_at: string | null;
  revision_number: number;
  checklist: PublishingChecklistItem[];
  updated_at: string | null;
}

export interface PublishingMarketplaceRecord {
  id: string;
  book_id: string;
  marketplace_code: string;
  marketplace_label: string;
  platform_type: 'amazon_kdp' | 'generic_print';
  status: 'planned' | 'preparing' | 'submitted_externally' | 'live' | 'paused' | 'rejected';
  currency: string;
  list_price_note: string;
  distribution_notes: string;
  external_listing_url: string;
  external_asin_or_id: string;
  marketplace_notes: string;
  updated_at?: string;
}

export interface PublishingStatusHistoryRecord {
  id: string;
  from_status: string;
  to_status: PublishingStatus;
  note: string;
  isbn_snapshot: string;
  marketplace_code: string;
  edition_number: number;
  interior_export_id: string | null;
  cover_export_id: string | null;
  external_book_url: string;
  external_identifier: string;
  created_at: string;
}

export interface PublishingMetadataVersionRecord {
  id: string;
  version_number: number;
  change_summary: string;
  description_text: string;
  source_kind: 'manual' | 'restore' | 'ai_approved';
  created_at: string;
}

export interface PublishingAiSuggestionRecord {
  id: string;
  task_type: AiPublishingTaskType;
  status: 'pending' | 'approved' | 'rejected';
  provider: string;
  model: string;
  proposal: {
    summary: string;
    suggestedDescription?: string;
    suggestedKeywords?: string[];
    suggestedCategories?: string[];
    findings: string[];
    caution: string;
  };
  review_note: string;
  reviewed_at: string | null;
  created_at: string;
}

export interface PublishingExportSummary {
  id: string;
  export_type: string;
  version_number: number;
  file_name: string;
  status: string;
  is_final?: boolean;
  is_outdated?: boolean;
  source_fingerprint?: string | null;
  preflight_report?: { status?: string; errors?: Array<unknown>; warnings?: Array<unknown> } | null;
  created_at: string;
}

export interface PublishingOverviewResponse {
  book: {
    id: string;
    title: string;
    subtitle: string;
    book_format: string;
    trim_size: string;
    interior_type: string;
    paper_type: string;
    ink_type: string;
    bleed_config: string;
    target_page_count: number;
  };
  metadata: PublishingMetadataRecord;
  descriptionAnalysis: DescriptionAnalysis;
  keywordAnalysis: KeywordAnalysis;
  isbnValidation: IsbnValidationResult;
  readiness: PublishingReadinessResult;
  production: {
    sourceFingerprint: string;
    approvalGateState: string;
    kdpValid: boolean;
    kdpErrors: Array<{ code: string; message: string }>;
    latestQcReport: { id: string; run_number: number; readiness_status: string; error_count: number; warning_count: number; created_at: string } | null;
    latestApproval: { id: string; qc_report_id: string | null; source_fingerprint: string; created_at: string } | null;
    exports: PublishingExportSummary[];
  };
  marketplaces: PublishingMarketplaceRecord[];
  statusHistory: PublishingStatusHistoryRecord[];
  versions: PublishingMetadataVersionRecord[];
  aiSuggestions: PublishingAiSuggestionRecord[];
  aiConfigured: boolean;
  ruleset: {
    version: string;
    effectiveNote: string;
    maxKeywords: number;
    maxKeywordLength: number;
    maxDescriptionLength: number;
    maxCategories: number;
    maxTitleLength: number;
    maxSubtitleLength: number;
  };
  profiles: ReadonlyArray<{ id: PublishingProfileId; label: string; platform: string; format: string; note: string }>;
  supportedMarketplaces: ReadonlyArray<{ code: string; label: string; currency: string }>;
  manualSubmissionDisclaimer: string;
}
