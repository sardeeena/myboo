import type {
  AllowedImageMimeType,
  IllustrationAction,
  IllustrationAspectRatio,
  IllustrationAssetKind,
  IllustrationGenerateAction,
  IllustrationPlacementMode,
  IllustrationPromptSpec,
  IllustrationSize,
  IllustrationStyleInput,
} from '../../shared/illustrationSchemas.ts';
import type { ImageValidationReport } from '../../shared/illustrationQc.ts';
import type { BookPlanRecord } from './phase3.ts';
import type { BookContinuityRecord, AiGenerationLogEntry } from './phase4.ts';
import type { BookRecord } from './studio.ts';

export type IllustrationApprovalStatus =
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'rejected';

export interface IllustrationCollectionRecord {
  id: string;
  book_id: string;
  user_id?: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface IllustrationStyleRecord extends IllustrationStyleInput {
  id: string;
  book_id: string;
  user_id?: string;
  created_at: string;
  updated_at: string;
}

export interface CharacterVisualRefRecord {
  id: string;
  book_id: string;
  user_id?: string;
  character_id?: string | null;
  character_key: string;
  version_number: number;
  parent_ref_id?: string | null;
  name: string;
  description: string;
  physical_appearance: string;
  clothing: string;
  colors: string;
  accessories: string;
  personality: string;
  visual_prompt: string;
  reference_storage_path?: string | null;
  reference_illustration_id?: string | null;
  approval_status: 'draft' | 'approved' | 'superseded' | 'rejected';
  is_current_approved: boolean;
  created_at: string;
  updated_at: string;
}

export interface IllustrationRecord {
  id: string;
  book_id: string;
  user_id?: string;
  plan_page_id?: string | null;
  collection_id?: string | null;
  style_id?: string | null;
  style_snapshot?: Record<string, unknown> | null;
  character_ref_id?: string | null;
  character_key?: string | null;
  title: string;
  asset_kind: IllustrationAssetKind;
  placement_mode: IllustrationPlacementMode;
  aspect_ratio?: string | null;
  image_size?: string | null;
  resolution_dpi?: number | null;
  version_group_id?: string | null;
  version_number: number;
  parent_illustration_id?: string | null;
  action_type: IllustrationAction;
  prompt: string;
  prompt_spec?: Partial<IllustrationPromptSpec> | null;
  negative_prompt?: string | null;
  storage_path: string;
  mime_type: AllowedImageMimeType | string;
  file_size_bytes: number;
  width_px: number | null;
  height_px: number | null;
  provenance: 'ai_generated' | 'uploaded' | 'edited';
  provider?: string | null;
  model?: string | null;
  approval_status: IllustrationApprovalStatus;
  is_current_approved: boolean;
  validation_report?: ImageValidationReport | null;
  sha256_hash?: string | null;
  generation_id?: string | null;
  error_message?: string | null;
  tags: string[];
  signed_url?: string | null;
  /** Local-dev only preview data URL (never sent to server or DB) */
  local_preview_url?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ImageProviderCapabilitiesInfo {
  generate: boolean;
  editFromReference: boolean;
  aspectRatios: string[];
  sizes: string[];
  supportsNegativeInstructions: boolean;
  supportsTransparentBackground: boolean;
  supportsStyleProfile: boolean;
  supportsSeed: boolean;
}

export interface ImageProviderInfo {
  provider: string;
  model: string;
  configured: boolean;
  costNotice: string;
  pricingConfigured: boolean;
  licensingNotice: string;
  capabilities: ImageProviderCapabilitiesInfo;
}

export interface ImageUsageSummary {
  userCountToday: number;
  bookCountToday: number;
  estimatedCostTodayUsd: number;
  maxImagesPerUserDay: number;
  maxImagesPerBookDay: number;
  maxDailyImageCostUsd: number;
}

export interface AcceptedDraftPreview {
  id: string;
  plan_page_id: string;
  version_number: number;
  status: string;
  is_current_accepted: boolean;
  structured_content?: {
    heading?: string;
    illustration_cue?: string;
    [key: string]: unknown;
  } | null;
  plain_text_summary?: string | null;
}

export interface IllustrationOverviewResponse {
  book: BookRecord;
  plan: BookPlanRecord | null;
  continuity: BookContinuityRecord | null;
  acceptedDrafts: AcceptedDraftPreview[];
  collections: IllustrationCollectionRecord[];
  styles: IllustrationStyleRecord[];
  characterReferences: CharacterVisualRefRecord[];
  illustrations: IllustrationRecord[];
  provider: ImageProviderInfo;
  usage: ImageUsageSummary;
}

export interface IllustrationUsageResponse {
  usage: ImageUsageSummary;
  provider: ImageProviderInfo;
  history: AiGenerationLogEntry[];
}

export interface GenerateIllustrationPayload {
  title: string;
  action: IllustrationGenerateAction;
  asset_kind: IllustrationAssetKind;
  placement_mode: IllustrationPlacementMode;
  plan_page_id?: string | null;
  collection_id?: string | null;
  style_id?: string | null;
  character_ref_id?: string | null;
  character_key?: string | null;
  parent_illustration_id?: string | null;
  aspect_ratio: IllustrationAspectRatio;
  image_size: IllustrationSize;
  prompt_spec: IllustrationPromptSpec;
  custom_prompt_override?: string;
  negative_prompt?: string;
  tags?: string[];
  is_black_and_white_book?: boolean;
}

export interface UploadIllustrationPayload {
  title: string;
  asset_kind: IllustrationAssetKind;
  placement_mode: IllustrationPlacementMode;
  plan_page_id?: string | null;
  collection_id?: string | null;
  style_id?: string | null;
  character_ref_id?: string | null;
  character_key?: string | null;
  parent_illustration_id?: string | null;
  mime_type: AllowedImageMimeType;
  base64_data: string;
  prompt?: string;
  negative_prompt?: string;
  tags?: string[];
}

export const ASSET_KIND_LABELS: Record<IllustrationAssetKind, string> = {
  page_illustration: 'Page Illustration',
  character_reference: 'Character Reference',
  scene: 'Scene',
  background: 'Background',
  decorative: 'Decorative Element',
};

export const PLACEMENT_MODE_LABELS: Record<IllustrationPlacementMode, string> = {
  full_page: 'Full Page',
  half_page: 'Half Page',
  character_spot: 'Character Spot',
  decorative: 'Decorative Spot',
  background: 'Background Layer',
};

export const APPROVAL_STATUS_LABELS: Record<IllustrationApprovalStatus, string> = {
  draft: 'Draft',
  in_review: 'In Review',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const ILLUSTRATION_ACTIONS: { value: IllustrationGenerateAction; label: string }[] = [
  { value: 'generate', label: 'Generate New' },
  { value: 'regenerate', label: 'Regenerate Variation' },
  { value: 'alternative', label: 'Creative Alternative' },
  { value: 'change_style', label: 'Change Style' },
  { value: 'change_background', label: 'Change Background' },
  { value: 'change_composition', label: 'Change Composition' },
  { value: 'change_pose', label: 'Change Pose' },
  { value: 'adjust_colors', label: 'Adjust Colors' },
  { value: 'simplify_details', label: 'Simplify Details' },
];

export const PROVENANCE_BADGE_LABELS: Record<IllustrationRecord['provenance'], string> = {
  ai_generated: 'AI Generated',
  uploaded: 'Uploaded',
  edited: 'Edited',
};
