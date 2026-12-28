import 'dotenv/config';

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
}

export function getServerConfig(): ServerConfig {
  const portRaw = Number(process.env.PORT ?? 3000);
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
    aiTextProvider: process.env.AI_TEXT_PROVIDER || 'gemini',
    aiTextModel: process.env.AI_TEXT_MODEL || 'gemini-2.5-flash',
    aiImageProvider: process.env.AI_IMAGE_PROVIDER || 'unconfigured',
    aiImageApiKey: process.env.AI_IMAGE_API_KEY || '',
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
          'Text generation runs on the server and may incur provider API usage charges once enabled in Phase 4.',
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
