import { z } from 'zod';

/**
 * Phase 7 — Quality Control schemas, validation profiles, and workflow contracts.
 * All severities, states, and profile thresholds are strictly typed and shared
 * between the Express server, Supabase validation records, and React UI.
 */

export const QC_SEVERITIES = ['error', 'warning', 'info'] as const;
export type QcSeverity = (typeof QC_SEVERITIES)[number];

export const QC_READINESS_STATUSES = ['ready', 'ready_with_warnings', 'blocked'] as const;
export type QcReadinessStatus = (typeof QC_READINESS_STATUSES)[number];

export const QC_FINDING_STATES = ['open', 'reviewed', 'dismissed', 'resolved'] as const;
export type QcFindingState = (typeof QC_FINDING_STATES)[number];

export const QC_SUGGESTION_STATUSES = ['pending', 'approved', 'rejected', 'applied'] as const;
export type QcSuggestionStatus = (typeof QC_SUGGESTION_STATUSES)[number];

export const QC_MODULES = [
  'kdp_specs',
  'research',
  'plan',
  'content',
  'continuity',
  'illustrations',
  'layout',
  'cover',
  'typography_fonts',
] as const;
export type QcModule = (typeof QC_MODULES)[number];

export const BUILT_IN_PROFILE_IDS = [
  'kdp_print_strict',
  'draft_review',
  'educational_quality',
] as const;
export type BuiltInProfileId = (typeof BUILT_IN_PROFILE_IDS)[number];

export const qcProfileBaseObjectSchema = z
  .object({
    profile_id: z.string().trim().min(1).max(60).default('kdp_print_strict'),
    profile_name: z.string().trim().min(1).max(100).default('KDP Print Strict'),
    require_approved_plan: z.boolean().default(true),
    require_cover_design: z.boolean().default(true),
    require_research_sources: z.boolean().default(false),
    min_image_dpi: z.number().int().min(72).max(600).default(300),
    critical_image_dpi: z.number().int().min(50).max(300).default(150),
    min_body_font_pt: z.number().min(6).max(36).default(10),
    block_on_warnings: z.boolean().default(false),
    check_age_appropriateness: z.boolean().default(true),
    check_character_consistency: z.boolean().default(true),
    check_layout_margins: z.boolean().default(true),
    check_international_fonts: z.boolean().default(true),
    allow_webp_images: z.boolean().default(true),
    warn_on_unused_assets: z.boolean().default(true),
    warn_on_unapproved_drafts: z.boolean().default(true),
  })
  .strict();

export const qcProfileConfigSchema = qcProfileBaseObjectSchema.refine(
  (cfg) => cfg.critical_image_dpi <= cfg.min_image_dpi,
  {
    message: 'Critical DPI threshold cannot exceed minimum target DPI threshold.',
    path: ['critical_image_dpi'],
  },
);

export type QcProfileConfig = z.infer<typeof qcProfileConfigSchema>;

export const BUILT_IN_QC_PROFILES: Record<BuiltInProfileId, QcProfileConfig> = {
  kdp_print_strict: {
    profile_id: 'kdp_print_strict',
    profile_name: 'KDP Print Strict',
    require_approved_plan: true,
    require_cover_design: true,
    require_research_sources: false,
    min_image_dpi: 300,
    critical_image_dpi: 150,
    min_body_font_pt: 10,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: true,
    warn_on_unused_assets: true,
    warn_on_unapproved_drafts: true,
  },
  draft_review: {
    profile_id: 'draft_review',
    profile_name: 'Draft Review (Relaxed)',
    require_approved_plan: false,
    require_cover_design: false,
    require_research_sources: false,
    min_image_dpi: 200,
    critical_image_dpi: 100,
    min_body_font_pt: 8,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: true,
    warn_on_unused_assets: false,
    warn_on_unapproved_drafts: false,
  },
  educational_quality: {
    profile_id: 'educational_quality',
    profile_name: 'Educational Quality Focus',
    require_approved_plan: true,
    require_cover_design: true,
    require_research_sources: true,
    min_image_dpi: 300,
    critical_image_dpi: 150,
    min_body_font_pt: 11,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: false,
    warn_on_unused_assets: true,
    warn_on_unapproved_drafts: true,
  },
};

export function resolveQcProfile(profileId?: string | null): QcProfileConfig {
  if (profileId && profileId in BUILT_IN_QC_PROFILES) {
    return { ...BUILT_IN_QC_PROFILES[profileId as BuiltInProfileId] };
  }
  return { ...BUILT_IN_QC_PROFILES.kdp_print_strict };
}

export const qcRunRequestSchema = z
  .object({
    profile_id: z.string().trim().min(1).max(60).optional(),
    profile_override: qcProfileBaseObjectSchema.partial().optional(),
  })
  .strict();

