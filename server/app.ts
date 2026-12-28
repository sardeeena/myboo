import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { buildPublicStatus, getServerConfig } from './config.ts';
import { requireSupabaseAuth, type AuthenticatedRequest } from './authMiddleware.ts';
import { createUserSupabaseClient } from './supabase.ts';
import {
  bookCreateSchema,
  bookUpdateSchema,
  createActivitySchema,
  createVersionSchema,
  uuidParamSchema,
} from './validation.ts';

function isAllowedOrigin(origin: string | undefined, host: string | undefined, appUrl: string): boolean {
  if (!origin) return true; // same-origin / non-browser curl
  try {
    const parsedOrigin = new URL(origin);
    if (host && parsedOrigin.host === host) return true;
    if (appUrl) {
      const parsedApp = new URL(appUrl);
      if (parsedOrigin.origin === parsedApp.origin) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createApiApp(): express.Express {
  const cfg = getServerConfig();
  const app = express();

  // Behind Cloud Run / AI Studio reverse proxy
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Safe baseline headers compatible with iframe preview
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    // Never allow wildcard CORS on API endpoints; only echo matching trusted origin
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    if (origin && isAllowedOrigin(origin, host, cfg.appUrl)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'Too many requests. Please slow down.' },
  });

  const writeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'Too many write requests. Please slow down.' },
  });

  app.use('/api', apiLimiter);

  // Health endpoint for Cloud Run & monitoring
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'myboo-book-studio' });
  });

  // Safe configuration status endpoint (exposes zero private secrets)
  app.get('/api/config/status', (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });

  // List books (RLS enforced via user-scoped client)
  app.get('/api/books', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data, error } = await client
      .from('books')
      .select('*')
      .eq('user_id', req.user!.id)
      .order('updated_at', { ascending: false });

    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load books.' });
      return;
    }

    res.json({ books: data ?? [] });
  });

  // Get single book
  app.get('/api/books/:id', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data, error } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .single();

    if (error || !data) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    res.json({ book: data });
  });

  // Create book + project + initial activity atomically via Postgres RPC
  app.post('/api/books', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = bookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Please check book fields and try again.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error } = await client.rpc('create_book_with_project', {
      p_book: parsed.data,
    });

    if (error || !book) {
      res.status(500).json({
        error: 'book_create_failed',
        message: 'Could not create book atomically.',
      });
      return;
    }

    res.status(201).json({ book });
  });

  // Update book (strictly strips immutable fields via Zod .strict())
  app.patch('/api/books/:id', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const bodyParsed = bookUpdateSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Invalid update payload.',
        issues: bodyParsed.error.flatten().fieldErrors,
      });
      return;
    }

    if (Object.keys(bodyParsed.data).length === 0) {
      res.status(400).json({ error: 'empty_update', message: 'No valid fields provided for update.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error } = await client
      .from('books')
      .update(bodyParsed.data)
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .select('*')
      .single();

    if (error || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    // Keep container project summary in sync
    if (bodyParsed.data.title || bodyParsed.data.description !== undefined || bodyParsed.data.status) {
      await client
        .from('projects')
        .update({
          ...(bodyParsed.data.title ? { name: bodyParsed.data.title } : {}),
          ...(bodyParsed.data.description !== undefined ? { description: bodyParsed.data.description } : {}),
          ...(bodyParsed.data.status ? { status: bodyParsed.data.status } : {}),
        })
        .eq('id', book.project_id)
        .eq('user_id', req.user!.id);
    }

    res.json({ book });
  });

  // Archive book atomically while preserving previous_status
  app.post('/api/books/:id/archive', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error } = await client.rpc('archive_book', {
      p_book_id: idParsed.data,
    });

    if (error || !book) {
      res.status(404).json({ error: 'archive_failed', message: 'Book not found or could not be archived.' });
      return;
    }

    res.json({ book });
  });

  // Restore book from archive back to its preserved previous_status
  app.post('/api/books/:id/restore', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error } = await client.rpc('restore_book_from_archive', {
      p_book_id: idParsed.data,
    });

    if (error || !book) {
      res.status(404).json({ error: 'restore_failed', message: 'Book not found or could not be restored.' });
      return;
    }

    res.json({ book });
  });

  // Delete book
  app.delete('/api/books/:id', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: deleted, error } = await client
      .from('books')
      .delete()
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .select('id, project_id')
      .single();

    if (error || !deleted) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    // Remove the owning single-book project container when empty
    if (deleted.project_id) {
      const { count } = await client
        .from('books')
        .select('id', { count: 'exact', head: true })
        .eq('project_id', deleted.project_id)
        .eq('user_id', req.user!.id);
      if (count === 0) {
        await client.from('projects').delete().eq('id', deleted.project_id).eq('user_id', req.user!.id);
      }
    }

    res.json({ ok: true });
  });

  // List project versions / snapshots
  app.get('/api/books/:id/versions', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data, error } = await client
      .from('project_versions')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false });

    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load version history.' });
      return;
    }

    res.json({ versions: data ?? [] });
  });

  // Create manual snapshot via atomic RPC
  app.post('/api/books/:id/versions', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const parsed = createVersionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Invalid snapshot details.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: version, error } = await client.rpc('create_book_version', {
      p_book_id: idParsed.data,
      p_version_label: parsed.data.version_label,
      p_summary: parsed.data.summary,
      p_version_kind: 'manual',
    });

    if (error || !version) {
      res.status(500).json({ error: 'version_create_failed', message: 'Could not create snapshot.' });
      return;
    }

    res.status(201).json({ version });
  });

  // Restore snapshot atomically (creates an auto-recovery snapshot first!)
  app.post(
    '/api/books/:id/versions/:versionId/restore',
    writeLimiter,
    requireSupabaseAuth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const versionParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !versionParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or version ID.' });
        return;
      }

      const client = createUserSupabaseClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data, error } = await client.rpc('restore_book_version', {
        p_book_id: idParsed.data,
        p_version_id: versionParsed.data,
      });

      if (error || !data) {
        res.status(404).json({ error: 'restore_failed', message: 'Snapshot not found or restore failed.' });
        return;
      }

      res.json(data);
    },
  );

  // List project activity history
  app.get('/api/books/:id/activities', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data, error } = await client
      .from('project_activities')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load project activity.' });
      return;
    }

    res.json({ activities: data ?? [] });
  });

  // Record project activity
  app.post('/api/books/:id/activities', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const parsed = createActivitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', message: 'Invalid activity entry.' });
      return;
    }

    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data, error } = await client
      .from('project_activities')
      .insert({
        book_id: idParsed.data,
        user_id: req.user!.id,
        action: parsed.data.action,
        summary: parsed.data.summary,
        metadata: parsed.data.metadata,
      })
      .select('*')
      .single();

    if (error || !data) {
      res.status(500).json({ error: 'activity_failed', message: 'Could not record activity.' });
      return;
    }

    res.status(201).json({ activity: data });
  });

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'API endpoint not found.' });
  });

  return app;
}
