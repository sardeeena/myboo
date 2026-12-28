// server.ts
import express2 from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// server/app.ts
import express from "express";
import { rateLimit } from "express-rate-limit";

// server/config.ts
import "dotenv/config";
function getServerConfig() {
  const portRaw = Number(process.env.PORT ?? 3e3);
  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3e3,
    nodeEnv: process.env.NODE_ENV ?? "development",
    appUrl: process.env.APP_URL ?? "",
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "",
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    assetsBucket: process.env.SUPABASE_ASSETS_BUCKET || "book-assets",
    exportsBucket: process.env.SUPABASE_EXPORTS_BUCKET || "book-exports",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    aiTextProvider: process.env.AI_TEXT_PROVIDER || "gemini",
    aiTextModel: process.env.AI_TEXT_MODEL || "gemini-2.5-flash",
    aiImageProvider: process.env.AI_IMAGE_PROVIDER || "unconfigured",
    aiImageApiKey: process.env.AI_IMAGE_API_KEY || ""
  };
}
function isValidSupabaseUrl(raw) {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function buildPublicStatus(cfg) {
  const hasUrl = isValidSupabaseUrl(cfg.supabaseUrl);
  const hasAnonKey = Boolean(cfg.supabaseAnonKey && cfg.supabaseAnonKey.trim().length > 10);
  const configured = hasUrl && hasAnonKey;
  return {
    mode: configured ? "supabase" : "local_dev",
    supabase: {
      configured,
      hasUrl,
      hasAnonKey,
      hasServiceRoleKey: Boolean(cfg.supabaseServiceRoleKey.trim().length > 10),
      // Safe public client credentials only (anon key is designed for browser + RLS).
      publicUrl: configured ? cfg.supabaseUrl : null,
      publicAnonKey: configured ? cfg.supabaseAnonKey : null,
      assetsBucket: cfg.assetsBucket,
      exportsBucket: cfg.exportsBucket
    },
    providers: {
      text: {
        provider: cfg.aiTextProvider,
        model: cfg.aiTextModel,
        configured: cfg.aiTextProvider === "gemini" ? Boolean(cfg.geminiApiKey) : false,
        costNotice: "Text generation runs on the server and may incur provider API usage charges once enabled in Phase 4."
      },
      image: {
        provider: cfg.aiImageProvider,
        configured: cfg.aiImageProvider !== "unconfigured" && Boolean(cfg.aiImageApiKey),
        costNotice: "Image generation is never assumed free. Configure a paid provider key on the server before enabling Phase 5."
      }
    },
    environment: cfg.nodeEnv === "production" ? "production" : "development"
  };
}

// server/supabase.ts
import { createClient } from "@supabase/supabase-js";
function createUserSupabaseClient(accessToken) {
  const cfg = getServerConfig();
  if (!isValidSupabaseUrl(cfg.supabaseUrl) || !cfg.supabaseAnonKey) {
    return null;
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    }
  });
}
function createAnonSupabaseClient() {
  const cfg = getServerConfig();
  if (!isValidSupabaseUrl(cfg.supabaseUrl) || !cfg.supabaseAnonKey) {
    return null;
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}

// server/authMiddleware.ts
async function requireSupabaseAuth(req, res, next) {
  const client = createAnonSupabaseClient();
  if (!client) {
    res.status(503).json({
      error: "supabase_not_configured",
      message: "Supabase credentials are not configured on the server. Using local development mode."
    });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      error: "missing_authorization",
      message: "A valid Bearer access token is required."
    });
    return;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({
      error: "invalid_authorization",
      message: "Access token is empty."
    });
    return;
  }
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) {
      res.status(401).json({
        error: "invalid_token",
        message: "Session could not be verified. Please sign in again."
      });
      return;
    }
    req.user = data.user;
    req.accessToken = token;
    next();
  } catch {
    res.status(401).json({
      error: "auth_verification_failed",
      message: "Unable to verify authentication session."
    });
  }
}