export const qcFindingActionSchema = z
  .object({
    status: z.enum(QC_FINDING_STATES),
    reason: z.string().trim().max(800).optional().default(''),
    resolution_note: z.string().trim().max(800).optional().default(''),
    finding_title: z.string().trim().max(240).optional(),
    module: z.enum(QC_MODULES).optional(),
    severity: z.enum(QC_SEVERITIES).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.status === 'dismissed' && val.reason.trim().length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide a brief reason (at least 5 characters) when dismissing a finding.',
        path: ['reason'],
      });
    }
  });

export const qcSuggestRequestSchema = z
  .object({
    finding_title: z.string().trim().min(1).max(240),
    finding_message: z.string().trim().min(1).max(2000),
    module: z.enum(QC_MODULES),
    severity: z.enum(QC_SEVERITIES),
    context_excerpt: z.string().trim().max(2000).optional().default(''),
    page_number: z.number().int().min(1).max(2000).nullable().optional(),
    page_id: z.string().max(120).nullable().optional(),
    element_id: z.string().max(120).nullable().optional(),
  })
  .strict();

export const qcSuggestionReviewSchema = z
  .object({
    decision: z.enum(['approved', 'rejected', 'applied']),
    note: z.string().trim().max(800).optional().default(''),
  })
  .strict();

export interface QcFindingLink {
  navTarget: 'research' | 'planner' | 'writer' | 'illustrations' | 'designer' | 'cover' | 'pdf';
  label: string;
  pageId?: string | null;
  pageNumber?: number | null;
  elementId?: string | null;
  illustrationId?: string | null;
  draftId?: string | null;
  researchRecordId?: string | null;
}

export interface QcFinding {
  fingerprint: string;
  ruleId: string;
  module: QcModule;
  category: string;
  severity: QcSeverity;
  title: string;
  message: string;
  remediation: string;
  sourceValidator: string;
  link: QcFindingLink;
  workflowState: QcFindingState;
  dismissReason?: string | null;
  resolutionNote?: string | null;
  reviewedAt?: string | null;
  /** Only active errors block production readiness; dismissed/resolved findings do not block. */
  isBlocking: boolean;
  /** Marks findings derived from subjective human review rather than deterministic rules. */
  requiresHumanReview: boolean;
  metadata?: Record<string, unknown>;
}

export interface QcCategorySummary {
  module: QcModule;
  label: string;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  passedChecks: number;
  status: 'pass' | 'warning' | 'error';
}

export interface QcReportResult {
  rulesetVersion: string;
  profileId: string;
  profileConfig: QcProfileConfig;
  readinessStatus: QcReadinessStatus;
  blockingReasons: string[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  passedCount: number;
  dismissedCount: number;
  resolvedCount: number;
  summary: string;
  findings: QcFinding[];
  categorySummaries: QcCategorySummary[];
  sourceSnapshotMeta: {
    researchCount: number;
    hasPlan: boolean;
    planStatus: string | null;
    characterCount: number;
    visualRefCount: number;
    draftCount: number;
    illustrationCount: number;
    pageCount: number;
    elementCount: number;
    hasCover: boolean;
  };
  disclaimer: string;
  checkedAt: string;
}

export interface QcFindingStateRecord {
  id?: string;
  book_id: string;
  fingerprint: string;
  status: QcFindingState;
  dismiss_reason: string;
  resolution_note: string;
  finding_title?: string;
  module?: QcModule | null;
  severity?: QcSeverity | null;
  reviewed_at: string | null;
  updated_at?: string;
}

export interface QcSuggestionProposal {
  summary: string;
  suggestedText?: string;
  actionSteps: string[];
  rationale: string;
  caution?: string;
}

export interface QcSuggestionRecord {
  id: string;
  book_id: string;
  finding_fingerprint: string;
  finding_title: string;
  module: QcModule;
  severity: QcSeverity;
  status: QcSuggestionStatus;
  proposal: QcSuggestionProposal;
  provider: string;
  model: string;
  decision_note: string;
  created_at: string;
  reviewed_at: string | null;
  applied_at: string | null;
}

export interface QcHistoryEntry {
  id: string;
  book_id: string;
  run_number: number;
  spec_version: string;
  ruleset_version: string;
  profile_id: string;
  profile_config: QcProfileConfig;
  readiness_status: QcReadinessStatus;
  blocking_reasons: string[];
  passed_count: number;
  warning_count: number;
  error_count: number;
  info_count: number;
  summary: string;
  findings: QcFinding[];
  source_snapshot_meta: QcReportResult['sourceSnapshotMeta'];
  created_at: string;
}
