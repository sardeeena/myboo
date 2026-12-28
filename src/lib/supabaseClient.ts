import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function isBrowserSupabaseReady(url?: string | null, anonKey?: string | null): boolean {
  const resolvedUrl = url || import.meta.env.VITE_SUPABASE_URL || '';
  const resolvedKey = anonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  if (!resolvedUrl || !resolvedKey || resolvedKey.trim().length < 10) return false;
  try {
    const parsed = new URL(resolvedUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Single isolated browser Supabase client.
 * Only ever uses the public anon key — service-role keys never touch the browser.
 */
export function getSupabaseClient(
  overrideUrl?: string | null,
  overrideAnonKey?: string | null,
): SupabaseClient | null {
  const url = overrideUrl || import.meta.env.VITE_SUPABASE_URL || '';
  const anonKey = overrideAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '';

  if (!isBrowserSupabaseReady(url, anonKey)) {
    return null;
  }

  const cacheIdentity = `${url}::${anonKey}`;
  if (cachedClient && cachedKey === cacheIdentity) {
    return cachedClient;
  }

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedKey = cacheIdentity;
  return cachedClient;
}
