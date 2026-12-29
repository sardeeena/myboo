import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { buildPublicStatus, getServerConfig } from './config.ts';
import { requireSupabaseAuth, type AuthenticatedRequest } from './authMiddleware.ts';
import { createUserSupabaseClient } from './supabase.ts';
import {
  bookContinuitySchema,
  bookCreateSchema,
  bookPlanUpsertSchema,
  bookUpdateSchema,
  characterVisualRefInputSchema,
  createActivitySchema,
  createVersionSchema,
  illustrationCollectionSchema,
  illustrationGenerateRequestSchema,
  illustrationStatusActionSchema,
  illustrationStyleInputSchema,
  coverSaveSchema,
  coverVersionCreateSchema,
  customTemplateCreateSchema,
  illustrationUploadRequestSchema,
  pageBulkActionSchema,
  pageCreateSchema,
  pageReorderSchema,
  pageSaveLayoutSchema,
  pageVersionCreateSchema,
  planApprovalActionSchema,
  productionApprovalRequestSchema,
  productionConfigSchema,
  productionExportRequestSchema,
  qcFindingActionSchema,
  qcProfileConfigSchema,
  qcRunRequestSchema,
  qcSuggestRequestSchema,
  qcSuggestionReviewSchema,
  researchCollectionCreateSchema,
  researchRecordCreateSchema,
  researchRecordUpdateSchema,
  uuidParamSchema,
  writerDraftStatusActionSchema,
  writerGenerateRequestSchema,
  writerManualSaveSchema,
  writerSectionGenerateRequestSchema,
  writerValidateSchema,
} from './validation.ts';
import {
  createConfiguredImageProvider,
  createConfiguredPublishingAdvisor,
  createConfiguredQcAdvisor,
  createConfiguredTextProvider,
  getImageProviderDescriptor,
  getTextProviderDescriptor,
  ImageProviderError,
  WriterProviderError,
  type ImageProviderAdapter,
  type PublishingAdvisorAdapter,
  type QcAdvisorAdapter,
  type TextProviderAdapter,
} from './providers.ts';
import {
  evaluatePlanApprovalGate,
  evaluateUsageLimits,
  hasSignificantPlanChanges,
  runPageGeneration,
  verifyPageBelongsToApprovedPlan,
  type BookPlanForGate,
  type PlanPageSnapshot,
} from './writerService.ts';
import {
  buildSafeStorageObjectPath,
  computeSha256Hex,
  evaluateImageUsageLimits,
  runIllustrationGeneration,
} from './illustrationService.ts';
import {
  convertIllustrationToPageElement,
  inspectImageBytes,
  type AllowedImageMimeType,
} from '../shared/illustrationSchemas.ts';
import { validateIllustrationAsset } from '../shared/illustrationQc.ts';
import {
  computeReadingMetrics,
  convertWriterContentToPageElements,
  flattenWriterContentToText,
  writerPageContentSchema,
  type BookContinuity,
  type WriterPageContent,
} from '../shared/writerSchemas.ts';
import { validateChildrenContent } from '../shared/contentSafety.ts';
import { getGutterMarginIn, type KdpSpecInput } from '../shared/kdpSpecs.ts';
import {
  getPageGeometryPt,
  validatePageLayout,
  type DesignerElement,
} from '../shared/pageDesignerSchemas.ts';
import {
  computeCoverWrapGeometry,
  coverBackgroundSchema,
  coverElementSchema,
  createDefaultCoverElements,
  validateCoverDesign,
  type CoverBackgroundSpec,
  type CoverElement,
} from '../shared/coverSchemas.ts';
import {
  BUILT_IN_QC_PROFILES,
  resolveQcProfile,
  type QcFindingStateRecord,
  type QcProfileConfig,
} from '../shared/qcSchemas.ts';
import {
  evaluateBookQuality,
  type QcCharacterInput,
  type QcCoverInput,
  type QcIllustrationInput,
  type QcPageInput,
  type QcPlanInput,
  type QcResearchInput,
  type QcVisualRefInput,
  type QcWriterDraftInput,
} from '../shared/qcEngine.ts';
import {
  generateCoverPdf,
  generateInteriorPdf,
  type BookForPdf,
  type PageForPdf,
  type PdfImageAssetInput,
} from './pdfEngine.ts';
import { findUnsupportedGlyphs, PdfUnsupportedTextError } from './pdfUnicode.ts';
import { preflightGeneratedPdf } from './pdfPreflight.ts';
import {
  isExportOutdated,
  loadBookProductionState,
} from './productionService.ts';
import {
  buildDefaultProductionConfigFromBook,
  productionConfigToKdpSpec,
  readingDirectionEnum,
} from '../shared/pdfProductionSchemas.ts';
import { KDP_RULESET_METADATA, evaluateKdpSpecs } from '../shared/kdpSpecs.ts';
import {
  AMAZON_MARKETPLACES,
  AiPublishingAssistSchema,
  AiSuggestionReviewSchema,
  ChecklistUpdateSchema,
  KDP_LISTING_RULESET,
  MarketplaceUpsertSchema,
  PUBLISHING_PROFILES,
  PublishingMetadataUpdateSchema,
  PublishingStatusTransitionSchema,
  analyzeDescriptionQuality,
  analyzeKeywords,
  evaluatePublishingReadiness,
  normalizeChecklist,
  validateIsbn,
  type CategoryDetail,
  type IsbnSource,
  type KeywordItem,
  type PublishingProfileId,
} from '../shared/publishingSchemas.ts';

export { evaluatePlanApprovalGate, hasSignificantPlanChanges };

const planPageIdParamSchema = z.string().trim().min(1).max(120);

