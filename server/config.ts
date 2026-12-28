import 'dotenv/config';

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-helium';
export const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  assetsBucket: string;
  exportsBucket: string;
  geminiApiKey: string;
  aiTextProvider: string;
  aiTextModel: string;
  aiImageProvider: string;
  aiImageModel: string;
  aiImageApiKey: string;
  aiMaxGenerationsPerUserDay: number;
  aiMaxGenerationsPerBookDay: number;
  aiMaxDailyCostUsd: number;
  aiInputCostPer1kUsd: number | null;
  aiOutputCostPer1kUsd: number | null;
  aiRequestTimeoutMs: number;
  aiMaxImagesPerUserDay: number;
  aiMaxImagesPerBookDay: number;
  aiMaxDailyImageCostUsd: number;
  aiImageCostPerImageUsd: number | null;
  aiImageTimeoutMs: number;
  aiImageMaxRetries: number;
  aiImageMaxUploadBytes: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number, max = 5): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : fallback;
}

function parseOptionalRate(raw: string | undefined): number | null {
  if (!raw || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function resolveSafeTextModel(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return DEFAULT_GEMINI_TEXT_MODEL;
  }
  return trimmed;
}

export function resolveSafeImageModel(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return DEFAULT_GEMINI_IMAGE_MODEL;
  }
  return trimmed;
}

export function getServerConfig(): ServerConfig {
  const portRaw = Number(process.env.PORT ?? 3000);
  const maxCostRaw = Number(process.env.AI_MAX_DAILY_COST_USD ?? 5);
  const maxImgCostRaw = Number(process.env.AI_MAX_DAILY_IMAGE_COST_USD ?? 10);
  const imageProvider = (process.env.AI_IMAGE_PROVIDER || 'unconfigured').trim().toLowerCase();
  const explicitImageKey = (process.env.AI_IMAGE_API_KEY || '').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3000,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    appUrl: process.env.APP_URL ?? '',
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
    assetsBucket: process.env.SUPABASE_ASSETS_BUCKET || 'book-assets',
    exportsBucket: process.env.SUPABASE_EXPORTS_BUCKET || 'book-exports',
    geminiApiKey,
    aiTextProvider: (process.env.AI_TEXT_PROVIDER || 'gemini').toLowerCase(),
    aiTextModel: resolveSafeTextModel(process.env.AI_TEXT_MODEL),
    aiImageProvider: imageProvider,
    aiImageModel: resolveSafeImageModel(process.env.AI_IMAGE_MODEL),
    aiImageApiKey: explicitImageKey || (imageProvider === 'gemini' ? geminiApiKey : ''),
    aiMaxGenerationsPerUserDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_USER_DAY, 120),
    aiMaxGenerationsPerBookDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_BOOK_DAY, 50),
    aiMaxDailyCostUsd: Number.isFinite(maxCostRaw) && maxCostRaw >= 0 ? maxCostRaw : 5,
    aiInputCostPer1kUsd: parseOptionalRate(process.env.AI_INPUT_COST_PER_1K_USD),
    aiOutputCostPer1kUsd: parseOptionalRate(process.env.AI_OUTPUT_COST_PER_1K_USD),
    aiRequestTimeoutMs: parsePositiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 45000),
    aiMaxImagesPerUserDay: parsePositiveInt(process.env.AI_MAX_IMAGES_PER_USER_DAY, 60),
    aiMaxImagesPerBookDay: parsePositiveInt(process.env.AI_MAX_IMAGES_PER_BOOK_DAY, 30),
    aiMaxDailyImageCostUsd: Number.isFinite(maxImgCostRaw) && maxImgCostRaw >= 0 ? maxImgCostRaw : 10,
    aiImageCostPerImageUsd: parseOptionalRate(process.env.AI_IMAGE_COST_PER_IMAGE_USD),
    aiImageTimeoutMs: parsePositiveInt(process.env.AI_IMAGE_TIMEOUT_MS, 90000),
    aiImageMaxRetries: parseNonNegativeInt(process.env.AI_IMAGE_MAX_RETRIES, 1, 3),
    aiImageMaxUploadBytes: parsePositiveInt(process.env.AI_IMAGE_MAX_UPLOAD_BYTES, 15 * 1024 * 1024),
  };
}

export function isValidSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface ImageProviderCapabilities {
  generate: boolean;
  editFromReference: boolean;
  aspectRatios: string[];
  sizes: string[];
  supportsNegativeInstructions: boolean;
  supportsTransparentBackground: boolean;
  supportsStyleProfile: boolean;
  supportsSeed: boolean;
}

export interface PublicStatusPayload {
  mode: 'supabase' | 'local_dev';
  supabase: {
    configured: boolean;
    hasUrl: boolean;
    hasAnonKey: boolean;
    publicUrl: string | null;
    publicAnonKey: string | null;
    assetsBucket: string;
    exportsBucket: string;
    authModel: 'user_jwt_rls';
  };
  providers: {
    text: {
      provider: string;
      model: string;
      configured: boolean;
      costNotice: string;
      limits: {
        maxGenerationsPerUserDay: number;
        maxGenerationsPerBookDay: number;
        maxDailyCostUsd: number;
        pricingConfigured: boolean;
      };
    };
    image: {
      provider: string;
      model: string;
      configured: boolean;
      costNotice: string;
      pricingConfigured: boolean;
      licensingNotice: string;
      capabilities: ImageProviderCapabilities;
      limits: {
        maxImagesPerUserDay: number;
        maxImagesPerBookDay: number;
        maxDailyImageCostUsd: number;
        maxUploadBytes: number;
        timeoutMs: number;
        maxRetries: number;
      };
    };
  };
  environment: string;
}