// shared/bookSchemas.ts
import { z } from "zod";
var projectStatusEnum = z.enum([
  "idea",
  "research",
  "planning",
  "drafting",
  "illustrating",
  "designing",
  "validating",
  "ready_to_export",
  "completed",
  "archived"
]);
var bookCategoryEnum = z.enum([
  "workbook",
  "tracing_handwriting",
  "activity_book",
  "coloring_book",
  "storybook",
  "alphabet_numbers",
  "preschool_learning",
  "other"
]);
var bookFormatEnum = z.enum(["paperback", "hardcover", "ebook"]);
var interiorTypeEnum = z.enum(["black_and_white", "standard_color", "premium_color"]);
var paperTypeEnum = z.enum(["white", "cream"]);
var inkTypeEnum = z.enum(["black", "color"]);
var bleedConfigEnum = z.enum(["no_bleed", "bleed"]);
var versionKindEnum = z.enum(["manual", "auto_recovery", "restored"]);
var optionalIsbnSchema = z.string().trim().max(32).refine(
  (val) => {
    if (!val) return true;
    const digits = val.replace(/[-\s]/g, "");
    return /^(?:\d{10}|\d{13})$/.test(digits);
  },
  { message: "ISBN must be 10 or 13 digits (hyphens allowed)." }
).nullable().optional().transform((val) => {
  if (val === void 0) return void 0;
  if (val === null || val.trim() === "") return null;
  return val.trim();
});
var optionalHttpUrlSchema = z.string().trim().max(2048).refine(
  (val) => {
    if (!val) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  },
  { message: "URL must start with http:// or https://." }
).nullable().optional().transform((val) => {
  if (val === void 0) return void 0;
  if (val === null || val.trim() === "") return null;
  return val.trim();
});
var keywordsArraySchema = z.array(z.string().trim().min(1).max(80)).max(20, "Maximum 20 keywords allowed").transform((list) => {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of list) {
    const normalized = item.trim();
    const key = normalized.toLowerCase();
    if (normalized && !seen.has(key)) {
      seen.add(key);
      out.push(normalized);
    }
  }
  return out;
});
var bookBaseSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(240, "Title must be 240 characters or less"),
  subtitle: z.string().trim().max(320).default(""),
  description: z.string().trim().max(4e3).default(""),
  target_age_group: z.string().trim().min(1).max(60).default("3-5 years"),
  language: z.string().trim().min(1).max(60).default("English"),
  category: bookCategoryEnum.default("workbook"),
  book_format: bookFormatEnum.default("paperback"),
  interior_type: interiorTypeEnum.default("black_and_white"),
  trim_size: z.string().trim().min(1).max(40).default("8.5x11"),
  target_page_count: z.coerce.number().int().min(1).max(828).default(80),
  paper_type: paperTypeEnum.default("white"),
  ink_type: inkTypeEnum.default("black"),
  bleed_config: bleedConfigEnum.default("no_bleed"),
  target_marketplace: z.string().trim().min(1).max(60).default("Amazon.com"),
  keywords: keywordsArraySchema.default([]),
  author_name: z.string().trim().max(160).default(""),
  publisher_name: z.string().trim().max(160).default("MyBoo Publishing"),
  isbn: optionalIsbnSchema,
  status: projectStatusEnum.default("planning"),
  previous_status: projectStatusEnum.exclude(["archived"]).nullable().optional(),
  progress_percent: z.coerce.number().int().min(0).max(100).default(0),
  is_archived: z.boolean().default(false),
  is_sample: z.boolean().default(false)
});
function normalizeBookInk(interiorType) {
  return interiorType === "black_and_white" ? "black" : "color";
}
var bookCreateSchema = bookBaseSchema.superRefine((data, ctx) => {
  if (data.book_format === "hardcover" && data.interior_type === "standard_color") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["interior_type"],
      message: "Standard Color is not supported for Amazon KDP hardcover books."
    });
  }
  if (data.book_format !== "ebook" && (data.interior_type === "standard_color" || data.interior_type === "premium_color") && data.paper_type !== "white") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["paper_type"],
      message: "Color interiors require white paper on Amazon KDP."
    });
  }
  if (data.status === "archived" && !data.is_archived) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["is_archived"],
      message: "Archived status requires is_archived=true."
    });
  }
}).transform((data) => ({
  ...data,
  ink_type: normalizeBookInk(data.interior_type),
  publisher_name: data.publisher_name.trim() || "MyBoo Publishing",
  previous_status: data.is_archived ? data.previous_status ?? "planning" : null
}));
var bookUpdateSchema = bookBaseSchema.partial().strict().superRefine((data, ctx) => {
  if (data.book_format === "hardcover" && data.interior_type === "standard_color") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["interior_type"],
      message: "Standard Color is not supported for Amazon KDP hardcover books."
    });
  }
  if (data.interior_type && data.paper_type && data.book_format !== "ebook" && (data.interior_type === "standard_color" || data.interior_type === "premium_color") && data.paper_type !== "white") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["paper_type"],
      message: "Color interiors require white paper on Amazon KDP."
    });
  }
}).transform((data) => {
  const out = { ...data };
  if (out.interior_type) {
    out.ink_type = normalizeBookInk(out.interior_type);
  }
  if (typeof out.publisher_name === "string" && !out.publisher_name.trim()) {
    out.publisher_name = "MyBoo Publishing";
  }
  return out;
});
var researchCategoryEnum = z.enum([
  "niche",
  "audience",
  "topic",
  "keyword",
  "competitor",
  "concept_comparison",
  "differentiation",
  "content_gap"
]);
var researchProvenanceEnum = z.enum([
  "sourced_fact",
  "user_provided",
  "ai_estimate",
  "ai_suggestion"
]);
var confidenceLevelEnum = z.enum(["high", "medium", "low", "unverified"]);
var researchRecordCreateSchema = z.object({
  book_id: z.string().uuid().nullable().optional(),
  collection_id: z.string().uuid().nullable().optional(),
  topic: z.string().trim().min(1, "Topic or title is required").max(200),
  record_type: researchCategoryEnum,
  source_kind: researchProvenanceEnum,
  source_title: z.string().trim().max(240).default(""),
  source_url: optionalHttpUrlSchema,
  source_author: z.string().trim().max(160).default(""),
  retrieved_at: z.string().trim().max(40).nullable().optional(),
  confidence: confidenceLevelEnum.default("unverified"),
  notes: z.string().trim().max(5e3).default(""),
  content: z.record(z.string(), z.unknown()).default({})
}).superRefine((data, ctx) => {
  if (data.source_kind === "sourced_fact" && !data.source_url && !data.source_title.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["source_title"],
      message: "A sourced fact must include a source title or source URL."
    });
  }
});
var researchRecordUpdateSchema = z.object({
  collection_id: z.string().uuid().nullable().optional(),
  topic: z.string().trim().min(1).max(200).optional(),
  record_type: researchCategoryEnum.optional(),
  source_kind: researchProvenanceEnum.optional(),
  source_title: z.string().trim().max(240).optional(),
  source_url: optionalHttpUrlSchema,
  source_author: z.string().trim().max(160).optional(),
  retrieved_at: z.string().trim().max(40).nullable().optional(),
  confidence: confidenceLevelEnum.optional(),
  notes: z.string().trim().max(5e3).optional(),
  content: z.record(z.string(), z.unknown()).optional()
}).strict();
var researchCollectionCreateSchema = z.object({
  book_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1, "Collection name is required").max(140),
  description: z.string().trim().max(600).default("")
});
var planApprovalStatusEnum = z.enum([
  "draft",
  "review_required",
  "approved",
  "changes_requiring_reapproval"
]);
var sectionKindEnum = z.enum([
  "front_matter",
  "introduction",
  "chapter",
  "unit",
  "section",
  "activity_block",
  "review",
  "answer_key",
  "back_matter"
]);
var activityTypeEnum = z.enum([
  "tracing",
  "handwriting",
  "matching",
  "counting",
  "coloring",
  "observation",
  "puzzles",
  "word_recognition",
  "drawing",
  "reading_comprehension",
  "review_exercise",
  "story_spread",
  "title_intro",
  "answer_key"
]);
var difficultyLevelEnum = z.enum(["introductory", "beginner", "developing", "confident", "challenge"]);
var contentDensityEnum = z.enum(["light", "balanced", "dense"]);
var pageApprovalStatusEnum = z.enum(["draft", "in_review", "approved", "rejected"]);
var bookPlanConceptSchema = z.object({
  educational_purpose: z.string().trim().max(2e3).default(""),
  core_learning_promise: z.string().trim().max(1e3).default(""),
  audience_notes: z.string().trim().max(1500).default(""),
  differentiation: z.string().trim().max(1500).default(""),
  reading_level: z.string().trim().max(120).default(""),
  front_matter_pages: z.coerce.number().int().min(0).max(40).default(4),
  back_matter_pages: z.coerce.number().int().min(0).max(40).default(2),
  answer_key_pages: z.coerce.number().int().min(0).max(120).default(0)
});
var learningObjectiveSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(["main", "supporting"]),
  title: z.string().trim().min(1).max(240),
  skills: z.string().trim().max(400).default(""),
  outcome: z.string().trim().max(600).default(""),
  difficulty: difficultyLevelEnum.default("beginner"),
  age_appropriate_note: z.string().trim().max(300).default("")
});
var bookSectionSchema = z.object({
  id: z.string().min(1).max(80),
  order_index: z.number().int().min(0),
  title: z.string().trim().min(1).max(160),
  kind: sectionKindEnum.default("section"),
  allocated_pages: z.coerce.number().int().min(0).max(828).default(8),
  summary: z.string().trim().max(600).default("")
});
var plannedPageSchema = z.object({
  id: z.string().min(1).max(80),
  page_number: z.number().int().min(1).max(828),
  section_id: z.string().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  purpose: z.string().trim().max(500).default(""),
  learning_objective_id: z.string().max(80).nullable().optional(),
  activity_type: activityTypeEnum.default("tracing"),
  difficulty: difficultyLevelEnum.default("beginner"),
  content_brief: z.string().trim().max(1500).default(""),
  illustration_requirements: z.string().trim().max(1e3).default(""),
  requires_answer_key: z.boolean().default(false),
  density: contentDensityEnum.default("balanced"),
  approval_status: pageApprovalStatusEnum.default("draft")
});
var bookPlanUpsertSchema = z.object({
  concept: bookPlanConceptSchema,
  objectives: z.array(learningObjectiveSchema).max(60).default([]),
  sections: z.array(bookSectionSchema).max(80).default([]),
  pages: z.array(plannedPageSchema).max(828).default([]),
  notes: z.string().trim().max(3e3).default("")
});
var planApprovalActionSchema = z.object({
  action: z.enum(["request_review", "approve", "reopen"]),
  note: z.string().trim().max(500).default("")
});
var createVersionSchema = z.object({
  version_label: z.string().trim().min(1, "Snapshot label is required").max(120),
  summary: z.string().trim().max(500).default("")
});
var createActivitySchema = z.object({
  action: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(600).default(""),
  metadata: z.record(z.string(), z.unknown()).default({})
});
var uuidParamSchema = z.string().uuid("Invalid identifier format");

