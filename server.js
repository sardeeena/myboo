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
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "1mb" }));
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
    const { data: book, error } = await client.from("books").update(bodyParsed.data).eq("id", idParsed.data).eq("user_id", req.user.id).select("*").single();
    if (error || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    if (bodyParsed.data.title || bodyParsed.data.description !== void 0 || bodyParsed.data.status) {
      await client.from("projects").update({
        ...bodyParsed.data.title ? { name: bodyParsed.data.title } : {},
        ...bodyParsed.data.description !== void 0 ? { description: bodyParsed.data.description } : {},
        ...bodyParsed.data.status ? { status: bodyParsed.data.status } : {}
      }).eq("id", book.project_id).eq("user_id", req.user.id);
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
