import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getServerConfig, isValidSupabaseUrl } from './config.ts';

/**
 * Creates a user-scoped Supabase client using the caller's Bearer JWT
 * so PostgreSQL Row Level Security (RLS) is enforced on every query.
 */
export function createUserSupabaseClient(accessToken: string): SupabaseClient | null {
  const cfg = getServerConfig();
  if (!isValidSupabaseUrl(cfg.supabaseUrl) || !cfg.supabaseAnonKey) {
    return null;
  }

  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Creates an anon-scoped Supabase client for token verification only.
 */
export function createAnonSupabaseClient(): SupabaseClient | null {
  const cfg = getServerConfig();
  if (!isValidSupabaseUrl(cfg.supabaseUrl) || !cfg.supabaseAnonKey) {
    return null;
  }

  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
