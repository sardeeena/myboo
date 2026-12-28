import 'dotenv/config';

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  assetsBucket: string;
  exportsBucket: string;
  geminiApiKey: string;
  aiTextProvider: string;
  aiTextModel: string;
  aiImageProvider: string;
  aiImageApiKey: string;
  aiMaxGenerationsPerUserDay: number;
  aiMaxGenerationsPerBookDay: number;
  aiMaxDailyCostUsd: number;
  aiInputCostPer1kUsd: number | null;
  aiOutputCostPer1kUsd: number | null;
  aiRequestTimeoutMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function parseOptionalRate(raw: string | undefined): number | null {
  if (!raw || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function resolveSafeTextModel(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return 'gemini-helium';
  }
  return trimmed;
}

export function getServerConfig(): ServerConfig {
  const portRaw = Number(process.env.PORT ?? 3000);
  const maxCostRaw = Number(process.env.AI_MAX_DAILY_COST_USD ?? 5);
  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3000,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    appUrl: process.env.APP_URL ?? '',
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    assetsBucket: process.env.SUPABASE_ASSETS_BUCKET || 'book-assets',
    exportsBucket: process.env.SUPABASE_EXPORTS_BUCKET || 'book-exports',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    aiTextProvider: (process.env.AI_TEXT_PROVIDER || 'gemini').toLowerCase(),
    aiTextModel: resolveSafeTextModel(process.env.AI_TEXT_MODEL),
    aiImageProvider: (process.env.AI_IMAGE_PROVIDER || 'unconfigured').toLowerCase(),
    aiImageApiKey: process.env.AI_IMAGE_API_KEY || '',
    aiMaxGenerationsPerUserDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_USER_DAY, 120),
    aiMaxGenerationsPerBookDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_BOOK_DAY, 50),
    aiMaxDailyCostUsd: Number.isFinite(maxCostRaw) && maxCostRaw >= 0 ? maxCostRaw : 5,
    aiInputCostPer1kUsd: parseOptionalRate(process.env.AI_INPUT_COST_PER_1K_USD),
    aiOutputCostPer1kUsd: parseOptionalRate(process.env.AI_OUTPUT_COST_PER_1K_USD),
    aiRequestTimeoutMs: parsePositiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 45000),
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

export interface PublicStatusPayload {
  mode: 'supabase' | 'local_dev';
  supabase: {
    configured: boolean;
    hasUrl: boolean;
    hasAnonKey: boolean;
    hasServiceRoleKey: boolean;
    publicUrl: string | null;
    publicAnonKey: string | null;
    assetsBucket: string;
    exportsBucket: string;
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
      configured: boolean;
      costNotice: string;
    };
  };
  environment: string;
}

/**
 * Projects only browser-safe configuration metadata.
 * Private secrets (service-role key, AI API keys) are never returned.
 */
export function buildPublicStatus(cfg: ServerConfig): PublicStatusPayload {
  const hasUrl = isValidSupabaseUrl(cfg.supabaseUrl);
  const hasAnonKey = Boolean(cfg.supabaseAnonKey && cfg.supabaseAnonKey.trim().length > 10);
  const configured = hasUrl && hasAnonKey;
  const pricingConfigured =
    cfg.aiInputCostPer1kUsd !== null && cfg.aiOutputCostPer1kUsd !== null;

  return {
    mode: configured ? 'supabase' : 'local_dev',
    supabase: {
      configured,
      hasUrl,
      hasAnonKey,
      hasServiceRoleKey: Boolean(cfg.supabaseServiceRoleKey.trim().length > 10),
      // Safe public client credentials only (anon key is designed for browser + RLS).
      publicUrl: configured ? cfg.supabaseUrl : null,
      publicAnonKey: configured ? cfg.supabaseAnonKey : null,
      assetsBucket: cfg.assetsBucket,
      exportsBucket: cfg.exportsBucket,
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
        configured:
          cfg.aiImageProvider !== 'unconfigured' && Boolean(cfg.aiImageApiKey),
        costNotice:
          'Image generation is never assumed free. Configure a paid provider key on the server before enabling Phase 5.',
      },
    },
    environment: cfg.nodeEnv === 'production' ? 'production' : 'development',
  };
}
