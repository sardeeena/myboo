import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { buildPublicStatus, getServerConfig } from './config.ts';
import { requireSupabaseAuth, type AuthenticatedRequest } from './authMiddleware.ts';
import { createUserSupabaseClient } from './supabase.ts';
import {
  bookCreateSchema,
  bookPlanUpsertSchema,
  bookUpdateSchema,
  createActivitySchema,
  createVersionSchema,
  planApprovalActionSchema,
  researchCollectionCreateSchema,
  researchRecordCreateSchema,
  researchRecordUpdateSchema,
  uuidParamSchema,
} from './validation.ts';
import { getTextProviderDescriptor } from './providers.ts';

function isAllowedOrigin(origin: string | undefined, host: string | undefined, appUrl: string): boolean {
  if (!origin) return true;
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

/**
 * Pure helper evaluating whether structural changes require invalidating an approved book plan.
 */
export function hasSignificantPlanChanges(
  previous: { objectives?: unknown; sections?: unknown; pages?: unknown } | null,
  next: { objectives: unknown; sections: unknown; pages: unknown },
): boolean {
  if (!previous) return false;
  return (
    JSON.stringify(previous.objectives ?? []) !== JSON.stringify(next.objectives) ||
    JSON.stringify(previous.sections ?? []) !== JSON.stringify(next.sections) ||
    JSON.stringify(previous.pages ?? []) !== JSON.stringify(next.pages)
  );
}

/**
 * Pure helper checking whether a book plan satisfies the server-side AI Writer approval gate.
 */
export function evaluatePlanApprovalGate(
  plan: {
    approval_status?: string;
    revision_number?: number;
    approved_revision?: number | null;
    pages?: unknown[];
  } | null,
): { allowed: boolean; reason: string; approvalStatus: string } {
  if (!plan) {
    return {
      allowed: false,
      reason: 'No book plan exists yet. Create and approve a plan in Book Planner before AI writing.',
      approvalStatus: 'missing',
    };
  }
  if (!Array.isArray(plan.pages) || plan.pages.length === 0) {
    return {
      allowed: false,
      reason: 'Book plan has no outlined pages yet.',
      approvalStatus: plan.approval_status ?? 'draft',
    };
  }
  if (plan.approval_status !== 'approved') {
    return {
      allowed: false,
      reason: `Book plan status is "${plan.approval_status}". Explicit approval is required before AI Writer can generate content.`,
      approvalStatus: plan.approval_status ?? 'draft',
    };
  }
  if (
    typeof plan.approved_revision !== 'number' ||
    typeof plan.revision_number !== 'number' ||
    plan.approved_revision !== plan.revision_number
  ) {
    return {
      allowed: false,
      reason: 'The plan was modified after approval. Review and re-approve the latest revision before AI writing.',
      approvalStatus: 'changes_requiring_reapproval',
    };
  }
  return {
    allowed: true,
    reason: `Approved at revision ${plan.approved_revision}.`,
    approvalStatus: 'approved',
  };
}

export function createApiApp(): express.Express {
  const cfg = getServerConfig();
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    if (origin && isAllowedOrigin(origin, host, cfg.appUrl)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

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

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'myboo-book-studio' });
  });

  app.get('/api/config/status', (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });

  // ===========================================================================
  // BOOKS CRUD (all cloud writes routed through Express for Zod + rate limits)
  // ===========================================================================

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

    // Atomic RPC updates both books and parent projects in one transaction
    const { data: book, error } = await client.rpc('update_book_with_project', {
      p_book_id: idParsed.data,
      p_patch: bodyParsed.data,
    });

    if (error || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    res.json({ book });
  });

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

  // ===========================================================================
  // VERSION SNAPSHOTS (v2 atomic snapshots + recovery + project sync)
  // ===========================================================================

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

  // ===========================================================================
  // PROJECT ACTIVITIES
  // ===========================================================================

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

  // ===========================================================================
  // PHASE 3: RESEARCH LAB
  // ===========================================================================

  app.get('/api/books/:id/research/collections', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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
      .from('research_collections')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load collections.' });
      return;
    }
    res.json({ collections: data ?? [] });
  });

  app.post('/api/books/:id/research/collections', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const parsed = researchCollectionCreateSchema.safeParse({ ...req.body, book_id: idParsed.data });
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('research_collections')
      .insert({ ...parsed.data, user_id: req.user!.id })
      .select('*')
      .single();
    if (error || !data) {
      res.status(500).json({ error: 'create_failed', message: 'Could not create collection.' });
      return;
    }
    res.status(201).json({ collection: data });
  });

  app.get('/api/books/:id/research', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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
      .from('research_records')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('updated_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load research records.' });
      return;
    }
    res.json({ records: data ?? [] });
  });

  app.post('/api/books/:id/research', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const parsed = researchRecordCreateSchema.safeParse({ ...req.body, book_id: idParsed.data });
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('research_records')
      .insert({ ...parsed.data, user_id: req.user!.id })
      .select('*')
      .single();
    if (error || !data) {
      res.status(500).json({ error: 'create_failed', message: 'Could not create research record.' });
      return;
    }
    res.status(201).json({ record: data });
  });

  app.patch(
    '/api/books/:id/research/:recordId',
    writeLimiter,
    requireSupabaseAuth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid identifier.' });
        return;
      }
      const parsed = researchRecordUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client
        .from('research_records')
        .update(parsed.data)
        .eq('id', recordParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('*')
        .single();
      if (error || !data) {
        res.status(404).json({ error: 'not_found', message: 'Research record not found.' });
        return;
      }
      res.json({ record: data });
    },
  );

  app.delete(
    '/api/books/:id/research/:recordId',
    writeLimiter,
    requireSupabaseAuth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid identifier.' });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { error } = await client
        .from('research_records')
        .delete()
        .eq('id', recordParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
      if (error) {
        res.status(500).json({ error: 'delete_failed', message: 'Could not delete research record.' });
        return;
      }
      res.json({ ok: true });
    },
  );

  // User-triggered AI research assistance check (honestly reports provider status — never fabricates facts)
  app.post('/api/books/:id/research/assist', writeLimiter, requireSupabaseAuth, (_req, res) => {
    const provider = getTextProviderDescriptor();
    if (!provider.configured) {
      res.status(503).json({
        error: 'provider_not_configured',
        message:
          'No AI text provider key is configured on the server (GEMINI_API_KEY). Manual research features work without any paid API.',
      });
      return;
    }
    res.status(501).json({
      error: 'phase_4_pending',
      message:
        'Live AI research drafting is wired to the configurable provider adapter and activates in Phase 4 with explicit cost tracking.',
    });
  });

  // ===========================================================================
  // PHASE 3: BOOK PLANNER & SERVER-ENFORCED APPROVAL GATE
  // ===========================================================================

  app.get('/api/books/:id/plan', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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
    const { data: plan } = await client
      .from('book_plans')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const { data: approvals } = await client
      .from('book_plan_approvals')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false })
      .limit(50);

    res.json({ plan: plan ?? null, approvals: approvals ?? [] });
  });

  app.put('/api/books/:id/plan', writeLimiter, requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const parsed = bookPlanUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Invalid book plan structure.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: existing } = await client
      .from('book_plans')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const significantChange = hasSignificantPlanChanges(existing, parsed.data);
    const shouldInvalidate =
      existing && existing.approval_status === 'approved' && significantChange;

    const nextRevision = existing ? existing.revision_number + 1 : 1;
    const nextApprovalStatus = shouldInvalidate
      ? 'changes_requiring_reapproval'
      : (existing?.approval_status ?? 'draft');

    const { data: saved, error } = await client
      .from('book_plans')
      .upsert(
        {
          book_id: idParsed.data,
          user_id: req.user!.id,
          concept: parsed.data.concept,
          objectives: parsed.data.objectives,
          sections: parsed.data.sections,
          pages: parsed.data.pages,
          notes: parsed.data.notes,
          revision_number: nextRevision,
          approval_status: nextApprovalStatus,
          ...(shouldInvalidate
            ? { approved_revision: existing.approved_revision, approved_at: existing.approved_at }
            : {}),
        },
        { onConflict: 'book_id' },
      )
      .select('*')
      .single();

    if (error || !saved) {
      res.status(500).json({ error: 'plan_save_failed', message: 'Could not save book plan.' });
      return;
    }

    if (shouldInvalidate) {
      await client.from('book_plan_approvals').insert({
        plan_id: saved.id,
        book_id: idParsed.data,
        user_id: req.user!.id,
        revision_number: nextRevision,
        action: 'invalidated_by_edit',
        note: 'Structural changes modified an approved plan; re-approval is required before AI writing.',
      });
    }

    res.json({ plan: saved, invalidatedApproval: Boolean(shouldInvalidate) });
  });

  app.post(
    '/api/books/:id/plan/approval',
    writeLimiter,
    requireSupabaseAuth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
        return;
      }
      const parsed = planApprovalActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: plan, error } = await client.rpc('transition_book_plan_approval', {
        p_book_id: idParsed.data,
        p_action: parsed.data.action,
        p_note: parsed.data.note,
      });
      if (error || !plan) {
        res.status(400).json({
          error: 'approval_failed',
          message: error?.message || 'Unable to update plan approval state.',
        });
        return;
      }
      res.json({ plan });
    },
  );

  // Server-side approval gate check required before Phase 4 AI Writer generation
  app.get('/api/books/:id/plan/approval-check', requireSupabaseAuth, async (req: AuthenticatedRequest, res) => {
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
    const { data: plan } = await client
      .from('book_plans')
      .select('approval_status, revision_number, approved_revision, pages')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const gate = evaluatePlanApprovalGate(plan);
    res.status(gate.allowed ? 200 : 403).json(gate);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'API endpoint not found.' });
  });

  return app;
}