function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  appUrl: string,
): boolean {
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

export interface ApiAppDeps {
  authMiddleware?: express.RequestHandler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createClient?: (accessToken: string) => any;
  textProviderFactory?: () => TextProviderAdapter;
  imageProviderFactory?: () => ImageProviderAdapter;
  qcAdvisorFactory?: () => QcAdvisorAdapter;
  publishingAdvisorFactory?: () => PublishingAdvisorAdapter;
  aiRateLimitMax?: number;
  imageRateLimitMax?: number;
  supabaseConfigured?: boolean;
}

function getStartOfUtcDayIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

export function createApiApp(deps: ApiAppDeps = {}): express.Express {
  const cfg = getServerConfig();
  const app = express();
  const auth = deps.authMiddleware ?? requireSupabaseAuth;
  const getClient = deps.createClient ?? createUserSupabaseClient;
  const getTextProvider = deps.textProviderFactory ?? createConfiguredTextProvider;
  const getImageProvider = deps.imageProviderFactory ?? createConfiguredImageProvider;
  const getQcAdvisor = deps.qcAdvisorFactory ?? createConfiguredQcAdvisor;
  const getPublishingAdvisor = deps.publishingAdvisorFactory ?? createConfiguredPublishingAdvisor;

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

  const defaultJsonParser = express.json({ limit: '2mb' });
  const uploadJsonParser = express.json({ limit: '22mb' });
  app.use((req, res, next) => {
    if (
      req.method === 'POST' &&
      (/^\/api\/books\/[^/]+\/illustrations\/upload$/.test(req.path) ||
        req.path === '/api/exports/local-pdf')
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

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

  const aiGenerationLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: deps.aiRateLimitMax ?? 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'ai_rate_limited',
      message: 'AI generation rate limit reached. Please wait a moment before generating again.',
    },
  });

  const imageGenerationLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: deps.imageRateLimitMax ?? 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'image_rate_limited',
      message: 'AI image generation rate limit reached. Please wait a moment before generating again.',
    },
  });

  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'myboo-book-studio' });
  });

  app.get('/api/config/status', (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });

  // Helper to fetch daily usage counters for a user + book
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function fetchDailyUsage(client: any, userId: string, bookId: string) {
    const startOfDay = getStartOfUtcDayIso();
    const [{ data: userRows }, { data: bookRows }] = await Promise.all([
      client
        .from('ai_generations')
        .select('estimated_cost_usd, input_tokens, output_tokens, estimated_input_tokens, estimated_output_tokens, status, created_at')
        .eq('user_id', userId)
        .gte('created_at', startOfDay),
      client
        .from('ai_generations')
        .select('estimated_cost_usd, input_tokens, output_tokens, status, created_at')
        .eq('user_id', userId)
        .eq('book_id', bookId)
        .gte('created_at', startOfDay),
    ]);

    const uRows = Array.isArray(userRows) ? userRows : [];
    const bRows = Array.isArray(bookRows) ? bookRows : [];

    const userCostTodayUsd = uRows.reduce(
      (sum: number, r: { estimated_cost_usd?: number | null }) =>
        sum + (typeof r.estimated_cost_usd === 'number' ? r.estimated_cost_usd : 0),
      0,
    );

    return {
      userGenerationsToday: uRows.length,
      bookGenerationsToday: bRows.length,
      userCostTodayUsd: Math.round(userCostTodayUsd * 100000) / 100000,
    };
  }

  // ===========================================================================
  // BOOKS CRUD (all cloud writes routed through Express for Zod + rate limits)
  // ===========================================================================

  app.get('/api/books', auth, async (req: AuthenticatedRequest, res) => {
    const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.post('/api/books', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const parsed = bookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Please check book fields and try again.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.patch('/api/books/:id', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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

    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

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

  app.post('/api/books/:id/archive', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/restore', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.delete('/api/books/:id', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id/versions', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/versions', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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

    const client = getClient(req.accessToken!);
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
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const versionParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !versionParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or version ID.' });
        return;
      }

      const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id/activities', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }

    const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/activities', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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

    const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id/research/collections', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/research/collections', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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
    const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id/research', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/research', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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
    const client = getClient(req.accessToken!);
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
    auth,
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
      const client = getClient(req.accessToken!);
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
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid identifier.' });
        return;
      }
      const client = getClient(req.accessToken!);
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

  app.post('/api/books/:id/research/assist', writeLimiter, auth, (_req, res) => {
    const provider = getTextProviderDescriptor();
    if (!provider.configured) {
      res.status(503).json({
        error: 'provider_not_configured',
        message:
          'No AI text provider key is configured on the server (GEMINI_API_KEY). Manual research works without any paid API.',
      });
      return;
    }
    res.status(400).json({
      error: 'use_writer_module',
      message:
        'AI drafting is intentionally gated behind an approved Book Planner outline. Approve your plan in Book Planner and open AI Writer to generate content.',
    });
  });

  // ===========================================================================
  // PHASE 3: BOOK PLANNER & SERVER-ENFORCED APPROVAL GATE
  // ===========================================================================

  app.get('/api/books/:id/plan', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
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

  app.put('/api/books/:id/plan', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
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
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    // Explicitly verify book ownership before modifying plans
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data: existing } = await client
      .from('book_plans')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const significantChange = hasSignificantPlanChanges(existing, parsed.data);
    const shouldInvalidate = Boolean(
      existing && existing.approval_status === 'approved' && significantChange,
    );

    // Fix: only bump revision_number on initial creation or structural changes so non-structural
    // note/concept edits never desynchronize approved_revision from revision_number.
    const nextRevision = !existing
      ? 1
      : significantChange
        ? existing.revision_number + 1
        : existing.revision_number;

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

    res.json({ plan: saved, invalidatedApproval: shouldInvalidate });
  });

  app.post(
    '/api/books/:id/plan/approval',
    writeLimiter,
    auth,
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
      const client = getClient(req.accessToken!);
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

  app.get('/api/books/:id/plan/approval-check', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data: plan } = await client
      .from('book_plans')
      .select('approval_status, revision_number, approved_revision, pages')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const gate = evaluatePlanApprovalGate(plan);
    res.status(gate.allowed ? 200 : 403).json({ bookId: idParsed.data, ...gate });
  });

  // ===========================================================================
  // PHASE 4: AI WRITER (SERVER-ENFORCED APPROVAL GATE, SAFETY & CONTINUITY)
  // ===========================================================================

  app.get('/api/books/:id/writer/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const [{ data: plan }, { data: drafts }, { data: continuity }, usage] = await Promise.all([
      client
        .from('book_plans')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      client
        .from('writer_drafts')
        .select('id, plan_page_id, section_id, version_number, status, is_current_accepted, provenance, word_count, char_count, validation_report, created_at')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false }),
      client
        .from('book_continuity')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      fetchDailyUsage(client, req.user!.id, idParsed.data),
    ]);

    const gate = evaluatePlanApprovalGate(plan);
    const provider = getTextProviderDescriptor();
    const limitStatus = evaluateUsageLimits(usage);

    res.json({
      book,
      gate,
      plan: plan ?? null,
      drafts: drafts ?? [],
      continuity: continuity ?? null,
      provider,
      usage: { ...usage, ...limitStatus.limits },
    });
  });

  app.get('/api/books/:id/writer/continuity', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data } = await client
      .from('book_continuity')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    res.json({ continuity: data ?? null });
  });

  app.put('/api/books/:id/writer/continuity', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const parsed = bookContinuitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Invalid continuity bible payload.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data, error } = await client
      .from('book_continuity')
      .upsert(
        {
          book_id: idParsed.data,
          user_id: req.user!.id,
          ...parsed.data,
        },
        { onConflict: 'book_id' },
      )
      .select('*')
      .single();

    if (error || !data) {
      res.status(500).json({ error: 'continuity_save_failed', message: 'Could not save continuity data.' });
      return;
    }
    res.json({ continuity: data });
  });

  app.get('/api/books/:id/writer/pages/:planPageId/drafts', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
    if (!idParsed.success || !pageIdParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book or page ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data, error } = await client
      .from('writer_drafts')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('plan_page_id', pageIdParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false });

    if (error) {
      res.status(500).json({ error: 'query_failed', message: 'Could not load draft history.' });
      return;
    }
    res.json({ drafts: data ?? [] });
  });

  // Manual save / human edit — always creates a NEW immutable version (no destructive overwrite)
  app.post(
    '/api/books/:id/writer/pages/:planPageId/drafts',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
      if (!idParsed.success || !pageIdParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or page ID.' });
        return;
      }
      const parsed = writerManualSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Invalid draft content.',
          issues: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      const { data: plan } = await client
        .from('book_plans')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const planPages: PlanPageSnapshot[] = Array.isArray(plan?.pages) ? plan.pages : [];
      const planPage = planPages.find((p) => p.id === pageIdParsed.data);
      if (!planPage) {
        res.status(404).json({
          error: 'plan_page_not_found',
          message: 'This page does not belong to the book’s plan.',
        });
        return;
      }

      const { data: existingDrafts } = await client
        .from('writer_drafts')
        .select('id, version_number, provenance')
        .eq('book_id', idParsed.data)
        .eq('plan_page_id', pageIdParsed.data)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false })
        .limit(1);

      const latest = Array.isArray(existingDrafts) && existingDrafts.length > 0 ? existingDrafts[0] : null;
      const nextVersion = latest ? latest.version_number + 1 : 1;

      const resolvedProvenance =
        parsed.data.provenance ??
        (latest && (latest.provenance === 'ai_generated' || latest.provenance === 'ai_assisted')
          ? 'human_edited'
          : 'human_created');

      const metrics = computeReadingMetrics(parsed.data.structured_content);
      const validationReport = validateChildrenContent(parsed.data.structured_content, {
        targetAgeGroup: book.target_age_group,
        targetDensity: planPage.density,
        requiresAnswerKey: planPage.requires_answer_key,
        learningObjectiveTitle: planPage.learning_objective_id ?? undefined,
        pagePurpose: planPage.purpose,
        activityType: planPage.activity_type,
        bookFormat: book.book_format,
        interiorType: book.interior_type,
        isAiGenerated: false,
      });

      const { data: created, error } = await client
        .from('writer_drafts')
        .insert({
          book_id: idParsed.data,
          user_id: req.user!.id,
          plan_page_id: pageIdParsed.data,
          section_id: parsed.data.section_id ?? planPage.section_id ?? null,
          version_number: nextVersion,
          parent_draft_id: parsed.data.parent_draft_id ?? latest?.id ?? null,
          plan_revision: plan?.revision_number ?? null,
          action_type: 'manual',
          status: 'draft',
          is_current_accepted: false,
          provenance: resolvedProvenance,
          tone: parsed.data.tone,
          instructions_used: parsed.data.instructions_used,
          structured_content: parsed.data.structured_content,
          plain_text_summary: flattenWriterContentToText(parsed.data.structured_content).slice(0, 500),
          word_count: metrics.wordCount,
          char_count: metrics.charCount,
          reading_metrics: metrics,
          validation_report: validationReport,
        })
        .select('*')
        .single();

      if (error || !created) {
        res.status(500).json({ error: 'draft_save_failed', message: 'Could not save draft.' });
        return;
      }

      res.status(201).json({ draft: created });
    },
  );

  // MANDATORY SERVER-ENFORCED AI GENERATION ENDPOINT
  app.post(
    '/api/books/:id/writer/pages/:planPageId/generate',
    aiGenerationLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
      if (!idParsed.success || !pageIdParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or page ID.' });
        return;
      }

      const parsed = writerGenerateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Invalid generation request parameters.',
          issues: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      // 1. Verify authenticated user owns the book
      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      // 2. Independently verify approved plan & page/section membership server-side
      const { data: plan } = await client
        .from('book_plans')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const access = verifyPageBelongsToApprovedPlan(
        plan as BookPlanForGate | null,
        pageIdParsed.data,
        parsed.data.section_id,
      );
      if (!access.ok) {
        res.status(access.statusCode).json({
          error: access.error,
          message: access.message,
          requiresBookPlannerApproval: access.error === 'plan_approval_required',
        });
        return;
      }

      // 3. Enforce per-user, per-book, and daily spending caps
      const usage = await fetchDailyUsage(client, req.user!.id, idParsed.data);
      const limitCheck = evaluateUsageLimits(usage);
      if (!limitCheck.allowed) {
        res.status(429).json({
          error: limitCheck.error,
          message: limitCheck.message,
          usage: { ...usage, ...limitCheck.limits },
        });
        return;
      }

      // 4. Verify AI provider is configured before doing work
      const adapter = getTextProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: 'provider_not_configured',
          message:
            'No server-side AI text provider key (GEMINI_API_KEY) is configured. You can still write and edit pages manually.',
        });
        return;
      }

      // 5. Load continuity bible, optional source draft, and sibling text for repetition checks
      const [{ data: continuityRow }, { data: existingDrafts }, { data: siblingDrafts }] =
        await Promise.all([
          client
            .from('book_continuity')
            .select('*')
            .eq('book_id', idParsed.data)
            .eq('user_id', req.user!.id)
            .maybeSingle(),
          client
            .from('writer_drafts')
            .select('*')
            .eq('book_id', idParsed.data)
            .eq('plan_page_id', pageIdParsed.data)
            .eq('user_id', req.user!.id)
            .order('version_number', { ascending: false })
            .limit(10),
          client
            .from('writer_drafts')
            .select('plan_page_id, plain_text_summary')
            .eq('book_id', idParsed.data)
            .eq('user_id', req.user!.id)
            .eq('is_current_accepted', true)
            .neq('plan_page_id', pageIdParsed.data)
            .limit(40),
        ]);

      const pageDrafts = Array.isArray(existingDrafts) ? existingDrafts : [];
      const latestDraft = pageDrafts[0] ?? null;
      const sourceDraft = parsed.data.source_draft_id
        ? pageDrafts.find((d: { id: string }) => d.id === parsed.data.source_draft_id) ?? null
        : latestDraft;

      let existingContent: WriterPageContent | null = null;
      if (sourceDraft && parsed.data.action !== 'generate' && parsed.data.action !== 'regenerate') {
        const parsedExisting = writerPageContentSchema.safeParse(sourceDraft.structured_content);
        if (parsedExisting.success) existingContent = parsedExisting.data;
      }

      const planPages: PlanPageSnapshot[] = Array.isArray(plan?.pages) ? plan.pages : [];
      const pageIndex = planPages.findIndex((p) => p.id === access.page.id);
      const otherPageActivities = pageIndex > 0
        ? planPages.slice(Math.max(0, pageIndex - 2), pageIndex).map((p) => p.activity_type)
        : [];
      const otherPagesText = (Array.isArray(siblingDrafts) ? siblingDrafts : [])
        .map((s: { plain_text_summary?: string }) => s.plain_text_summary ?? '')
        .filter(Boolean);

      // 6. Execute generation + safety check + immutable ledger logging
      try {
        const result = await runPageGeneration({
          adapter,
          book,
          planConcept: plan?.concept ?? undefined,
          page: access.page,
          section: access.section,
          objectives: access.objectives,
          continuity: (continuityRow as BookContinuity | null) ?? null,
          action: parsed.data.action,
          tone: parsed.data.tone,
          customInstructions: parsed.data.custom_instructions,
          vocabularyLimit: parsed.data.vocabulary_limit,
          targetWordCount: parsed.data.target_word_count,
          existingContent,
          otherPagesText,
          otherPageActivities,
        });

        const { data: genRow } = await client
          .from('ai_generations')
          .insert({
            user_id: req.user!.id,
            book_id: idParsed.data,
            task_type: 'page_writing',
            action_type: parsed.data.action,
            plan_page_id: access.page.id,
            section_id: access.page.section_id || null,
            plan_revision: plan?.revision_number ?? null,
            provider: result.generation.provider,
            model_name: result.generation.model,
            prompt_summary: `Page ${access.page.page_number} (${parsed.data.action}, tone: ${parsed.data.tone})`,
            input_tokens: result.generation.inputTokens,
            output_tokens: result.generation.outputTokens,
            estimated_input_tokens: result.generation.estimatedInputTokens,
            estimated_output_tokens: result.generation.estimatedOutputTokens,
            estimated_cost_usd: result.estimatedCostUsd,
            duration_ms: result.generation.durationMs,
            safety_status: result.validationReport.status,
            status: 'completed',
            output_metadata: {
              word_count: result.readingMetrics.wordCount,
              error_count: result.validationReport.errorCount,
              warning_count: result.validationReport.warningCount,
            },
          })
          .select('*')
          .single();

        const nextVersion = latestDraft ? latestDraft.version_number + 1 : 1;
        const { data: savedDraft, error: draftErr } = await client
          .from('writer_drafts')
          .insert({
            book_id: idParsed.data,
            user_id: req.user!.id,
            plan_page_id: access.page.id,
            section_id: access.page.section_id || null,
            version_number: nextVersion,
            parent_draft_id: sourceDraft?.id ?? null,
            generation_id: genRow?.id ?? null,
            plan_revision: plan?.revision_number ?? null,
            action_type: parsed.data.action,
            status: 'draft',
            is_current_accepted: false,
            provenance: parsed.data.action === 'generate' || parsed.data.action === 'regenerate' || parsed.data.action === 'alternative'
              ? 'ai_generated'
              : 'ai_assisted',
            tone: parsed.data.tone,
            instructions_used: parsed.data.custom_instructions,
            structured_content: result.generation.content,
            plain_text_summary: result.plainTextSummary,
            word_count: result.readingMetrics.wordCount,
            char_count: result.readingMetrics.charCount,
            reading_metrics: result.readingMetrics,
            validation_report: result.validationReport,
          })
          .select('*')
          .single();

        if (draftErr || !savedDraft) {
          res.status(500).json({ error: 'draft_save_failed', message: 'Generated draft could not be saved.' });
          return;
        }

        res.status(201).json({
          draft: savedDraft,
          generation: genRow ?? null,
          validationReport: result.validationReport,
        });
      } catch (err) {
        const providerErr =
          err instanceof WriterProviderError
            ? err
            : new WriterProviderError(
                'provider_unavailable',
                'The AI text provider encountered an unexpected error.',
                502,
              );

        // Log failed generation attempt immutably without exposing secrets
        await client.from('ai_generations').insert({
          user_id: req.user!.id,
          book_id: idParsed.data,
          task_type: 'page_writing',
          action_type: parsed.data.action,
          plan_page_id: access.page.id,
          section_id: access.page.section_id || null,
          plan_revision: plan?.revision_number ?? null,
          provider: adapter.name,
          model_name: adapter.model,
          prompt_summary: `Failed: Page ${access.page.page_number} (${parsed.data.action})`,
          safety_status: 'pending',
          status: 'failed',
          error_code: providerErr.code,
          error_message: providerErr.message,
        });

        res.status(providerErr.statusCode).json({
          error: providerErr.code,
          message: providerErr.message,
        });
      }
    },
  );

  // Controlled section-level sequential drafting (never bypasses approval gate or usage limits)
  app.post(
    '/api/books/:id/writer/sections/:sectionId/generate',
    aiGenerationLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sectionParsed = planPageIdParamSchema.safeParse(req.params.sectionId);
      if (!idParsed.success || !sectionParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or section ID.' });
        return;
      }
      const parsed = writerSectionGenerateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      const { data: plan } = await client
        .from('book_plans')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const gate = evaluatePlanApprovalGate(plan);
      if (!gate.allowed || !plan) {
        res.status(403).json({
          error: 'plan_approval_required',
          message: gate.reason,
          requiresBookPlannerApproval: true,
        });
        return;
      }

      const sections = Array.isArray(plan.sections) ? plan.sections : [];
      const section = sections.find((s: { id: string }) => s.id === sectionParsed.data);
      if (!section) {
        res.status(404).json({
          error: 'section_not_found',
          message: 'Section does not belong to this book’s approved plan.',
        });
        return;
      }

      const adapter = getTextProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: 'provider_not_configured',
          message: 'No server-side AI text provider key (GEMINI_API_KEY) is configured.',
        });
        return;
      }

      const pagesInSection: PlanPageSnapshot[] = (Array.isArray(plan.pages) ? plan.pages : []).filter(
        (p: PlanPageSnapshot) => p.section_id === section.id,
      );

      const { data: acceptedRows } = await client
        .from('writer_drafts')
        .select('plan_page_id')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .eq('is_current_accepted', true);

      const acceptedSet = new Set(
        (Array.isArray(acceptedRows) ? acceptedRows : []).map((r: { plan_page_id: string }) => r.plan_page_id),
      );

      const queue = pagesInSection
        .filter((p) => (parsed.data.skip_accepted ? !acceptedSet.has(p.id) : true))
        .slice(0, parsed.data.max_pages);

      const { data: continuityRow } = await client
        .from('book_continuity')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const results: { planPageId: string; ok: boolean; draftId?: string; error?: string }[] = [];
      for (const page of queue) {
        const usage = await fetchDailyUsage(client, req.user!.id, idParsed.data);
        const limitCheck = evaluateUsageLimits(usage);
        if (!limitCheck.allowed) {
          results.push({ planPageId: page.id, ok: false, error: limitCheck.message });
          break;
        }
        try {
          const out = await runPageGeneration({
            adapter,
            book,
            planConcept: plan.concept ?? undefined,
            page,
            section,
            objectives: Array.isArray(plan.objectives) ? plan.objectives : [],
            continuity: (continuityRow as BookContinuity | null) ?? null,
            action: 'generate',
            tone: parsed.data.tone,
            customInstructions: parsed.data.custom_instructions,
          });
          const { data: existingMax } = await client
            .from('writer_drafts')
            .select('version_number')
            .eq('book_id', idParsed.data)
            .eq('plan_page_id', page.id)
            .eq('user_id', req.user!.id)
            .order('version_number', { ascending: false })
            .limit(1);
          const nextVer =
            Array.isArray(existingMax) && existingMax[0]?.version_number
              ? existingMax[0].version_number + 1
              : 1;

          const { data: genRow } = await client
            .from('ai_generations')
            .insert({
              user_id: req.user!.id,
              book_id: idParsed.data,
              task_type: 'section_batch_writing',
              action_type: 'generate',
              plan_page_id: page.id,
              section_id: section.id,
              plan_revision: plan.revision_number,
              provider: out.generation.provider,
              model_name: out.generation.model,
              prompt_summary: `Section "${section.title}" · Page ${page.page_number}`,
              input_tokens: out.generation.inputTokens,
              output_tokens: out.generation.outputTokens,
              estimated_input_tokens: out.generation.estimatedInputTokens,
              estimated_output_tokens: out.generation.estimatedOutputTokens,
              estimated_cost_usd: out.estimatedCostUsd,
              duration_ms: out.generation.durationMs,
              safety_status: out.validationReport.status,
              status: 'completed',
            })
            .select('id')
            .single();

          const { data: savedDraft } = await client
            .from('writer_drafts')
            .insert({
              book_id: idParsed.data,
              user_id: req.user!.id,
              plan_page_id: page.id,
              section_id: section.id,
              version_number: nextVer,
              generation_id: genRow?.id ?? null,
              plan_revision: plan.revision_number,
              action_type: 'generate',
              status: 'draft',
              is_current_accepted: false,
              provenance: 'ai_generated',
              tone: parsed.data.tone,
              instructions_used: parsed.data.custom_instructions,
              structured_content: out.generation.content,
              plain_text_summary: out.plainTextSummary,
              word_count: out.readingMetrics.wordCount,
              char_count: out.readingMetrics.charCount,
              reading_metrics: out.readingMetrics,
              validation_report: out.validationReport,
            })
            .select('id')
            .single();

          results.push({ planPageId: page.id, ok: true, draftId: savedDraft?.id });
        } catch (err) {
          const message =
            err instanceof WriterProviderError
              ? err.message
              : 'Generation failed for this page.';
          results.push({ planPageId: page.id, ok: false, error: message });
        }
      }

      res.json({ processed: results.length, results });
    },
  );

  // Accept, Reject, or mark In Review — Accept atomically syncs to Page Designer (book_pages + page_elements)
  app.post(
    '/api/books/:id/writer/drafts/:draftId/status',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const draftParsed = uuidParamSchema.safeParse(req.params.draftId);
      if (!idParsed.success || !draftParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or draft ID.' });
        return;
      }
      const parsed = writerDraftStatusActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      const { data: draft } = await client
        .from('writer_drafts')
        .select('*')
        .eq('id', draftParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!draft) {
        res.status(404).json({ error: 'not_found', message: 'Draft not found or access denied.' });
        return;
      }

      if (parsed.data.action !== 'accept') {
        const nextStatus = parsed.data.action === 'reject' ? 'rejected' : 'in_review';
        const { data: updated, error } = await client
          .from('writer_drafts')
          .update({ status: nextStatus, is_current_accepted: false })
          .eq('id', draft.id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .select('*')
          .single();
        if (error || !updated) {
          res.status(500).json({ error: 'update_failed', message: 'Could not update draft status.' });
          return;
        }
        res.json({ draft: updated });
        return;
      }

      // Hard safety errors always block acceptance until resolved manually
      if ((draft.validation_report?.errorCount ?? 0) > 0) {
        res.status(422).json({
          error: 'safety_validation_failed',
          message:
            'This draft contains unresolved hard safety or quality errors. Edit manually to fix them before accepting.',
          validationReport: draft.validation_report,
        });
        return;
      }

      const { data: plan } = await client
        .from('book_plans')
        .select('sections, pages, objectives')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const planPage = (Array.isArray(plan?.pages) ? plan.pages : []).find(
        (p: PlanPageSnapshot) => p.id === draft.plan_page_id,
      );
      const section = (Array.isArray(plan?.sections) ? plan.sections : []).find(
        (s: { id: string; title: string }) => s.id === (planPage?.section_id ?? draft.section_id),
      );
      const linkedObj = planPage?.learning_objective_id
        ? (Array.isArray(plan?.objectives) ? plan.objectives : []).find(
            (o: { id: string; title: string }) => o.id === planPage.learning_objective_id,
          )
        : undefined;

      const contentParsed = writerPageContentSchema.safeParse(draft.structured_content);
      if (!contentParsed.success) {
        res.status(422).json({
          error: 'invalid_content',
          message: 'Draft structured content is malformed and cannot be synced to Page Designer.',
        });
        return;
      }

      const marginIn = getGutterMarginIn(book.target_page_count);
      const elements = convertWriterContentToPageElements(
        contentParsed.data,
        book.trim_size,
        Math.max(0.5, marginIn),
      );

      const { data: rpcResult, error: rpcError } = await client.rpc('accept_writer_draft_to_page', {
        p_book_id: idParsed.data,
        p_draft_id: draft.id,
        p_page_number: planPage?.page_number ?? 1,
        p_section_title: section?.title ?? '',
        p_page_title: contentParsed.data.heading || planPage?.title || 'Untitled Page',
        p_page_type: planPage?.activity_type ?? 'activity',
        p_difficulty_level: planPage?.difficulty ?? 'beginner',
        p_learning_objective: linkedObj?.title ?? '',
        p_elements: elements,
      });

      if (rpcError || !rpcResult) {
        res.status(500).json({
          error: 'accept_failed',
          message: 'Could not accept draft and sync to Page Designer.',
        });
        return;
      }

      res.json(rpcResult);
    },
  );

  // Non-destructive restore: creates a NEW draft version copied from an older version
  app.post(
    '/api/books/:id/writer/drafts/:draftId/restore',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const draftParsed = uuidParamSchema.safeParse(req.params.draftId);
      if (!idParsed.success || !draftParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book or draft ID.' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: target } = await client
        .from('writer_drafts')
        .select('*')
        .eq('id', draftParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!target) {
        res.status(404).json({ error: 'not_found', message: 'Draft version not found.' });
        return;
      }

      const { data: latestRows } = await client
        .from('writer_drafts')
        .select('version_number')
        .eq('book_id', idParsed.data)
        .eq('plan_page_id', target.plan_page_id)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false })
        .limit(1);

      const nextVer =
        Array.isArray(latestRows) && latestRows[0]?.version_number
          ? latestRows[0].version_number + 1
          : 1;

      const { data: restored, error } = await client
        .from('writer_drafts')
        .insert({
          book_id: idParsed.data,
          user_id: req.user!.id,
          plan_page_id: target.plan_page_id,
          section_id: target.section_id,
          version_number: nextVer,
          parent_draft_id: target.id,
          plan_revision: target.plan_revision,
          action_type: 'restore',
          status: 'draft',
          is_current_accepted: false,
          provenance: target.provenance,
          tone: target.tone,
          instructions_used: `Restored from v${target.version_number}`,
          structured_content: target.structured_content,
          plain_text_summary: target.plain_text_summary,
          word_count: target.word_count,
          char_count: target.char_count,
          reading_metrics: target.reading_metrics,
          validation_report: target.validation_report,
        })
        .select('*')
        .single();

      if (error || !restored) {
        res.status(500).json({ error: 'restore_failed', message: 'Could not restore draft version.' });
        return;
      }
      res.status(201).json({ draft: restored });
    },
  );

  // Usage & generation audit ledger
  app.get('/api/books/:id/writer/usage', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const [usage, { data: history }] = await Promise.all([
      fetchDailyUsage(client, req.user!.id, idParsed.data),
      client
        .from('ai_generations')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    const limitStatus = evaluateUsageLimits(usage);
    res.json({
      usage: { ...usage, ...limitStatus.limits },
      provider: getTextProviderDescriptor(),
      history: history ?? [],
    });
  });

  // Standalone safety & quality validator endpoint
  app.post('/api/books/:id/writer/validate', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const parsed = writerValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const { data: plan } = await client
      .from('book_plans')
      .select('pages, objectives')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const planPage = parsed.data.plan_page_id
      ? (Array.isArray(plan?.pages) ? plan.pages : []).find(
          (p: PlanPageSnapshot) => p.id === parsed.data.plan_page_id,
        )
      : undefined;

    const report = validateChildrenContent(parsed.data.structured_content, {
      targetAgeGroup: book.target_age_group,
      targetDensity: planPage?.density,
      requiresAnswerKey: planPage?.requires_answer_key,
      learningObjectiveTitle: planPage?.learning_objective_id ?? undefined,
      pagePurpose: planPage?.purpose,
      activityType: planPage?.activity_type,
      bookFormat: book.book_format,
      interiorType: book.interior_type,
      isAiGenerated: false,
    });
    res.json({ report });
  });

  // ===========================================================================
  // PHASE 5: ILLUSTRATION LAB
  // ===========================================================================

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function fetchDailyImageUsage(client: any, userId: string, bookId: string) {
    const startOfDay = getStartOfUtcDayIso();
    const [{ data: userRows }, { data: bookRows }] = await Promise.all([
      client
        .from('ai_generations')
        .select('estimated_cost_usd, status, task_type, created_at')
        .eq('user_id', userId)
        .gte('created_at', startOfDay),
      client
        .from('ai_generations')
        .select('estimated_cost_usd, status, task_type, created_at')
        .eq('user_id', userId)
        .eq('book_id', bookId)
        .gte('created_at', startOfDay),
    ]);

    const uImg = (Array.isArray(userRows) ? userRows : []).filter(
      (r: { task_type?: string }) => r.task_type === 'image_generation',
    );
    const bImg = (Array.isArray(bookRows) ? bookRows : []).filter(
      (r: { task_type?: string }) => r.task_type === 'image_generation',
    );

    const userImageCostTodayUsd = uImg.reduce(
      (sum: number, r: { estimated_cost_usd?: number | null }) =>
        sum + (typeof r.estimated_cost_usd === 'number' ? r.estimated_cost_usd : 0),
      0,
    );

    return {
      userImagesToday: uImg.length,
      bookImagesToday: bImg.length,
      userImageCostTodayUsd: Math.round(userImageCostTodayUsd * 100000) / 100000,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function attachSignedUrls(client: any, rows: Record<string, unknown>[]) {
    const bucket = getServerConfig().assetsBucket;
    if (!client.storage || typeof client.storage.from !== 'function') return rows;
    return Promise.all(
      rows.map(async (row) => {
        const path = typeof row.storage_path === 'string' ? row.storage_path : '';
        if (!path) return { ...row, signed_url: null };
        try {
          const { data } = await client.storage.from(bucket).createSignedUrl(path, 3600);
          return { ...row, signed_url: data?.signedUrl ?? null };
        } catch {
          return { ...row, signed_url: null };
        }
      }),
    );
  }

  app.get('/api/books/:id/illustrations/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const [
      { data: plan },
      { data: continuity },
      { data: drafts },
      { data: collections },
      { data: styles },
      { data: charRefs },
      { data: illustrations },
      usage,
    ] = await Promise.all([
      client.from('book_plans').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client.from('book_continuity').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client
        .from('writer_drafts')
        .select('id, plan_page_id, version_number, status, is_current_accepted, structured_content, plain_text_summary')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .eq('is_current_accepted', true),
      client
        .from('illustration_collections')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false }),
      client
        .from('illustration_styles')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false }),
      client
        .from('character_visual_references')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false }),
      client
        .from('illustrations')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false }),
      fetchDailyImageUsage(client, req.user!.id, idParsed.data),
    ]);

    const enrichedIllustrations = await attachSignedUrls(
      client,
      Array.isArray(illustrations) ? illustrations : [],
    );
    const providerDesc = getImageProviderDescriptor();
    const limitStatus = evaluateImageUsageLimits(usage);
    const publicCfg = buildPublicStatus(getServerConfig());

    res.json({
      book,
      plan: plan ?? null,
      continuity: continuity ?? null,
      acceptedDrafts: drafts ?? [],
      collections: collections ?? [],
      styles: styles ?? [],
      characterReferences: charRefs ?? [],
      illustrations: enrichedIllustrations,
      provider: {
        ...providerDesc,
        pricingConfigured: publicCfg.providers.image.pricingConfigured,
        costNotice: publicCfg.providers.image.costNotice,
        licensingNotice: publicCfg.providers.image.licensingNotice,
      },
      usage: { ...usage, ...limitStatus.limits },
    });
  });

  // Collections
  app.get('/api/books/:id/illustrations/collections', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('illustration_collections')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ collections: data ?? [] });
  });

  app.post('/api/books/:id/illustrations/collections', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = illustrationCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }
    const { data, error } = await client
      .from('illustration_collections')
      .insert({ ...parsed.data, book_id: idParsed.data, user_id: req.user!.id })
      .select('*')
      .single();
    if (error || !data) {
      res.status(500).json({ error: 'create_failed', message: 'Could not create collection.' });
      return;
    }
    res.status(201).json({ collection: data });
  });

  // Style Profiles
  app.get('/api/books/:id/illustrations/styles', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('illustration_styles')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ styles: data ?? [] });
  });

  app.post('/api/books/:id/illustrations/styles', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = illustrationStyleInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }
    const { data, error } = await client
      .from('illustration_styles')
      .insert({ ...parsed.data, book_id: idParsed.data, user_id: req.user!.id })
      .select('*')
      .single();
    if (error || !data) {
      res.status(500).json({ error: 'create_failed', message: 'Could not save style profile.' });
      return;
    }
    res.status(201).json({ style: data });
  });

  app.patch(
    '/api/books/:id/illustrations/styles/:styleId',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const styleParsed = uuidParamSchema.safeParse(req.params.styleId);
      if (!idParsed.success || !styleParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = illustrationStyleInputSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client
        .from('illustration_styles')
        .update(parsed.data)
        .eq('id', styleParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('*')
        .single();
      if (error || !data) {
        res.status(404).json({ error: 'not_found', message: 'Style profile not found.' });
        return;
      }
      res.json({ style: data });
    },
  );

  // Character Visual References (versioned, immutable history)
  app.get('/api/books/:id/illustrations/character-references', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('character_visual_references')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ characterReferences: data ?? [] });
  });

  app.post(
    '/api/books/:id/illustrations/character-references',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = characterVisualRefInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: ownedBook } = await client
        .from('books')
        .select('id')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!ownedBook) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      const { data: existingRefs } = await client
        .from('character_visual_references')
        .select('id, version_number')
        .eq('book_id', idParsed.data)
        .eq('character_key', parsed.data.character_key)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false })
        .limit(1);

      const latest = Array.isArray(existingRefs) && existingRefs[0] ? existingRefs[0] : null;
      const nextVersion = latest ? latest.version_number + 1 : 1;

      const { data, error } = await client
        .from('character_visual_references')
        .insert({
          ...parsed.data,
          book_id: idParsed.data,
          user_id: req.user!.id,
          version_number: nextVersion,
          parent_ref_id: parsed.data.parent_ref_id ?? latest?.id ?? null,
          approval_status: 'draft',
          is_current_approved: false,
          provenance: 'human_created',
        })
        .select('*')
        .single();

      if (error || !data) {
        res.status(500).json({ error: 'create_failed', message: 'Could not save character reference version.' });
        return;
      }
      res.status(201).json({ characterReference: data });
    },
  );

  app.post(
    '/api/books/:id/illustrations/character-references/:refId/approve',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const refParsed = uuidParamSchema.safeParse(req.params.refId);
      if (!idParsed.success || !refParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client.rpc('approve_character_reference', {
        p_book_id: idParsed.data,
        p_ref_id: refParsed.data,
      });
      if (error || !data) {
        res.status(404).json({ error: 'approve_failed', message: error?.message || 'Character reference not found.' });
        return;
      }
      res.json({ characterReference: data });
    },
  );

  // List & filter illustrations
  app.get('/api/books/:id/illustrations', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }
    const { data, error } = await client
      .from('illustrations')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }

    let list: Record<string, unknown>[] = Array.isArray(data) ? data : [];
    const { plan_page_id, character_key, asset_kind, approval_status, collection_id, q } = req.query;
    if (typeof plan_page_id === 'string' && plan_page_id) {
      list = list.filter((r) => r.plan_page_id === plan_page_id);
    }
    if (typeof character_key === 'string' && character_key) {
      list = list.filter((r) => r.character_key === character_key);
    }
    if (typeof asset_kind === 'string' && asset_kind) {
      list = list.filter((r) => r.asset_kind === asset_kind);
    }
    if (typeof approval_status === 'string' && approval_status) {
      list = list.filter((r) => r.approval_status === approval_status);
    }
    if (typeof collection_id === 'string' && collection_id) {
      list = list.filter((r) => r.collection_id === collection_id);
    }
    if (typeof q === 'string' && q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter(
        (r) =>
          String(r.title ?? '').toLowerCase().includes(needle) ||
          String(r.prompt ?? '').toLowerCase().includes(needle),
      );
    }

    const enriched = await attachSignedUrls(client, list);
    res.json({ illustrations: enriched });
  });

  // Secure Manual Image Upload (validates magic bytes, MIME, size, dimensions & ownership)
  app.post(
    '/api/books/:id/illustrations/upload',
    uploadJsonParser,
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
        return;
      }
      const parsed = illustrationUploadRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Invalid illustration upload payload.',
          issues: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      // Cross-book check on collection / style / character_ref / parent if provided
      if (parsed.data.collection_id) {
        const { data: col } = await client
          .from('illustration_collections')
          .select('id')
          .eq('id', parsed.data.collection_id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!col) {
          res.status(404).json({ error: 'collection_not_found', message: 'Collection does not belong to this book.' });
          return;
        }
      }

      let versionGroupId: string = crypto.randomUUID();
      let nextVersion = 1;
      if (parsed.data.parent_illustration_id) {
        const { data: parent } = await client
          .from('illustrations')
          .select('id, version_group_id, version_number')
          .eq('id', parsed.data.parent_illustration_id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!parent) {
          res.status(404).json({ error: 'parent_not_found', message: 'Parent illustration does not belong to this book.' });
          return;
        }
        versionGroupId = String(parent.version_group_id || parent.id);
        const { data: groupRows } = await client
          .from('illustrations')
          .select('version_number')
          .eq('book_id', idParsed.data)
          .eq('version_group_id', versionGroupId)
          .eq('user_id', req.user!.id)
          .order('version_number', { ascending: false })
          .limit(1);
        nextVersion =
          Array.isArray(groupRows) && groupRows[0]?.version_number
            ? groupRows[0].version_number + 1
            : 2;
      }

      const cleanBase64 = parsed.data.base64_data.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      const bytes = Buffer.from(cleanBase64, 'base64');
      const liveCfg = getServerConfig();
      const inspected = inspectImageBytes(bytes, parsed.data.mime_type, liveCfg.aiImageMaxUploadBytes);
      if (!inspected.valid || !inspected.detectedMimeType || !inspected.widthPx || !inspected.heightPx) {
        res.status(400).json({
          error: 'invalid_image_file',
          message: inspected.error ?? 'Uploaded image failed binary integrity checks.',
        });
        return;
      }

      const sha256Hash = computeSha256Hex(bytes);
      const { data: hashRows } = await client
        .from('illustrations')
        .select('sha256_hash')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
      const existingHashes = (Array.isArray(hashRows) ? hashRows : [])
        .map((r: { sha256_hash?: string | null }) => r.sha256_hash)
        .filter((h): h is string => Boolean(h));

      const validationReport = validateIllustrationAsset({
        mimeType: inspected.detectedMimeType,
        widthPx: inspected.widthPx,
        heightPx: inspected.heightPx,
        fileSizeBytes: bytes.length,
        sha256Hash,
        existingHashesInBook: existingHashes,
        placementMode: parsed.data.placement_mode,
        trimSize: book.trim_size,
        interiorType: book.interior_type,
        hasCharacterRef: Boolean(parsed.data.character_ref_id),
        hasStyleProfile: Boolean(parsed.data.style_id),
        isAiGenerated: false,
        maxUploadBytes: liveCfg.aiImageMaxUploadBytes,
      });

      const storagePath = buildSafeStorageObjectPath(
        req.user!.id,
        idParsed.data,
        versionGroupId,
        nextVersion,
        inspected.detectedMimeType,
      );

      if (client.storage && typeof client.storage.from === 'function') {
        const { error: uploadErr } = await client.storage
          .from(liveCfg.assetsBucket)
          .upload(storagePath, bytes, {
            contentType: inspected.detectedMimeType,
            upsert: false,
          });
        if (uploadErr) {
          res.status(502).json({
            error: 'storage_upload_failed',
            message: 'Could not store illustration in private Supabase Storage.',
          });
          return;
        }
      }

      const { data: created, error } = await client
        .from('illustrations')
        .insert({
          book_id: idParsed.data,
          user_id: req.user!.id,
          plan_page_id: parsed.data.plan_page_id ?? null,
          collection_id: parsed.data.collection_id ?? null,
          style_id: parsed.data.style_id ?? null,
          character_ref_id: parsed.data.character_ref_id ?? null,
          character_key: parsed.data.character_key ?? null,
          title: parsed.data.title,
          prompt: parsed.data.prompt,
          negative_prompt: parsed.data.negative_prompt,
          provider: 'manual_upload',
          model_name: 'human_upload',
          asset_kind: parsed.data.asset_kind,
          placement_mode: parsed.data.placement_mode,
          storage_path: storagePath,
          mime_type: inspected.detectedMimeType,
          width_px: inspected.widthPx,
          height_px: inspected.heightPx,
          file_size_bytes: bytes.length,
          resolution_dpi: validationReport.estimatedPrintDpi,
          version_group_id: versionGroupId,
          version_number: nextVersion,
          parent_illustration_id: parsed.data.parent_illustration_id ?? null,
          action_type: 'upload',
          approval_status: 'draft',
          is_current_approved: false,
          provenance: 'human_created',
          validation_report: validationReport,
          sha256_hash: sha256Hash,
          tags: parsed.data.tags,
        })
        .select('*')
        .single();

      if (error || !created) {
        res.status(500).json({ error: 'illustration_save_failed', message: 'Could not record uploaded illustration.' });
        return;
      }

      const [enriched] = await attachSignedUrls(client, [created]);
      res.status(201).json({ illustration: enriched, validationReport });
    },
  );

  // Server-side AI Image Generation (non-destructive versioned assets)
  app.post(
    '/api/books/:id/illustrations/generate',
    imageGenerationLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
        return;
      }
      const parsed = illustrationGenerateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Invalid illustration generation request.',
          issues: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      // Verify plan_page_id belongs to this book's plan if supplied
      if (parsed.data.plan_page_id) {
        const { data: plan } = await client
          .from('book_plans')
          .select('pages')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        const planPages: PlanPageSnapshot[] = Array.isArray(plan?.pages) ? plan.pages : [];
        if (!planPages.some((p) => p.id === parsed.data.plan_page_id)) {
          res.status(404).json({
            error: 'plan_page_not_found',
            message: 'The requested page does not belong to this book’s plan.',
          });
          return;
        }
      }

      const usage = await fetchDailyImageUsage(client, req.user!.id, idParsed.data);
      const limitCheck = evaluateImageUsageLimits(usage);
      if (!limitCheck.allowed) {
        res.status(429).json({
          error: limitCheck.error,
          message: limitCheck.message,
          usage: { ...usage, ...limitCheck.limits },
        });
        return;
      }

      const adapter = getImageProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: 'provider_not_configured',
          message:
            'No AI image provider is configured on the server (set AI_IMAGE_PROVIDER=gemini and a paid GEMINI_API_KEY / AI_IMAGE_API_KEY). Manual image upload works without any paid API.',
        });
        return;
      }

      // Load style profile & character reference scoped strictly to this book + user
      let styleRow: Record<string, unknown> | null = null;
      if (parsed.data.style_id) {
        const { data: st } = await client
          .from('illustration_styles')
          .select('*')
          .eq('id', parsed.data.style_id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!st) {
          res.status(404).json({ error: 'style_not_found', message: 'Style profile does not belong to this book.' });
          return;
        }
        styleRow = st;
      }

      let charRefRow: Record<string, unknown> | null = null;
      if (parsed.data.character_ref_id) {
        const { data: cr } = await client
          .from('character_visual_references')
          .select('*')
          .eq('id', parsed.data.character_ref_id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!cr) {
          res.status(404).json({ error: 'character_ref_not_found', message: 'Character reference does not belong to this book.' });
          return;
        }
        charRefRow = cr;
      }

      let versionGroupId: string = crypto.randomUUID();
      let nextVersion = 1;
      let referenceImage: { base64Data: string; mimeType: AllowedImageMimeType } | null = null;
      const liveCfg = getServerConfig();

      if (parsed.data.parent_illustration_id) {
        const { data: parent } = await client
          .from('illustrations')
          .select('*')
          .eq('id', parsed.data.parent_illustration_id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!parent) {
          res.status(404).json({ error: 'parent_not_found', message: 'Parent illustration does not belong to this book.' });
          return;
        }
        versionGroupId = String(parent.version_group_id || parent.id);
        const { data: groupRows } = await client
          .from('illustrations')
          .select('version_number')
          .eq('book_id', idParsed.data)
          .eq('version_group_id', versionGroupId)
          .eq('user_id', req.user!.id)
          .order('version_number', { ascending: false })
          .limit(1);
        nextVersion =
          Array.isArray(groupRows) && groupRows[0]?.version_number
            ? groupRows[0].version_number + 1
            : 2;

        // If this is an edit action and storage download is available, send parent image as reference
        if (
          parsed.data.action !== 'generate' &&
          parsed.data.action !== 'regenerate' &&
          parsed.data.action !== 'alternative' &&
          typeof parent.storage_path === 'string' &&
          client.storage &&
          typeof client.storage.from === 'function'
        ) {
          try {
            const { data: blob } = await client.storage
              .from(liveCfg.assetsBucket)
              .download(parent.storage_path);
            if (blob && typeof blob.arrayBuffer === 'function') {
              const buf = Buffer.from(await blob.arrayBuffer());
              const check = inspectImageBytes(buf, undefined, liveCfg.aiImageMaxUploadBytes);
              if (check.valid && check.detectedMimeType) {
                referenceImage = {
                  base64Data: buf.toString('base64'),
                  mimeType: check.detectedMimeType,
                };
              }
            }
          } catch {
            // Fall back cleanly to text-only prompt if parent bytes unavailable
          }
        }
      }

      const { data: hashRows } = await client
        .from('illustrations')
        .select('sha256_hash')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
      const existingHashes = (Array.isArray(hashRows) ? hashRows : [])
        .map((r: { sha256_hash?: string | null }) => r.sha256_hash)
        .filter((h): h is string => Boolean(h));

      try {
        const result = await runIllustrationGeneration({
          adapter,
          book,
          action: parsed.data.action,
          placementMode: parsed.data.placement_mode,
          aspectRatio: parsed.data.aspect_ratio,
          imageSize: parsed.data.image_size,
          promptSpec: parsed.data.prompt_spec,
          customPromptOverride: parsed.data.custom_prompt_override,
          negativePrompt: parsed.data.negative_prompt,
          style: styleRow as Record<string, string> | null,
          characterRef: charRefRow as Record<string, string> | null,
          referenceImage,
          existingHashesInBook: existingHashes,
        });

        const storagePath = buildSafeStorageObjectPath(
          req.user!.id,
          idParsed.data,
          versionGroupId,
          nextVersion,
          result.mimeType,
        );

        if (client.storage && typeof client.storage.from === 'function') {
          const { error: uploadErr } = await client.storage
            .from(liveCfg.assetsBucket)
            .upload(storagePath, result.bytes, {
              contentType: result.mimeType,
              upsert: false,
            });
          if (uploadErr) {
            res.status(502).json({
              error: 'storage_upload_failed',
              message: 'Generated illustration could not be stored in private Supabase Storage.',
            });
            return;
          }
        }

        const { data: genRow } = await client
          .from('ai_generations')
          .insert({
            user_id: req.user!.id,
            book_id: idParsed.data,
            task_type: 'image_generation',
            action_type: parsed.data.action,
            plan_page_id: parsed.data.plan_page_id ?? null,
            provider: result.provider,
            model_name: result.model,
            prompt_summary: `${parsed.data.title} (${parsed.data.action}, ${parsed.data.aspect_ratio}, ${parsed.data.image_size})`,
            estimated_cost_usd: result.estimatedCostUsd,
            duration_ms: result.durationMs,
            safety_status: result.validationReport.status,
            status: 'completed',
            output_metadata: {
              width_px: result.widthPx,
              height_px: result.heightPx,
              mime_type: result.mimeType,
              attempts: result.attempts,
            },
          })
          .select('*')
          .single();

        const { data: created, error: saveErr } = await client
          .from('illustrations')
          .insert({
            book_id: idParsed.data,
            user_id: req.user!.id,
            plan_page_id: parsed.data.plan_page_id ?? null,
            collection_id: parsed.data.collection_id ?? null,
            style_id: parsed.data.style_id ?? null,
            style_snapshot: styleRow ? { ...styleRow } : {},
            character_ref_id: parsed.data.character_ref_id ?? null,
            character_key: parsed.data.character_key ?? (charRefRow?.character_key as string | null) ?? null,
            title: parsed.data.title,
            prompt: result.composedPrompt,
            negative_prompt: result.composedNegativePrompt,
            prompt_spec: parsed.data.prompt_spec,
            style_preset: String(styleRow?.name ?? ''),
            provider: result.provider,
            model_name: result.model,
            asset_kind: parsed.data.asset_kind,
            placement_mode: parsed.data.placement_mode,
            aspect_ratio: parsed.data.aspect_ratio,
            image_size: parsed.data.image_size,
            storage_path: storagePath,
            mime_type: result.mimeType,
            width_px: result.widthPx,
            height_px: result.heightPx,
            file_size_bytes: result.fileSizeBytes,
            resolution_dpi: result.validationReport.estimatedPrintDpi,
            estimated_cost_usd: result.estimatedCostUsd,
            version_group_id: versionGroupId,
            version_number: nextVersion,
            parent_illustration_id: parsed.data.parent_illustration_id ?? null,
            action_type: parsed.data.action,
            approval_status: 'draft',
            is_current_approved: false,
            provenance: 'ai_generated',
            validation_report: result.validationReport,
            sha256_hash: result.sha256Hash,
            generation_id: genRow?.id ?? null,
            tags: parsed.data.tags,
          })
          .select('*')
          .single();

        if (saveErr || !created) {
          res.status(500).json({ error: 'illustration_save_failed', message: 'Generated image metadata could not be saved.' });
          return;
        }

        const [enriched] = await attachSignedUrls(client, [created]);
        res.status(201).json({
          illustration: enriched,
          generation: genRow ?? null,
          validationReport: result.validationReport,
        });
      } catch (err) {
        const provErr =
          err instanceof ImageProviderError
            ? err
            : new ImageProviderError(
                'provider_unavailable',
                'The AI image provider encountered an unexpected error.',
                502,
              );

        await client.from('ai_generations').insert({
          user_id: req.user!.id,
          book_id: idParsed.data,
          task_type: 'image_generation',
          action_type: parsed.data.action,
          plan_page_id: parsed.data.plan_page_id ?? null,
          provider: adapter.name,
          model_name: adapter.model,
          prompt_summary: `Failed: ${parsed.data.title} (${parsed.data.action})`,
          safety_status: 'pending',
          status: 'failed',
          error_code: provErr.code,
          error_message: provErr.message,
        });

        res.status(provErr.statusCode).json({ error: provErr.code, message: provErr.message });
      }
    },
  );

  // Approve / Attach to Page / Reject / In Review
  app.post(
    '/api/books/:id/illustrations/:illustrationId/status',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = illustrationStatusActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: book } = await client
        .from('books')
        .select('*')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
        return;
      }

      const { data: ill } = await client
        .from('illustrations')
        .select('*')
        .eq('id', illParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!ill) {
        res.status(404).json({ error: 'not_found', message: 'Illustration not found or access denied.' });
        return;
      }

      if (parsed.data.action === 'reject' || parsed.data.action === 'in_review') {
        const nextStatus = parsed.data.action === 'reject' ? 'rejected' : 'in_review';
        const { data: updated, error } = await client
          .from('illustrations')
          .update({ approval_status: nextStatus, is_current_approved: false })
          .eq('id', ill.id)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .select('*')
          .single();
        if (error || !updated) {
          res.status(500).json({ error: 'update_failed' });
          return;
        }
        res.json({ illustration: updated });
        return;
      }

      // Hard QC errors always block approval
      if ((ill.validation_report?.errorCount ?? 0) > 0) {
        res.status(422).json({
          error: 'image_qc_failed',
          message: 'This illustration has unresolved technical QC errors and cannot be approved.',
          validationReport: ill.validation_report,
        });
        return;
      }

      const targetPlanPageId = parsed.data.plan_page_id ?? ill.plan_page_id ?? null;
      const placementMode = parsed.data.placement_mode ?? ill.placement_mode ?? 'half_page';
      let pageNumber = 1;
      let pageTitle = ill.title;

      if (targetPlanPageId) {
        const { data: plan } = await client
          .from('book_plans')
          .select('pages')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        const planPage = (Array.isArray(plan?.pages) ? plan.pages : []).find(
          (p: PlanPageSnapshot) => p.id === targetPlanPageId,
        );
        if (!planPage) {
          res.status(404).json({
            error: 'plan_page_not_found',
            message: 'The requested page does not belong to this book’s plan.',
          });
          return;
        }
        pageNumber = planPage.page_number;
        pageTitle = planPage.title || ill.title;
      }

      const marginIn = Math.max(0.5, getGutterMarginIn(book.target_page_count));
      const element = convertIllustrationToPageElement({
        title: ill.title,
        trimSize: book.trim_size,
        bleedConfig: book.bleed_config === 'bleed' ? 'bleed' : 'no_bleed',
        marginIn,
        placementMode,
        widthPx: typeof ill.width_px === 'number' ? ill.width_px : null,
        heightPx: typeof ill.height_px === 'number' ? ill.height_px : null,
      });

      const { data: rpcResult, error: rpcError } = await client.rpc('accept_illustration_to_page', {
        p_book_id: idParsed.data,
        p_illustration_id: ill.id,
        p_plan_page_id: targetPlanPageId,
        p_page_number: pageNumber,
        p_page_title: pageTitle,
        p_placement_mode: placementMode,
        p_element: targetPlanPageId ? element : null,
      });

      if (rpcError || !rpcResult) {
        res.status(500).json({ error: 'approve_failed', message: rpcError?.message || 'Could not approve illustration.' });
        return;
      }

      res.json(rpcResult);
    },
  );

  // Short-lived private signed URL lookup
  app.post(
    '/api/books/:id/illustrations/:illustrationId/signed-url',
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: ill } = await client
        .from('illustrations')
        .select('id, storage_path')
        .eq('id', illParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!ill) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const { data, error } = await client.storage
        .from(getServerConfig().assetsBucket)
        .createSignedUrl(ill.storage_path, 3600);
      if (error || !data?.signedUrl) {
        res.status(502).json({ error: 'signed_url_failed', message: 'Could not generate signed URL.' });
        return;
      }
      res.json({ signedUrl: data.signedUrl, expiresInSeconds: 3600 });
    },
  );

  // Safe delete — refuses to delete approved assets
  app.delete(
    '/api/books/:id/illustrations/:illustrationId',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: ill } = await client
        .from('illustrations')
        .select('id, storage_path, approval_status, is_current_approved')
        .eq('id', illParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!ill) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (ill.approval_status === 'approved' || ill.is_current_approved) {
        res.status(409).json({
          error: 'cannot_delete_approved',
          message: 'Approved illustrations cannot be deleted directly. Reject or supersede with a new version first.',
        });
        return;
      }
      const { error } = await client
        .from('illustrations')
        .delete()
        .eq('id', ill.id)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
      if (error) {
        res.status(500).json({ error: 'delete_failed' });
        return;
      }
      if (client.storage && typeof client.storage.from === 'function' && ill.storage_path) {
        await client.storage.from(getServerConfig().assetsBucket).remove([ill.storage_path]).catch(() => undefined);
      }
      res.json({ ok: true });
    },
  );

  app.get('/api/books/:id/illustrations/usage', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: ownedBook } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const [usage, { data: history }] = await Promise.all([
      fetchDailyImageUsage(client, req.user!.id, idParsed.data),
      client
        .from('ai_generations')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    const imageHistory = (Array.isArray(history) ? history : []).filter(
      (r: { task_type?: string }) => r.task_type === 'image_generation',
    );
    const limitStatus = evaluateImageUsageLimits(usage);
    res.json({
      usage: { ...usage, ...limitStatus.limits },
      provider: getImageProviderDescriptor(),
      history: imageHistory,
    });
  });

  // ===========================================================================
  // PHASE 6 — PAGE DESIGNER, TEMPLATES & VERSION HISTORY
  // ===========================================================================

  function extractKdpSpec(book: Record<string, any>): KdpSpecInput {
    return {
      book_format: book.book_format ?? 'paperback',
      interior_type: book.interior_type ?? 'black_and_white',
      paper_type: book.paper_type ?? 'white',
      ink_type: book.ink_type ?? 'black',
      trim_size: book.trim_size ?? '8.5x11',
      target_page_count: Number(book.target_page_count ?? 80),
      bleed_config: book.bleed_config === 'bleed' ? 'bleed' : 'no_bleed',
    };
  }

  async function renumberRemainingPages(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client: any,
    bookId: string,
    userId: string,
  ): Promise<void> {
    const { data: rows } = await client
      .from('book_pages')
      .select('id, page_number')
      .eq('book_id', bookId)
      .eq('user_id', userId)
      .order('page_number', { ascending: true });
    if (!Array.isArray(rows) || rows.length === 0) return;
    // Two-phase renumber avoids unique (book_id, page_number) collisions
    for (let i = 0; i < rows.length; i += 1) {
      await client
        .from('book_pages')
        .update({ page_number: 100000 + i + 1 })
        .eq('id', rows[i].id)
        .eq('book_id', bookId)
        .eq('user_id', userId);
    }
    for (let i = 0; i < rows.length; i += 1) {
      await client
        .from('book_pages')
        .update({ page_number: i + 1 })
        .eq('id', rows[i].id)
        .eq('book_id', bookId)
        .eq('user_id', userId);
    }
  }

  app.get('/api/books/:id/designer/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id', message: 'Invalid book ID.' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    const [{ data: pages }, { data: allElements }, { data: illustrations }, { data: templates }] =
      await Promise.all([
        client
          .from('book_pages')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .order('page_number', { ascending: true }),
        client
          .from('page_elements')
          .select('id, page_id, element_type, z_index, x, y, width, height, rotation, content, style, locked, visible, group_id, name, illustration_id, provenance')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .order('z_index', { ascending: true }),
        client
          .from('illustrations')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .order('created_at', { ascending: false }),
        client
          .from('templates')
          .select('*')
          .order('created_at', { ascending: false }),
      ]);

    const enrichedIllustrations = await attachSignedUrls(
      client,
      Array.isArray(illustrations) ? illustrations : [],
    );

    const elementsByPage: Record<string, DesignerElement[]> = {};
    for (const el of Array.isArray(allElements) ? allElements : []) {
      const pid = el.page_id as string;
      if (!elementsByPage[pid]) elementsByPage[pid] = [];
      elementsByPage[pid].push(el);
    }

    res.json({
      book,
      pages: pages ?? [],
      elementsByPage,
      illustrations: enrichedIllustrations,
      templates: templates ?? [],
      geometry: getPageGeometryPt(extractKdpSpec(book), 1),
    });
  });

  app.get('/api/books/:id/pages', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }
    const { data, error } = await client
      .from('book_pages')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('page_number', { ascending: true });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ pages: data ?? [] });
  });

  app.post('/api/books/:id/pages', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = pageCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found or access denied.' });
      return;
    }

    // Validate cross-book illustration references before creating page
    const illIds = Array.from(
      new Set(
        parsed.data.elements
          .map((e) => e.illustration_id)
          .filter((v): v is string => typeof v === 'string' && v.length > 0),
      ),
    );
    if (illIds.length > 0) {
      for (const illId of illIds) {
        const { data: ownedIll } = await client
          .from('illustrations')
          .select('id')
          .eq('id', illId)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!ownedIll) {
          res.status(404).json({
            error: 'illustration_not_found',
            message: 'Referenced illustration does not belong to this book.',
          });
          return;
        }
      }
    }

    const { data: lastPages } = await client
      .from('book_pages')
      .select('page_number')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('page_number', { ascending: false })
      .limit(1);
    const nextNum =
      Array.isArray(lastPages) && lastPages[0] ? Number(lastPages[0].page_number) + 1 : 1;

    const geom = getPageGeometryPt(extractKdpSpec(book), nextNum, parsed.data.bleed_enabled);
    const { data: page, error: pageErr } = await client
      .from('book_pages')
      .insert({
        book_id: idParsed.data,
        user_id: req.user!.id,
        template_id: parsed.data.template_id ?? null,
        page_number: nextNum,
        title: parsed.data.title,
        section_title: parsed.data.section_title,
        page_type: parsed.data.page_type,
        difficulty_level: parsed.data.difficulty_level,
        learning_objective: parsed.data.learning_objective,
        notes: parsed.data.notes,
        background_spec: parsed.data.background_spec,
        page_width_pt: parsed.data.page_width_pt ?? geom.trimWidthPt,
        page_height_pt: parsed.data.page_height_pt ?? geom.trimHeightPt,
        bleed_enabled: parsed.data.bleed_enabled ?? (book.bleed_config === 'bleed'),
        revision_number: 1,
        approval_status: 'draft',
        provenance: 'human_created',
      })
      .select('*')
      .single();

    if (pageErr || !page) {
      res.status(500).json({ error: 'create_failed', message: 'Could not create page.' });
      return;
    }

    const insertedElements: DesignerElement[] = [];
    for (let i = 0; i < parsed.data.elements.length; i += 1) {
      const el = parsed.data.elements[i];
      const { data: savedEl } = await client
        .from('page_elements')
        .insert({
          id: el.id ?? crypto.randomUUID(),
          page_id: page.id,
          book_id: idParsed.data,
          user_id: req.user!.id,
          element_type: el.element_type,
          name: el.name ?? '',
          z_index: el.z_index ?? i,
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          rotation: el.rotation ?? 0,
          content: el.content ?? {},
          style: el.style ?? {},
          locked: Boolean(el.locked),
          visible: el.visible !== false,
          group_id: el.group_id ?? null,
          illustration_id: el.illustration_id ?? null,
          provenance: el.provenance ?? 'human_created',
        })
        .select('*')
        .single();
      if (savedEl) insertedElements.push(savedEl);
    }

    res.status(201).json({ page, elements: insertedElements });
  });

  app.post('/api/books/:id/pages/reorder', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = pageReorderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const uniqueIds = new Set(parsed.data.page_ids);
    if (uniqueIds.size !== parsed.data.page_ids.length) {
      res.status(400).json({ error: 'duplicate_page_ids', message: 'Page reorder list contains duplicates.' });
      return;
    }
    const { data, error } = await client.rpc('reorder_book_pages', {
      p_book_id: idParsed.data,
      p_page_ids: parsed.data.page_ids,
    });
    if (error || !data) {
      res.status(400).json({ error: 'reorder_failed', message: error?.message || 'Could not reorder pages.' });
      return;
    }
    res.json(data);
  });

  app.post('/api/books/:id/pages/bulk', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = pageBulkActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found' });
      return;
    }

    if (parsed.data.action === 'set_status') {
      if (!parsed.data.approval_status) {
        res.status(400).json({ error: 'missing_status', message: 'approval_status is required.' });
        return;
      }
      for (const pid of parsed.data.page_ids) {
        await client
          .from('book_pages')
          .update({ approval_status: parsed.data.approval_status })
          .eq('id', pid)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id);
      }
      res.json({ ok: true, count: parsed.data.page_ids.length });
      return;
    }

    if (parsed.data.action === 'duplicate') {
      const created: unknown[] = [];
      for (const pid of parsed.data.page_ids) {
        const { data } = await client.rpc('duplicate_book_page', {
          p_book_id: idParsed.data,
          p_page_id: pid,
        });
        if (data) created.push(data);
      }
      res.json({ ok: true, duplicated: created });
      return;
    }

    // delete
    for (const pid of parsed.data.page_ids) {
      await client
        .from('book_pages')
        .delete()
        .eq('id', pid)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
    }
    await renumberRemainingPages(client, idParsed.data, req.user!.id);
    res.json({ ok: true, deletedCount: parsed.data.page_ids.length });
  });

  app.get('/api/books/:id/pages/:pageId', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
    if (!idParsed.success || !pageParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const [{ data: book }, { data: page }, { data: elements }] = await Promise.all([
      client.from('books').select('*').eq('id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client
        .from('book_pages')
        .select('*')
        .eq('id', pageParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      client
        .from('page_elements')
        .select('*')
        .eq('page_id', pageParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('z_index', { ascending: true }),
    ]);
    if (!book || !page) {
      res.status(404).json({ error: 'not_found', message: 'Page not found or access denied.' });
      return;
    }
    const validationReport = validatePageLayout({
      spec: extractKdpSpec(book),
      pageNumber: Number(page.page_number ?? 1),
      bleedOverride: page.bleed_enabled,
      storedWidthPt: typeof page.page_width_pt === 'number' ? page.page_width_pt : null,
      storedHeightPt: typeof page.page_height_pt === 'number' ? page.page_height_pt : null,
      elements: Array.isArray(elements) ? elements : [],
    });
    res.json({ page, elements: elements ?? [], validationReport });
  });

  app.put(
    '/api/books/:id/pages/:pageId/layout',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = pageSaveLayoutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Page layout payload failed validation.',
          issues: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const [{ data: book }, { data: existingPage }] = await Promise.all([
        client.from('books').select('*').eq('id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
        client
          .from('book_pages')
          .select('*')
          .eq('id', pageParsed.data)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle(),
      ]);

      if (!book || !existingPage) {
        res.status(404).json({ error: 'not_found', message: 'Page not found or access denied.' });
        return;
      }

      // Cross-book illustration reference guard
      const illIds = Array.from(
        new Set(
          parsed.data.elements
            .map((e) => e.illustration_id)
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      );
      for (const illId of illIds) {
        const { data: ownedIll } = await client
          .from('illustrations')
          .select('id')
          .eq('id', illId)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (!ownedIll) {
          res.status(404).json({
            error: 'illustration_not_found',
            message: 'Cannot reference an illustration from another book or user.',
          });
          return;
        }
      }

      // Compute server-side KDP layout validation report
      const normalizedEls: DesignerElement[] = parsed.data.elements.map((el, idx) => ({
        ...el,
        id: el.id ?? crypto.randomUUID(),
        z_index: Number.isInteger(el.z_index) ? el.z_index : idx,
      }));
      const geom = getPageGeometryPt(
        extractKdpSpec(book),
        Number(existingPage.page_number ?? 1),
        parsed.data.page_patch.bleed_enabled ?? existingPage.bleed_enabled,
      );
      const validationReport = validatePageLayout({
        spec: extractKdpSpec(book),
        pageNumber: Number(existingPage.page_number ?? 1),
        bleedOverride: parsed.data.page_patch.bleed_enabled ?? existingPage.bleed_enabled,
        storedWidthPt: parsed.data.page_patch.page_width_pt ?? geom.trimWidthPt,
        storedHeightPt: parsed.data.page_patch.page_height_pt ?? geom.trimHeightPt,
        elements: normalizedEls,
      });

      const patchToSave = {
        ...parsed.data.page_patch,
        page_width_pt: parsed.data.page_patch.page_width_pt ?? geom.trimWidthPt,
        page_height_pt: parsed.data.page_patch.page_height_pt ?? geom.trimHeightPt,
        validation_report: validationReport,
      };

      const { data: saved, error: rpcErr } = await client.rpc('save_page_layout', {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_expected_revision: parsed.data.expected_revision ?? null,
        p_page_patch: patchToSave,
        p_elements: normalizedEls,
      });

      if (rpcErr) {
        const msg = rpcErr.message || '';
        if (rpcErr.code === '40001' || /revision conflict/i.test(msg)) {
          const [{ data: latestPage }, { data: latestEls }] = await Promise.all([
            client
              .from('book_pages')
              .select('*')
              .eq('id', pageParsed.data)
              .eq('book_id', idParsed.data)
              .eq('user_id', req.user!.id)
              .maybeSingle(),
            client
              .from('page_elements')
              .select('*')
              .eq('page_id', pageParsed.data)
              .eq('book_id', idParsed.data)
              .eq('user_id', req.user!.id)
              .order('z_index', { ascending: true }),
          ]);
          res.status(409).json({
            error: 'revision_conflict',
            message:
              'This page was modified in another tab or session. Reload the latest version or choose to keep your edits as a new version.',
            currentPage: latestPage ?? null,
            currentElements: latestEls ?? [],
          });
          return;
        }
        res.status(500).json({ error: 'save_failed', message: msg || 'Could not save page layout.' });
        return;
      }

      res.json({
        ...(saved as Record<string, unknown>),
        validationReport,
      });
    },
  );

  app.post(
    '/api/books/:id/pages/:pageId/duplicate',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client.rpc('duplicate_book_page', {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
      });
      if (error || !data) {
        res.status(404).json({ error: 'duplicate_failed', message: error?.message || 'Page not found.' });
        return;
      }
      res.status(201).json(data);
    },
  );

  app.delete(
    '/api/books/:id/pages/:pageId',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: existing } = await client
        .from('book_pages')
        .select('id')
        .eq('id', pageParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!existing) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const { error } = await client
        .from('book_pages')
        .delete()
        .eq('id', pageParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id);
      if (error) {
        res.status(500).json({ error: 'delete_failed' });
        return;
      }
      await renumberRemainingPages(client, idParsed.data, req.user!.id);
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/books/:id/pages/:pageId/validate',
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const [{ data: book }, { data: page }, { data: elements }] = await Promise.all([
        client.from('books').select('*').eq('id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
        client
          .from('book_pages')
          .select('*')
          .eq('id', pageParsed.data)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle(),
        client
          .from('page_elements')
          .select('*')
          .eq('page_id', pageParsed.data)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id),
      ]);
      if (!book || !page) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const report = validatePageLayout({
        spec: extractKdpSpec(book),
        pageNumber: Number(page.page_number ?? 1),
        bleedOverride: page.bleed_enabled,
        storedWidthPt: typeof page.page_width_pt === 'number' ? page.page_width_pt : null,
        storedHeightPt: typeof page.page_height_pt === 'number' ? page.page_height_pt : null,
        elements: Array.isArray(elements) ? elements : [],
      });
      res.json({ validationReport: report });
    },
  );

  // Page Version History (immutable snapshots)
  app.get('/api/books/:id/pages/:pageId/versions', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
    if (!idParsed.success || !pageParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('page_versions')
      .select('*')
      .eq('page_id', pageParsed.data)
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ versions: data ?? [] });
  });

  app.post(
    '/api/books/:id/pages/:pageId/versions',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = pageVersionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client.rpc('create_page_version', {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_label: parsed.data.label,
        p_summary: parsed.data.summary,
        p_version_kind: parsed.data.version_kind,
      });
      if (error || !data) {
        res.status(404).json({ error: 'version_create_failed', message: error?.message || 'Page not found.' });
        return;
      }
      res.status(201).json({ version: data });
    },
  );

  app.post(
    '/api/books/:id/pages/:pageId/versions/:versionId/restore',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !pageParsed.success || !verParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client.rpc('restore_page_version', {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_version_id: verParsed.data,
      });
      if (error || !data) {
        res.status(404).json({ error: 'restore_failed', message: error?.message || 'Version not found.' });
        return;
      }
      res.json(data);
    },
  );

  // Reusable Custom Templates
  app.get('/api/templates', auth, async (req: AuthenticatedRequest, res) => {
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('templates')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ templates: data ?? [] });
  });

  app.post('/api/templates', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const parsed = customTemplateCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('templates')
      .insert({
        user_id: req.user!.id,
        name: parsed.data.name,
        description: parsed.data.description,
        category: parsed.data.category,
        page_type: parsed.data.page_type,
        trim_size: parsed.data.trim_size,
        layout_schema: parsed.data.layout_schema,
        is_system: false,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(500).json({ error: 'create_failed', message: 'Could not save template.' });
      return;
    }
    res.status(201).json({ template: data });
  });

  app.delete('/api/templates/:templateId', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const tplParsed = uuidParamSchema.safeParse(req.params.templateId);
    if (!tplParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { error } = await client
      .from('templates')
      .delete()
      .eq('id', tplParsed.data)
      .eq('user_id', req.user!.id)
      .eq('is_system', false);
    if (error) {
      res.status(500).json({ error: 'delete_failed' });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // Phase 7 — Cover Studio & Vector PDF Production
  // =========================================================================

  const localPdfRequestSchema = z
    .object({
      export_type: z.enum(['interior_pdf', 'cover_pdf']),
      include_proof_guides: z.boolean().optional().default(false),
      page_count_override: z.number().int().min(24).max(828).nullable().optional(),
      reading_direction: readingDirectionEnum.optional().default('ltr'),
      creation_date: z.string().datetime().optional(),
      book: z.object({
        title: z.string().trim().min(1).max(200),
        subtitle: z.string().max(300).optional(),
        description: z.string().max(2000).optional(),
        author_name: z.string().max(160).optional(),
        publisher_name: z.string().max(160).optional(),
        keywords: z.array(z.string().max(80)).max(20).optional(),
        book_format: z.enum(['paperback', 'hardcover', 'ebook']),
        interior_type: z.enum(['black_and_white', 'standard_color', 'premium_color']),
        paper_type: z.enum(['white', 'cream']),
        ink_type: z.enum(['black', 'color']),
        trim_size: z.string().min(1).max(40),
        target_page_count: z.number().int().min(24).max(828),
        bleed_config: z.enum(['no_bleed', 'bleed']),
      }),
      pages: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            page_number: z.number().int().min(1).max(828),
            title: z.string().max(200).optional(),
            bleed_enabled: z.boolean().nullable().optional(),
            background_spec: z.record(z.string(), z.unknown()).nullable().optional(),
          }),
        )
        .max(828)
        .optional()
        .default([]),
      elementsByPage: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).optional().default({}),
      cover: z
        .object({
          background_spec: coverBackgroundSchema.optional(),
          elements: z.array(coverElementSchema).max(120).optional(),
          include_barcode_zone: z.boolean().optional(),
        })
        .optional(),
      images: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            mimeType: z.string().min(1).max(80),
            base64: z.string().min(1).max(15_000_000),
            widthPx: z.number().int().positive().nullable().optional(),
            heightPx: z.number().int().positive().nullable().optional(),
            title: z.string().max(160).optional(),
          }),
        )
        .max(40)
        .optional()
        .default([]),
    })
    .strict();

  function slugifyExportFileName(title: string, exportType: string, versionNumber: number): string {
    const clean = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const kind = exportType === 'cover_pdf' ? 'cover' : 'interior';
    return `${clean || 'myboo-book'}-${kind}-v${versionNumber}.pdf`;
  }

  function bookToKdpSpec(book: Record<string, unknown>): KdpSpecInput {
    return {
      book_format: (book.book_format as KdpSpecInput['book_format']) || 'paperback',
      interior_type: (book.interior_type as KdpSpecInput['interior_type']) || 'black_and_white',
      paper_type: (book.paper_type as KdpSpecInput['paper_type']) || 'white',
      ink_type: (book.ink_type as KdpSpecInput['ink_type']) || 'black',
      trim_size: typeof book.trim_size === 'string' ? book.trim_size : '8.5x11',
      target_page_count: Number(book.target_page_count) || 80,
      bleed_config: (book.bleed_config as KdpSpecInput['bleed_config']) || 'no_bleed',
    };
  }

  function bookToPdfInput(book: Record<string, unknown>): BookForPdf {
    return {
      title: typeof book.title === 'string' ? book.title : 'Untitled Book',
      subtitle: typeof book.subtitle === 'string' ? book.subtitle : '',
      author_name: typeof book.author_name === 'string' ? book.author_name : '',
      publisher_name: typeof book.publisher_name === 'string' ? book.publisher_name : '',
      keywords: Array.isArray(book.keywords) ? (book.keywords as string[]) : [],
      ...bookToKdpSpec(book),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function loadSignedIllustrationRows(client: any, bookId: string) {
    const { data: illustrations } = await client
      .from('illustrations')
      .select('*')
      .eq('book_id', bookId)
      .order('created_at', { ascending: false });
    const rows = Array.isArray(illustrations) ? illustrations : [];
    const results = [];
    for (const row of rows) {
      let signedUrl: string | null = null;
      if (typeof row.storage_path === 'string' && row.storage_path) {
        const { data: signed } = await client.storage
          .from(cfg.assetsBucket)
          .createSignedUrl(row.storage_path, 3600);
        signedUrl = signed?.signedUrl ?? null;
      }
      results.push({ ...row, signed_url: signedUrl });
    }
    return results;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function downloadImagesById(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client: any,
    bookId: string,
    neededIds: Set<string>,
  ): Promise<Map<string, PdfImageAssetInput>> {
    const map = new Map<string, PdfImageAssetInput>();
    if (neededIds.size === 0) return map;
    const { data: rows } = await client
      .from('illustrations')
      .select('id, storage_path, mime_type, width_px, height_px, title')
      .eq('book_id', bookId)
      .in('id', Array.from(neededIds));
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row?.storage_path) continue;
      const { data: blob, error } = await client.storage
        .from(cfg.assetsBucket)
        .download(row.storage_path);
      if (error || !blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      map.set(row.id, {
        id: row.id,
        mimeType: typeof row.mime_type === 'string' ? row.mime_type : 'application/octet-stream',
        bytes,
        widthPx: typeof row.width_px === 'number' ? row.width_px : null,
        heightPx: typeof row.height_px === 'number' ? row.height_px : null,
        title: typeof row.title === 'string' ? row.title : undefined,
      });
    }
    return map;
  }

  app.get('/api/books/:id/cover', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book, error: bookError } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (bookError || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const [{ data: cover }, { count: pageCount }, illustrations] = await Promise.all([
      client
        .from('book_covers')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      client
        .from('book_pages')
        .select('id', { count: 'exact', head: true })
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id),
      loadSignedIllustrationRows(client, idParsed.data),
    ]);

    const spec = bookToKdpSpec(book);
    const pageCountOverride =
      cover && typeof cover.page_count_override === 'number' ? cover.page_count_override : null;
    const geometry = computeCoverWrapGeometry(spec, pageCountOverride);
    const defaultElements = createDefaultCoverElements(
      {
        title: book.title,
        subtitle: book.subtitle ?? '',
        description: book.description ?? '',
        author_name: book.author_name ?? '',
        publisher_name: book.publisher_name ?? '',
      },
      geometry,
    );
    const elementsForReport = (cover?.elements as CoverElement[] | undefined) ?? defaultElements;
    const validationReport = validateCoverDesign({
      spec,
      elements: elementsForReport,
      includeBarcodeZone: cover ? Boolean(cover.include_barcode_zone) : true,
      pageCountOverride,
    });

    res.json({
      cover: cover ?? null,
      geometry,
      validationReport,
      illustrations,
      defaultElements,
      actualPageCount: pageCount ?? 0,
    });
  });

  app.put('/api/books/:id/cover', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = coverSaveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error: bookError } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (bookError || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    // Cross-book illustration ownership check
    const elementsToSave = parsed.data.elements ?? [];
    const referencedIllustrationIds = Array.from(
      new Set(
        elementsToSave
          .map((el) => el.illustration_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    if (referencedIllustrationIds.length > 0) {
      const { data: validIlls, error: illErr } = await client
        .from('illustrations')
        .select('id')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .in('id', referencedIllustrationIds);
      const validIds = new Set((validIlls ?? []).map((r: { id: string }) => r.id));
      if (illErr || referencedIllustrationIds.some((id) => !validIds.has(id))) {
        res.status(404).json({
          error: 'illustration_not_found',
          message: 'One or more referenced illustrations do not belong to this book.',
        });
        return;
      }
    }

    const spec = bookToKdpSpec(book);
    const { data: existingCover } = await client
      .from('book_covers')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const effectiveElements =
      parsed.data.elements ??
      (existingCover?.elements as CoverElement[] | undefined) ??
      createDefaultCoverElements(
        {
          title: book.title,
          subtitle: book.subtitle ?? '',
          description: book.description ?? '',
          author_name: book.author_name ?? '',
          publisher_name: book.publisher_name ?? '',
        },
        computeCoverWrapGeometry(spec, parsed.data.page_count_override ?? existingCover?.page_count_override ?? null),
      );

    const effectiveBarcode =
      parsed.data.include_barcode_zone ??
      (existingCover ? Boolean(existingCover.include_barcode_zone) : true);
    const effectivePageOverride =
      parsed.data.page_count_override !== undefined
        ? parsed.data.page_count_override
        : (existingCover?.page_count_override ?? null);

    const validationReport = validateCoverDesign({
      spec,
      elements: effectiveElements,
      includeBarcodeZone: effectiveBarcode,
      pageCountOverride: effectivePageOverride,
    });

    const rpcPayload: Record<string, unknown> = {
      validation_report: validationReport,
    };
    if (parsed.data.title !== undefined) rpcPayload.title = parsed.data.title;
    if (parsed.data.finish !== undefined) rpcPayload.finish = parsed.data.finish;
    if (parsed.data.background_spec !== undefined) rpcPayload.background_spec = parsed.data.background_spec;
    if (parsed.data.elements !== undefined) rpcPayload.elements = parsed.data.elements;
    if (parsed.data.page_count_override !== undefined) {
      rpcPayload.page_count_override = parsed.data.page_count_override;
    }
    if (parsed.data.include_barcode_zone !== undefined) {
      rpcPayload.include_barcode_zone = parsed.data.include_barcode_zone;
    }

    const { data: saved, error: saveError } = await client.rpc('save_book_cover', {
      p_book_id: idParsed.data,
      p_expected_revision: parsed.data.expected_revision ?? null,
      p_payload: rpcPayload,
    });

    if (saveError) {
      const code = String(saveError.code ?? '');
      const msg = String(saveError.message ?? '');
      if (code === '40001' || /revision conflict/i.test(msg)) {
        const { data: latest } = await client
          .from('book_covers')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        res.status(409).json({
          error: 'revision_conflict',
          message: 'This cover was updated in another session. Review the latest version before saving.',
          currentCover: latest ?? null,
        });
        return;
      }
      if (code === 'P0002') {
        res.status(404).json({ error: 'not_found', message: 'Book not found.' });
        return;
      }
      res.status(500).json({ error: 'save_failed', message: 'Could not save cover.' });
      return;
    }

    res.json({
      cover: saved,
      validationReport,
      geometry: computeCoverWrapGeometry(spec, effectivePageOverride),
    });
  });

  app.get('/api/books/:id/cover/versions', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client
      .from('cover_versions')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }
    res.json({ versions: data ?? [] });
  });

  app.post('/api/books/:id/cover/versions', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = coverVersionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data, error } = await client.rpc('create_cover_version', {
      p_book_id: idParsed.data,
      p_label: parsed.data.label,
      p_summary: parsed.data.summary ?? '',
      p_version_kind: parsed.data.version_kind ?? 'manual',
    });
    if (error || !data) {
      res.status(404).json({ error: 'create_failed', message: error?.message || 'Cover not found.' });
      return;
    }
    res.status(201).json({ version: data });
  });

  app.post(
    '/api/books/:id/cover/versions/:versionId/restore',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !verParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data, error } = await client.rpc('restore_cover_version', {
        p_book_id: idParsed.data,
        p_version_id: verParsed.data,
      });
      if (error || !data) {
        res.status(404).json({ error: 'restore_failed', message: error?.message || 'Cover version not found.' });
        return;
      }
      res.json(data);
    },
  );

  // =========================================================================
  // Phase 8 — PDF Production (Overview, Config, Approval Gate, Exports)
  // =========================================================================

  app.get('/api/books/:id/production/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const state = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!state) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const { data: exportRows } = await client
      .from('exports')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });

    const exportsHistory = (Array.isArray(exportRows) ? exportRows : []).map((row) => ({
      ...row,
      is_outdated: isExportOutdated(
        row as { source_fingerprint?: string | null; ruleset_version?: string | null; created_at?: string | null },
        state.sourceFingerprint,
        state.latestSourceChangeAt,
      ),
      signed_url: null as string | null,
    }));

    const effPageCount =
      typeof state.config.page_count_override === 'number' && state.config.page_count_override >= 24
        ? state.config.page_count_override
        : Number(state.book.target_page_count ?? Math.max(24, state.pages.length || 24));
    const coverGeom = computeCoverWrapGeometry(
      productionConfigToKdpSpec(state.config, effPageCount),
      state.config.page_count_override,
    );

    res.json({
      book: {
        id: state.book.id,
        title: state.book.title,
        subtitle: state.book.subtitle ?? '',
        author_name: state.book.author_name ?? '',
        language: state.book.language ?? '',
        target_page_count: state.book.target_page_count,
        trim_size: state.book.trim_size,
        book_format: state.book.book_format,
        bleed_config: state.book.bleed_config,
        updated_at: state.book.updated_at ?? null,
      },
      config: state.config,
      configPersisted: state.configPersisted,
      configUpdatedAt: state.configUpdatedAt,
      kdpEvaluation: state.kdpEvaluation,
      coverGeometry: coverGeom,
      ruleset: KDP_RULESET_METADATA,
      sourceFingerprint: state.sourceFingerprint,
      sourceRefs: state.sourceRefs,
      latestSourceChangeAt: state.latestSourceChangeAt,
      latestQcReport: state.latestQcReport,
      latestApproval: state.latestApproval,
      gate: state.gate,
      interiorSummary: {
        pageCount: state.pages.length,
        elementCount: state.elements.length,
        illustrationCount: state.illustrations.length,
        latestExport: exportsHistory.find((e) => e.export_type === 'interior_pdf') ?? null,
      },
      coverSummary: {
        hasSavedCover: Boolean(state.cover),
        revisionNumber: typeof state.cover?.revision_number === 'number' ? state.cover.revision_number : null,
        updatedAt: typeof state.cover?.updated_at === 'string' ? state.cover.updated_at : null,
        latestExport: exportsHistory.find((e) => e.export_type === 'cover_pdf') ?? null,
      },
      exports: exportsHistory,
      disclaimer:
        'Amazon KDP Print Previewer remains the mandatory final external validation step before publishing. Hardcover wraparound dimensions are calculated estimates.',
    });
  });

  app.put('/api/books/:id/production/config', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = productionConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book } = await client
      .from('books')
      .select('id, target_page_count')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const cfgInput = parsed.data;
    const effPages =
      typeof cfgInput.page_count_override === 'number' && cfgInput.page_count_override >= 24
        ? cfgInput.page_count_override
        : Number(book.target_page_count ?? 24);
    const kdpEval = evaluateKdpSpecs(productionConfigToKdpSpec(cfgInput, effPages));

    // Never silently substitute unsupported KDP configs for amazon_kdp target
    if (cfgInput.target_platform === 'amazon_kdp' && !kdpEval.isEligible) {
      res.status(422).json({
        error: 'unsupported_production_config',
        message: 'Selected production configuration is not supported under Amazon KDP print rules.',
        kdpEvaluation: kdpEval,
      });
      return;
    }

    const { data: saved, error: upsertErr } = await client
      .from('production_configs')
      .upsert(
        {
          book_id: idParsed.data,
          user_id: req.user!.id,
          book_format: cfgInput.book_format,
          trim_size: cfgInput.trim_size,
          interior_type: cfgInput.interior_type,
          paper_type: cfgInput.paper_type,
          ink_type: cfgInput.ink_type,
          bleed_config: cfgInput.bleed_config,
          page_count_override: cfgInput.page_count_override ?? null,
          reading_direction: cfgInput.reading_direction,
          target_platform: cfgInput.target_platform,
          production_profile: cfgInput.production_profile,
          cover_finish: cfgInput.cover_finish,
          include_barcode_zone: cfgInput.include_barcode_zone,
          include_proof_guides_default: cfgInput.include_proof_guides_default,
        },
        { onConflict: 'book_id' },
      )
      .select('*')
      .single();

    if (upsertErr || !saved) {
      res.status(500).json({
        error: 'config_save_failed',
        message: upsertErr?.message || 'Could not save production configuration. Ensure migration 0009 is applied.',
      });
      return;
    }

    const refreshed = await loadBookProductionState(client, idParsed.data, req.user!.id, cfgInput);
    res.json({
      config: cfgInput,
      saved,
      kdpEvaluation: kdpEval,
      sourceFingerprint: refreshed?.sourceFingerprint ?? null,
      gate: refreshed?.gate ?? null,
    });
  });

  app.post('/api/books/:id/production/approve', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = productionApprovalRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Explicit human review and KDP Previewer acknowledgments are required.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const state = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!state) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    if (!state.gate.canApprove || !state.latestQcReport) {
      const code = !state.gate.kdpValid
        ? 'unsupported_production_config'
        : !state.latestQcReport
          ? 'qc_report_required'
          : (state.latestQcReport.error_count ?? 0) > 0 || state.latestQcReport.readiness_status === 'blocked'
            ? 'qc_blocking_errors'
            : 'qc_report_stale';
      res.status(409).json({
        error: code,
        message: state.gate.blockingReasons[0] ?? 'Book is not ready for production approval.',
        gate: state.gate,
      });
      return;
    }

    // If caller supplied a specific qc_report_id, verify it matches the latest completed report
    if (parsed.data.qc_report_id && parsed.data.qc_report_id !== state.latestQcReport.id) {
      res.status(409).json({
        error: 'qc_report_stale',
        message: 'A newer Quality Control report exists. Review the latest report before approving.',
      });
      return;
    }

    const { data: approval, error: insertErr } = await client
      .from('production_approvals')
      .insert({
        book_id: idParsed.data,
        user_id: req.user!.id,
        qc_report_id: state.latestQcReport.id,
        source_fingerprint: state.sourceFingerprint,
        production_config_snapshot: state.config,
        source_refs: state.sourceRefs,
        ruleset_version: KDP_RULESET_METADATA.version,
        approval_note: parsed.data.approval_note ?? '',
        approved_by_label: req.user!.email ?? req.user!.id,
      })
      .select('*')
      .single();

    if (insertErr || !approval) {
      res.status(500).json({
        error: 'approval_failed',
        message: insertErr?.message || 'Could not record production approval. Ensure migration 0009 is applied.',
      });
      return;
    }

    await client.from('project_activities').insert({
      book_id: idParsed.data,
      user_id: req.user!.id,
      action: 'Production approved for final export',
      summary: `Approved against QC report #${state.latestQcReport.run_number ?? '?'} (${KDP_RULESET_METADATA.version})`,
      metadata: {
        approval_id: approval.id,
        qc_report_id: state.latestQcReport.id,
        source_fingerprint: state.sourceFingerprint,
      },
    });

    const refreshed = await loadBookProductionState(client, idParsed.data, req.user!.id);
    res.status(201).json({
      approval,
      gate: refreshed?.gate ?? null,
      sourceFingerprint: state.sourceFingerprint,
    });
  });

  app.get('/api/books/:id/exports', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const state = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!state) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const { data: rows, error } = await client
      .from('exports')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false });
    if (error) {
      res.status(500).json({ error: 'query_failed' });
      return;
    }

    const exportsWithUrls = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      let signedUrl: string | null = null;
      if (row.status === 'completed' && typeof row.storage_path === 'string' && row.storage_path) {
        const { data: signed } = await client.storage
          .from(cfg.exportsBucket)
          .createSignedUrl(row.storage_path, 3600);
        signedUrl = signed?.signedUrl ?? null;
      }
      exportsWithUrls.push({
        ...row,
        signed_url: signedUrl,
        is_outdated: isExportOutdated(
          row as { source_fingerprint?: string | null; ruleset_version?: string | null; created_at?: string | null },
          state.sourceFingerprint,
          state.latestSourceChangeAt,
        ),
      });
    }
    res.json({ exports: exportsWithUrls, sourceFingerprint: state.sourceFingerprint });
  });

  app.get('/api/books/:id/exports/:exportId/download', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const expParsed = uuidParamSchema.safeParse(req.params.exportId);
    if (!idParsed.success || !expParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: row, error } = await client
      .from('exports')
      .select('*')
      .eq('id', expParsed.data)
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    if (error || !row) {
      res.status(404).json({ error: 'not_found', message: 'Export record not found.' });
      return;
    }
    if (row.status !== 'completed' || !row.storage_path) {
      res.status(409).json({
        error: 'export_not_downloadable',
        message: row.error_message || `Export is in status "${row.status}" and has no downloadable PDF.`,
      });
      return;
    }
    // Verify storage path stays strictly scoped to the authenticated owner & book
    const expectedPrefix = `${req.user!.id}/${idParsed.data}/`;
    if (typeof row.storage_path !== 'string' || !row.storage_path.startsWith(expectedPrefix)) {
      res.status(403).json({ error: 'forbidden_storage_path', message: 'Export path failed ownership check.' });
      return;
    }

    const { data: signed, error: signErr } = await client.storage
      .from(cfg.exportsBucket)
      .createSignedUrl(row.storage_path, 900);
    if (signErr || !signed?.signedUrl) {
      res.status(502).json({
        error: 'signed_url_failed',
        message: 'Could not generate authorized download link for this PDF.',
      });
      return;
    }

    res.json({
      exportId: row.id,
      fileName: row.file_name || `${row.export_type}-v${row.version_number}.pdf`,
      signedUrl: signed.signedUrl,
      expiresInSeconds: 900,
      checksumSha256: row.checksum_sha256 ?? null,
    });
  });

  app.post('/api/books/:id/exports', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = productionExportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const state = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!state) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const {
      export_type,
      mode,
      include_proof_guides,
      page_count_override,
      reading_direction,
    } = parsed.data;
    const isFinal = mode === 'final';

    const hasReadingDirOverride =
      reading_direction !== undefined && reading_direction !== state.config.reading_direction;
    const hasPageOverride =
      page_count_override !== undefined &&
      (page_count_override ?? null) !== (state.config.page_count_override ?? null);

    // Final exports MUST use precisely the saved & approved production configuration.
    if (isFinal && (hasReadingDirOverride || hasPageOverride)) {
      const fields: string[] = [];
      if (hasReadingDirOverride) fields.push('reading_direction');
      if (hasPageOverride) fields.push('page_count_override');
      res.status(422).json({
        error: 'unapproved_export_override',
        message: `Final exports cannot override ${fields.join(' or ')}. Save the updated production configuration, re-run Quality Control if needed, and re-approve before exporting a final PDF.`,
        overriddenFields: fields,
      });
      return;
    }

    // For proof exports with temporary overrides, recompute the full effective state
    // so stored production_config, source_fingerprint, source_refs, and PDF bytes all agree.
    let exportState = state;
    if (!isFinal && (hasReadingDirOverride || hasPageOverride)) {
      const proofConfig = {
        ...state.config,
        ...(reading_direction !== undefined ? { reading_direction } : {}),
        ...(page_count_override !== undefined ? { page_count_override: page_count_override ?? null } : {}),
      };
      const recomputed = await loadBookProductionState(client, idParsed.data, req.user!.id, proofConfig);
      if (!recomputed) {
        res.status(404).json({ error: 'not_found', message: 'Book not found.' });
        return;
      }
      exportState = recomputed;
    }

    const effectiveConfig = exportState.config;
    const effectiveReadingDirection = effectiveConfig.reading_direction;

    // Server-enforced Phase 8 Production Approval Gate for Final Exports
    if (isFinal) {
      if (include_proof_guides) {
        res.status(422).json({
          error: 'proof_guides_in_final',
          message: 'Turn off proof guide overlays before generating a final print-ready export.',
        });
        return;
      }
      if (!exportState.gate.canExportFinal) {
        const errorCode =
          exportState.gate.state === 'config_invalid'
            ? 'unsupported_production_config'
            : exportState.gate.state === 'qc_missing'
              ? 'qc_report_required'
              : exportState.gate.state === 'qc_blocked'
                ? 'qc_blocking_errors'
                : exportState.gate.state === 'qc_stale'
                  ? 'qc_report_stale'
                  : exportState.gate.state === 'approval_stale'
                    ? 'approval_stale'
                    : 'production_approval_required';
        res.status(409).json({
          error: errorCode,
          message:
            exportState.gate.blockingReasons[0] ??
            'Final export is blocked until Quality Control passes and human approval is recorded.',
          gate: exportState.gate,
        });
        return;
      }
    }

    const book = exportState.book;
    const bookSpecForPdf: BookForPdf = {
      ...bookToPdfInput(book),
      book_format: effectiveConfig.book_format,
      interior_type: effectiveConfig.interior_type,
      paper_type: effectiveConfig.paper_type,
      ink_type: effectiveConfig.ink_type,
      trim_size: effectiveConfig.trim_size,
      bleed_config: effectiveConfig.bleed_config,
      target_page_count:
        typeof effectiveConfig.page_count_override === 'number' && effectiveConfig.page_count_override >= 24
          ? effectiveConfig.page_count_override
          : Number(book.target_page_count ?? 24),
    };

    const createdFromRevision =
      export_type === 'cover_pdf' && typeof exportState.cover?.revision_number === 'number'
        ? exportState.cover.revision_number
        : null;

    // Atomically reserve sequential version number via Phase 8 RPC — FAIL CLOSED on any error.
    // Never fall back to a non-atomic MAX(version_number)+1 calculation.
    const rpcStart = await client.rpc('start_production_export', {
      p_book_id: idParsed.data,
      p_export_type: export_type,
      p_trim_size: effectiveConfig.trim_size,
      p_production_config: effectiveConfig,
      p_source_fingerprint: exportState.sourceFingerprint,
      p_source_refs: exportState.sourceRefs,
      p_qc_report_id: exportState.latestQcReport?.id ?? null,
      p_approval_id: isFinal ? (exportState.latestApproval?.id ?? null) : null,
      p_is_final: isFinal,
      p_ruleset_version: KDP_RULESET_METADATA.version,
      p_created_from_revision: createdFromRevision,
    });

    const reservedRaw = rpcStart.data as Record<string, unknown> | null;
    if (
      rpcStart.error ||
      !reservedRaw ||
      typeof reservedRaw.id !== 'string' ||
      !reservedRaw.id ||
      typeof reservedRaw.version_number !== 'number' ||
      !Number.isInteger(reservedRaw.version_number) ||
      reservedRaw.version_number < 1
    ) {
      const code = String(rpcStart.error?.code ?? '');
      const status =
        code === '42501'
          ? 401
          : code === 'P0002'
            ? 404
            : code === '22023'
              ? 400
              : 503;
      res.status(status).json({
        error: 'export_reservation_failed',
        message:
          rpcStart.error?.message ||
          'Atomic export reservation failed (start_production_export RPC returned no valid reservation). Ensure migration 0009 is applied. No PDF was generated or uploaded.',
      });
      return;
    }

    const reservedId = reservedRaw.id;
    const nextVersion = reservedRaw.version_number;
    const expectedStoragePrefix = `${req.user!.id}/${idParsed.data}/`;
    const storagePath =
      typeof reservedRaw.storage_path === 'string' && reservedRaw.storage_path.startsWith(expectedStoragePrefix)
        ? reservedRaw.storage_path
        : `${req.user!.id}/${idParsed.data}/exports/${export_type}-v${nextVersion}.pdf`;

    const fileName = slugifyExportFileName(
      String(book.title ?? 'myboo-book'),
      export_type,
      nextVersion,
    );

    const recordFailure = async (
      stage: string,
      message: string,
      extra?: { preflightReport?: Record<string, unknown>; validationReport?: Record<string, unknown> },
    ) => {
      const payload: Record<string, unknown> = {
        file_name: fileName,
        status: 'failed',
        failed_stage: stage,
        error_message: message,
        ...(extra?.preflightReport ? { preflight_report: extra.preflightReport } : {}),
        ...(extra?.validationReport ? { validation_report: extra.validationReport } : {}),
      };
      await client
        .from('exports')
        .update(payload)
        .eq('id', reservedId)
        .eq('user_id', req.user!.id);
    };

    try {
      let result: Awaited<ReturnType<typeof generateInteriorPdf>>;

      if (export_type === 'interior_pdf') {
        const elementsByPage: Record<string, DesignerElement[]> = {};
        const neededIds = new Set<string>();
        for (const el of state.elements) {
          const pid = String(el.page_id ?? '');
          if (!elementsByPage[pid]) elementsByPage[pid] = [];
          elementsByPage[pid].push(el as unknown as DesignerElement);
          if (typeof el.illustration_id === 'string' && el.illustration_id) {
            neededIds.add(el.illustration_id);
          }
        }
        const imagesById = await downloadImagesById(client, idParsed.data, neededIds);
        result = await generateInteriorPdf({
          book: bookSpecForPdf,
          pages: state.pages as unknown as PageForPdf[],
          elementsByPage,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: effectiveReadingDirection,
          creationDate: state.deterministicDate,
        });
      } else {
        const effOverride = effectiveConfig.page_count_override ?? (state.cover?.page_count_override as number | null) ?? null;
        const specForCover = productionConfigToKdpSpec(effectiveConfig, bookSpecForPdf.target_page_count);
        const geom = computeCoverWrapGeometry(specForCover, effOverride);
        const bgSpec: CoverBackgroundSpec = (state.cover?.background_spec as CoverBackgroundSpec | undefined) ?? {
          front: '#FAF7F1',
          spine: '#1F1D1A',
          back: '#FAF7F1',
        };
        const coverElements: CoverElement[] =
          Array.isArray(state.cover?.elements) && state.cover.elements.length > 0
            ? (state.cover.elements as CoverElement[])
            : createDefaultCoverElements(
                {
                  title: String(book.title ?? ''),
                  subtitle: String(book.subtitle ?? ''),
                  description: String(book.description ?? ''),
                  author_name: String(book.author_name ?? ''),
                  publisher_name: String(book.publisher_name ?? ''),
                },
                geom,
              );

        const neededIds = new Set<string>();
        for (const el of coverElements) {
          if (typeof el.illustration_id === 'string' && el.illustration_id) {
            neededIds.add(el.illustration_id);
          }
        }
        const imagesById = await downloadImagesById(client, idParsed.data, neededIds);
        result = await generateCoverPdf({
          book: bookSpecForPdf,
          backgroundSpec: bgSpec,
          elements: coverElements,
          includeBarcodeZone: state.cover
            ? Boolean(state.cover.include_barcode_zone)
            : effectiveConfig.include_barcode_zone,
          pageCountOverride: effOverride,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: effectiveReadingDirection,
          creationDate: state.deterministicDate,
        });
      }

      // Real binary PDF preflight inspection on the actual generated PDF bytes
      const preflight = await preflightGeneratedPdf({
        pdfBytes: result.pdfBytes,
        exportType: export_type,
        config: effectiveConfig,
        expectedPageCount: result.pageCount,
        expectedWidthPt: result.expectedWidthPt ?? Math.round(result.widthIn * 72 * 100) / 100,
        expectedHeightPt: result.expectedHeightPt ?? Math.round(result.heightIn * 72 * 100) / 100,
        expectedBleedPt: result.expectedBleedPt,
        embeddedFonts: result.embeddedFonts,
        skippedImageCount: result.skippedImageCount,
        generationWarnings: result.warnings,
        blankPageNumbers: result.blankPageNumbers,
        hasRtlText: result.hasRtlText,
        includeProofGuides: include_proof_guides,
        isFinalExport: isFinal,
      });

      const validationReport = {
        warnings: result.warnings,
        width_in: result.widthIn,
        height_in: result.heightIn,
        embedded_image_count: result.embeddedImageCount,
        skipped_image_count: result.skippedImageCount,
        include_proof_guides,
        reading_direction: effectiveReadingDirection,
        mode: isFinal ? 'final' : 'proof',
      };

      // Block final exports if binary preflight discovered blocking errors
      if (isFinal && preflight.status === 'blocked') {
        const blockMsg =
          preflight.errors[0]?.message ?? 'Generated PDF failed preflight validation and cannot be marked final.';
        await recordFailure('preflight', blockMsg, {
          preflightReport: preflight as unknown as Record<string, unknown>,
          validationReport,
        });
        res.status(422).json({
          error: 'preflight_blocked',
          message: blockMsg,
          preflight,
        });
        return;
      }

      const { error: uploadError } = await client.storage
        .from(cfg.exportsBucket)
        .upload(storagePath, result.pdfBytes, {
          contentType: 'application/pdf',
          upsert: false,
        });
      if (uploadError) {
        const msg = 'Generated PDF could not be uploaded to private export storage.';
        await recordFailure('storage_upload', msg, {
          preflightReport: preflight as unknown as Record<string, unknown>,
          validationReport,
        });
        res.status(502).json({ error: 'storage_upload_failed', message: msg, preflight });
        return;
      }

      const finalFields = {
        file_name: fileName,
        storage_path: storagePath,
        page_count: result.pageCount,
        trim_size: effectiveConfig.trim_size,
        file_size_bytes: result.fileSizeBytes,
        checksum_sha256: result.sha256,
        ruleset_version: result.rulesetVersion,
        created_from_revision: createdFromRevision,
        production_config: effectiveConfig,
        source_fingerprint: exportState.sourceFingerprint,
        source_refs: exportState.sourceRefs,
        qc_report_id: exportState.latestQcReport?.id ?? null,
        approval_id: isFinal ? (exportState.latestApproval?.id ?? null) : null,
        preflight_report: preflight,
        validation_report: validationReport,
        is_final: isFinal,
        status: 'completed',
        failed_stage: null,
        error_message: null,
        completed_at: new Date().toISOString(),
      };

      const saveRes = await client
        .from('exports')
        .update(finalFields)
        .eq('id', reservedId)
        .eq('user_id', req.user!.id)
        .select('*')
        .single();

      if (saveRes.error || !saveRes.data) {
        res.status(500).json({ error: 'record_failed', message: 'PDF uploaded but export record could not be saved.' });
        return;
      }

      const inserted = saveRes.data;
      const { data: signed } = await client.storage
        .from(cfg.exportsBucket)
        .createSignedUrl(storagePath, 3600);

      await client.from('project_activities').insert({
        book_id: idParsed.data,
        user_id: req.user!.id,
        action: `${isFinal ? 'Final' : 'Proof'} ${export_type === 'cover_pdf' ? 'Cover' : 'Interior'} PDF exported`,
        summary: `Generated ${fileName} (${result.pageCount} page${result.pageCount === 1 ? '' : 's'}, ${Math.round(result.fileSizeBytes / 1024)} KB, preflight: ${preflight.status})`,
        metadata: {
          export_id: inserted.id,
          version_number: nextVersion,
          sha256: result.sha256,
          mode: isFinal ? 'final' : 'proof',
          preflight_status: preflight.status,
          source_fingerprint: exportState.sourceFingerprint,
        },
      });

      res.status(201).json({
        exportRecord: { ...inserted, signed_url: signed?.signedUrl ?? null, is_outdated: false },
        signedUrl: signed?.signedUrl ?? null,
        warnings: result.warnings,
        preflight,
      });
    } catch (err) {
      if (err instanceof PdfUnsupportedTextError) {
        await recordFailure('text_rendering', err.message);
        res.status(422).json({
          error: 'unsupported_glyphs',
          message: err.message,
          glyphs: err.glyphs,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'PDF generation failed.';
      await recordFailure('generation', msg);
      res.status(500).json({ error: 'pdf_generation_failed', message: msg });
    }
  });

  app.delete('/api/books/:id/exports/:exportId', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const expParsed = uuidParamSchema.safeParse(req.params.exportId);
    if (!idParsed.success || !expParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: existing } = await client
      .from('exports')
      .select('id, storage_path')
      .eq('id', expParsed.data)
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'not_found', message: 'Export not found.' });
      return;
    }
    if (existing.storage_path) {
      await client.storage.from(cfg.exportsBucket).remove([existing.storage_path]);
    }
    const { error } = await client
      .from('exports')
      .delete()
      .eq('id', expParsed.data)
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id);
    if (error) {
      res.status(500).json({ error: 'delete_failed' });
      return;
    }
    res.json({ ok: true });
  });

  // Local-dev-only binary PDF generator (strictly disabled when Supabase is configured)
  app.post('/api/exports/local-pdf', uploadJsonParser, writeLimiter, async (req, res) => {
    const isSupabaseActive =
      deps.supabaseConfigured !== undefined
        ? deps.supabaseConfigured
        : buildPublicStatus(cfg).supabase.configured;
    if (isSupabaseActive) {
      res.status(403).json({
        error: 'local_export_disabled',
        message: 'Unauthenticated local PDF export is disabled when Supabase is configured. Use POST /api/books/:id/exports.',
      });
      return;
    }

    const parsed = localPdfRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }

    const {
      export_type,
      include_proof_guides,
      page_count_override,
      reading_direction,
      creation_date,
      book,
      pages,
      elementsByPage,
      cover,
      images,
    } = parsed.data;
    const deterministicCreationDate = creation_date ? new Date(creation_date) : new Date('2026-01-01T00:00:00.000Z');

    const imagesById = new Map<string, PdfImageAssetInput>();
    for (const img of images) {
      try {
        const bytes = new Uint8Array(Buffer.from(img.base64, 'base64'));
        imagesById.set(img.id, {
          id: img.id,
          mimeType: img.mimeType,
          bytes,
          widthPx: img.widthPx ?? null,
          heightPx: img.heightPx ?? null,
          title: img.title,
        });
      } catch {
        // Skip invalid base64 payload gracefully; pdfEngine will report a warning
      }
    }

    try {
      let result: Awaited<ReturnType<typeof generateInteriorPdf>>;
      if (export_type === 'interior_pdf') {
        result = await generateInteriorPdf({
          book,
          pages: pages as PageForPdf[],
          elementsByPage: elementsByPage as unknown as Record<string, DesignerElement[]>,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: reading_direction,
          creationDate: deterministicCreationDate,
        });
      } else {
        const geom = computeCoverWrapGeometry(
          {
            book_format: book.book_format,
            interior_type: book.interior_type,
            paper_type: book.paper_type,
            ink_type: book.ink_type,
            trim_size: book.trim_size,
            target_page_count: book.target_page_count,
            bleed_config: book.bleed_config,
          },
          page_count_override ?? null,
        );
        const bgSpec: CoverBackgroundSpec = cover?.background_spec ?? {
          front: '#FAF7F1',
          spine: '#1F1D1A',
          back: '#FAF7F1',
        };
        const coverElements: CoverElement[] =
          cover?.elements && cover.elements.length > 0
            ? cover.elements
            : createDefaultCoverElements(
                {
                  title: book.title,
                  subtitle: book.subtitle ?? '',
                  description: book.description ?? '',
                  author_name: book.author_name ?? '',
                  publisher_name: book.publisher_name ?? '',
                },
                geom,
              );
        result = await generateCoverPdf({
          book,
          backgroundSpec: bgSpec,
          elements: coverElements,
          includeBarcodeZone: cover?.include_barcode_zone ?? true,
          pageCountOverride: page_count_override ?? null,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: reading_direction,
          creationDate: deterministicCreationDate,
        });
      }

      const localConfig = {
        ...buildDefaultProductionConfigFromBook(book),
        reading_direction,
        page_count_override: page_count_override ?? null,
      };
      const preflight = await preflightGeneratedPdf({
        pdfBytes: result.pdfBytes,
        exportType: export_type,
        config: localConfig,
        expectedPageCount: result.pageCount,
        expectedWidthPt: result.expectedWidthPt ?? Math.round(result.widthIn * 72 * 100) / 100,
        expectedHeightPt: result.expectedHeightPt ?? Math.round(result.heightIn * 72 * 100) / 100,
        expectedBleedPt: result.expectedBleedPt,
        embeddedFonts: result.embeddedFonts,
        skippedImageCount: result.skippedImageCount,
        generationWarnings: result.warnings,
        blankPageNumbers: result.blankPageNumbers,
        hasRtlText: result.hasRtlText,
        includeProofGuides: include_proof_guides,
        isFinalExport: false,
      });

      const fileName = slugifyExportFileName(book.title, export_type, 1);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('X-MyBoo-Export-Sha256', result.sha256);
      res.setHeader('X-MyBoo-Export-Page-Count', String(result.pageCount));
      res.setHeader('X-MyBoo-Export-Width-In', String(result.widthIn));
      res.setHeader('X-MyBoo-Export-Height-In', String(result.heightIn));
      res.setHeader('X-MyBoo-Export-Ruleset', result.rulesetVersion);
      res.setHeader('X-MyBoo-Export-Filename', fileName);
      res.setHeader(
        'X-MyBoo-Export-Warnings',
        encodeURIComponent(JSON.stringify(result.warnings.slice(0, 20))),
      );
      res.setHeader(
        'X-MyBoo-Export-Preflight',
        encodeURIComponent(
          JSON.stringify({
            status: preflight.status,
            errorCount: preflight.errorCount,
            warningCount: preflight.warningCount,
            infoCount: preflight.infoCount,
            humanReviewCount: preflight.humanReviewCount,
            pdfOpensCleanly: preflight.pdfOpensCleanly,
            pageSizeConsistent: preflight.pageSizeConsistent,
            hasEmbeddedFonts: preflight.hasEmbeddedFonts,
            errors: preflight.errors.slice(0, 10),
            warnings: preflight.warnings.slice(0, 10),
            humanReview: preflight.humanReview.slice(0, 6),
          }),
        ),
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-MyBoo-Export-Sha256, X-MyBoo-Export-Page-Count, X-MyBoo-Export-Width-In, X-MyBoo-Export-Height-In, X-MyBoo-Export-Ruleset, X-MyBoo-Export-Filename, X-MyBoo-Export-Warnings, X-MyBoo-Export-Preflight',
      );
      res.status(200).send(Buffer.from(result.pdfBytes));
    } catch (err) {
      if (err instanceof PdfUnsupportedTextError) {
        res.status(422).json({
          error: 'unsupported_glyphs',
          message: err.message,
          glyphs: err.glyphs,
        });
        return;
      }
      res.status(500).json({
        error: 'pdf_generation_failed',
        message: err instanceof Error ? err.message : 'PDF generation failed.',
      });
    }
  });

  // ===========================================================================
  // Phase 7 — Quality Control (Dashboard, Profiles, Immutable History, AI Review)
  // ===========================================================================

  const fingerprintParamSchema = z.string().trim().min(3).max(240);

  function parseProfileRow(row: { profile_id?: string; profile_name?: string; config?: Record<string, unknown> } | null | undefined): QcProfileConfig {
    if (!row) return { ...BUILT_IN_QC_PROFILES.kdp_print_strict };
    const candidate = {
      ...resolveQcProfile(row.profile_id),
      ...(row.config ?? {}),
      ...(row.profile_id ? { profile_id: row.profile_id } : {}),
      ...(row.profile_name ? { profile_name: row.profile_name } : {}),
    };
    const parsed = qcProfileConfigSchema.safeParse(candidate);
    return parsed.success ? parsed.data : resolveQcProfile(row.profile_id);
  }

  app.get('/api/books/:id/qc/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error: bookErr } = await client
      .from('books')
      .select('id, title')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (bookErr || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const [{ data: profileRow }, { data: reports }, { data: states }, { data: suggestions }] =
      await Promise.all([
        client
          .from('qc_profiles')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle(),
        client
          .from('validation_reports')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .order('created_at', { ascending: false })
          .limit(30),
        client
          .from('qc_finding_states')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id),
        client
          .from('qc_suggestions')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .order('created_at', { ascending: false })
          .limit(60),
      ]);

    const advisor = getQcAdvisor();
    res.json({
      profile: parseProfileRow(profileRow),
      builtInProfiles: Object.values(BUILT_IN_QC_PROFILES),
      latestReport: Array.isArray(reports) && reports.length > 0 ? reports[0] : null,
      history: Array.isArray(reports) ? reports : [],
      findingStates: Array.isArray(states) ? states : [],
      suggestions: Array.isArray(suggestions) ? suggestions : [],
      aiAdvisor: {
        provider: advisor.name,
        model: advisor.model,
        configured: advisor.isConfigured(),
      },
    });
  });

  app.put('/api/books/:id/qc/profile', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = qcProfileConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const { data: saved, error } = await client
      .from('qc_profiles')
      .upsert(
        {
          book_id: idParsed.data,
          user_id: req.user!.id,
          profile_id: parsed.data.profile_id,
          profile_name: parsed.data.profile_name,
          config: parsed.data,
        },
        { onConflict: 'book_id' },
      )
      .select('*')
      .single();

    if (error || !saved) {
      res.status(500).json({ error: 'save_failed', message: 'Could not save QC profile.' });
      return;
    }

    res.json({ profile: parseProfileRow(saved) });
  });

  app.post('/api/books/:id/qc/run', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const bodyParsed = qcRunRequestSchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: bodyParsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book, error: bookErr } = await client
      .from('books')
      .select('*')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (bookErr || !book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const [
      { data: profileRow },
      { data: findingStates },
      { data: researchRows },
      { data: planRow },
      { data: continuityRow },
      { data: visualRefRows },
      { data: draftRows },
      { data: illustrationRows },
      { data: pageRows },
      { data: elementRows },
      { data: coverRow },
    ] = await Promise.all([
      client.from('qc_profiles').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client.from('qc_finding_states').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id),
      client.from('research_records').select('id, title, source_type, source_url, verification_status, summary').eq('book_id', idParsed.data).eq('user_id', req.user!.id),
      client.from('book_plans').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client.from('book_continuity').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
      client.from('character_visual_references').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id),
      client.from('writer_drafts').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id),
      client.from('illustrations').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id),
      client.from('book_pages').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).order('page_number', { ascending: true }),
      client.from('page_elements').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).order('z_index', { ascending: true }),
      client.from('book_covers').select('*').eq('book_id', idParsed.data).eq('user_id', req.user!.id).maybeSingle(),
    ]);

    let activeProfile = bodyParsed.data.profile_id
      ? resolveQcProfile(bodyParsed.data.profile_id)
      : parseProfileRow(profileRow);
    if (bodyParsed.data.profile_override) {
      const merged = qcProfileConfigSchema.safeParse({
        ...activeProfile,
        ...bodyParsed.data.profile_override,
      });
      if (merged.success) activeProfile = merged.data;
    }

    const elementsByPage = new Map<string, DesignerElement[]>();
    for (const el of Array.isArray(elementRows) ? elementRows : []) {
      const pid = String(el.page_id ?? '');
      if (!elementsByPage.has(pid)) elementsByPage.set(pid, []);
      elementsByPage.get(pid)!.push(el as DesignerElement);
    }

    const pages: QcPageInput[] = (Array.isArray(pageRows) ? pageRows : []).map((p) => ({
      id: String(p.id),
      page_number: Number(p.page_number ?? 1),
      title: String(p.title ?? 'Untitled Page'),
      page_type: p.page_type ?? null,
      approval_status: p.approval_status ?? null,
      bleed_enabled: typeof p.bleed_enabled === 'boolean' ? p.bleed_enabled : null,
      page_width_pt: typeof p.page_width_pt === 'number' ? p.page_width_pt : null,
      page_height_pt: typeof p.page_height_pt === 'number' ? p.page_height_pt : null,
      elements: elementsByPage.get(String(p.id)) ?? [],
    }));

    const characters: QcCharacterInput[] = Array.isArray(continuityRow?.characters)
      ? (continuityRow.characters as QcCharacterInput[])
      : [];

    const cover: QcCoverInput | null = coverRow
      ? {
          id: String(coverRow.id),
          title: coverRow.title ?? null,
          finish: coverRow.finish ?? null,
          elements: Array.isArray(coverRow.elements) ? (coverRow.elements as CoverElement[]) : [],
          include_barcode_zone: Boolean(coverRow.include_barcode_zone),
          page_count_override:
            typeof coverRow.page_count_override === 'number' ? coverRow.page_count_override : null,
        }
      : null;

    const report = evaluateBookQuality({
      book: {
        id: String(book.id),
        title: String(book.title ?? ''),
        subtitle: book.subtitle ?? null,
        author_name: book.author_name ?? null,
        description: book.description ?? null,
        book_format: book.book_format ?? 'paperback',
        interior_type: book.interior_type ?? 'black_and_white',
        paper_type: book.paper_type ?? 'white',
        ink_type: book.ink_type ?? 'black',
        trim_size: book.trim_size ?? '8.5x11',
        target_page_count: Number(book.target_page_count ?? 80),
        bleed_config: book.bleed_config ?? 'no_bleed',
        target_age_group: book.target_age_group ?? null,
        language: book.language ?? 'English',
        status: book.status ?? null,
      },
      research: (Array.isArray(researchRows) ? researchRows : []) as QcResearchInput[],
      plan: (planRow ?? null) as QcPlanInput | null,
      characters,
      visualRefs: (Array.isArray(visualRefRows) ? visualRefRows : []) as QcVisualRefInput[],
      drafts: (Array.isArray(draftRows) ? draftRows : []) as QcWriterDraftInput[],
      illustrations: (Array.isArray(illustrationRows) ? illustrationRows : []) as QcIllustrationInput[],
      pages,
      cover,
      profile: activeProfile,
      findingStates: (Array.isArray(findingStates) ? findingStates : []) as QcFindingStateRecord[],
      unsupportedGlyphsChecker: (samples) => {
        const hitMap = new Map<string, { char: string; codePoint: string; count: number; pageNumber?: number; elementId?: string }>();
        for (const s of samples) {
          const misses = findUnsupportedGlyphs(s.text, 'sans', {
            pageNumber: s.pageNumber,
            elementId: s.elementId,
          });
          for (const m of misses) {
            const prev = hitMap.get(m.codePoint);
            if (prev) prev.count += m.count;
            else hitMap.set(m.codePoint, { ...m });
          }
        }
        return [...hitMap.values()];
      },
    });

    const { data: persisted, error: rpcErr } = await client.rpc('record_validation_report', {
      p_book_id: idParsed.data,
      p_report: {
        ruleset_version: report.rulesetVersion,
        profile_id: report.profileId,
        profile_config: report.profileConfig,
        readiness_status: report.readinessStatus,
        blocking_reasons: report.blockingReasons,
        passed_count: report.passedCount,
        warning_count: report.warningCount,
        error_count: report.errorCount,
        info_count: report.infoCount,
        summary: report.summary,
        findings: report.findings,
        source_snapshot_meta: report.sourceSnapshotMeta,
      },
    });

    if (rpcErr || !persisted) {
      res.status(500).json({
        error: 'qc_persist_failed',
        message: 'Quality check ran but immutable report history could not be saved.',
      });
      return;
    }

    res.status(201).json({ report, historyEntry: persisted });
  });

  app.patch(
    '/api/books/:id/qc/findings/:fingerprint',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const fpParsed = fingerprintParamSchema.safeParse(decodeURIComponent(req.params.fingerprint ?? ''));
      if (!idParsed.success || !fpParsed.success) {
        res.status(400).json({ error: 'invalid_params' });
        return;
      }
      const parsed = qcFindingActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('id')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found.' });
        return;
      }

      const { data: saved, error } = await client
        .from('qc_finding_states')
        .upsert(
          {
            book_id: idParsed.data,
            user_id: req.user!.id,
            fingerprint: fpParsed.data,
            status: parsed.data.status,
            dismiss_reason: parsed.data.status === 'dismissed' ? parsed.data.reason : '',
            resolution_note: parsed.data.resolution_note ?? '',
            finding_title: parsed.data.finding_title ?? '',
            module: parsed.data.module ?? null,
            severity: parsed.data.severity ?? null,
            reviewed_at: parsed.data.status === 'open' ? null : new Date().toISOString(),
          },
          { onConflict: 'book_id,fingerprint' },
        )
        .select('*')
        .single();

      if (error || !saved) {
        res.status(500).json({ error: 'save_failed', message: 'Could not update finding status.' });
        return;
      }

      res.json({ findingState: saved });
    },
  );

  app.post(
    '/api/books/:id/qc/findings/:fingerprint/suggest',
    aiGenerationLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const fpParsed = fingerprintParamSchema.safeParse(decodeURIComponent(req.params.fingerprint ?? ''));
      if (!idParsed.success || !fpParsed.success) {
        res.status(400).json({ error: 'invalid_params' });
        return;
      }
      const parsed = qcSuggestRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: book } = await client
        .from('books')
        .select('id, title, target_age_group, language')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!book) {
        res.status(404).json({ error: 'not_found', message: 'Book not found.' });
        return;
      }

      const advisor = getQcAdvisor();
      if (!advisor.isConfigured()) {
        res.status(503).json({
          error: 'provider_not_configured',
          message: 'No server-side AI provider key (GEMINI_API_KEY) is configured for QC suggestions.',
        });
        return;
      }

      try {
        const result = await advisor.suggestImprovement({
          bookTitle: String(book.title ?? ''),
          targetAgeGroup: String(book.target_age_group ?? '4–8'),
          language: String(book.language ?? 'English'),
          module: parsed.data.module,
          severity: parsed.data.severity,
          findingTitle: parsed.data.finding_title,
          findingMessage: parsed.data.finding_message,
          contextExcerpt: parsed.data.context_excerpt,
        });

        const { data: inserted, error: insertErr } = await client
          .from('qc_suggestions')
          .insert({
            book_id: idParsed.data,
            user_id: req.user!.id,
            finding_fingerprint: fpParsed.data,
            finding_title: parsed.data.finding_title,
            module: parsed.data.module,
            severity: parsed.data.severity,
            status: 'pending',
            proposal: result.proposal,
            provider: result.provider,
            model: result.model,
            decision_note: '',
          })
          .select('*')
          .single();

        if (insertErr || !inserted) {
          res.status(500).json({ error: 'save_failed', message: 'Suggestion generated but could not be saved.' });
          return;
        }

        res.status(201).json({ suggestion: inserted });
      } catch (err) {
        if (err instanceof WriterProviderError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          error: 'suggestion_failed',
          message: err instanceof Error ? err.message : 'Could not generate improvement suggestion.',
        });
      }
    },
  );

  app.post(
    '/api/books/:id/qc/suggestions/:suggestionId/review',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sugParsed = uuidParamSchema.safeParse(req.params.suggestionId);
      if (!idParsed.success || !sugParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = qcSuggestionReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { data: updated, error } = await client
        .from('qc_suggestions')
        .update({
          status: parsed.data.decision,
          decision_note: parsed.data.note ?? '',
          reviewed_at: nowIso,
          ...(parsed.data.decision === 'applied' ? { applied_at: nowIso } : {}),
        })
        .eq('id', sugParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('*')
        .maybeSingle();

      if (error) {
        res.status(500).json({ error: 'update_failed', message: 'Could not update suggestion decision.' });
        return;
      }
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'Suggestion not found.' });
        return;
      }

      res.json({ suggestion: updated });
    },
  );

  // ===========================================================================
  // Phase 9 — Publishing Manager Routes (honest manual KDP workflow)
  // ===========================================================================

  const marketplaceCodeParamSchema = z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9._-]+$/i, 'Invalid marketplace code');

  function buildPublishingSnapshot(
    meta: Record<string, unknown> | null,
    book: Record<string, unknown>,
  ) {
    const rawKeywords = Array.isArray(meta?.keywords) ? meta.keywords : [];
    const keywords: KeywordItem[] = rawKeywords
      .map((k) => {
        if (typeof k === 'string') {
          return {
            term: k,
            relevance: 'medium' as const,
            intent: '',
            sourceType: 'user_research' as const,
            sourceNote: '',
            researchedDate: '',
          };
        }
        if (k && typeof k === 'object' && typeof (k as { term?: unknown }).term === 'string') {
          const obj = k as Record<string, unknown>;
          return {
            term: String(obj.term),
            relevance:
              obj.relevance === 'high' || obj.relevance === 'low' ? obj.relevance : ('medium' as const),
            intent: String(obj.intent ?? ''),
            sourceType:
              obj.sourceType === 'sourced' || obj.sourceType === 'ai_suggestion'
                ? obj.sourceType
                : ('user_research' as const),
            sourceNote: String(obj.sourceNote ?? ''),
            researchedDate: String(obj.researchedDate ?? ''),
          };
        }
        return null;
      })
      .filter((k): k is KeywordItem => k !== null);

    const rawCategories = Array.isArray(meta?.categories_detail) ? meta.categories_detail : [];
    const categoriesDetail: CategoryDetail[] = rawCategories
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object' && (c as { path?: unknown }).path))
      .map((c) => ({
        code: String(c.code ?? ''),
        path: String(c.path),
        marketplace: String(c.marketplace ?? meta?.primary_marketplace ?? 'amazon.com'),
        sourceType:
          c.sourceType === 'sourced' || c.sourceType === 'ai_suggestion'
            ? c.sourceType
            : ('user_research' as const),
        note: String(c.note ?? ''),
      }));

    const fallbackCategories =
      categoriesDetail.length === 0 && Array.isArray(meta?.kdp_categories)
        ? (meta.kdp_categories as unknown[])
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((p) => ({
              code: '',
              path: p,
              marketplace: String(meta?.primary_marketplace ?? 'amazon.com'),
              sourceType: 'user_research' as const,
              note: '',
            }))
        : categoriesDetail;

    const publishingProfile: PublishingProfileId =
      meta?.publishing_profile === 'amazon_kdp_hardcover' || meta?.publishing_profile === 'generic_print'
        ? meta.publishing_profile
        : book.book_format === 'hardcover'
          ? 'amazon_kdp_hardcover'
          : 'amazon_kdp_paperback';

    const isbnSource: IsbnSource =
      meta?.isbn_source === 'user_owned' ||
      meta?.isbn_source === 'platform_assigned' ||
      meta?.isbn_source === 'not_required'
        ? meta.isbn_source
        : 'pending';

    return {
      publishing_profile: publishingProfile,
      title: String(meta?.title || book.title || ''),
      subtitle: String(meta?.subtitle ?? book.subtitle ?? ''),
      author_name: String(meta?.author_name || book.author_name || ''),
      contributors: Array.isArray(meta?.contributors) ? meta.contributors : [],
      publisher_imprint: String(meta?.publisher_imprint || book.publisher_name || ''),
      description: String(meta?.description ?? book.description ?? ''),
      reading_age_min:
        typeof meta?.reading_age_min === 'number' ? meta.reading_age_min : null,
      reading_age_max:
        typeof meta?.reading_age_max === 'number' ? meta.reading_age_max : null,
      grade_range: String(meta?.grade_range ?? ''),
      language: String(meta?.language || book.language || 'en'),
      edition_number:
        typeof meta?.edition_number === 'number' && meta.edition_number >= 1 ? meta.edition_number : 1,
      series_name: String(meta?.series_name ?? ''),
      series_volume: String(meta?.series_volume ?? ''),
      planned_publication_date:
        typeof meta?.planned_publication_date === 'string' ? meta.planned_publication_date : null,
      isbn: String(meta?.isbn || book.isbn || ''),
      isbn_source: isbnSource,
      isbn_format: String(meta?.isbn_format ?? ''),
      isbn_assigned_date:
        typeof meta?.isbn_assigned_date === 'string' ? meta.isbn_assigned_date : null,
      keywords,
      categories_detail: fallbackCategories,
      subjects: Array.isArray(meta?.subjects) ? (meta.subjects as string[]) : [],
      primary_marketplace: String(meta?.primary_marketplace || 'amazon.com'),
      pricing_notes: String(meta?.pricing_notes ?? ''),
      ai_disclosure_status: String(meta?.ai_disclosure_status || 'unknown'),
      ai_disclosure_notes: String(meta?.ai_disclosure_notes ?? ''),
      external_book_url: String(meta?.external_book_url ?? ''),
      external_identifier: String(meta?.external_identifier ?? ''),
      publishing_status: String(meta?.publishing_status || 'draft'),
      published_at: typeof meta?.published_at === 'string' ? meta.published_at : null,
      revision_number:
        typeof meta?.revision_number === 'number' && meta.revision_number >= 1 ? meta.revision_number : 1,
      checklist: normalizeChecklist(meta?.checklist),
      updated_at: typeof meta?.updated_at === 'string' ? meta.updated_at : null,
    };
  }

  async function appendMetadataVersion(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client: any,
    bookId: string,
    userId: string,
    snapshot: Record<string, unknown>,
    changeSummary: string,
    sourceKind: 'manual' | 'restore' | 'ai_approved',
  ) {
    const { data: latest } = await client
      .from('publishing_metadata_versions')
      .select('version_number')
      .eq('book_id', bookId)
      .eq('user_id', userId)
      .order('version_number', { ascending: false })
      .limit(1);
    const nextVersion =
      Array.isArray(latest) && latest[0] && typeof latest[0].version_number === 'number'
        ? latest[0].version_number + 1
        : 1;
    const { data: inserted } = await client
      .from('publishing_metadata_versions')
      .insert({
        book_id: bookId,
        user_id: userId,
        version_number: nextVersion,
        change_summary: changeSummary.slice(0, 240),
        snapshot,
        description_text: String(snapshot.description ?? ''),
        source_kind: sourceKind,
      })
      .select('*')
      .single();
    return inserted ?? null;
  }

  app.get('/api/books/:id/publishing/overview', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const prodState = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!prodState) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const [
      { data: metaRow },
      { data: marketplaces },
      { data: statusHistory },
      { data: versions },
      { data: aiSuggestions },
      { data: rawExports },
    ] = await Promise.all([
      client
        .from('publishing_metadata')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      client
        .from('publishing_marketplaces')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('marketplace_code', { ascending: true }),
      client
        .from('publishing_status_history')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(50),
      client
        .from('publishing_metadata_versions')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('version_number', { ascending: false })
        .limit(30),
      client
        .from('publishing_ai_suggestions')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(20),
      client
        .from('exports')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const metadata = buildPublishingSnapshot(
      (metaRow as Record<string, unknown> | null) ?? null,
      prodState.book as unknown as Record<string, unknown>,
    );

    const exportsWithOutdated = (rawExports ?? []).map((exp: Record<string, unknown>) => ({
      ...exp,
      is_outdated: isExportOutdated(exp, prodState.sourceFingerprint, prodState.latestSourceChangeAt),
    }));

    const descriptionAnalysis = analyzeDescriptionQuality(
      metadata.description,
      metadata.reading_age_min,
      metadata.reading_age_max,
    );
    const keywordAnalysis = analyzeKeywords(metadata.keywords, metadata.title, metadata.subtitle);
    const isbnValidation = validateIsbn(metadata.isbn);
    const readiness = evaluatePublishingReadiness({
      publishingProfile: metadata.publishing_profile,
      bookFormat: String(prodState.config.book_format ?? prodState.book.book_format ?? 'paperback'),
      title: metadata.title,
      authorName: metadata.author_name,
      description: metadata.description,
      language: metadata.language,
      readingAgeMin: metadata.reading_age_min,
      readingAgeMax: metadata.reading_age_max,
      isbn: metadata.isbn,
      isbnSource: metadata.isbn_source,
      keywords: metadata.keywords,
      categoriesDetail: metadata.categories_detail,
      aiDisclosureStatus: metadata.ai_disclosure_status,
      kdpValid: prodState.kdpEvaluation.errors.length === 0,
      kdpErrorSummary:
        prodState.kdpEvaluation.errors.length > 0 ? prodState.kdpEvaluation.errors[0].message : null,
      approvalGateState: prodState.gate.state,
      currentSourceFingerprint: prodState.sourceFingerprint,
      exports: exportsWithOutdated,
    });

    const advisor = getPublishingAdvisor();

    res.json({
      book: {
        id: prodState.book.id,
        title: prodState.book.title,
        subtitle: prodState.book.subtitle,
        book_format: prodState.config.book_format ?? prodState.book.book_format,
        trim_size: prodState.config.trim_size ?? prodState.book.trim_size,
        interior_type: prodState.config.interior_type ?? prodState.book.interior_type,
        paper_type: prodState.config.paper_type ?? prodState.book.paper_type,
        ink_type: prodState.config.ink_type ?? prodState.book.ink_type,
        bleed_config: prodState.config.bleed_config ?? prodState.book.bleed_config,
        target_page_count: prodState.book.target_page_count,
      },
      metadata,
      descriptionAnalysis,
      keywordAnalysis,
      isbnValidation,
      readiness,
      production: {
        sourceFingerprint: prodState.sourceFingerprint,
        approvalGateState: prodState.gate.state,
        kdpValid: prodState.kdpEvaluation.errors.length === 0,
        kdpErrors: prodState.kdpEvaluation.errors,
        latestQcReport: prodState.latestQcReport,
        latestApproval: prodState.latestApproval,
        exports: exportsWithOutdated,
      },
      marketplaces: marketplaces ?? [],
      statusHistory: statusHistory ?? [],
      versions: versions ?? [],
      aiSuggestions: aiSuggestions ?? [],
      aiConfigured: advisor.isConfigured(),
      ruleset: KDP_LISTING_RULESET,
      profiles: PUBLISHING_PROFILES,
      supportedMarketplaces: AMAZON_MARKETPLACES,
      manualSubmissionDisclaimer:
        'MyBoo does not connect directly to Amazon KDP upload or publishing APIs. Always download your final PDFs, upload manually in kdp.amazon.com, and validate every page in KDP Print Previewer.',
    });
  });

  app.put('/api/books/:id/publishing/metadata', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = PublishingMetadataUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'validation_failed',
        message: 'Invalid publishing metadata payload.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const { data: book } = await client
      .from('books')
      .select('id, user_id, title, subtitle, author_name, publisher_name, description, language, isbn, book_format')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    // Validate ISBN checksum explicitly if provided
    let normalizedIsbn: string | undefined;
    let isbnFormat: string | undefined;
    if (parsed.data.isbn !== undefined) {
      const check = validateIsbn(parsed.data.isbn);
      if (!check.valid) {
        res.status(422).json({ error: 'invalid_isbn', message: check.error ?? 'Invalid ISBN checksum.' });
        return;
      }
      normalizedIsbn = check.normalized;
      isbnFormat = check.format ?? '';
    }

    // Validate reading age range order
    if (
      parsed.data.reading_age_min !== undefined &&
      parsed.data.reading_age_min !== null &&
      parsed.data.reading_age_max !== undefined &&
      parsed.data.reading_age_max !== null &&
      parsed.data.reading_age_min > parsed.data.reading_age_max
    ) {
      res.status(422).json({
        error: 'invalid_age_range',
        message: 'Minimum reading age cannot exceed maximum reading age.',
      });
      return;
    }

    const { data: existing } = await client
      .from('publishing_metadata')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const current = buildPublishingSnapshot(
      (existing as Record<string, unknown> | null) ?? null,
      book as Record<string, unknown>,
    );

    const nextProfile = parsed.data.publishing_profile ?? current.publishing_profile;
    const profileObj = PUBLISHING_PROFILES.find((p) => p.id === nextProfile);
    if (profileObj && profileObj.platform === 'amazon_kdp' && book.book_format && book.book_format !== profileObj.format) {
      res.status(422).json({
        error: 'profile_format_conflict',
        message: `Publishing profile "${profileObj.label}" conflicts with book format "${book.book_format}". Update the book format or choose a matching profile.`,
      });
      return;
    }

    const { change_summary, ...fields } = parsed.data;
    const categoriesDetail = fields.categories_detail ?? current.categories_detail;
    const nextRow: Record<string, unknown> = {
      book_id: idParsed.data,
      user_id: req.user!.id,
      publishing_profile: nextProfile,
      title: fields.title ?? current.title,
      subtitle: fields.subtitle ?? current.subtitle,
      author_name: fields.author_name ?? current.author_name,
      contributors: fields.contributors ?? current.contributors,
      publisher_imprint: fields.publisher_imprint ?? current.publisher_imprint,
      description: fields.description ?? current.description,
      reading_age_min: fields.reading_age_min !== undefined ? fields.reading_age_min : current.reading_age_min,
      reading_age_max: fields.reading_age_max !== undefined ? fields.reading_age_max : current.reading_age_max,
      grade_range: fields.grade_range ?? current.grade_range,
      language: fields.language ?? current.language,
      edition_number: fields.edition_number ?? current.edition_number,
      series_name: fields.series_name ?? current.series_name,
      series_volume: fields.series_volume ?? current.series_volume,
      planned_publication_date:
        fields.planned_publication_date === ''
          ? null
          : fields.planned_publication_date !== undefined
            ? fields.planned_publication_date
            : current.planned_publication_date,
      isbn: normalizedIsbn !== undefined ? normalizedIsbn : current.isbn,
      isbn_source: fields.isbn_source ?? current.isbn_source,
      isbn_format: isbnFormat !== undefined ? isbnFormat : current.isbn_format,
      isbn_assigned_date:
        fields.isbn_assigned_date === ''
          ? null
          : fields.isbn_assigned_date !== undefined
            ? fields.isbn_assigned_date
            : current.isbn_assigned_date,
      keywords: fields.keywords ?? current.keywords,
      categories_detail: categoriesDetail,
      kdp_categories: categoriesDetail.map((c) => c.path),
      subjects: fields.subjects ?? current.subjects,
      primary_marketplace: fields.primary_marketplace ?? current.primary_marketplace,
      pricing_notes: fields.pricing_notes ?? current.pricing_notes,
      ai_disclosure_status: fields.ai_disclosure_status ?? current.ai_disclosure_status,
      ai_disclosure_notes: fields.ai_disclosure_notes ?? current.ai_disclosure_notes,
      external_book_url: fields.external_book_url ?? current.external_book_url,
      external_identifier: fields.external_identifier ?? current.external_identifier,
      checklist: current.checklist,
      revision_number: current.revision_number + 1,
    };

    const { book_id: _bId, user_id: _uId, ...mutableFields } = nextRow;
    let saved: Record<string, unknown> | null = null;
    let saveErr: { code?: string; message?: string } | null = null;

    if (existing) {
      const upd = await client
        .from('publishing_metadata')
        .update(mutableFields)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('*')
        .single();
      saved = (upd.data as Record<string, unknown> | null) ?? null;
      saveErr = upd.error;
    } else {
      const ins = await client
        .from('publishing_metadata')
        .insert(nextRow)
        .select('*')
        .single();
      if (ins.error?.code === '23505') {
        const upd = await client
          .from('publishing_metadata')
          .update(mutableFields)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .select('*')
          .single();
        saved = (upd.data as Record<string, unknown> | null) ?? null;
        saveErr = upd.error;
      } else {
        saved = (ins.data as Record<string, unknown> | null) ?? null;
        saveErr = ins.error;
      }
    }

    if (saveErr || !saved) {
      res.status(500).json({ error: 'save_failed', message: 'Could not save publishing metadata.' });
      return;
    }

    const version = await appendMetadataVersion(
      client,
      idParsed.data,
      req.user!.id,
      nextRow,
      change_summary || 'Saved publishing metadata draft',
      'manual',
    );

    const metadata = buildPublishingSnapshot(saved as Record<string, unknown>, book as Record<string, unknown>);
    res.json({
      metadata,
      version,
      descriptionAnalysis: analyzeDescriptionQuality(
        metadata.description,
        metadata.reading_age_min,
        metadata.reading_age_max,
      ),
      keywordAnalysis: analyzeKeywords(metadata.keywords, metadata.title, metadata.subtitle),
      isbnValidation: validateIsbn(metadata.isbn),
    });
  });

  app.get('/api/books/:id/publishing/versions', auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const { data: versions, error } = await client
      .from('publishing_metadata_versions')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .order('version_number', { ascending: false })
      .limit(50);
    if (error) {
      res.status(500).json({ error: 'fetch_failed' });
      return;
    }
    res.json({ versions: versions ?? [] });
  });

  app.post(
    '/api/books/:id/publishing/versions/:versionId/restore',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !verParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: targetVer } = await client
        .from('publishing_metadata_versions')
        .select('*')
        .eq('id', verParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!targetVer) {
        res.status(404).json({ error: 'not_found', message: 'Metadata version not found.' });
        return;
      }

      const snap = (targetVer.snapshot ?? {}) as Record<string, unknown>;
      const { data: existing } = await client
        .from('publishing_metadata')
        .select('revision_number, publishing_status, checklist')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      const nextRev =
        existing && typeof existing.revision_number === 'number' ? existing.revision_number + 1 : 1;

      const restoredRow: Record<string, unknown> = {
        book_id: idParsed.data,
        user_id: req.user!.id,
        publishing_profile: snap.publishing_profile ?? 'amazon_kdp_paperback',
        title: snap.title ?? '',
        subtitle: snap.subtitle ?? '',
        author_name: snap.author_name ?? '',
        contributors: snap.contributors ?? [],
        publisher_imprint: snap.publisher_imprint ?? '',
        description: snap.description ?? targetVer.description_text ?? '',
        reading_age_min: snap.reading_age_min ?? null,
        reading_age_max: snap.reading_age_max ?? null,
        grade_range: snap.grade_range ?? '',
        language: snap.language ?? 'en',
        edition_number: snap.edition_number ?? 1,
        series_name: snap.series_name ?? '',
        series_volume: snap.series_volume ?? '',
        planned_publication_date: snap.planned_publication_date ?? null,
        isbn: snap.isbn ?? '',
        isbn_source: snap.isbn_source ?? 'pending',
        isbn_format: snap.isbn_format ?? '',
        isbn_assigned_date: snap.isbn_assigned_date ?? null,
        keywords: snap.keywords ?? [],
        categories_detail: snap.categories_detail ?? [],
        kdp_categories: Array.isArray(snap.categories_detail)
          ? (snap.categories_detail as Array<{ path?: string }>).map((c) => c.path ?? '').filter(Boolean)
          : [],
        subjects: snap.subjects ?? [],
        primary_marketplace: snap.primary_marketplace ?? 'amazon.com',
        pricing_notes: snap.pricing_notes ?? '',
        ai_disclosure_status: snap.ai_disclosure_status ?? 'unknown',
        ai_disclosure_notes: snap.ai_disclosure_notes ?? '',
        external_book_url: snap.external_book_url ?? '',
        external_identifier: snap.external_identifier ?? '',
        checklist: existing?.checklist ?? normalizeChecklist([]),
        revision_number: nextRev,
      };

      const { book_id: _bId, user_id: _uId, ...mutableRestoreFields } = restoredRow;
      let saved: Record<string, unknown> | null = null;
      let saveErr: { code?: string; message?: string } | null = null;

      if (existing) {
        const upd = await client
          .from('publishing_metadata')
          .update(mutableRestoreFields)
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .select('*')
          .single();
        saved = (upd.data as Record<string, unknown> | null) ?? null;
        saveErr = upd.error;
      } else {
        const ins = await client
          .from('publishing_metadata')
          .insert(restoredRow)
          .select('*')
          .single();
        if (ins.error?.code === '23505') {
          const upd = await client
            .from('publishing_metadata')
            .update(mutableRestoreFields)
            .eq('book_id', idParsed.data)
            .eq('user_id', req.user!.id)
            .select('*')
            .single();
          saved = (upd.data as Record<string, unknown> | null) ?? null;
          saveErr = upd.error;
        } else {
          saved = (ins.data as Record<string, unknown> | null) ?? null;
          saveErr = ins.error;
        }
      }

      if (saveErr || !saved) {
        res.status(500).json({ error: 'restore_failed', message: 'Could not restore metadata version.' });
        return;
      }

      const newVer = await appendMetadataVersion(
        client,
        idParsed.data,
        req.user!.id,
        restoredRow,
        `Restored from version v${targetVer.version_number}`,
        'restore',
      );
      res.json({ metadata: saved, version: newVer });
    },
  );

  app.put('/api/books/:id/publishing/checklist', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = ChecklistUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }
    const { data: book } = await client
      .from('books')
      .select('id')
      .eq('id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!book) {
      res.status(404).json({ error: 'not_found' });
      return;
    }

    const { data: existing } = await client
      .from('publishing_metadata')
      .select('*')
      .eq('book_id', idParsed.data)
      .eq('user_id', req.user!.id)
      .maybeSingle();

    const currentChecklist = normalizeChecklist(existing?.checklist);
    const updatesById = new Map(parsed.data.items.map((i) => [i.id, i]));
    const nowIso = new Date().toISOString();
    const nextChecklist = currentChecklist.map((item) => {
      const upd = updatesById.get(item.id);
      if (!upd) return item;
      return {
        ...item,
        state: upd.state,
        note: upd.note,
        completed_at:
          upd.state === 'completed'
            ? item.completed_at ?? nowIso
            : null,
      };
    });

    let saved: { checklist?: unknown } | null = null;
    let error: { code?: string; message?: string } | null = null;

    if (existing) {
      const upd = await client
        .from('publishing_metadata')
        .update({ checklist: nextChecklist })
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('checklist')
        .single();
      saved = (upd.data as { checklist?: unknown } | null) ?? null;
      error = upd.error;
    } else {
      const ins = await client
        .from('publishing_metadata')
        .insert({
          book_id: idParsed.data,
          user_id: req.user!.id,
          checklist: nextChecklist,
        })
        .select('checklist')
        .single();
      if (ins.error?.code === '23505') {
        const upd = await client
          .from('publishing_metadata')
          .update({ checklist: nextChecklist })
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .select('checklist')
          .single();
        saved = (upd.data as { checklist?: unknown } | null) ?? null;
        error = upd.error;
      } else {
        saved = (ins.data as { checklist?: unknown } | null) ?? null;
        error = ins.error;
      }
    }

    if (error || !saved) {
      res.status(500).json({ error: 'save_failed', message: 'Could not update publishing checklist.' });
      return;
    }
    res.json({ checklist: saved.checklist });
  });

  app.put(
    '/api/books/:id/publishing/marketplaces/:marketplaceCode',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const codeParsed = marketplaceCodeParamSchema.safeParse(req.params.marketplaceCode);
      if (!idParsed.success || !codeParsed.success) {
        res.status(400).json({ error: 'invalid_params' });
        return;
      }
      const parsed = MarketplaceUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: book } = await client
        .from('books')
        .select('id')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!book) {
        res.status(404).json({ error: 'not_found' });
        return;
      }

      const { data: saved, error } = await client
        .from('publishing_marketplaces')
        .upsert(
          {
            book_id: idParsed.data,
            user_id: req.user!.id,
            marketplace_code: codeParsed.data.toLowerCase(),
            ...parsed.data,
          },
          { onConflict: 'book_id,marketplace_code' },
        )
        .select('*')
        .single();

      if (error || !saved) {
        res.status(500).json({ error: 'save_failed', message: 'Could not save marketplace entry.' });
        return;
      }
      res.json({ marketplace: saved });
    },
  );

  app.delete(
    '/api/books/:id/publishing/marketplaces/:marketplaceCode',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const codeParsed = marketplaceCodeParamSchema.safeParse(req.params.marketplaceCode);
      if (!idParsed.success || !codeParsed.success) {
        res.status(400).json({ error: 'invalid_params' });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { error } = await client
        .from('publishing_marketplaces')
        .delete()
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .eq('marketplace_code', codeParsed.data.toLowerCase());
      if (error) {
        res.status(500).json({ error: 'delete_failed' });
        return;
      }
      res.json({ deleted: true });
    },
  );

  app.post('/api/books/:id/publishing/status', writeLimiter, auth, async (req: AuthenticatedRequest, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const parsed = PublishingStatusTransitionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken!);
    if (!client) {
      res.status(503).json({ error: 'supabase_not_configured' });
      return;
    }

    const prodState = await loadBookProductionState(client, idParsed.data, req.user!.id);
    if (!prodState) {
      res.status(404).json({ error: 'not_found', message: 'Book not found.' });
      return;
    }

    const [{ data: metaRow }, { data: rawExports }] = await Promise.all([
      client
        .from('publishing_metadata')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle(),
      client
        .from('exports')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const metadata = buildPublishingSnapshot(
      (metaRow as Record<string, unknown> | null) ?? null,
      prodState.book as unknown as Record<string, unknown>,
    );
    const exportsWithOutdated = (rawExports ?? []).map((exp: Record<string, unknown>) => ({
      ...exp,
      is_outdated: isExportOutdated(exp, prodState.sourceFingerprint, prodState.latestSourceChangeAt),
    }));

    const readiness = evaluatePublishingReadiness({
      publishingProfile: metadata.publishing_profile,
      bookFormat: String(prodState.config.book_format ?? prodState.book.book_format ?? 'paperback'),
      title: metadata.title,
      authorName: metadata.author_name,
      description: metadata.description,
      language: metadata.language,
      readingAgeMin: metadata.reading_age_min,
      readingAgeMax: metadata.reading_age_max,
      isbn: metadata.isbn,
      isbnSource: metadata.isbn_source,
      keywords: metadata.keywords,
      categoriesDetail: metadata.categories_detail,
      aiDisclosureStatus: metadata.ai_disclosure_status,
      kdpValid: prodState.kdpEvaluation.errors.length === 0,
      kdpErrorSummary:
        prodState.kdpEvaluation.errors.length > 0 ? prodState.kdpEvaluation.errors[0].message : null,
      approvalGateState: prodState.gate.state,
      currentSourceFingerprint: prodState.sourceFingerprint,
      exports: exportsWithOutdated,
    });

    if (
      parsed.data.to_status === 'ready_for_upload' &&
      readiness.blockingCount > 0
    ) {
      const failingLabels = readiness.checks.filter((c) => c.status === 'fail').map((c) => c.label);
      res.status(409).json({
        error: 'readiness_blocked',
        message: `Resolve blocking readiness checks before marking Ready for Upload: ${failingLabels.join(', ')}.`,
        blockingChecks: readiness.checks.filter((c) => c.status === 'fail'),
      });
      return;
    }

    const { data: rpcRow, error: rpcErr } = await client.rpc('record_publishing_status_change', {
      p_book_id: idParsed.data,
      p_to_status: parsed.data.to_status,
      p_note: parsed.data.note,
      p_isbn_snapshot: metadata.isbn,
      p_marketplace_code: parsed.data.marketplace_code || metadata.primary_marketplace,
      p_edition_number: metadata.edition_number,
      p_interior_export_id: parsed.data.interior_export_id ?? readiness.latestValidInteriorExportId,
      p_cover_export_id: parsed.data.cover_export_id ?? readiness.latestValidCoverExportId,
      p_external_book_url: parsed.data.external_book_url || metadata.external_book_url,
      p_external_identifier: parsed.data.external_identifier || metadata.external_identifier,
    });

    if (rpcErr || !rpcRow) {
      const code = (rpcErr as { code?: string } | null)?.code;
      const status =
        code === '22023' ? 409 : code === '42501' ? 403 : code === 'P0002' ? 404 : 503;
      const errorKey =
        code === '22023'
          ? 'readiness_blocked'
          : code === '42501'
            ? 'forbidden'
            : code === 'P0002'
              ? 'not_found'
              : 'status_update_failed';
      res.status(status).json({
        error: errorKey,
        message:
          rpcErr?.message ??
          'Could not record publishing status transition. Ensure migrations 0010 and 0011 are applied.',
      });
      return;
    }

    res.status(201).json({ historyEntry: rpcRow, publishingStatus: parsed.data.to_status });
  });

  app.post(
    '/api/books/:id/publishing/ai-assist',
    aiGenerationLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = AiPublishingAssistSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }
      const { data: book } = await client
        .from('books')
        .select('id, title, subtitle, author_name, description, language')
        .eq('id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (!book) {
        res.status(404).json({ error: 'not_found' });
        return;
      }

      const advisor = getPublishingAdvisor();
      if (!advisor.isConfigured()) {
        res.status(503).json({
          error: 'provider_not_configured',
          message: 'No server-side AI provider key (GEMINI_API_KEY) is configured for publishing assistance.',
        });
        return;
      }

      const { data: metaRow } = await client
        .from('publishing_metadata')
        .select('*')
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      const metadata = buildPublishingSnapshot(
        (metaRow as Record<string, unknown> | null) ?? null,
        book as Record<string, unknown>,
      );

      try {
        const result = await advisor.advise({
          taskType: parsed.data.task_type,
          bookTitle: metadata.title,
          subtitle: metadata.subtitle,
          authorName: metadata.author_name,
          language: metadata.language,
          readingAgeMin: metadata.reading_age_min,
          readingAgeMax: metadata.reading_age_max,
          description: metadata.description,
          keywords: metadata.keywords.map((k) => k.term),
          categories: metadata.categories_detail.map((c) => c.path),
          focusNote: parsed.data.focus_note,
        });

        const { data: inserted, error: insertErr } = await client
          .from('publishing_ai_suggestions')
          .insert({
            book_id: idParsed.data,
            user_id: req.user!.id,
            task_type: parsed.data.task_type,
            status: 'pending',
            provider: result.provider,
            model: result.model,
            proposal: result.proposal,
            review_note: '',
          })
          .select('*')
          .single();

        if (insertErr || !inserted) {
          res.status(500).json({ error: 'save_failed', message: 'Suggestion generated but could not be saved.' });
          return;
        }
        res.status(201).json({ suggestion: inserted });
      } catch (err) {
        if (err instanceof WriterProviderError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          error: 'publishing_ai_failed',
          message: err instanceof Error ? err.message : 'Publishing AI assistance failed.',
        });
      }
    },
  );

  app.post(
    '/api/books/:id/publishing/ai-suggestions/:suggestionId/review',
    writeLimiter,
    auth,
    async (req: AuthenticatedRequest, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sugParsed = uuidParamSchema.safeParse(req.params.suggestionId);
      if (!idParsed.success || !sugParsed.success) {
        res.status(400).json({ error: 'invalid_id' });
        return;
      }
      const parsed = AiSuggestionReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'validation_failed', issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken!);
      if (!client) {
        res.status(503).json({ error: 'supabase_not_configured' });
        return;
      }

      const { data: suggestion } = await client
        .from('publishing_ai_suggestions')
        .select('*')
        .eq('id', sugParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .maybeSingle();

      if (!suggestion) {
        res.status(404).json({ error: 'not_found', message: 'AI suggestion not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { data: updated, error: updateErr } = await client
        .from('publishing_ai_suggestions')
        .update({
          status: parsed.data.decision,
          review_note: parsed.data.review_note,
          reviewed_at: nowIso,
        })
        .eq('id', sugParsed.data)
        .eq('book_id', idParsed.data)
        .eq('user_id', req.user!.id)
        .select('*')
        .single();

      if (updateErr || !updated) {
        res.status(500).json({ error: 'update_failed' });
        return;
      }

      let appliedDescription = false;
      const proposal = (suggestion.proposal ?? {}) as { suggestedDescription?: string };
      if (
        parsed.data.decision === 'approved' &&
        parsed.data.apply_to_description === true &&
        typeof proposal.suggestedDescription === 'string' &&
        proposal.suggestedDescription.trim().length > 0
      ) {
        const { data: metaExisting } = await client
          .from('publishing_metadata')
          .select('*')
          .eq('book_id', idParsed.data)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        const nextRev =
          metaExisting && typeof metaExisting.revision_number === 'number'
            ? metaExisting.revision_number + 1
            : 1;
        const mutableDescPayload = {
          description: proposal.suggestedDescription.trim(),
          revision_number: nextRev,
        };
        const safePayload = {
          book_id: idParsed.data,
          user_id: req.user!.id,
          ...mutableDescPayload,
        };
        let descErr: { code?: string; message?: string } | null = null;
        if (metaExisting) {
          const upd = await client
            .from('publishing_metadata')
            .update(mutableDescPayload)
            .eq('book_id', idParsed.data)
            .eq('user_id', req.user!.id);
          descErr = upd.error;
        } else {
          const ins = await client
            .from('publishing_metadata')
            .insert(safePayload);
          if (ins.error?.code === '23505') {
            const upd = await client
              .from('publishing_metadata')
              .update(mutableDescPayload)
              .eq('book_id', idParsed.data)
              .eq('user_id', req.user!.id);
            descErr = upd.error;
          } else {
            descErr = ins.error;
          }
        }
        if (descErr) {
          res.status(500).json({ error: 'apply_failed', message: 'Suggestion approved, but description could not be updated.' });
          return;
        }
        await appendMetadataVersion(
          client,
          idParsed.data,
          req.user!.id,
          { ...(metaExisting ?? {}), ...safePayload },
          'Applied human-approved AI description suggestion',
          'ai_approved',
        );
        appliedDescription = true;
      }

      res.json({ suggestion: updated, appliedDescription });
    },
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'API endpoint not found.' });
  });

  return app;
}