export function getImageCapabilitiesForModel(
  provider: string,
  model: string,
): ImageProviderCapabilities {
  if (provider !== 'gemini') {
    return {
      generate: false,
      editFromReference: false,
      aspectRatios: ['1:1', '3:4', '4:3', '16:9'],
      sizes: ['1K'],
      supportsNegativeInstructions: false,
      supportsTransparentBackground: false,
      supportsStyleProfile: true,
      supportsSeed: false,
    };
  }
  const isNanoBanana3 = model === 'gemini-nano-banana-3';
  const isProImage = model === 'gemini-3-pro-image';
  return {
    generate: true,
    editFromReference: true,
    aspectRatios: isNanoBanana3
      ? ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']
      : ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9'],
    sizes: isNanoBanana3 || isProImage ? ['1K', '2K', '4K'] : ['1K'],
    // Gemini image models accept negative constraints as prompt instructions rather than a dedicated field
    supportsNegativeInstructions: true,
    // Transparent PNG output requires v1beta + @google/genai >= 3.8.0; disabled honestly on 2.x SDK
    supportsTransparentBackground: false,
    supportsStyleProfile: true,
    supportsSeed: false,
  };
}

/**
 * Projects only browser-safe configuration metadata.
 * Private secrets (AI API keys) are never returned.
 * SUPABASE_SERVICE_ROLE_KEY is intentionally not used by this architecture.
 */
export function buildPublicStatus(cfg: ServerConfig): PublicStatusPayload {
  const hasUrl = isValidSupabaseUrl(cfg.supabaseUrl);
  const hasAnonKey = Boolean(cfg.supabaseAnonKey && cfg.supabaseAnonKey.trim().length > 10);
  const configured = hasUrl && hasAnonKey;
  const pricingConfigured =
    cfg.aiInputCostPer1kUsd !== null && cfg.aiOutputCostPer1kUsd !== null;
  const imagePricingConfigured = cfg.aiImageCostPerImageUsd !== null;
  const imageConfigured =
    cfg.aiImageProvider === 'gemini' && Boolean(cfg.aiImageApiKey && cfg.aiImageApiKey.trim().length > 0);

  return {
    mode: configured ? 'supabase' : 'local_dev',
    supabase: {
      configured,
      hasUrl,
      hasAnonKey,
      // Safe public client credentials only (anon key is designed for browser + RLS).
      publicUrl: configured ? cfg.supabaseUrl : null,
      publicAnonKey: configured ? cfg.supabaseAnonKey : null,
      assetsBucket: cfg.assetsBucket,
      exportsBucket: cfg.exportsBucket,
      authModel: 'user_jwt_rls',
    },
    providers: {
      text: {
        provider: cfg.aiTextProvider,
        model: cfg.aiTextModel,
        configured: cfg.aiTextProvider === 'gemini' ? Boolean(cfg.geminiApiKey) : false,
        costNotice:
          'Text generation runs server-side via the configured AI provider and may incur API billing charges according to your provider plan.',
        limits: {
          maxGenerationsPerUserDay: cfg.aiMaxGenerationsPerUserDay,
          maxGenerationsPerBookDay: cfg.aiMaxGenerationsPerBookDay,
          maxDailyCostUsd: cfg.aiMaxDailyCostUsd,
          pricingConfigured,
        },
      },
      image: {
        provider: cfg.aiImageProvider,
        model: cfg.aiImageModel,
        configured: imageConfigured,
        pricingConfigured: imagePricingConfigured,
        costNotice:
          cfg.aiImageProvider === 'gemini'
            ? 'Gemini image generation (Nano Banana / gemini-3.1-flash-lite-image / gemini-nano-banana-3) requires a PAID API key and incurs billing charges. Never assume image generation is free.'
            : 'No AI image provider is enabled (AI_IMAGE_PROVIDER=unconfigured). Manual image upload and asset management work without any paid API.',
        licensingNotice:
          'Automated checks cannot guarantee copyright originality, commercial licensing, or legal clearance. Review your image provider’s current commercial-use terms before publishing.',
        capabilities: getImageCapabilitiesForModel(cfg.aiImageProvider, cfg.aiImageModel),
        limits: {
          maxImagesPerUserDay: cfg.aiMaxImagesPerUserDay,
          maxImagesPerBookDay: cfg.aiMaxImagesPerBookDay,
          maxDailyImageCostUsd: cfg.aiMaxDailyImageCostUsd,
          maxUploadBytes: cfg.aiImageMaxUploadBytes,
          timeoutMs: cfg.aiImageTimeoutMs,
          maxRetries: cfg.aiImageMaxRetries,
        },
      },
    },
    environment: cfg.nodeEnv === 'production' ? 'production' : 'development',
  };
}
