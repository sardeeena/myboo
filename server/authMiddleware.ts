import type { NextFunction, Request, Response } from 'express';
import type { User } from '@supabase/supabase-js';
import { createAnonSupabaseClient } from './supabase.ts';

export interface AuthenticatedRequest extends Request {
  user?: User;
  accessToken?: string;
}

/**
 * Verifies the caller's Supabase Bearer JWT server-side.
 * Rejects unauthenticated requests with 401 and returns 503 if Supabase is unconfigured.
 */
export async function requireSupabaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const client = createAnonSupabaseClient();
  if (!client) {
    res.status(503).json({
      error: 'supabase_not_configured',
      message: 'Supabase credentials are not configured on the server. Using local development mode.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'missing_authorization',
      message: 'A valid Bearer access token is required.',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      error: 'invalid_authorization',
      message: 'Access token is empty.',
    });
    return;
  }

  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) {
      res.status(401).json({
        error: 'invalid_token',
        message: 'Session could not be verified. Please sign in again.',
      });
      return;
    }

    req.user = data.user;
    req.accessToken = token;
    next();
  } catch {
    res.status(401).json({
      error: 'auth_verification_failed',
      message: 'Unable to verify authentication session.',
    });
  }
}
