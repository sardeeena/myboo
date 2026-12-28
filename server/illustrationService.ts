import crypto from 'node:crypto';
import { getServerConfig } from './config.ts';
import type { ImageProviderAdapter } from './providers.ts';
import {
  composeIllustrationPrompt,
  type AllowedImageMimeType,
  type CharacterVisualRefInput,
  type IllustrationAspectRatio,
  type IllustrationGenerateAction,
  type IllustrationPlacementMode,
  type IllustrationPromptSpec,
  type IllustrationSize,
  type IllustrationStyleInput,
} from '../shared/illustrationSchemas.ts';
import {
  validateIllustrationAsset,
  type ImageValidationReport,
} from '../shared/illustrationQc.ts';

export interface ImageUsageSnapshot {
  userImagesToday: number;
  bookImagesToday: number;
  userImageCostTodayUsd: number;
}

export interface ImageUsageLimitDecision {
  allowed: boolean;
  error?: string;
  message?: string;
  limits: {
    maxImagesPerUserDay: number;
    maxImagesPerBookDay: number;
    maxDailyImageCostUsd: number;
  };
}

export function evaluateImageUsageLimits(
  usage: ImageUsageSnapshot,
  overrides?: {
    maxImagesPerUserDay?: number;
    maxImagesPerBookDay?: number;
    maxDailyImageCostUsd?: number;
  },
): ImageUsageLimitDecision {
  const cfg = getServerConfig();
  const maxUser = overrides?.maxImagesPerUserDay ?? cfg.aiMaxImagesPerUserDay;
  const maxBook = overrides?.maxImagesPerBookDay ?? cfg.aiMaxImagesPerBookDay;
  const maxCost = overrides?.maxDailyImageCostUsd ?? cfg.aiMaxDailyImageCostUsd;

  const limits = {
    maxImagesPerUserDay: maxUser,
    maxImagesPerBookDay: maxBook,
    maxDailyImageCostUsd: maxCost,
  };

  if (usage.userImagesToday >= maxUser) {
    return {
      allowed: false,
      error: 'user_image_daily_limit_reached',
      message: `Daily AI image generation limit reached for your account (${maxUser}/day).`,
      limits,
    };
  }
  if (usage.bookImagesToday >= maxBook) {
    return {
      allowed: false,
      error: 'book_image_daily_limit_reached',
      message: `Daily AI image generation limit reached for this book (${maxBook}/day).`,
      limits,
    };
  }
  if (maxCost > 0 && usage.userImageCostTodayUsd >= maxCost) {
    return {
      allowed: false,
      error: 'daily_image_spending_limit_reached',
      message: `Daily estimated image spending cap reached ($${maxCost.toFixed(2)}/day).`,
      limits,
    };
  }

  return { allowed: true, limits };
}

/**
 * Returns configured per-image estimate or null when pricing is unconfigured.
 * Never invents rates or claims generation is free.
 */
export function calculateEstimatedImageCostUsd(rateOverride?: number | null): number | null {
  const cfg = getServerConfig();
  const rate = rateOverride !== undefined ? rateOverride : cfg.aiImageCostPerImageUsd;
  if (rate === null || !Number.isFinite(rate) || rate < 0) return null;
  return Math.round(rate * 100000) / 100000;
}

const MIME_TO_EXT: Record<AllowedImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/**
 * Generates a deterministic, safe private Storage path scoped by user & book UUIDs.
 * Never trusts client-supplied filenames or paths.
 */
export function buildSafeStorageObjectPath(
  userId: string,
  bookId: string,
  versionGroupId: string,
  versionNumber: number,
  mimeType: AllowedImageMimeType,
): string {
  const safeExt = MIME_TO_EXT[mimeType] ?? 'png';
  const cleanGroup = versionGroupId.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 48) || crypto.randomUUID();
  const nonce = crypto.randomBytes(6).toString('hex');
  return `${userId}/${bookId}/illustrations/${cleanGroup}_v${Math.max(1, versionNumber)}_${nonce}.${safeExt}`;
}

export function computeSha256Hex(bytes: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export interface RunIllustrationGenerationInput {
  adapter: ImageProviderAdapter;
  book: {
    trim_size: string;
    interior_type: string;
    target_age_group: string;
  };
  action: IllustrationGenerateAction;
  placementMode: IllustrationPlacementMode;
  aspectRatio: IllustrationAspectRatio;
  imageSize: IllustrationSize;
  promptSpec: IllustrationPromptSpec;
  customPromptOverride?: string;
  negativePrompt?: string;
  style?: Partial<IllustrationStyleInput> | null;
  characterRef?: Partial<CharacterVisualRefInput> | null;
  referenceImage?: { base64Data: string; mimeType: AllowedImageMimeType } | null;
  existingHashesInBook?: string[];
}

export interface RunIllustrationGenerationOutput {
  bytes: Buffer;
  mimeType: AllowedImageMimeType;
  widthPx: number;
  heightPx: number;
  fileSizeBytes: number;
  sha256Hash: string;
  provider: string;
  model: string;
  durationMs: number;
  attempts: number;
  composedPrompt: string;
  composedNegativePrompt: string;
  validationReport: ImageValidationReport;
  estimatedCostUsd: number | null;
}

export async function runIllustrationGeneration(
  input: RunIllustrationGenerationInput,
): Promise<RunIllustrationGenerationOutput> {
  const cfg = getServerConfig();
  const composed = composeIllustrationPrompt({
    action: input.action,
    spec: input.promptSpec,
    style: input.style,
    characterRef: input.characterRef,
    interiorType: input.book.interior_type,
    targetAgeGroup: input.book.target_age_group,
    negativePrompt: input.negativePrompt,
    customPromptOverride: input.customPromptOverride,
  });

  const result = await input.adapter.generate({
    prompt: composed.prompt,
    negativePrompt: composed.negativePrompt,
    aspectRatio: input.aspectRatio,
    imageSize: input.imageSize,
    referenceImage: input.referenceImage,
  });

  const sha256Hash = computeSha256Hex(result.bytes);
  const validationReport = validateIllustrationAsset({
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    fileSizeBytes: result.bytes.length,
    sha256Hash,
    existingHashesInBook: input.existingHashesInBook,
    placementMode: input.placementMode,
    trimSize: input.book.trim_size,
    interiorType: input.book.interior_type,
    hasCharacterRef: Boolean(input.characterRef?.name),
    hasStyleProfile: Boolean(input.style?.name),
    isAiGenerated: true,
    maxUploadBytes: cfg.aiImageMaxUploadBytes,
  });

  return {
    bytes: result.bytes,
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    fileSizeBytes: result.bytes.length,
    sha256Hash,
    provider: result.provider,
    model: result.model,
    durationMs: result.durationMs,
    attempts: result.attempts,
    composedPrompt: composed.prompt,
    composedNegativePrompt: composed.negativePrompt,
    validationReport,
    estimatedCostUsd: calculateEstimatedImageCostUsd(),
  };
}
