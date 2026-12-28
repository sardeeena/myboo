import express from 'express';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { buildPublicStatus, getServerConfig } from './server/config.ts';
import { requireSupabaseAuth, type AuthenticatedRequest } from './server/authMiddleware.ts';
import { createUserSupabaseClient } from './server/supabase.ts';
import { bookCreateSchema, bookUpdateSchema, uuidParamSchema } from './server/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const cfg = getServerConfig();
  const app = express();

  // Behind Cloud Run / AI Studio reverse proxy
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Safe baseline headers compatible with iframe preview
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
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

  app.use('/api', apiLimiter);

  // Health endpoint for Cloud Run & monitoring
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'myboo-book-studio' });
  });

  // Safe configuration status endpoint (exposes zero secrets)
  app.get('/api/config/status', (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });

  // Protected server-side Book API (verifies Supabase JWT + enforces RLS)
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

  app.post('/api/books', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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

    // Ensure a container project exists for the book
    const { data: project, error: projectErr } = await client
      .from('projects')
      .insert({
        user_id: req.user!.id,
        name: parsed.data.title,
        description: parsed.data.description,
        status: parsed.data.status,
        is_archived: parsed.data.is_archived,
      })
      .select('id')
      .single();

    if (projectErr || !project) {
      res.status(500).json({ error: 'project_create_failed', message: 'Could not create project container.' });
      return;
    }

    const { data: book, error: bookErr } = await client
      .from('books')
      .insert({
        ...parsed.data,
        project_id: project.id,
        user_id: req.user!.id,
      })
      .select('*')
      .single();

    if (bookErr || !book) {
      res.status(500).json({ error: 'book_create_failed', message: 'Could not create book.' });
      return;
    }

    res.status(201).json({ book });
  });

  app.patch('/api/books/:id', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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

    res.json({ book });
  });

  app.delete('/api/books/:id', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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

    const { error } = await client
      .from('books')
      .delete()
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id);

    if (error) {
      res.status(500).json({ error: 'delete_failed', message: 'Could not delete book.' });
      return;
    }

    res.json({ ok: true });
  });

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'API endpoint not found.' });
  });

  // Vite middleware in development, static compiled assets in production
  const isProd = cfg.nodeEnv === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Centralized error handler (never leaks internal stack traces)
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'invalid_json', message: 'Malformed JSON body.' });
        return;
      }
      console.error('[server] unhandled error:', err.message);
      res.status(err.status && err.status >= 400 ? err.status : 500).json({
        error: 'internal_error',
        message: 'An unexpected server error occurred.',
      });
    },
  );

  app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`[myboo-server] listening on http://localhost:${cfg.port} (mode=${buildPublicStatus(cfg).mode})`);
  });
}

startServer().catch((err) => {
  console.error('[myboo-server] failed to start:', err);
  process.exit(1);
});