// server/providers.ts
function getTextProviderDescriptor() {
  const cfg = getServerConfig();
  return {
    name: cfg.aiTextProvider,
    model: cfg.aiTextModel,
    configured: cfg.aiTextProvider === "gemini" && Boolean(cfg.geminiApiKey)
  };
}

// server/app.ts
function isAllowedOrigin(origin, host, appUrl) {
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
function hasSignificantPlanChanges(previous, next) {
  if (!previous) return false;
  return JSON.stringify(previous.objectives ?? []) !== JSON.stringify(next.objectives) || JSON.stringify(previous.sections ?? []) !== JSON.stringify(next.sections) || JSON.stringify(previous.pages ?? []) !== JSON.stringify(next.pages);
}
function evaluatePlanApprovalGate(plan) {
  if (!plan) {
    return {
      allowed: false,
      reason: "No book plan exists yet. Create and approve a plan in Book Planner before AI writing.",
      approvalStatus: "missing"
    };
  }
  if (!Array.isArray(plan.pages) || plan.pages.length === 0) {
    return {
      allowed: false,
      reason: "Book plan has no outlined pages yet.",
      approvalStatus: plan.approval_status ?? "draft"
    };
  }
  if (plan.approval_status !== "approved") {
    return {
      allowed: false,
      reason: `Book plan status is "${plan.approval_status}". Explicit approval is required before AI Writer can generate content.`,
      approvalStatus: plan.approval_status ?? "draft"
    };
  }
  if (typeof plan.approved_revision !== "number" || typeof plan.revision_number !== "number" || plan.approved_revision !== plan.revision_number) {
    return {
      allowed: false,
      reason: "The plan was modified after approval. Review and re-approve the latest revision before AI writing.",
      approvalStatus: "changes_requiring_reapproval"
    };
  }
  return {
    allowed: true,
    reason: `Approved at revision ${plan.approved_revision}.`,
    approvalStatus: "approved"
  };
}
function createApiApp() {
  const cfg = getServerConfig();
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const origin = req.headers.origin;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    if (origin && isAllowedOrigin(origin, host, cfg.appUrl)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  const apiLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many requests. Please slow down." }
  });
  const writeLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many write requests. Please slow down." }
  });
  app.use("/api", apiLimiter);
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "myboo-book-studio" });
  });
  app.get("/api/config/status", (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });
  app.get("/api/books", requireSupabaseAuth, async (req, res) => {
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("books").select("*").eq("user_id", req.user.id).order("updated_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load books." });
      return;
    }
    res.json({ books: data ?? [] });
  });
  app.get("/api/books/:id", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).single();
    if (error || !data) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    res.json({ book: data });
  });
  app.post("/api/books", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const parsed = bookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Please check book fields and try again.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error } = await client.rpc("create_book_with_project", {
      p_book: parsed.data
    });
    if (error || !book) {
      res.status(500).json({
        error: "book_create_failed",
        message: "Could not create book atomically."
      });
      return;
    }
    res.status(201).json({ book });
  });
  app.patch("/api/books/:id", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const bodyParsed = bookUpdateSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Invalid update payload.",
        issues: bodyParsed.error.flatten().fieldErrors
      });
      return;
    }
    if (Object.keys(bodyParsed.data).length === 0) {
      res.status(400).json({ error: "empty_update", message: "No valid fields provided for update." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error } = await client.rpc("update_book_with_project", {
      p_book_id: idParsed.data,
      p_patch: bodyParsed.data
    });
    if (error || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    res.json({ book });
  });
  app.post("/api/books/:id/archive", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error } = await client.rpc("archive_book", {
      p_book_id: idParsed.data
    });
    if (error || !book) {
      res.status(404).json({ error: "archive_failed", message: "Book not found or could not be archived." });
      return;
    }
    res.json({ book });
  });
  app.post("/api/books/:id/restore", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error } = await client.rpc("restore_book_from_archive", {
      p_book_id: idParsed.data
    });
    if (error || !book) {
      res.status(404).json({ error: "restore_failed", message: "Book not found or could not be restored." });
      return;
    }
    res.json({ book });
  });
  app.delete("/api/books/:id", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: deleted, error } = await client.from("books").delete().eq("id", idParsed.data).eq("user_id", req.user.id).select("id, project_id").single();
    if (error || !deleted) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    if (deleted.project_id) {
      const { count } = await client.from("books").select("id", { count: "exact", head: true }).eq("project_id", deleted.project_id).eq("user_id", req.user.id);
      if (count === 0) {
        await client.from("projects").delete().eq("id", deleted.project_id).eq("user_id", req.user.id);
      }
    }
    res.json({ ok: true });
  });
  app.get("/api/books/:id/versions", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("project_versions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load version history." });
      return;
    }
    res.json({ versions: data ?? [] });
  });
  app.post("/api/books/:id/versions", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = createVersionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Invalid snapshot details.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: version, error } = await client.rpc("create_book_version", {
      p_book_id: idParsed.data,
      p_version_label: parsed.data.version_label,
      p_summary: parsed.data.summary,
      p_version_kind: "manual"
    });
    if (error || !version) {
      res.status(500).json({ error: "version_create_failed", message: "Could not create snapshot." });
      return;
    }
    res.status(201).json({ version });
  });
  app.post(
    "/api/books/:id/versions/:versionId/restore",
    writeLimiter,
    requireSupabaseAuth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const versionParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !versionParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or version ID." });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("restore_book_version", {
        p_book_id: idParsed.data,
        p_version_id: versionParsed.data
      });
      if (error || !data) {
        res.status(404).json({ error: "restore_failed", message: "Snapshot not found or restore failed." });
        return;
      }
      res.json(data);
    }
  );
  app.get("/api/books/:id/activities", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("project_activities").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(100);
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load project activity." });
      return;
    }
    res.json({ activities: data ?? [] });
  });
  app.post("/api/books/:id/activities", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = createActivitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", message: "Invalid activity entry." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("project_activities").insert({
      book_id: idParsed.data,
      user_id: req.user.id,
      action: parsed.data.action,
      summary: parsed.data.summary,
      metadata: parsed.data.metadata
    }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "activity_failed", message: "Could not record activity." });
      return;
    }
    res.status(201).json({ activity: data });
  });
  app.get("/api/books/:id/research/collections", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("research_collections").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load collections." });
      return;
    }
    res.json({ collections: data ?? [] });
  });
  app.post("/api/books/:id/research/collections", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = researchCollectionCreateSchema.safeParse({ ...req.body, book_id: idParsed.data });
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("research_collections").insert({ ...parsed.data, user_id: req.user.id }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "create_failed", message: "Could not create collection." });
      return;
    }
    res.status(201).json({ collection: data });
  });
  app.get("/api/books/:id/research", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("research_records").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("updated_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load research records." });
      return;
    }
    res.json({ records: data ?? [] });
  });
  app.post("/api/books/:id/research", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = researchRecordCreateSchema.safeParse({ ...req.body, book_id: idParsed.data });
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("research_records").insert({ ...parsed.data, user_id: req.user.id }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "create_failed", message: "Could not create research record." });
      return;
    }
    res.status(201).json({ record: data });
  });
  app.patch(
    "/api/books/:id/research/:recordId",
    writeLimiter,
    requireSupabaseAuth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid identifier." });
        return;
      }
      const parsed = researchRecordUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.from("research_records").update(parsed.data).eq("id", recordParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
      if (error || !data) {
        res.status(404).json({ error: "not_found", message: "Research record not found." });
        return;
      }
      res.json({ record: data });
    }
  );
  app.delete(
    "/api/books/:id/research/:recordId",
    writeLimiter,
    requireSupabaseAuth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid identifier." });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { error } = await client.from("research_records").delete().eq("id", recordParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id);
      if (error) {
        res.status(500).json({ error: "delete_failed", message: "Could not delete research record." });
        return;
      }
      res.json({ ok: true });
    }
  );
  app.post("/api/books/:id/research/assist", writeLimiter, requireSupabaseAuth, (_req, res) => {
    const provider = getTextProviderDescriptor();
    if (!provider.configured) {
      res.status(503).json({
        error: "provider_not_configured",
        message: "No AI text provider key is configured on the server (GEMINI_API_KEY). Manual research features work without any paid API."
      });
      return;
    }
    res.status(501).json({
      error: "phase_4_pending",
      message: "Live AI research drafting is wired to the configurable provider adapter and activates in Phase 4 with explicit cost tracking."
    });
  });
  app.get("/api/books/:id/plan", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: plan } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const { data: approvals } = await client.from("book_plan_approvals").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(50);
    res.json({ plan: plan ?? null, approvals: approvals ?? [] });
  });
  app.put("/api/books/:id/plan", writeLimiter, requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = bookPlanUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Invalid book plan structure.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: existing } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const significantChange = hasSignificantPlanChanges(existing, parsed.data);
    const shouldInvalidate = existing && existing.approval_status === "approved" && significantChange;
    const nextRevision = existing ? existing.revision_number + 1 : 1;
    const nextApprovalStatus = shouldInvalidate ? "changes_requiring_reapproval" : existing?.approval_status ?? "draft";
    const { data: saved, error } = await client.from("book_plans").upsert(
      {
        book_id: idParsed.data,
        user_id: req.user.id,
        concept: parsed.data.concept,
        objectives: parsed.data.objectives,
        sections: parsed.data.sections,
        pages: parsed.data.pages,
        notes: parsed.data.notes,
        revision_number: nextRevision,
        approval_status: nextApprovalStatus,
        ...shouldInvalidate ? { approved_revision: existing.approved_revision, approved_at: existing.approved_at } : {}
      },
      { onConflict: "book_id" }
    ).select("*").single();
    if (error || !saved) {
      res.status(500).json({ error: "plan_save_failed", message: "Could not save book plan." });
      return;
    }
    if (shouldInvalidate) {
      await client.from("book_plan_approvals").insert({
        plan_id: saved.id,
        book_id: idParsed.data,
        user_id: req.user.id,
        revision_number: nextRevision,
        action: "invalidated_by_edit",
        note: "Structural changes modified an approved plan; re-approval is required before AI writing."
      });
    }
    res.json({ plan: saved, invalidatedApproval: Boolean(shouldInvalidate) });
  });
  app.post(
    "/api/books/:id/plan/approval",
    writeLimiter,
    requireSupabaseAuth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
        return;
      }
      const parsed = planApprovalActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = createUserSupabaseClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: plan, error } = await client.rpc("transition_book_plan_approval", {
        p_book_id: idParsed.data,
        p_action: parsed.data.action,
        p_note: parsed.data.note
      });
      if (error || !plan) {
        res.status(400).json({
          error: "approval_failed",
          message: error?.message || "Unable to update plan approval state."
        });
        return;
      }
      res.json({ plan });
    }
  );
  app.get("/api/books/:id/plan/approval-check", requireSupabaseAuth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = createUserSupabaseClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: plan } = await client.from("book_plans").select("approval_status, revision_number, approved_revision, pages").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const gate = evaluatePlanApprovalGate(plan);
    res.status(gate.allowed ? 200 : 403).json(gate);
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found", message: "API endpoint not found." });
  });
  return app;
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
async function startServer() {
  const cfg = getServerConfig();
  const app = createApiApp();
  const isProd = cfg.nodeEnv === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express2.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }
  app.use(
    (err, _req, res, _next) => {
      if (err.type === "entity.parse.failed") {
        res.status(400).json({ error: "invalid_json", message: "Malformed JSON body." });
        return;
      }
      console.error("[server] unhandled error:", err.message);
      res.status(err.status && err.status >= 400 ? err.status : 500).json({
        error: "internal_error",
        message: "An unexpected server error occurred."
      });
    }
  );
  app.listen(cfg.port, "0.0.0.0", () => {
    console.log(
      `[myboo-server] listening on http://localhost:${cfg.port} (mode=${buildPublicStatus(cfg).mode})`
    );
  });
}
startServer().catch((err) => {
  console.error("[myboo-server] failed to start:", err);
  process.exit(1);
});
