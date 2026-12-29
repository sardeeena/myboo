// server.ts
import express2 from "express";
import path2 from "path";
import fs2 from "fs";
import { fileURLToPath as fileURLToPath2 } from "url";

// server/app.ts
import crypto4 from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z as z9 } from "zod";

// server/config.ts
import "dotenv/config";
var DEPRECATED_GEMINI_MODELS = /* @__PURE__ */ new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking"
]);
var DEFAULT_GEMINI_TEXT_MODEL = "gemini-helium";
var DEFAULT_GEMINI_IMAGE_MODEL = "gemini-3.1-flash-lite-image";
function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function parseNonNegativeInt(raw, fallback, max = 5) {
  if (raw === void 0 || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : fallback;
}
function parseOptionalRate(raw) {
  if (!raw || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function resolveSafeTextModel(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return DEFAULT_GEMINI_TEXT_MODEL;
  }
  return trimmed;
}
function resolveSafeImageModel(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return DEFAULT_GEMINI_IMAGE_MODEL;
  }
  return trimmed;
}
function getServerConfig() {
  const portRaw = Number(process.env.PORT ?? 3e3);
  const maxCostRaw = Number(process.env.AI_MAX_DAILY_COST_USD ?? 5);
  const maxImgCostRaw = Number(process.env.AI_MAX_DAILY_IMAGE_COST_USD ?? 10);
  const imageProvider = (process.env.AI_IMAGE_PROVIDER || "unconfigured").trim().toLowerCase();
  const explicitImageKey = (process.env.AI_IMAGE_API_KEY || "").trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || "").trim();
  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3e3,
    nodeEnv: process.env.NODE_ENV ?? "development",
    appUrl: process.env.APP_URL ?? "",
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "",
    assetsBucket: process.env.SUPABASE_ASSETS_BUCKET || "book-assets",
    exportsBucket: process.env.SUPABASE_EXPORTS_BUCKET || "book-exports",
    geminiApiKey,
    aiTextProvider: (process.env.AI_TEXT_PROVIDER || "gemini").toLowerCase(),
    aiTextModel: resolveSafeTextModel(process.env.AI_TEXT_MODEL),
    aiImageProvider: imageProvider,
    aiImageModel: resolveSafeImageModel(process.env.AI_IMAGE_MODEL),
    aiImageApiKey: explicitImageKey || (imageProvider === "gemini" ? geminiApiKey : ""),
    aiMaxGenerationsPerUserDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_USER_DAY, 120),
    aiMaxGenerationsPerBookDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_BOOK_DAY, 50),
    aiMaxDailyCostUsd: Number.isFinite(maxCostRaw) && maxCostRaw >= 0 ? maxCostRaw : 5,
    aiInputCostPer1kUsd: parseOptionalRate(process.env.AI_INPUT_COST_PER_1K_USD),
    aiOutputCostPer1kUsd: parseOptionalRate(process.env.AI_OUTPUT_COST_PER_1K_USD),
    aiRequestTimeoutMs: parsePositiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 45e3),
    aiMaxImagesPerUserDay: parsePositiveInt(process.env.AI_MAX_IMAGES_PER_USER_DAY, 60),
    aiMaxImagesPerBookDay: parsePositiveInt(process.env.AI_MAX_IMAGES_PER_BOOK_DAY, 30),
    aiMaxDailyImageCostUsd: Number.isFinite(maxImgCostRaw) && maxImgCostRaw >= 0 ? maxImgCostRaw : 10,
    aiImageCostPerImageUsd: parseOptionalRate(process.env.AI_IMAGE_COST_PER_IMAGE_USD),
    aiImageTimeoutMs: parsePositiveInt(process.env.AI_IMAGE_TIMEOUT_MS, 9e4),
    aiImageMaxRetries: parseNonNegativeInt(process.env.AI_IMAGE_MAX_RETRIES, 1, 3),
    aiImageMaxUploadBytes: parsePositiveInt(process.env.AI_IMAGE_MAX_UPLOAD_BYTES, 15 * 1024 * 1024)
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
function getImageCapabilitiesForModel(provider, model) {
  if (provider !== "gemini") {
    return {
      generate: false,
      editFromReference: false,
      aspectRatios: ["1:1", "3:4", "4:3", "16:9"],
      sizes: ["1K"],
      supportsNegativeInstructions: false,
      supportsTransparentBackground: false,
      supportsStyleProfile: true,
      supportsSeed: false
    };
  }
  const isNanoBanana3 = model === "gemini-nano-banana-3";
  const isProImage = model === "gemini-3-pro-image";
  return {
    generate: true,
    editFromReference: true,
    aspectRatios: isNanoBanana3 ? ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] : ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9"],
    sizes: isNanoBanana3 || isProImage ? ["1K", "2K", "4K"] : ["1K"],
    // Gemini image models accept negative constraints as prompt instructions rather than a dedicated field
    supportsNegativeInstructions: true,
    // Transparent PNG output requires v1beta + @google/genai >= 3.8.0; disabled honestly on 2.x SDK
    supportsTransparentBackground: false,
    supportsStyleProfile: true,
    supportsSeed: false
  };
}
function buildPublicStatus(cfg) {
  const hasUrl = isValidSupabaseUrl(cfg.supabaseUrl);
  const hasAnonKey = Boolean(cfg.supabaseAnonKey && cfg.supabaseAnonKey.trim().length > 10);
  const configured = hasUrl && hasAnonKey;
  const pricingConfigured = cfg.aiInputCostPer1kUsd !== null && cfg.aiOutputCostPer1kUsd !== null;
  const imagePricingConfigured = cfg.aiImageCostPerImageUsd !== null;
  const imageConfigured = cfg.aiImageProvider === "gemini" && Boolean(cfg.aiImageApiKey && cfg.aiImageApiKey.trim().length > 0);
  return {
    mode: configured ? "supabase" : "local_dev",
    supabase: {
      configured,
      hasUrl,
      hasAnonKey,
      // Safe public client credentials only (anon key is designed for browser + RLS).
      publicUrl: configured ? cfg.supabaseUrl : null,
      publicAnonKey: configured ? cfg.supabaseAnonKey : null,
      assetsBucket: cfg.assetsBucket,
      exportsBucket: cfg.exportsBucket,
      authModel: "user_jwt_rls"
    },
    providers: {
      text: {
        provider: cfg.aiTextProvider,
        model: cfg.aiTextModel,
        configured: cfg.aiTextProvider === "gemini" ? Boolean(cfg.geminiApiKey) : false,
        costNotice: "Text generation runs server-side via the configured AI provider and may incur API billing charges according to your provider plan.",
        limits: {
          maxGenerationsPerUserDay: cfg.aiMaxGenerationsPerUserDay,
          maxGenerationsPerBookDay: cfg.aiMaxGenerationsPerBookDay,
          maxDailyCostUsd: cfg.aiMaxDailyCostUsd,
          pricingConfigured
        }
      },
      image: {
        provider: cfg.aiImageProvider,
        model: cfg.aiImageModel,
        configured: imageConfigured,
        pricingConfigured: imagePricingConfigured,
        costNotice: cfg.aiImageProvider === "gemini" ? "Gemini image generation (Nano Banana / gemini-3.1-flash-lite-image / gemini-nano-banana-3) requires a PAID API key and incurs billing charges. Never assume image generation is free." : "No AI image provider is enabled (AI_IMAGE_PROVIDER=unconfigured). Manual image upload and asset management work without any paid API.",
        licensingNotice: "Automated checks cannot guarantee copyright originality, commercial licensing, or legal clearance. Review your image provider\u2019s current commercial-use terms before publishing.",
        capabilities: getImageCapabilitiesForModel(cfg.aiImageProvider, cfg.aiImageModel),
        limits: {
          maxImagesPerUserDay: cfg.aiMaxImagesPerUserDay,
          maxImagesPerBookDay: cfg.aiMaxImagesPerBookDay,
          maxDailyImageCostUsd: cfg.aiMaxDailyImageCostUsd,
          maxUploadBytes: cfg.aiImageMaxUploadBytes,
          timeoutMs: cfg.aiImageTimeoutMs,
          maxRetries: cfg.aiImageMaxRetries
        }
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

// shared/writerSchemas.ts
import { z as z2 } from "zod";

// shared/kdpSpecs.ts
var KDP_RULESET_METADATA = {
  version: "kdp-print-rules-2026-12-28",
  verifiedDate: "2026-12-28",
  sourceUrls: [
    "https://kdp.amazon.com/en_US/help/topic/G201834180",
    "https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6",
    "https://kdp.amazon.com/cover-templates"
  ]
};
var STANDARD_PAPERBACK_LIMITS = {
  black_and_white_white: { min: 24, max: 828 },
  black_and_white_cream: { min: 24, max: 776 },
  standard_color_white: { min: 72, max: 600 },
  premium_color_white: { min: 24, max: 828 }
};
var WIDE_LETTER_PAPERBACK_LIMITS = {
  black_and_white_white: { min: 24, max: 590 },
  black_and_white_cream: { min: 24, max: 550 },
  standard_color_white: { min: 72, max: 600 },
  premium_color_white: { min: 24, max: 590 }
};
var UNSUPPORTED_PAPERBACK_LIMITS = {
  black_and_white_white: null,
  black_and_white_cream: null,
  standard_color_white: null,
  premium_color_white: null
};
var SUPPORTED_HARDCOVER_LIMITS = {
  black_and_white_white: { min: 75, max: 550 },
  black_and_white_cream: { min: 75, max: 550 },
  standard_color_white: null,
  // Unsupported by KDP for hardcover
  premium_color_white: { min: 75, max: 550 }
};
var UNSUPPORTED_HARDCOVER_LIMITS = {
  black_and_white_white: null,
  black_and_white_cream: null,
  standard_color_white: null,
  premium_color_white: null
};
var KDP_TRIM_CATALOG = [
  {
    value: "5.5x8.5",
    label: '5.5" \xD7 8.5" (Digest)',
    widthIn: 5.5,
    heightIn: 8.5,
    isLargeTrim: false,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "6x9",
    label: '6" \xD7 9" (Compact Reader)',
    widthIn: 6,
    heightIn: 9,
    isLargeTrim: false,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "6.14x9.21",
    label: '6.14" \xD7 9.21" (Royal)',
    widthIn: 6.14,
    heightIn: 9.21,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "7x10",
    label: '7" \xD7 10" (Educational Workbook)',
    widthIn: 7,
    heightIn: 10,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "7.5x9.25",
    label: '7.5" \xD7 9.25" (Composition Workbook)',
    widthIn: 7.5,
    heightIn: 9.25,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "8x10",
    label: '8" \xD7 10" (Activity & Storybooks)',
    widthIn: 8,
    heightIn: 10,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "8.25x11",
    label: '8.25" \xD7 11" (Hardcover Only)',
    widthIn: 8.25,
    heightIn: 11,
    isLargeTrim: true,
    paperbackSupported: false,
    hardcoverSupported: true,
    paperbackLimits: UNSUPPORTED_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "8.5x8.5",
    label: '8.5" \xD7 8.5" (Square Picture Books)',
    widthIn: 8.5,
    heightIn: 8.5,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: WIDE_LETTER_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS
  },
  {
    value: "8.5x11",
    label: '8.5" \xD7 11" (Workbooks & Coloring)',
    widthIn: 8.5,
    heightIn: 11,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: WIDE_LETTER_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS
  }
];
var KDP_SPINE_MULTIPLIER_IN = {
  black_and_white_white: 2252e-6,
  black_and_white_cream: 25e-4,
  standard_color_white: 2252e-6,
  premium_color_white: 2347e-6
};
var KDP_CONSTANTS = {
  paperbackBleedIn: 0.125,
  paperbackSpineTextMinPages: 79,
  hardcoverSpineTextMinPages: 80,
  hardcoverSpineAllowanceIn: 0.189,
  // ~4.8 mm case laminate board allowance (estimate)
  hardcoverWrapIn: 0.591,
  // ~15 mm wrap on all 4 outer edges (estimate)
  hardcoverHingeIn: 0.394,
  // ~10 mm hinge channel each side of spine (estimate)
  outsideMarginNoBleedIn: 0.25,
  outsideMarginWithBleedIn: 0.375,
  minDpi: 300,
  barcodeWidthIn: 2,
  barcodeHeightIn: 1.2,
  inchesToMm: 25.4
};
function findTrimDefinition(trimSize) {
  return KDP_TRIM_CATALOG.find((t) => t.value === trimSize) ?? null;
}
function resolveComboKey(interiorType, paperType) {
  if (interiorType === "black_and_white") {
    return paperType === "cream" ? "black_and_white_cream" : "black_and_white_white";
  }
  if (paperType !== "white") return null;
  return interiorType === "standard_color" ? "standard_color_white" : "premium_color_white";
}
function getSpineMultiplierIn(interiorType, paperType) {
  if (interiorType === "standard_color") return KDP_SPINE_MULTIPLIER_IN.standard_color_white;
  if (interiorType === "premium_color") return KDP_SPINE_MULTIPLIER_IN.premium_color_white;
  return paperType === "cream" ? KDP_SPINE_MULTIPLIER_IN.black_and_white_cream : KDP_SPINE_MULTIPLIER_IN.black_and_white_white;
}
function getGutterMarginIn(pageCount) {
  if (pageCount <= 150) return 0.375;
  if (pageCount <= 300) return 0.5;
  if (pageCount <= 500) return 0.625;
  if (pageCount <= 700) return 0.75;
  return 0.875;
}
function getExactPageCountBounds(format, trim, interiorType, paperType) {
  if (format === "ebook" || !trim) return null;
  const combo = resolveComboKey(interiorType, paperType);
  if (!combo) return null;
  return format === "hardcover" ? trim.hardcoverLimits[combo] : trim.paperbackLimits[combo];
}
function roundTo(n, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}
function evaluateKdpSpecs(input) {
  const checks = [];
  const trim = input.trim_size ? findTrimDefinition(input.trim_size) : null;
  const pages = Math.max(0, Math.floor(Number(input.target_page_count) || 0));
  const isPrint = input.book_format !== "ebook";
  const baseMeta = {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    selectedSpecs: { ...input }
  };
  if (!isPrint) {
    checks.push({
      id: "format_ebook",
      label: "Digital format",
      severity: "pass",
      kind: "advisory",
      message: "eBooks do not use fixed print trim sizes, bleed, or spine dimensions."
    });
    return {
      ...baseMeta,
      isPrint: false,
      trim,
      pageBounds: null,
      insideMarginIn: 0,
      outsideMarginIn: 0,
      topBottomMarginIn: 0,
      interiorPdfWidthIn: 0,
      interiorPdfHeightIn: 0,
      spineMultiplierIn: 0,
      spineWidthIn: 0,
      spineWidthMm: 0,
      spineTextAllowed: false,
      spineTextMinPages: 0,
      coverFullWidthIn: 0,
      coverFullHeightIn: 0,
      coverFullWidthMm: 0,
      coverFullHeightMm: 0,
      coverEdgeAllowanceIn: 0,
      hingeWidthIn: 0,
      isHardcoverEstimate: false,
      minRecommendedDpi: KDP_CONSTANTS.minDpi,
      checks,
      errors: [],
      warnings: [],
      errorCount: 0,
      warningCount: 0,
      passedCount: 1,
      isEligible: true
    };
  }
  if (!input.trim_size || !input.trim_size.trim()) {
    checks.push({
      id: "trim_missing",
      label: "Trim size selection",
      severity: "error",
      kind: "missing_selection",
      message: "No trim size selected. Choose a supported KDP trim size."
    });
  } else if (!trim) {
    checks.push({
      id: "trim_unknown",
      label: "Trim size",
      severity: "error",
      kind: "unsupported_combination",
      message: `Trim size "${input.trim_size}" is not in the supported KDP catalog (${KDP_RULESET_METADATA.version}).`
    });
  } else if (input.book_format === "paperback" && !trim.paperbackSupported) {
    checks.push({
      id: "trim_format",
      label: "Trim size eligibility",
      severity: "error",
      kind: "unsupported_combination",
      message: `${trim.label} is not supported for paperback. Choose another trim size or switch format to hardcover.`
    });
  } else if (input.book_format === "hardcover" && !trim.hardcoverSupported) {
    checks.push({
      id: "trim_format",
      label: "Trim size eligibility",
      severity: "error",
      kind: "unsupported_combination",
      message: `${trim.label} is not supported for KDP hardcover. Supported hardcover trims: 5.5"\xD78.5", 6"\xD79", 6.14"\xD79.21", 7"\xD710", and 8.25"\xD711".`
    });
  } else {
    checks.push({
      id: "trim_format",
      label: "Trim size eligibility",
      severity: "pass",
      kind: "advisory",
      message: `${trim.label} is supported for ${input.book_format} (${trim.isLargeTrim ? "large trim" : "regular trim"}).`
    });
  }
  if (input.book_format === "hardcover" && input.interior_type === "standard_color") {
    checks.push({
      id: "hardcover_standard_color_unsupported",
      label: "Hardcover ink compatibility",
      severity: "error",
      kind: "unsupported_combination",
      message: "Standard Color ink is NOT supported for Amazon KDP hardcover books. Choose Black & White or Premium Color on white paper."
    });
  }
  const colorRequiresWhite = (input.interior_type === "standard_color" || input.interior_type === "premium_color") && input.paper_type !== "white";
  if (colorRequiresWhite) {
    checks.push({
      id: "paper_ink_compat",
      label: "Paper & ink compatibility",
      severity: "error",
      kind: "unsupported_combination",
      message: "Color interiors (Standard Color and Premium Color) require white paper on KDP."
    });
  } else if (!(input.book_format === "hardcover" && input.interior_type === "standard_color")) {
    checks.push({
      id: "paper_ink_compat",
      label: "Paper & ink compatibility",
      severity: "pass",
      kind: "advisory",
      message: input.interior_type === "black_and_white" ? `Black & white interior on ${input.paper_type} paper is compatible.` : `${input.interior_type === "standard_color" ? "Standard" : "Premium"} color on white paper is compatible for ${input.book_format}.`
    });
  }
  const expectedInk = input.interior_type === "black_and_white" ? "black" : "color";
  if (input.ink_type !== expectedInk) {
    checks.push({
      id: "ink_sync",
      label: "Ink setting consistency",
      severity: "warning",
      kind: "consistency",
      message: `Ink type ("${input.ink_type}") differs from interior type ("${input.interior_type}"). Saving will normalize ink to "${expectedInk}".`
    });
  }
  const pageBounds = getExactPageCountBounds(
    input.book_format,
    trim,
    input.interior_type,
    input.paper_type
  );
  if (pages <= 0) {
    checks.push({
      id: "page_count_missing",
      label: "Page count selection",
      severity: "error",
      kind: "missing_selection",
      message: "Enter a positive target page count."
    });
  } else if (pageBounds) {
    if (pages < pageBounds.min || pages > pageBounds.max) {
      checks.push({
        id: "page_count_bounds",
        label: "Page count limits",
        severity: "error",
        kind: "range_limit",
        message: `Page count (${pages}) must be between ${pageBounds.min} and ${pageBounds.max} pages for ${trim?.value ?? input.trim_size} ${input.book_format} (${input.interior_type}, ${input.paper_type} paper).`
      });
    } else {
      checks.push({
        id: "page_count_bounds",
        label: "Page count limits",
        severity: "pass",
        kind: "advisory",
        message: `${pages} pages falls within the exact ${pageBounds.min}\u2013${pageBounds.max} page range for ${trim?.value ?? input.trim_size}.`
      });
    }
  }
  if (pages > 0 && pages % 2 !== 0) {
    checks.push({
      id: "even_pages",
      label: "Even page count",
      severity: "warning",
      kind: "advisory",
      message: "Odd page counts are rounded up to an even number during KDP print manufacturing (an extra blank page is appended)."
    });
  }
  const spineTextMinPages = input.book_format === "hardcover" ? KDP_CONSTANTS.hardcoverSpineTextMinPages : KDP_CONSTANTS.paperbackSpineTextMinPages;
  const spineTextAllowed = pages >= spineTextMinPages;
  checks.push({
    id: "spine_text",
    label: "Spine text eligibility",
    severity: spineTextAllowed ? "pass" : "warning",
    kind: "advisory",
    message: spineTextAllowed ? `At ${pages} pages, spine text is permitted (minimum ${spineTextMinPages} pages).` : `Spine text is not permitted below ${spineTextMinPages} pages for ${input.book_format}. Keep the spine blank.`
  });
  if (input.book_format === "hardcover") {
    checks.push({
      id: "hardcover_verify",
      label: "Hardcover cover template required",
      severity: "warning",
      kind: "advisory",
      message: 'Hardcover wraparound dimensions are estimates (+0.189" board allowance, 0.591" wrap, 0.394" hinges). Always verify final artwork against https://kdp.amazon.com/cover-templates before upload.'
    });
  }
  checks.push({
    id: "bleed_info",
    label: "Interior bleed & margins",
    severity: "pass",
    kind: "advisory",
    message: input.bleed_config === "bleed" ? 'Bleed enabled: interior PDF adds +0.125" width and +0.25" height. Outside, top, and bottom margins must be at least 0.375".' : 'No bleed: interior PDF matches exact trim dimensions. Outside, top, and bottom margins must be at least 0.25".'
  });
  const widthIn = trim?.widthIn ?? 8.5;
  const heightIn = trim?.heightIn ?? 11;
  const hasBleed = input.bleed_config === "bleed";
  const insideMarginIn = getGutterMarginIn(pages);
  const outsideMarginIn = hasBleed ? KDP_CONSTANTS.outsideMarginWithBleedIn : KDP_CONSTANTS.outsideMarginNoBleedIn;
  const topBottomMarginIn = outsideMarginIn;
  const interiorPdfWidthIn = roundTo(
    hasBleed ? widthIn + KDP_CONSTANTS.paperbackBleedIn : widthIn,
    3
  );
  const interiorPdfHeightIn = roundTo(
    hasBleed ? heightIn + KDP_CONSTANTS.paperbackBleedIn * 2 : heightIn,
    3
  );
  const spineMultiplierIn = getSpineMultiplierIn(input.interior_type, input.paper_type);
  const isHardcover = input.book_format === "hardcover";
  const spineWidthIn = roundTo(
    pages * spineMultiplierIn + (isHardcover ? KDP_CONSTANTS.hardcoverSpineAllowanceIn : 0),
    3
  );
  const spineWidthMm = roundTo(spineWidthIn * KDP_CONSTANTS.inchesToMm, 2);
  const coverEdgeAllowanceIn = isHardcover ? KDP_CONSTANTS.hardcoverWrapIn : KDP_CONSTANTS.paperbackBleedIn;
  const hingeWidthIn = isHardcover ? KDP_CONSTANTS.hardcoverHingeIn : 0;
  const coverFullWidthIn = roundTo(
    coverEdgeAllowanceIn + widthIn + hingeWidthIn + spineWidthIn + hingeWidthIn + widthIn + coverEdgeAllowanceIn,
    3
  );
  const coverFullHeightIn = roundTo(coverEdgeAllowanceIn * 2 + heightIn, 3);
  const errors = checks.filter((c) => c.severity === "error");
  const warnings = checks.filter((c) => c.severity === "warning");
  const passedCount = checks.filter((c) => c.severity === "pass").length;
  return {
    ...baseMeta,
    isPrint: true,
    trim,
    pageBounds,
    insideMarginIn,
    outsideMarginIn,
    topBottomMarginIn,
    interiorPdfWidthIn,
    interiorPdfHeightIn,
    spineMultiplierIn,
    spineWidthIn,
    spineWidthMm,
    spineTextAllowed,
    spineTextMinPages,
    coverFullWidthIn,
    coverFullHeightIn,
    coverFullWidthMm: roundTo(coverFullWidthIn * KDP_CONSTANTS.inchesToMm, 2),
    coverFullHeightMm: roundTo(coverFullHeightIn * KDP_CONSTANTS.inchesToMm, 2),
    coverEdgeAllowanceIn,
    hingeWidthIn,
    isHardcoverEstimate: isHardcover,
    minRecommendedDpi: KDP_CONSTANTS.minDpi,
    checks,
    errors,
    warnings,
    errorCount: errors.length,
    warningCount: warnings.length,
    passedCount,
    isEligible: errors.length === 0
  };
}

// shared/writerSchemas.ts
var writerActionEnum = z2.enum([
  "generate",
  "regenerate",
  "expand",
  "shorten",
  "simplify",
  "engage",
  "change_tone",
  "improve_instructions",
  "add_examples",
  "alternative"
]);
var writerDraftActionEnum = z2.enum([
  "manual",
  "generate",
  "regenerate",
  "expand",
  "shorten",
  "simplify",
  "engage",
  "change_tone",
  "improve_instructions",
  "add_examples",
  "alternative",
  "restore"
]);
var writerToneEnum = z2.enum([
  "warm_encouraging",
  "playful_curious",
  "calm_gentle",
  "clear_instructional",
  "storytelling_vivid",
  "confident_challenge"
]);
var contentProvenanceEnum = z2.enum([
  "human_created",
  "human_edited",
  "ai_assisted",
  "ai_generated"
]);
var writerDraftStatusEnum = z2.enum([
  "draft",
  "in_review",
  "accepted",
  "rejected",
  "superseded"
]);
var contentBlockTypeEnum = z2.enum([
  "heading",
  "body",
  "instruction",
  "question",
  "activity",
  "example",
  "answer_key",
  "callout",
  "vocabulary"
]);
var writerContentBlockSchema = z2.object({
  id: z2.string().trim().min(1).max(80),
  type: contentBlockTypeEnum,
  label: z2.string().trim().max(120).optional().default(""),
  text: z2.string().trim().max(6e3),
  items: z2.array(z2.string().trim().max(600)).max(30).optional().default([])
});
var writerPageContentSchema = z2.object({
  heading: z2.string().trim().min(1).max(200),
  blocks: z2.array(writerContentBlockSchema).min(1).max(40),
  answer_key: z2.string().trim().max(4e3).optional().default(""),
  illustration_cue: z2.string().trim().max(1200).optional().default(""),
  reading_level_note: z2.string().trim().max(400).optional().default(""),
  continuity_notes: z2.string().trim().max(1200).optional().default("")
});
var continuityCharacterSchema = z2.object({
  id: z2.string().trim().min(1).max(80),
  name: z2.string().trim().min(1).max(120),
  role: z2.string().trim().max(200).optional().default(""),
  description: z2.string().trim().max(1e3).optional().default(""),
  traits: z2.string().trim().max(500).optional().default(""),
  important_facts: z2.string().trim().max(1e3).optional().default("")
});
var continuityEntrySchema = z2.object({
  id: z2.string().trim().min(1).max(80),
  term: z2.string().trim().min(1).max(160),
  definition: z2.string().trim().max(1e3).optional().default("")
});
var bookContinuitySchema = z2.object({
  characters: z2.array(continuityCharacterSchema).max(60).default([]),
  locations: z2.array(continuityEntrySchema).max(60).default([]),
  vocabulary: z2.array(continuityEntrySchema).max(200).default([]),
  terminology: z2.array(continuityEntrySchema).max(120).default([]),
  narrative_events: z2.array(continuityEntrySchema).max(120).default([]),
  learning_concepts: z2.array(continuityEntrySchema).max(120).default([]),
  style_notes: z2.string().trim().max(3e3).default("")
}).strict();
var writerGenerateRequestSchema = z2.object({
  action: writerActionEnum.default("generate"),
  tone: writerToneEnum.default("warm_encouraging"),
  custom_instructions: z2.string().trim().max(2500).optional().default(""),
  vocabulary_limit: z2.string().trim().max(400).optional().default(""),
  source_draft_id: z2.string().uuid().optional().nullable(),
  target_word_count: z2.number().int().min(10).max(1500).optional(),
  section_id: z2.string().trim().max(120).optional().nullable()
}).strict();
var writerSectionGenerateRequestSchema = z2.object({
  tone: writerToneEnum.default("warm_encouraging"),
  custom_instructions: z2.string().trim().max(2500).optional().default(""),
  max_pages: z2.number().int().min(1).max(5).optional().default(3),
  skip_accepted: z2.boolean().optional().default(true)
}).strict();
var writerManualSaveSchema = z2.object({
  structured_content: writerPageContentSchema,
  tone: writerToneEnum.optional().default("warm_encouraging"),
  instructions_used: z2.string().trim().max(2500).optional().default(""),
  parent_draft_id: z2.string().uuid().optional().nullable(),
  provenance: contentProvenanceEnum.optional(),
  section_id: z2.string().trim().max(120).optional().nullable()
}).strict();
var writerDraftStatusActionSchema = z2.object({
  action: z2.enum(["accept", "reject", "in_review"]),
  override_warnings: z2.boolean().optional().default(true)
}).strict();
var writerValidateSchema = z2.object({
  structured_content: writerPageContentSchema,
  plan_page_id: z2.string().trim().max(120).optional()
}).strict();
function flattenWriterContentToText(content) {
  const parts = [content.heading];
  for (const b of content.blocks) {
    if (b.label) parts.push(b.label);
    if (b.text) parts.push(b.text);
    if (b.items && b.items.length > 0) parts.push(...b.items);
  }
  if (content.answer_key) parts.push(content.answer_key);
  return parts.filter(Boolean).join("\n");
}
function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}
function countSyllables(word) {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}
function computeReadingMetrics(content) {
  const text = flattenWriterContentToText(content);
  const charCount = text.length;
  const words = text.match(/[A-Za-z0-9'-]+/g) ?? [];
  const wordCount = words.length;
  const sentences = text.split(/[.!?]+(?:\s|$)|\n+/).map((s) => s.trim()).filter(Boolean);
  const sentenceCount = Math.max(1, sentences.length);
  const avgWordsPerSentence = wordCount > 0 ? Math.round(wordCount / sentenceCount * 10) / 10 : 0;
  let totalSyllables = 0;
  let polysyllableCount = 0;
  for (const w of words) {
    const syl = countSyllables(w);
    totalSyllables += syl;
    if (syl >= 3) polysyllableCount += 1;
  }
  const polysyllableRatio = wordCount > 0 ? Math.round(polysyllableCount / wordCount * 1e3) / 1e3 : 0;
  const fkRaw = wordCount > 0 ? 0.39 * (wordCount / sentenceCount) + 11.8 * (totalSyllables / wordCount) - 15.59 : 0;
  const fleschKincaidGrade = Math.max(0, Math.round(fkRaw * 10) / 10);
  let estimatedAgeBand = "3\u20135 years";
  if (fleschKincaidGrade > 6) estimatedAgeBand = "11+ years";
  else if (fleschKincaidGrade > 4) estimatedAgeBand = "9\u201311 years";
  else if (fleschKincaidGrade > 2.5) estimatedAgeBand = "7\u20139 years";
  else if (fleschKincaidGrade > 1.2) estimatedAgeBand = "5\u20137 years";
  return {
    wordCount,
    charCount,
    sentenceCount,
    avgWordsPerSentence,
    polysyllableCount,
    polysyllableRatio,
    fleschKincaidGrade,
    estimatedAgeBand
  };
}
var BLOCK_TYPE_TO_ELEMENT = {
  heading: "heading",
  body: "text",
  instruction: "instruction",
  question: "text",
  activity: "worksheet_grid",
  example: "text",
  answer_key: "answer_area",
  callout: "text",
  vocabulary: "text"
};
function convertWriterContentToPageElements(content, trimSize, marginIn = 0.625) {
  const trim = findTrimDefinition(trimSize);
  const pageW = trim?.widthIn ?? 8.5;
  const pageH = trim?.heightIn ?? 11;
  const pt = (inches) => Math.round(inches * 72 * 100) / 100;
  const usableW = Math.max(200, pt(pageW - marginIn * 2));
  const startX = pt(marginIn);
  const maxY = pt(pageH - marginIn);
  const elements = [];
  let cursorY = pt(marginIn);
  let z10 = 0;
  elements.push({
    element_type: "heading",
    z_index: z10++,
    x: startX,
    y: cursorY,
    width: usableW,
    height: 44,
    content: {
      block_type: "heading",
      text: content.heading
    },
    style: { fontFamily: "serif", fontSize: 22, fontWeight: "600", align: "left" }
  });
  cursorY += 54;
  for (const block of content.blocks) {
    const linesEstimate = Math.max(
      1,
      Math.ceil((block.text.length + block.items.join(" ").length) / 62) + block.items.length
    );
    const height = Math.min(220, Math.max(36, 20 + linesEstimate * 16));
    const yPos = Math.min(cursorY, Math.max(pt(marginIn), maxY - height));
    elements.push({
      element_type: BLOCK_TYPE_TO_ELEMENT[block.type],
      z_index: z10++,
      x: startX,
      y: yPos,
      width: usableW,
      height,
      content: {
        block_id: block.id,
        block_type: block.type,
        label: block.label || void 0,
        text: block.text,
        items: block.items.length > 0 ? block.items : void 0
      },
      style: {
        fontFamily: "sans",
        fontSize: block.type === "instruction" ? 12 : 11,
        fontWeight: block.type === "instruction" ? "600" : "400"
      }
    });
    cursorY = yPos + height + 12;
  }
  if (content.answer_key) {
    const height = 56;
    const yPos = Math.min(cursorY, Math.max(pt(marginIn), maxY - height));
    elements.push({
      element_type: "answer_area",
      z_index: z10++,
      x: startX,
      y: yPos,
      width: usableW,
      height,
      content: {
        block_type: "answer_key",
        label: "Answer Key",
        text: content.answer_key
      },
      style: { fontFamily: "mono", fontSize: 9.5 }
    });
  }
  return elements;
}

// shared/illustrationSchemas.ts
import { z as z3 } from "zod";
var illustrationAssetKindEnum = z3.enum([
  "page_illustration",
  "character_reference",
  "scene",
  "background",
  "decorative"
]);
var illustrationPlacementModeEnum = z3.enum([
  "full_page",
  "half_page",
  "decorative",
  "background",
  "character_spot"
]);
var illustrationActionEnum = z3.enum([
  "upload",
  "generate",
  "regenerate",
  "alternative",
  "change_style",
  "change_background",
  "change_composition",
  "change_pose",
  "adjust_colors",
  "simplify_details",
  "restore"
]);
var illustrationGenerateActionEnum = z3.enum([
  "generate",
  "regenerate",
  "alternative",
  "change_style",
  "change_background",
  "change_composition",
  "change_pose",
  "adjust_colors",
  "simplify_details"
]);
var illustrationAspectRatioEnum = z3.enum([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9"
]);
var illustrationSizeEnum = z3.enum(["1K", "2K", "4K"]);
var illustrationComplexityEnum = z3.enum(["simple", "balanced", "detailed"]);
var ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp"
];
var illustrationCollectionSchema = z3.object({
  name: z3.string().trim().min(1, "Collection name is required").max(120),
  description: z3.string().trim().max(600).optional().default("")
}).strict();
var illustrationStyleInputSchema = z3.object({
  name: z3.string().trim().min(1, "Style name is required").max(120),
  preset_key: z3.string().trim().max(60).optional().default("custom"),
  color_palette: z3.string().trim().max(400).optional().default(""),
  line_weight: z3.string().trim().max(120).optional().default("medium"),
  texture: z3.string().trim().max(240).optional().default(""),
  shading: z3.string().trim().max(240).optional().default(""),
  background_treatment: z3.string().trim().max(300).optional().default(""),
  complexity: illustrationComplexityEnum.optional().default("balanced"),
  intended_age_group: z3.string().trim().max(60).optional().default(""),
  consistency_instructions: z3.string().trim().max(1e3).optional().default(""),
  is_default: z3.boolean().optional().default(false)
}).strict();
var characterVisualRefInputSchema = z3.object({
  character_key: z3.string().trim().min(1).max(120),
  character_id: z3.string().uuid().optional().nullable(),
  name: z3.string().trim().min(1, "Character name is required").max(120),
  description: z3.string().trim().max(1e3).optional().default(""),
  physical_appearance: z3.string().trim().max(800).optional().default(""),
  clothing: z3.string().trim().max(500).optional().default(""),
  colors: z3.string().trim().max(400).optional().default(""),
  accessories: z3.string().trim().max(400).optional().default(""),
  personality: z3.string().trim().max(400).optional().default(""),
  visual_prompt: z3.string().trim().max(1200).optional().default(""),
  reference_storage_path: z3.string().trim().max(500).optional().nullable(),
  reference_illustration_id: z3.string().uuid().optional().nullable(),
  parent_ref_id: z3.string().uuid().optional().nullable()
}).strict();
var illustrationPromptSpecSchema = z3.object({
  subject: z3.string().trim().min(1, "Subject is required").max(500),
  scene: z3.string().trim().max(500).optional().default(""),
  action: z3.string().trim().max(400).optional().default(""),
  composition: z3.string().trim().max(300).optional().default(""),
  camera_angle: z3.string().trim().max(200).optional().default(""),
  environment: z3.string().trim().max(400).optional().default(""),
  palette: z3.string().trim().max(300).optional().default(""),
  lighting: z3.string().trim().max(240).optional().default(""),
  background: z3.string().trim().max(300).optional().default("clean uncluttered background"),
  placement_notes: z3.string().trim().max(300).optional().default(""),
  extra_instructions: z3.string().trim().max(800).optional().default("")
}).strict();
var illustrationGenerateRequestSchema = z3.object({
  title: z3.string().trim().min(1, "Title is required").max(160),
  action: illustrationGenerateActionEnum.default("generate"),
  asset_kind: illustrationAssetKindEnum.default("page_illustration"),
  placement_mode: illustrationPlacementModeEnum.default("half_page"),
  plan_page_id: z3.string().trim().max(120).optional().nullable(),
  collection_id: z3.string().uuid().optional().nullable(),
  style_id: z3.string().uuid().optional().nullable(),
  character_ref_id: z3.string().uuid().optional().nullable(),
  character_key: z3.string().trim().max(120).optional().nullable(),
  parent_illustration_id: z3.string().uuid().optional().nullable(),
  aspect_ratio: illustrationAspectRatioEnum.default("1:1"),
  image_size: illustrationSizeEnum.default("1K"),
  prompt_spec: illustrationPromptSpecSchema,
  custom_prompt_override: z3.string().trim().max(3500).optional().default(""),
  negative_prompt: z3.string().trim().max(800).optional().default(""),
  tags: z3.array(z3.string().trim().min(1).max(40)).max(15).optional().default([]),
  is_black_and_white_book: z3.boolean().optional()
}).strict();
var illustrationUploadRequestSchema = z3.object({
  title: z3.string().trim().min(1, "Title is required").max(160),
  asset_kind: illustrationAssetKindEnum.default("page_illustration"),
  placement_mode: illustrationPlacementModeEnum.default("half_page"),
  plan_page_id: z3.string().trim().max(120).optional().nullable(),
  collection_id: z3.string().uuid().optional().nullable(),
  style_id: z3.string().uuid().optional().nullable(),
  character_ref_id: z3.string().uuid().optional().nullable(),
  character_key: z3.string().trim().max(120).optional().nullable(),
  parent_illustration_id: z3.string().uuid().optional().nullable(),
  mime_type: z3.enum(ALLOWED_IMAGE_MIME_TYPES),
  base64_data: z3.string().min(16),
  prompt: z3.string().trim().max(3500).optional().default(""),
  negative_prompt: z3.string().trim().max(800).optional().default(""),
  tags: z3.array(z3.string().trim().min(1).max(40)).max(15).optional().default([])
}).strict();
var illustrationStatusActionSchema = z3.object({
  action: z3.enum(["approve", "reject", "in_review", "attach_to_page"]),
  plan_page_id: z3.string().trim().max(120).optional().nullable(),
  placement_mode: illustrationPlacementModeEnum.optional()
}).strict();
var EDIT_ACTION_PREFIX = {
  generate: "Create an original standalone children\u2019s book illustration.",
  regenerate: "Create a fresh standalone variation matching the brief while keeping key traits consistent.",
  alternative: "Create a distinct creative composition alternative for the same subject and brief.",
  change_style: "Re-render this illustration concept using the updated illustration style profile.",
  change_background: "Keep the main subject and adjust only the background setting as specified.",
  change_composition: "Adjust framing and visual balance for cleaner page placement.",
  change_pose: "Show the same character in a new natural pose and action while keeping appearance consistent.",
  adjust_colors: "Refine the color harmony and contrast according to the updated palette instructions.",
  simplify_details: "Remove clutter and simplify fine details for clearer readability at print size."
};
function composeIllustrationPrompt(input) {
  const defaultNegative = [
    "no text",
    "no letters",
    "no words",
    "no numbers",
    "no watermarks",
    "no signatures",
    "no book mockup",
    "no page borders or frames unless requested",
    "no blurry or distorted anatomy",
    ...input.interiorType === "black_and_white" ? ["pure black and white line art only", "no color fills"] : []
  ];
  const userNegative = (input.negativePrompt ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const negativePrompt = Array.from(/* @__PURE__ */ new Set([...defaultNegative, ...userNegative])).join(", ");
  if (input.customPromptOverride && input.customPromptOverride.trim().length > 0) {
    return {
      prompt: input.customPromptOverride.trim(),
      negativePrompt
    };
  }
  const lines = [
    EDIT_ACTION_PREFIX[input.action],
    `Subject: ${input.spec.subject}.`
  ];
  if (input.targetAgeGroup) lines.push(`Audience: children ages ${input.targetAgeGroup}.`);
  if (input.spec.scene) lines.push(`Scene: ${input.spec.scene}.`);
  if (input.spec.action) lines.push(`Action: ${input.spec.action}.`);
  if (input.spec.composition) lines.push(`Composition: ${input.spec.composition}.`);
  if (input.spec.camera_angle) lines.push(`Camera angle: ${input.spec.camera_angle}.`);
  if (input.spec.environment) lines.push(`Environment: ${input.spec.environment}.`);
  if (input.spec.palette) lines.push(`Palette: ${input.spec.palette}.`);
  if (input.spec.lighting) lines.push(`Lighting: ${input.spec.lighting}.`);
  if (input.spec.background) lines.push(`Background: ${input.spec.background}.`);
  if (input.spec.placement_notes) lines.push(`Page placement note: ${input.spec.placement_notes}.`);
  if (input.characterRef?.name) {
    const charParts = [
      `Character reference \u2014 ${input.characterRef.name}`,
      input.characterRef.physical_appearance && `appearance: ${input.characterRef.physical_appearance}`,
      input.characterRef.clothing && `clothing: ${input.characterRef.clothing}`,
      input.characterRef.colors && `colors: ${input.characterRef.colors}`,
      input.characterRef.accessories && `accessories: ${input.characterRef.accessories}`,
      input.characterRef.personality && `expression/mood: ${input.characterRef.personality}`,
      input.characterRef.visual_prompt && `visual cues: ${input.characterRef.visual_prompt}`
    ].filter(Boolean);
    lines.push(`${charParts.join("; ")}.`);
  }
  if (input.style?.name) {
    const styleParts = [
      `Style: ${input.style.name}`,
      input.style.color_palette && `palette: ${input.style.color_palette}`,
      input.style.line_weight && `line weight: ${input.style.line_weight}`,
      input.style.texture && `texture: ${input.style.texture}`,
      input.style.shading && `shading: ${input.style.shading}`,
      input.style.background_treatment && `background treatment: ${input.style.background_treatment}`,
      input.style.complexity && `complexity: ${input.style.complexity}`,
      input.style.consistency_instructions && `consistency: ${input.style.consistency_instructions}`
    ].filter(Boolean);
    lines.push(`${styleParts.join("; ")}.`);
  }
  if (input.interiorType === "black_and_white") {
    lines.push("Print constraint: Crisp monochrome black-and-white interior artwork suitable for KDP print.");
  }
  if (input.spec.extra_instructions) {
    lines.push(`Additional guidance: ${input.spec.extra_instructions}`);
  }
  if (negativePrompt) {
    lines.push(`Avoid: ${negativePrompt}.`);
  }
  return {
    prompt: lines.join("\n"),
    negativePrompt
  };
}
function detectImageMimeFromBytes(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) {
    return "image/png";
  }
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return "image/jpeg";
  }
  if (bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
    return "image/webp";
  }
  return null;
}
function readUInt32BE(b, offset) {
  return (b[offset] << 24 | b[offset + 1] << 16 | b[offset + 2] << 8 | b[offset + 3]) >>> 0;
}
function readUInt16BE(b, offset) {
  return (b[offset] << 8 | b[offset + 1]) >>> 0;
}
function readUInt24LE(b, offset) {
  return (b[offset] | b[offset + 1] << 8 | b[offset + 2] << 16) >>> 0;
}
function readUInt16LE(b, offset) {
  return (b[offset] | b[offset + 1] << 8) >>> 0;
}
function extractImageDimensions(bytes, mime) {
  try {
    if (mime === "image/png" && bytes.length >= 24) {
      return {
        width: readUInt32BE(bytes, 16),
        height: readUInt32BE(bytes, 20)
      };
    }
    if (mime === "image/jpeg") {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 255) break;
        const marker = bytes[offset + 1];
        if (marker === 192 || marker === 193 || marker === 194) {
          return {
            height: readUInt16BE(bytes, offset + 5),
            width: readUInt16BE(bytes, offset + 7)
          };
        }
        const len = readUInt16BE(bytes, offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
      return null;
    }
    if (mime === "image/webp" && bytes.length >= 30) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === "VP8X" && bytes.length >= 30) {
        return {
          width: readUInt24LE(bytes, 24) + 1,
          height: readUInt24LE(bytes, 27) + 1
        };
      }
      if (chunk === "VP8 " && bytes.length >= 30) {
        return {
          width: readUInt16LE(bytes, 26) & 16383,
          height: readUInt16LE(bytes, 28) & 16383
        };
      }
      if (chunk === "VP8L" && bytes.length >= 25) {
        const b1 = bytes[21];
        const b2 = bytes[22];
        const b3 = bytes[23];
        const b4 = bytes[24];
        return {
          width: 1 + ((b2 & 63) << 8 | b1),
          height: 1 + ((b4 & 15) << 10 | b3 << 2 | (b2 & 192) >> 6)
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}
function inspectImageBytes(bytes, declaredMime, maxBytes = 15 * 1024 * 1024) {
  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: 0,
      error: "Image file is empty."
    };
  }
  if (bytes.length > maxBytes) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: `Image file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
    };
  }
  const detected = detectImageMimeFromBytes(bytes);
  if (!detected) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: "Unsupported or corrupted image file. Upload a valid PNG, JPEG, or WebP image."
    };
  }
  if (declaredMime && declaredMime !== detected) {
    return {
      valid: false,
      detectedMimeType: detected,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: `File signature (${detected}) does not match declared MIME type (${declaredMime}).`
    };
  }
  const dims = extractImageDimensions(bytes, detected);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return {
      valid: false,
      detectedMimeType: detected,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: "Could not determine valid pixel dimensions from image header."
    };
  }
  return {
    valid: true,
    detectedMimeType: detected,
    widthPx: dims.width,
    heightPx: dims.height,
    fileSizeBytes: bytes.length
  };
}
function convertIllustrationToPageElement(input) {
  const trim = findTrimDefinition(input.trimSize);
  const pageW = trim?.widthIn ?? 8.5;
  const pageH = trim?.heightIn ?? 11;
  const bleedIn = input.bleedConfig === "bleed" ? 0.125 : 0;
  const pt = (inches) => Math.round(inches * 72 * 100) / 100;
  const safeW = Math.max(2, pageW - input.marginIn * 2);
  const safeH = Math.max(2, pageH - input.marginIn * 2);
  const aspect = input.widthPx && input.heightPx && input.heightPx > 0 ? input.widthPx / input.heightPx : 1;
  let boxW = safeW;
  let boxH = safeH * 0.5;
  let xIn = input.marginIn;
  let yIn = input.marginIn;
  let zIndex = 1;
  if (input.placementMode === "full_page" || input.placementMode === "background") {
    boxW = pageW + bleedIn * 2;
    boxH = pageH + bleedIn * 2;
    xIn = -bleedIn;
    yIn = -bleedIn;
    zIndex = 0;
  } else if (input.placementMode === "half_page") {
    const targetH = safeH * 0.46;
    const fitW = Math.min(safeW, targetH * aspect);
    const fitH = fitW / aspect;
    boxW = fitW;
    boxH = Math.min(targetH, fitH);
    xIn = input.marginIn + (safeW - boxW) / 2;
    yIn = input.marginIn + (safeH - boxH);
    zIndex = 1;
  } else if (input.placementMode === "character_spot") {
    const maxDim = Math.min(safeW * 0.45, safeH * 0.35);
    boxW = aspect >= 1 ? maxDim : maxDim * aspect;
    boxH = aspect >= 1 ? maxDim / aspect : maxDim;
    xIn = input.marginIn + safeW - boxW;
    yIn = input.marginIn + safeH - boxH;
    zIndex = 2;
  } else {
    const maxDim = Math.min(safeW * 0.25, 1.8);
    boxW = aspect >= 1 ? maxDim : maxDim * aspect;
    boxH = aspect >= 1 ? maxDim / aspect : maxDim;
    xIn = input.marginIn;
    yIn = input.marginIn + safeH - boxH;
    zIndex = 1;
  }
  return {
    element_type: "image",
    z_index: zIndex,
    x: pt(xIn),
    y: pt(yIn),
    width: pt(boxW),
    height: pt(boxH),
    content: {
      title: input.title,
      alt: input.altText ?? input.title,
      placement_mode: input.placementMode,
      preserve_aspect_ratio: true,
      bleed_aware: input.bleedConfig === "bleed",
      natural_width_px: input.widthPx,
      natural_height_px: input.heightPx
    },
    style: {
      objectFit: input.placementMode === "full_page" || input.placementMode === "background" ? "cover" : "contain",
      opacity: input.placementMode === "background" ? 0.28 : 1
    }
  };
}

// shared/pageDesignerSchemas.ts
import { z as z4 } from "zod";
var PT_PER_INCH = 72;
var DESIGNER_ELEMENT_TYPES = [
  "text",
  "heading",
  "instruction",
  "caption",
  "page_number",
  "image",
  "background",
  "shape",
  "number_label",
  "writing_lines",
  "tracing_letters",
  "worksheet_grid",
  "answer_area",
  "matching_activity",
  "qa_block",
  "vocabulary_list"
];
var TEXT_BEARING_ELEMENT_TYPES = /* @__PURE__ */ new Set([
  "text",
  "heading",
  "instruction",
  "caption",
  "page_number",
  "number_label",
  "qa_block",
  "vocabulary_list",
  "tracing_letters",
  "matching_activity"
]);
var designerElementTypeSchema = z4.enum(DESIGNER_ELEMENT_TYPES);
var pageElementStyleSchema = z4.object({
  fontFamily: z4.string().max(120).optional(),
  fontSize: z4.number().min(4).max(200).optional(),
  fontWeight: z4.union([z4.string().max(20), z4.number().min(100).max(900)]).optional(),
  fontStyle: z4.enum(["normal", "italic"]).optional(),
  color: z4.string().max(40).optional(),
  backgroundColor: z4.string().max(40).optional(),
  textAlign: z4.enum(["left", "center", "right", "justify"]).optional(),
  lineHeight: z4.number().min(0.8).max(4).optional(),
  letterSpacing: z4.number().min(-4).max(30).optional(),
  paragraphSpacing: z4.number().min(0).max(80).optional(),
  padding: z4.number().min(0).max(120).optional(),
  borderColor: z4.string().max(40).optional(),
  borderWidth: z4.number().min(0).max(24).optional(),
  borderStyle: z4.enum(["none", "solid", "dashed", "dotted"]).optional(),
  borderRadius: z4.number().min(0).max(200).optional(),
  opacity: z4.number().min(0).max(1).optional(),
  objectFit: z4.enum(["contain", "cover", "fill"]).optional(),
  shapeKind: z4.enum(["rectangle", "rounded_rect", "ellipse", "line", "star", "badge"]).optional(),
  cropX: z4.number().min(0).max(100).optional(),
  cropY: z4.number().min(0).max(100).optional(),
  cropScale: z4.number().min(1).max(3).optional(),
  lineColor: z4.string().max(40).optional(),
  strokeDasharray: z4.string().max(40).optional()
}).passthrough();
var pageElementInputSchema = z4.object({
  id: z4.string().uuid().optional(),
  element_type: designerElementTypeSchema,
  name: z4.string().trim().max(120).optional().default(""),
  z_index: z4.number().int().min(-1e3).max(1e4).default(0),
  x: z4.number().finite().min(-5e3).max(5e3),
  y: z4.number().finite().min(-5e3).max(5e3),
  width: z4.number().finite().min(4).max(5e3),
  height: z4.number().finite().min(4).max(5e3),
  rotation: z4.number().finite().min(-360).max(360).default(0),
  content: z4.record(z4.string(), z4.unknown()).default({}),
  style: pageElementStyleSchema.default({}),
  locked: z4.boolean().default(false),
  visible: z4.boolean().default(true),
  group_id: z4.string().trim().max(120).nullable().optional(),
  illustration_id: z4.string().uuid().nullable().optional(),
  provenance: z4.enum(["human_created", "human_edited", "ai_assisted", "ai_generated"]).default("human_created")
}).strict();
var pageCreateSchema = z4.object({
  title: z4.string().trim().min(1, "Page title is required").max(200),
  section_title: z4.string().trim().max(160).optional().default(""),
  page_type: z4.string().trim().min(1).max(60).optional().default("activity"),
  difficulty_level: z4.string().trim().max(60).optional().default("beginner"),
  learning_objective: z4.string().trim().max(600).optional().default(""),
  template_id: z4.string().uuid().nullable().optional(),
  notes: z4.string().trim().max(2e3).optional().default(""),
  background_spec: z4.record(z4.string(), z4.unknown()).optional().default({ backgroundColor: "#ffffff" }),
  elements: z4.array(pageElementInputSchema).max(200).optional().default([]),
  page_width_pt: z4.number().positive().max(3e3).optional().nullable(),
  page_height_pt: z4.number().positive().max(3e3).optional().nullable(),
  bleed_enabled: z4.boolean().optional().nullable()
}).strict();
var pageSaveLayoutSchema = z4.object({
  expected_revision: z4.number().int().min(1).nullable().optional(),
  page_patch: z4.object({
    title: z4.string().trim().min(1).max(200).optional(),
    section_title: z4.string().trim().max(160).optional(),
    page_type: z4.string().trim().min(1).max(60).optional(),
    difficulty_level: z4.string().trim().max(60).optional(),
    learning_objective: z4.string().trim().max(600).optional(),
    notes: z4.string().trim().max(2e3).optional(),
    approval_status: z4.enum(["draft", "in_review", "approved", "rejected"]).optional(),
    background_spec: z4.record(z4.string(), z4.unknown()).optional(),
    page_width_pt: z4.number().positive().max(3e3).nullable().optional(),
    page_height_pt: z4.number().positive().max(3e3).nullable().optional(),
    bleed_enabled: z4.boolean().nullable().optional(),
    validation_report: z4.record(z4.string(), z4.unknown()).optional()
  }).strict().optional().default({}),
  elements: z4.array(pageElementInputSchema).max(200)
}).strict();
var pageReorderSchema = z4.object({
  page_ids: z4.array(z4.string().uuid()).min(1).max(1e3)
}).strict();
var pageBulkActionSchema = z4.object({
  action: z4.enum(["delete", "duplicate", "set_status"]),
  page_ids: z4.array(z4.string().uuid()).min(1).max(200),
  approval_status: z4.enum(["draft", "in_review", "approved", "rejected"]).optional()
}).strict();
var pageVersionCreateSchema = z4.object({
  label: z4.string().trim().min(1, "Version label is required").max(140),
  summary: z4.string().trim().max(800).optional().default(""),
  version_kind: z4.enum(["manual", "auto_checkpoint", "auto_recovery", "restored"]).optional().default("manual")
}).strict();
var customTemplateCreateSchema = z4.object({
  name: z4.string().trim().min(1, "Template name is required").max(120),
  description: z4.string().trim().max(500).optional().default(""),
  category: z4.enum([
    "workbook",
    "tracing_handwriting",
    "activity_book",
    "coloring_book",
    "storybook",
    "alphabet_numbers",
    "preschool_learning",
    "other"
  ]).optional().default("workbook"),
  page_type: z4.string().trim().min(1).max(60).optional().default("custom"),
  trim_size: z4.string().trim().min(1).max(40).default("8.5x11"),
  layout_schema: z4.object({
    background_spec: z4.record(z4.string(), z4.unknown()).optional(),
    elements: z4.array(pageElementInputSchema).max(200)
  })
}).strict();
function inToPt(inches) {
  return roundPt(inches * PT_PER_INCH);
}
function ptToIn(pt) {
  return Math.round(pt / PT_PER_INCH * 1e3) / 1e3;
}
function roundPt(value) {
  return Math.round(value * 100) / 100;
}
function getPageGeometryPt(spec, pageNumber = 1, bleedOverride) {
  const effectiveBleed = typeof bleedOverride === "boolean" ? bleedOverride ? "bleed" : "no_bleed" : spec.bleed_config;
  const kdp = evaluateKdpSpecs({ ...spec, bleed_config: effectiveBleed });
  const trimWIn = kdp.trim?.widthIn ?? 8.5;
  const trimHIn = kdp.trim?.heightIn ?? 11;
  const bleedIn = effectiveBleed === "bleed" ? KDP_CONSTANTS.paperbackBleedIn : 0;
  const insideIn = Math.max(0.375, kdp.insideMarginIn || 0.375);
  const outsideIn = Math.max(0.25, kdp.outsideMarginIn || 0.25);
  const topBottomIn = Math.max(0.25, kdp.topBottomMarginIn || 0.25);
  const isOddPage = Math.max(1, pageNumber) % 2 === 1;
  const leftMarginPt = inToPt(isOddPage ? insideIn : outsideIn);
  const rightMarginPt = inToPt(isOddPage ? outsideIn : insideIn);
  const topMarginPt = inToPt(topBottomIn);
  const bottomMarginPt = inToPt(topBottomIn);
  const trimWidthPt = inToPt(trimWIn);
  const trimHeightPt = inToPt(trimHIn);
  const bleedPt = inToPt(bleedIn);
  return {
    trimWidthIn: trimWIn,
    trimHeightIn: trimHIn,
    trimWidthPt,
    trimHeightPt,
    bleedIn,
    bleedPt,
    pdfWidthPt: roundPt(trimWidthPt + bleedPt * 2),
    pdfHeightPt: roundPt(trimHeightPt + bleedPt * 2),
    insideMarginIn: insideIn,
    outsideMarginIn: outsideIn,
    topBottomMarginIn: topBottomIn,
    leftMarginPt,
    rightMarginPt,
    topMarginPt,
    bottomMarginPt,
    isOddPage,
    safeRectPt: {
      x: leftMarginPt,
      y: topMarginPt,
      width: Math.max(36, roundPt(trimWidthPt - leftMarginPt - rightMarginPt)),
      height: Math.max(36, roundPt(trimHeightPt - topMarginPt - bottomMarginPt))
    }
  };
}
function extractElementPlainText(el) {
  const c = el.content ?? {};
  if (typeof c.text === "string" && c.text.trim()) return c.text;
  if (typeof c.label === "string" && c.label.trim() && !Array.isArray(c.items)) return c.label;
  if (el.element_type === "qa_block" && Array.isArray(c.qa_items)) {
    return c.qa_items.map((item) => `Q: ${item.q ?? ""}
A: ${item.a ?? ""}`).join("\n\n");
  }
  if (el.element_type === "matching_activity") {
    const left = Array.isArray(c.left_items) ? c.left_items : [];
    const right = Array.isArray(c.right_items) ? c.right_items : [];
    return [...left, ...right].join("\n");
  }
  if (el.element_type === "vocabulary_list" && Array.isArray(c.entries)) {
    return c.entries.map((item) => `${item.word ?? ""}: ${item.definition ?? ""}`).join("\n");
  }
  if (Array.isArray(c.items)) {
    return c.items.map(String).join("\n");
  }
  return "";
}
function detectTextOverflow(el) {
  const text = extractElementPlainText(el);
  if (!text || !TEXT_BEARING_ELEMENT_TYPES.has(el.element_type)) {
    return {
      overflows: false,
      estimatedLines: 0,
      maxVisibleLines: 999,
      estimatedHeightPt: 0,
      availableHeightPt: el.height
    };
  }
  const style = el.style ?? {};
  const fontSize = Math.max(6, Number(style.fontSize ?? (el.element_type === "heading" ? 22 : 12)));
  const lineHeight = Math.max(0.9, Number(style.lineHeight ?? 1.35));
  const letterSpacing = Number(style.letterSpacing ?? 0);
  const paragraphSpacing = Number(style.paragraphSpacing ?? 4);
  const padding = Number(style.padding ?? 4);
  const borderWidth = Number(style.borderWidth ?? 0);
  const availW = Math.max(12, el.width - (padding + borderWidth) * 2);
  const availH = Math.max(8, el.height - (padding + borderWidth) * 2);
  const avgCharW = Math.max(2, fontSize * 0.53 + letterSpacing);
  const charsPerLine = Math.max(1, Math.floor(availW / avgCharW));
  const paragraphs = text.split(/\r?\n/);
  let estimatedLines = 0;
  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      estimatedLines += 1;
      continue;
    }
    const words = para.split(/\s+/);
    let lineLen = 0;
    let paraLines = 1;
    for (const word of words) {
      if (lineLen === 0) {
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        } else {
          lineLen = word.length;
        }
      } else if (lineLen + 1 + word.length <= charsPerLine) {
        lineLen += 1 + word.length;
      } else {
        paraLines += 1;
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        } else {
          lineLen = word.length;
        }
      }
    }
    estimatedLines += paraLines;
  }
  const lineBoxH = fontSize * lineHeight;
  const estimatedHeightPt = roundPt(
    estimatedLines * lineBoxH + Math.max(0, paragraphs.length - 1) * paragraphSpacing
  );
  const maxVisibleLines = Math.max(0, Math.floor(availH / lineBoxH));
  return {
    overflows: estimatedHeightPt > availH + 2,
    estimatedLines,
    maxVisibleLines,
    estimatedHeightPt,
    availableHeightPt: roundPt(availH)
  };
}
function validatePageLayout(input) {
  const kdp = evaluateKdpSpecs(input.spec);
  const geom = getPageGeometryPt(input.spec, input.pageNumber, input.bleedOverride);
  const issues = [];
  for (const err of kdp.errors) {
    issues.push({
      id: `kdp_${err.id}`,
      severity: "error",
      category: "kdp_spec",
      label: `Book spec: ${err.label}`,
      message: err.message
    });
  }
  if (typeof input.storedWidthPt === "number" && typeof input.storedHeightPt === "number" && (Math.abs(input.storedWidthPt - geom.trimWidthPt) > 2 || Math.abs(input.storedHeightPt - geom.trimHeightPt) > 2)) {
    issues.push({
      id: "page_dim_mismatch",
      severity: "warning",
      category: "page_dimensions",
      label: "Page dimensions differ from book trim size",
      message: `Saved page dimensions (${ptToIn(input.storedWidthPt)}" \xD7 ${ptToIn(input.storedHeightPt)}") differ from current book trim (${geom.trimWidthIn}" \xD7 ${geom.trimHeightIn}").`
    });
  }
  const minX = -geom.bleedPt;
  const minY = -geom.bleedPt;
  const maxX = geom.trimWidthPt + geom.bleedPt;
  const maxY = geom.trimHeightPt + geom.bleedPt;
  const safeLeft = geom.safeRectPt.x;
  const safeRight = geom.safeRectPt.x + geom.safeRectPt.width;
  const safeTop = geom.safeRectPt.y;
  const safeBottom = geom.safeRectPt.y + geom.safeRectPt.height;
  for (const el of input.elements) {
    if (!el.visible) continue;
    const isFullBleedDecor = el.element_type === "background" || el.element_type === "image" && (el.content?.placement_mode === "full_page" || el.content?.placement_mode === "background");
    const labelName = el.name || el.element_type.replace(/_/g, " ");
    const outsideTol = 1.5;
    if (el.x < minX - outsideTol || el.y < minY - outsideTol || el.x + el.width > maxX + outsideTol || el.y + el.height > maxY + outsideTol) {
      issues.push({
        id: `outside_${el.id}`,
        elementId: el.id,
        severity: "error",
        category: "printable_area",
        label: `Outside printable area: ${labelName}`,
        message: `"${labelName}" extends beyond the ${geom.bleedIn > 0 ? "bleed" : "trim"} boundary and may be clipped by KDP print trimming.`
      });
    }
    if (!isFullBleedDecor && el.element_type !== "background") {
      const isText = TEXT_BEARING_ELEMENT_TYPES.has(el.element_type);
      const crossesGutter = geom.isOddPage ? el.x < safeLeft - 1 : el.x + el.width > safeRight + 1;
      const crossesOuter = geom.isOddPage ? el.x + el.width > safeRight + 1 : el.x < safeLeft - 1;
      const crossesTopBottom = el.y < safeTop - 1 || el.y + el.height > safeBottom + 1;
      if (crossesGutter) {
        issues.push({
          id: `gutter_${el.id}`,
          elementId: el.id,
          severity: isText ? "error" : "warning",
          category: "gutter",
          label: `Insufficient gutter clearance: ${labelName}`,
          message: `"${labelName}" enters the ${geom.insideMarginIn}" ${geom.isOddPage ? "left" : "right"} gutter margin for page ${input.pageNumber}.`
        });
      } else if (crossesOuter || crossesTopBottom) {
        issues.push({
          id: `margin_${el.id}`,
          elementId: el.id,
          severity: isText ? "warning" : "warning",
          category: "safe_margin",
          label: `Crosses safe margin: ${labelName}`,
          message: `"${labelName}" crosses the safe print margin (${geom.outsideMarginIn}" outside / ${geom.topBottomMarginIn}" top-bottom).`
        });
      }
    }
    const overflow = detectTextOverflow(el);
    if (overflow.overflows) {
      issues.push({
        id: `overflow_${el.id}`,
        elementId: el.id,
        severity: "error",
        category: "text_overflow",
        label: `Text overflow risk: ${labelName}`,
        message: `Estimated text height (${overflow.estimatedHeightPt} pt, ~${overflow.estimatedLines} lines) exceeds box height (${overflow.availableHeightPt} pt). Enlarge the box or shorten text.`
      });
    }
    if (el.element_type === "image") {
      const natW = Number(el.content?.natural_width_px ?? 0);
      const natH = Number(el.content?.natural_height_px ?? 0);
      const wIn = Math.max(0.1, el.width / PT_PER_INCH);
      const hIn = Math.max(0.1, el.height / PT_PER_INCH);
      if (natW > 0 && natH > 0) {
        const effDpi = Math.round(Math.min(natW / wIn, natH / hIn));
        if (effDpi < KDP_CONSTANTS.minDpi) {
          issues.push({
            id: `dpi_${el.id}`,
            elementId: el.id,
            severity: effDpi < 150 ? "error" : "warning",
            category: "image_resolution",
            label: `Image resolution ~${effDpi} DPI: ${labelName}`,
            message: `${natW}\xD7${natH} px placed at ${wIn.toFixed(2)}"\xD7${hIn.toFixed(2)}" yields ~${effDpi} DPI. KDP recommends ${KDP_CONSTANTS.minDpi} DPI for print.`
          });
        }
      }
    }
  }
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  const passedCount = errorCount === 0 && warningCount === 0 ? 1 : 0;
  if (issues.length === 0) {
    issues.push({
      id: "layout_ok",
      severity: "pass",
      category: "kdp_spec",
      label: "All checked KDP layout boundaries passed",
      message: `No clipping, overflow, margin, or resolution issues detected under ${KDP_RULESET_METADATA.version}.`
    });
  }
  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    disclaimer: "Internal KDP validation helps catch layout issues early, but it does NOT replace the official Amazon KDP Print Previewer before publishing.",
    status: errorCount > 0 ? "error" : warningCount > 0 ? "warning" : "pass",
    errorCount,
    warningCount,
    passedCount,
    issues,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// shared/coverSchemas.ts
import { z as z5 } from "zod";
var COVER_ZONES = ["front", "spine", "back", "spread"];
var COVER_ELEMENT_TYPES = ["heading", "text", "image", "shape"];
var coverBackgroundSchema = z5.object({
  front: z5.string().max(40).default("#FAF7F1"),
  spine: z5.string().max(40).default("#1F1D1A"),
  back: z5.string().max(40).default("#FAF7F1")
}).strict();
var coverElementSchema = z5.object({
  id: z5.string().min(1).max(120),
  zone: z5.enum(COVER_ZONES).default("front"),
  element_type: z5.enum(COVER_ELEMENT_TYPES),
  name: z5.string().trim().max(120).default(""),
  z_index: z5.number().int().min(-100).max(1e3).default(0),
  x: z5.number().finite().min(-5e3).max(1e4),
  y: z5.number().finite().min(-5e3).max(1e4),
  width: z5.number().finite().min(4).max(1e4),
  height: z5.number().finite().min(4).max(1e4),
  rotation: z5.number().finite().min(-360).max(360).default(0),
  content: z5.record(z5.string(), z5.unknown()).default({}),
  style: pageElementStyleSchema.default({}),
  locked: z5.boolean().default(false),
  visible: z5.boolean().default(true),
  illustration_id: z5.string().uuid().nullable().optional(),
  provenance: z5.enum(["human_created", "human_edited", "ai_assisted", "ai_generated"]).default("human_created")
}).strict();
var coverSaveSchema = z5.object({
  expected_revision: z5.number().int().min(1).nullable().optional(),
  title: z5.string().trim().min(1).max(160).optional(),
  finish: z5.enum(["matte", "glossy"]).optional(),
  background_spec: coverBackgroundSchema.optional(),
  elements: z5.array(coverElementSchema).max(120).optional(),
  page_count_override: z5.number().int().min(24).max(828).nullable().optional(),
  include_barcode_zone: z5.boolean().optional()
}).strict();
var coverVersionCreateSchema = z5.object({
  label: z5.string().trim().min(1, "Version label is required").max(140),
  summary: z5.string().trim().max(800).optional().default(""),
  version_kind: z5.enum(["manual", "auto_recovery", "restored"]).optional().default("manual")
}).strict();
var pdfExportRequestSchema = z5.object({
  export_type: z5.enum(["interior_pdf", "cover_pdf"]),
  include_proof_guides: z5.boolean().optional().default(false),
  page_count_override: z5.number().int().min(24).max(828).nullable().optional(),
  allow_warnings: z5.boolean().optional().default(true)
}).strict();
function computeCoverWrapGeometry(spec, pageCountOverride) {
  const effectivePages = typeof pageCountOverride === "number" && Number.isFinite(pageCountOverride) && pageCountOverride >= 24 ? Math.floor(pageCountOverride) : Math.max(24, Math.floor(spec.target_page_count || 80));
  const kdp = evaluateKdpSpecs({
    ...spec,
    target_page_count: effectivePages
  });
  const trimWidthIn = kdp.trim?.widthIn ?? 8.5;
  const trimHeightIn = kdp.trim?.heightIn ?? 11;
  const edgeAllowanceIn = kdp.isPrint ? kdp.coverEdgeAllowanceIn : KDP_CONSTANTS.paperbackBleedIn;
  const hingeWidthIn = kdp.isPrint ? kdp.hingeWidthIn : 0;
  const spineWidthIn = kdp.isPrint ? kdp.spineWidthIn : 0;
  const fullWidthIn = kdp.isPrint ? kdp.coverFullWidthIn : trimWidthIn * 2 + edgeAllowanceIn * 2;
  const fullHeightIn = kdp.isPrint ? kdp.coverFullHeightIn : trimHeightIn + edgeAllowanceIn * 2;
  const edgeAllowancePt = inToPt(edgeAllowanceIn);
  const hingeWidthPt = inToPt(hingeWidthIn);
  const spineWidthPt = inToPt(spineWidthIn);
  const trimWidthPt = inToPt(trimWidthIn);
  const trimHeightPt = inToPt(trimHeightIn);
  const fullWidthPt = roundPt(edgeAllowancePt * 2 + trimWidthPt * 2 + hingeWidthPt * 2 + spineWidthPt);
  const fullHeightPt = roundPt(edgeAllowancePt * 2 + trimHeightPt);
  const safeMarginPt = inToPt(kdp.isHardcoverEstimate ? 0.5 : 0.25);
  const backX = edgeAllowancePt;
  const leftHingeX = roundPt(backX + trimWidthPt);
  const spineX = roundPt(leftHingeX + hingeWidthPt);
  const rightHingeX = roundPt(spineX + spineWidthPt);
  const frontX = roundPt(rightHingeX + hingeWidthPt);
  const barcodeW = inToPt(KDP_CONSTANTS.barcodeWidthIn);
  const barcodeH = inToPt(KDP_CONSTANTS.barcodeHeightIn);
  const barcodeMargin = inToPt(0.25);
  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    bookFormat: spec.book_format,
    pageCountUsed: effectivePages,
    isHardcoverEstimate: kdp.isHardcoverEstimate,
    trimWidthIn,
    trimHeightIn,
    edgeAllowanceIn,
    hingeWidthIn,
    spineWidthIn,
    spineWidthMm: kdp.spineWidthMm,
    fullWidthIn,
    fullHeightIn,
    fullWidthMm: kdp.coverFullWidthMm,
    fullHeightMm: kdp.coverFullHeightMm,
    fullWidthPt,
    fullHeightPt,
    edgeAllowancePt,
    hingeWidthPt,
    spineWidthPt,
    trimWidthPt,
    trimHeightPt,
    safeMarginPt,
    spineTextAllowed: kdp.spineTextAllowed,
    spineTextMinPages: kdp.spineTextMinPages,
    backRectPt: { x: backX, y: edgeAllowancePt, width: trimWidthPt, height: trimHeightPt },
    leftHingeRectPt: { x: leftHingeX, y: edgeAllowancePt, width: hingeWidthPt, height: trimHeightPt },
    spineRectPt: { x: spineX, y: edgeAllowancePt, width: spineWidthPt, height: trimHeightPt },
    rightHingeRectPt: { x: rightHingeX, y: edgeAllowancePt, width: hingeWidthPt, height: trimHeightPt },
    frontRectPt: { x: frontX, y: edgeAllowancePt, width: trimWidthPt, height: trimHeightPt },
    barcodeSafeRectPt: {
      x: roundPt(backX + trimWidthPt - barcodeMargin - barcodeW),
      y: roundPt(edgeAllowancePt + trimHeightPt - barcodeMargin - barcodeH),
      width: barcodeW,
      height: barcodeH
    }
  };
}
function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
function validateCoverDesign(input) {
  const effectivePages = typeof input.pageCountOverride === "number" && input.pageCountOverride >= 24 ? Math.floor(input.pageCountOverride) : input.spec.target_page_count;
  const kdp = evaluateKdpSpecs({ ...input.spec, target_page_count: effectivePages });
  const geom = computeCoverWrapGeometry(input.spec, effectivePages);
  const issues = [];
  if (input.spec.book_format === "ebook") {
    issues.push({
      id: "cover_ebook_note",
      severity: "warning",
      category: "kdp_spec",
      label: "eBook format selected",
      message: "Wraparound print covers apply to Paperback and Hardcover titles. Switch format to print to verify spine dimensions."
    });
  }
  for (const err of kdp.errors) {
    issues.push({
      id: `kdp_${err.id}`,
      severity: "error",
      category: "kdp_spec",
      label: `Book spec: ${err.label}`,
      message: err.message
    });
  }
  if (geom.isHardcoverEstimate) {
    issues.push({
      id: "hardcover_est",
      severity: "warning",
      category: "hardcover_template",
      label: "Hardcover wraparound estimate",
      message: 'Hardcover spine allowance (+0.189"), wrap (0.591"), and hinge (0.394") are estimates. Always cross-check against https://kdp.amazon.com/cover-templates before uploading.'
    });
  }
  for (const el of input.elements) {
    if (!el.visible) continue;
    const label = el.name || el.element_type;
    const rect = { x: el.x, y: el.y, width: el.width, height: el.height };
    if (el.zone === "spine" && (el.element_type === "text" || el.element_type === "heading")) {
      const txt = String(el.content?.text ?? "").trim();
      if (txt.length > 0 && !geom.spineTextAllowed) {
        issues.push({
          id: `spine_min_${el.id}`,
          elementId: el.id,
          severity: "error",
          category: "spine_text",
          label: `Spine text not allowed (${geom.pageCountUsed} pp)`,
          message: `KDP prohibits spine text under ${geom.spineTextMinPages} pages for ${geom.bookFormat}. Clear or hide "${label}".`
        });
      }
    }
    if (el.x < -1.5 || el.y < -1.5 || el.x + el.width > geom.fullWidthPt + 1.5 || el.y + el.height > geom.fullHeightPt + 1.5) {
      issues.push({
        id: `bleed_${el.id}`,
        elementId: el.id,
        severity: "error",
        category: "bleed_bounds",
        label: `Outside cover PDF: ${label}`,
        message: `"${label}" extends past the full wraparound PDF boundary (${geom.fullWidthIn}" \xD7 ${geom.fullHeightIn}").`
      });
    }
    if (input.includeBarcodeZone && el.element_type !== "shape" && rectsOverlap(rect, geom.barcodeSafeRectPt)) {
      issues.push({
        id: `barcode_${el.id}`,
        elementId: el.id,
        severity: el.element_type === "image" ? "warning" : "error",
        category: "barcode_zone",
        label: `Overlaps barcode zone: ${label}`,
        message: `"${label}" overlaps the KDP 2.0" \xD7 1.2" barcode safety box on the lower-right back cover.`
      });
    }
    if ((el.element_type === "text" || el.element_type === "heading") && el.zone === "front") {
      const fr = geom.frontRectPt;
      const m = geom.safeMarginPt;
      if (el.x < fr.x + m - 1 || el.x + el.width > fr.x + fr.width - m + 1 || el.y < fr.y + m - 1 || el.y + el.height > fr.y + fr.height - m + 1) {
        issues.push({
          id: `safe_front_${el.id}`,
          elementId: el.id,
          severity: "warning",
          category: "safe_zone",
          label: `Near front trim/fold edge: ${label}`,
          message: `Keep "${label}" inside the front cover safe margin to prevent clipping or hinge bending.`
        });
      }
    }
    if ((el.element_type === "text" || el.element_type === "heading") && el.zone === "back") {
      const br = geom.backRectPt;
      const m = geom.safeMarginPt;
      if (el.x < br.x + m - 1 || el.x + el.width > br.x + br.width - m + 1 || el.y < br.y + m - 1 || el.y + el.height > br.y + br.height - m + 1) {
        issues.push({
          id: `safe_back_${el.id}`,
          elementId: el.id,
          severity: "warning",
          category: "safe_zone",
          label: `Near back trim/fold edge: ${label}`,
          message: `Keep "${label}" inside the back cover safe margin.`
        });
      }
    }
    if (el.zone !== "spine" && (el.element_type === "text" || el.element_type === "heading")) {
      const ov = detectTextOverflow({
        element_type: el.element_type,
        width: el.width,
        height: el.height,
        content: el.content,
        style: el.style
      });
      if (ov.overflows) {
        issues.push({
          id: `ovf_${el.id}`,
          elementId: el.id,
          severity: "error",
          category: "text_overflow",
          label: `Text overflow risk: ${label}`,
          message: `"${label}" needs ~${ov.estimatedHeightPt} pt vertically (box is ${ov.availableHeightPt} pt).`
        });
      }
    }
    if (el.element_type === "image") {
      const natW = Number(el.content?.natural_width_px ?? 0);
      const natH = Number(el.content?.natural_height_px ?? 0);
      const wIn = Math.max(0.1, el.width / PT_PER_INCH);
      const hIn = Math.max(0.1, el.height / PT_PER_INCH);
      if (natW > 0 && natH > 0) {
        const effDpi = Math.round(Math.min(natW / wIn, natH / hIn));
        if (effDpi < KDP_CONSTANTS.minDpi) {
          issues.push({
            id: `dpi_${el.id}`,
            elementId: el.id,
            severity: effDpi < 150 ? "error" : "warning",
            category: "image_resolution",
            label: `Image resolution ~${effDpi} DPI: ${label}`,
            message: `${natW}\xD7${natH} px at ${wIn.toFixed(2)}"\xD7${hIn.toFixed(2)}" yields ~${effDpi} DPI (KDP recommends 300 DPI).`
          });
        }
      }
    }
  }
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  const passedCount = errorCount === 0 && warningCount === 0 ? 1 : 0;
  if (issues.length === 0) {
    issues.push({
      id: "cover_ok",
      severity: "pass",
      category: "kdp_spec",
      label: "All checked KDP cover rules passed",
      message: `No bleed, barcode, spine text, overflow, or resolution issues found under ${KDP_RULESET_METADATA.version}.`
    });
  }
  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    disclaimer: "Internal cover checks do NOT replace the official Amazon KDP Cover Calculator & Print Previewer before publishing.",
    status: errorCount > 0 ? "error" : warningCount > 0 ? "warning" : "pass",
    errorCount,
    warningCount,
    passedCount,
    issues,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function createDefaultCoverElements(book, geom) {
  const fr = geom.frontRectPt;
  const br = geom.backRectPt;
  const sr = geom.spineRectPt;
  const pad = inToPt(0.5);
  const elements = [
    // Front Cover Elements
    {
      id: "front-title",
      zone: "front",
      element_type: "heading",
      name: "Front Title",
      z_index: 2,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + inToPt(0.9)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(1.8),
      rotation: 0,
      content: { text: book.title || "My Children\u2019s Book" },
      style: {
        fontFamily: "Fraunces",
        fontSize: 34,
        fontWeight: "700",
        color: "#1F1D1A",
        textAlign: "center",
        lineHeight: 1.15,
        padding: 6
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    },
    {
      id: "front-subtitle",
      zone: "front",
      element_type: "text",
      name: "Front Subtitle",
      z_index: 3,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + inToPt(2.8)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(0.9),
      rotation: 0,
      content: { text: book.subtitle || "Fun, engaging activities for curious young minds" },
      style: {
        fontFamily: "Plus Jakarta Sans",
        fontSize: 15,
        fontStyle: "italic",
        color: "#5C574E",
        textAlign: "center",
        lineHeight: 1.35,
        padding: 4
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    },
    {
      id: "front-art",
      zone: "front",
      element_type: "image",
      name: "Front Cover Artwork",
      z_index: 1,
      x: roundPt(fr.x + fr.width / 2 - inToPt(2.1)),
      y: roundPt(fr.y + inToPt(3.8)),
      width: inToPt(4.2),
      height: inToPt(Math.min(4.2, Math.max(2.2, geom.trimHeightIn - 5.2))),
      rotation: 0,
      content: { title: "Select cover artwork from Illustration Lab", preserve_aspect_ratio: true },
      style: {
        objectFit: "contain",
        backgroundColor: "#F3EFE6",
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: "#CFC8B8",
        borderRadius: 10
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    },
    {
      id: "front-author",
      zone: "front",
      element_type: "text",
      name: "Front Author Line",
      z_index: 4,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + fr.height - inToPt(1)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(0.55),
      rotation: 0,
      content: { text: book.author_name || "Author Name" },
      style: {
        fontFamily: "Plus Jakarta Sans",
        fontSize: 14,
        fontWeight: "600",
        color: "#1F1D1A",
        textAlign: "center",
        padding: 4
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    },
    // Back Cover Elements (kept clear of bottom-right barcode safe zone)
    {
      id: "back-blurb",
      zone: "back",
      element_type: "text",
      name: "Back Cover Description",
      z_index: 2,
      x: roundPt(br.x + pad),
      y: roundPt(br.y + inToPt(1.2)),
      width: roundPt(br.width - pad * 2),
      height: inToPt(3.2),
      rotation: 0,
      content: {
        text: book.description || "Write an engaging back-cover summary introducing what young readers will learn, trace, explore, and enjoy inside this book."
      },
      style: {
        fontFamily: "Plus Jakarta Sans",
        fontSize: 12.5,
        color: "#1F1D1A",
        textAlign: "left",
        lineHeight: 1.5,
        padding: 8
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    },
    {
      id: "back-imprint",
      zone: "back",
      element_type: "text",
      name: "Back Imprint",
      z_index: 3,
      x: roundPt(br.x + pad),
      y: roundPt(br.y + br.height - inToPt(1.1)),
      width: roundPt(Math.max(120, br.width - pad * 2 - inToPt(2.3))),
      height: inToPt(0.55),
      rotation: 0,
      content: { text: book.publisher_name || "MyBoo Publishing" },
      style: {
        fontFamily: "Plus Jakarta Sans",
        fontSize: 11,
        fontWeight: "600",
        color: "#4A453D",
        textAlign: "left",
        padding: 4
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: "human_created"
    }
  ];
  elements.push({
    id: "spine-title",
    zone: "spine",
    element_type: "text",
    name: "Spine Title",
    z_index: 5,
    x: roundPt(sr.x + Math.max(0, sr.width / 2 - inToPt(0.1))),
    y: roundPt(sr.y + inToPt(0.8)),
    width: roundPt(Math.max(12, Math.min(sr.width, inToPt(0.35)))),
    height: roundPt(Math.max(120, sr.height - inToPt(1.6))),
    rotation: 0,
    content: {
      text: `${book.title || "Book Title"}${book.author_name ? `  \xB7  ${book.author_name}` : ""}`
    },
    style: {
      fontFamily: "Plus Jakarta Sans",
      fontSize: Math.max(6, Math.min(11, Math.floor((sr.width || 12) * 0.55))),
      fontWeight: "600",
      color: "#FAF7F1",
      textAlign: "center"
    },
    locked: false,
    visible: geom.spineTextAllowed,
    illustration_id: null,
    provenance: "human_created"
  });
  return elements;
}

// shared/qcSchemas.ts
import { z as z6 } from "zod";
var QC_SEVERITIES = ["error", "warning", "info"];
var QC_FINDING_STATES = ["open", "reviewed", "dismissed", "resolved"];
var QC_MODULES = [
  "kdp_specs",
  "research",
  "plan",
  "content",
  "continuity",
  "illustrations",
  "layout",
  "cover",
  "typography_fonts"
];
var qcProfileBaseObjectSchema = z6.object({
  profile_id: z6.string().trim().min(1).max(60).default("kdp_print_strict"),
  profile_name: z6.string().trim().min(1).max(100).default("KDP Print Strict"),
  require_approved_plan: z6.boolean().default(true),
  require_cover_design: z6.boolean().default(true),
  require_research_sources: z6.boolean().default(false),
  min_image_dpi: z6.number().int().min(72).max(600).default(300),
  critical_image_dpi: z6.number().int().min(50).max(300).default(150),
  min_body_font_pt: z6.number().min(6).max(36).default(10),
  block_on_warnings: z6.boolean().default(false),
  check_age_appropriateness: z6.boolean().default(true),
  check_character_consistency: z6.boolean().default(true),
  check_layout_margins: z6.boolean().default(true),
  check_international_fonts: z6.boolean().default(true),
  allow_webp_images: z6.boolean().default(true),
  warn_on_unused_assets: z6.boolean().default(true),
  warn_on_unapproved_drafts: z6.boolean().default(true)
}).strict();
var qcProfileConfigSchema = qcProfileBaseObjectSchema.refine(
  (cfg) => cfg.critical_image_dpi <= cfg.min_image_dpi,
  {
    message: "Critical DPI threshold cannot exceed minimum target DPI threshold.",
    path: ["critical_image_dpi"]
  }
);
var BUILT_IN_QC_PROFILES = {
  kdp_print_strict: {
    profile_id: "kdp_print_strict",
    profile_name: "KDP Print Strict",
    require_approved_plan: true,
    require_cover_design: true,
    require_research_sources: false,
    min_image_dpi: 300,
    critical_image_dpi: 150,
    min_body_font_pt: 10,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: true,
    warn_on_unused_assets: true,
    warn_on_unapproved_drafts: true
  },
  draft_review: {
    profile_id: "draft_review",
    profile_name: "Draft Review (Relaxed)",
    require_approved_plan: false,
    require_cover_design: false,
    require_research_sources: false,
    min_image_dpi: 200,
    critical_image_dpi: 100,
    min_body_font_pt: 8,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: true,
    warn_on_unused_assets: false,
    warn_on_unapproved_drafts: false
  },
  educational_quality: {
    profile_id: "educational_quality",
    profile_name: "Educational Quality Focus",
    require_approved_plan: true,
    require_cover_design: true,
    require_research_sources: true,
    min_image_dpi: 300,
    critical_image_dpi: 150,
    min_body_font_pt: 11,
    block_on_warnings: false,
    check_age_appropriateness: true,
    check_character_consistency: true,
    check_layout_margins: true,
    check_international_fonts: true,
    allow_webp_images: false,
    warn_on_unused_assets: true,
    warn_on_unapproved_drafts: true
  }
};
function resolveQcProfile(profileId) {
  if (profileId && profileId in BUILT_IN_QC_PROFILES) {
    return { ...BUILT_IN_QC_PROFILES[profileId] };
  }
  return { ...BUILT_IN_QC_PROFILES.kdp_print_strict };
}
var qcRunRequestSchema = z6.object({
  profile_id: z6.string().trim().min(1).max(60).optional(),
  profile_override: qcProfileBaseObjectSchema.partial().optional()
}).strict();
var qcFindingActionSchema = z6.object({
  status: z6.enum(QC_FINDING_STATES),
  reason: z6.string().trim().max(800).optional().default(""),
  resolution_note: z6.string().trim().max(800).optional().default(""),
  finding_title: z6.string().trim().max(240).optional(),
  module: z6.enum(QC_MODULES).optional(),
  severity: z6.enum(QC_SEVERITIES).optional()
}).strict().superRefine((val, ctx) => {
  if (val.status === "dismissed" && val.reason.trim().length < 5) {
    ctx.addIssue({
      code: z6.ZodIssueCode.custom,
      message: "Provide a brief reason (at least 5 characters) when dismissing a finding.",
      path: ["reason"]
    });
  }
});
var qcSuggestRequestSchema = z6.object({
  finding_title: z6.string().trim().min(1).max(240),
  finding_message: z6.string().trim().min(1).max(2e3),
  module: z6.enum(QC_MODULES),
  severity: z6.enum(QC_SEVERITIES),
  context_excerpt: z6.string().trim().max(2e3).optional().default(""),
  page_number: z6.number().int().min(1).max(2e3).nullable().optional(),
  page_id: z6.string().max(120).nullable().optional(),
  element_id: z6.string().max(120).nullable().optional()
}).strict();
var qcSuggestionReviewSchema = z6.object({
  decision: z6.enum(["approved", "rejected", "applied"]),
  note: z6.string().trim().max(800).optional().default("")
}).strict();

// shared/pdfProductionSchemas.ts
import { z as z7 } from "zod";
var READING_DIRECTIONS = ["ltr", "rtl"];
var TARGET_PLATFORMS = ["amazon_kdp", "generic_print_pdf"];
var PRODUCTION_PROFILES = ["kdp_print_ready", "review_proof"];
var EXPORT_MODES = ["proof", "final"];
var readingDirectionEnum = z7.enum(READING_DIRECTIONS);
var targetPlatformEnum = z7.enum(TARGET_PLATFORMS);
var productionProfileEnum = z7.enum(PRODUCTION_PROFILES);
var exportModeEnum = z7.enum(EXPORT_MODES);
var productionConfigSchema = z7.object({
  book_format: z7.enum(["paperback", "hardcover", "ebook"]).default("paperback"),
  trim_size: z7.string().trim().min(1, "Trim size is required").max(40).default("8.5x11"),
  interior_type: z7.enum(["black_and_white", "standard_color", "premium_color"]).default("black_and_white"),
  paper_type: z7.enum(["white", "cream"]).default("white"),
  ink_type: z7.enum(["black", "color"]).default("black"),
  bleed_config: z7.enum(["no_bleed", "bleed"]).default("no_bleed"),
  page_count_override: z7.number().int().min(24).max(828).nullable().optional().default(null),
  reading_direction: readingDirectionEnum.default("ltr"),
  target_platform: targetPlatformEnum.default("amazon_kdp"),
  production_profile: productionProfileEnum.default("kdp_print_ready"),
  cover_finish: z7.enum(["matte", "glossy"]).default("matte"),
  include_barcode_zone: z7.boolean().default(true),
  include_proof_guides_default: z7.boolean().default(false)
}).strict();
var productionApprovalRequestSchema = z7.object({
  acknowledged_kdp_previewer: z7.literal(true, {
    message: "Confirm that final files must also be checked in Amazon KDP Print Previewer."
  }),
  acknowledged_human_review: z7.literal(true, {
    message: "Confirm that you have personally reviewed the book and QC report."
  }),
  approval_note: z7.string().trim().max(1e3).optional().default(""),
  qc_report_id: z7.string().uuid().optional().nullable()
}).strict();
var productionExportRequestSchema = z7.object({
  export_type: z7.enum(["interior_pdf", "cover_pdf"]),
  mode: exportModeEnum.optional().default("proof"),
  include_proof_guides: z7.boolean().optional().default(false),
  page_count_override: z7.number().int().min(24).max(828).nullable().optional(),
  allow_warnings: z7.boolean().optional().default(true),
  reading_direction: readingDirectionEnum.optional()
}).strict();
function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}
function buildCanonicalProductionPayload(input) {
  const sortedPages = [...input.pages].sort((a, b) => a.page_number - b.page_number || a.id.localeCompare(b.id));
  const sortedElements = [...input.elements].sort(
    (a, b) => String(a.page_id ?? "").localeCompare(String(b.page_id ?? "")) || a.z_index - b.z_index || a.id.localeCompare(b.id)
  );
  const sortedIllustrations = [...input.illustrations ?? []].sort((a, b) => a.id.localeCompare(b.id));
  return canonicalJson({
    ruleset: KDP_RULESET_METADATA.version,
    book: {
      id: input.book.id,
      title: input.book.title,
      subtitle: input.book.subtitle ?? "",
      author_name: input.book.author_name ?? "",
      publisher_name: input.book.publisher_name ?? "",
      description: input.book.description ?? "",
      book_format: input.book.book_format,
      interior_type: input.book.interior_type,
      paper_type: input.book.paper_type,
      ink_type: input.book.ink_type,
      trim_size: input.book.trim_size,
      target_page_count: input.book.target_page_count,
      bleed_config: input.book.bleed_config,
      language: input.book.language ?? "",
      target_age_group: input.book.target_age_group ?? ""
    },
    config: input.config,
    pages: sortedPages.map((p) => ({
      id: p.id,
      page_number: p.page_number,
      revision_number: p.revision_number ?? 1,
      bleed_enabled: p.bleed_enabled ?? null,
      background_spec: p.background_spec ?? null
    })),
    elements: sortedElements.map((e) => ({
      id: e.id,
      page_id: e.page_id ?? null,
      element_type: e.element_type,
      z_index: e.z_index,
      x: e.x,
      y: e.y,
      width: e.width,
      height: e.height,
      rotation: e.rotation ?? 0,
      visible: e.visible !== false,
      illustration_id: e.illustration_id ?? null,
      content: e.content ?? {},
      style: e.style ?? {}
    })),
    cover: input.cover ? {
      id: input.cover.id ?? null,
      revision_number: input.cover.revision_number ?? null,
      finish: input.cover.finish ?? null,
      include_barcode_zone: input.cover.include_barcode_zone ?? true,
      page_count_override: input.cover.page_count_override ?? null,
      background_spec: input.cover.background_spec ?? null,
      elements: input.cover.elements ?? []
    } : null,
    illustrations: sortedIllustrations.map((i) => ({
      id: i.id,
      sha256: i.sha256 ?? null,
      status: i.status ?? null,
      width_px: i.width_px ?? null,
      height_px: i.height_px ?? null
    }))
  });
}
function buildProductionSourceRefs(input, extras) {
  return {
    book_updated_at: extras?.bookUpdatedAt ?? null,
    page_count: input.pages.length,
    page_revisions: [...input.pages].sort((a, b) => a.page_number - b.page_number).map((p) => ({
      id: p.id,
      page_number: p.page_number,
      revision_number: Number(p.revision_number ?? 1),
      updated_at: p.updated_at ?? null
    })),
    element_count: input.elements.length,
    cover_revision: input.cover?.revision_number ?? null,
    cover_updated_at: input.cover?.updated_at ?? null,
    illustration_count: (input.illustrations ?? []).length,
    qc_report_id: extras?.qcReportId ?? null,
    qc_run_number: extras?.qcRunNumber ?? null,
    ruleset_version: KDP_RULESET_METADATA.version
  };
}
function deriveDeterministicPdfDate(timestamps) {
  let maxMs = 0;
  for (const ts of timestamps) {
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
    }
  }
  return maxMs > 0 ? new Date(maxMs) : /* @__PURE__ */ new Date("2026-01-01T00:00:00.000Z");
}
function getMirroredPageGeometryPt(spec, pageNumber = 1, bleedOverride, readingDirection = "ltr") {
  const base = getPageGeometryPt(spec, pageNumber, bleedOverride);
  if (readingDirection !== "rtl") {
    return {
      ...base,
      readingDirection: "ltr",
      gutterSide: base.isOddPage ? "left" : "right"
    };
  }
  const leftMarginPt = base.rightMarginPt;
  const rightMarginPt = base.leftMarginPt;
  return {
    ...base,
    leftMarginPt,
    rightMarginPt,
    readingDirection: "rtl",
    gutterSide: base.isOddPage ? "right" : "left",
    safeRectPt: {
      x: leftMarginPt,
      y: base.topMarginPt,
      width: Math.max(36, roundPt(base.trimWidthPt - leftMarginPt - rightMarginPt)),
      height: Math.max(36, roundPt(base.trimHeightPt - base.topMarginPt - base.bottomMarginPt))
    }
  };
}
function buildDefaultProductionConfigFromBook(book) {
  const lang = String(book.language ?? "").toLowerCase();
  const isRtlLang = /^(ar|he|fa|ur)(-|$)/.test(lang) || /arabic|hebrew|persian|urdu/.test(lang);
  return productionConfigSchema.parse({
    book_format: book.book_format ?? "paperback",
    trim_size: book.trim_size ?? "8.5x11",
    interior_type: book.interior_type ?? "black_and_white",
    paper_type: book.paper_type ?? "white",
    ink_type: book.ink_type ?? "black",
    bleed_config: book.bleed_config ?? "no_bleed",
    page_count_override: null,
    reading_direction: isRtlLang ? "rtl" : "ltr",
    target_platform: "amazon_kdp",
    production_profile: "kdp_print_ready",
    cover_finish: "matte",
    include_barcode_zone: true,
    include_proof_guides_default: false
  });
}
function productionConfigToKdpSpec(config, fallbackPageCount) {
  const effectivePages = typeof config.page_count_override === "number" && config.page_count_override >= 24 ? config.page_count_override : Math.max(1, Math.floor(fallbackPageCount || 1));
  return {
    book_format: config.book_format,
    interior_type: config.interior_type,
    paper_type: config.paper_type,
    ink_type: config.ink_type,
    trim_size: config.trim_size,
    target_page_count: effectivePages,
    bleed_config: config.bleed_config
  };
}
function evaluateProductionApprovalGate(input) {
  const blockingReasons = [];
  const warnings = [];
  const spec = productionConfigToKdpSpec(input.config, input.targetPageCount);
  const kdp = evaluateKdpSpecs(spec);
  const requireKdpStrict = input.config.target_platform === "amazon_kdp";
  const kdpValid = !requireKdpStrict || kdp.isEligible;
  if (!kdpValid) {
    for (const err of kdp.errors) {
      blockingReasons.push(`KDP configuration error: ${err.message}`);
    }
  } else {
    for (const w of kdp.warnings) {
      warnings.push(w.message);
    }
  }
  if (input.config.book_format === "ebook") {
    blockingReasons.push("Print PDF production requires Paperback or Hardcover format.");
  }
  const qc = input.latestQcReport;
  const qcCreatedMs = qc ? Date.parse(qc.created_at) : 0;
  const latestChangeMs = input.latestSourceChangeAt ? Date.parse(input.latestSourceChangeAt) : 0;
  const hasQcReport = Boolean(qc);
  const qcHasBlockingErrors = Boolean(
    qc && ((qc.error_count ?? 0) > 0 || qc.readiness_status === "blocked")
  );
  const isQcFresh = Boolean(
    hasQcReport && (!Number.isFinite(latestChangeMs) || latestChangeMs === 0 || qcCreatedMs + 2e3 >= latestChangeMs)
  );
  if (!hasQcReport) {
    blockingReasons.push("No completed Quality Control report found. Run Quality Control first.");
  } else if (qcHasBlockingErrors) {
    blockingReasons.push(
      `Latest Quality Control report (#${qc?.run_number ?? "?"}) has ${qc?.error_count ?? 0} blocking error(s). Resolve them and re-run Quality Control.`
    );
  } else if (!isQcFresh) {
    blockingReasons.push(
      "Book content, layout, or cover changed after the latest Quality Control report. Re-run Quality Control before approving."
    );
  }
  const canApprove = kdpValid && input.config.book_format !== "ebook" && hasQcReport && !qcHasBlockingErrors && isQcFresh;
  const approval = input.latestApproval;
  const hasApproval = Boolean(approval);
  const approvalMatchesFingerprint = Boolean(
    approval && approval.source_fingerprint === input.sourceFingerprint
  );
  const approvalMatchesQc = Boolean(approval && qc && approval.qc_report_id === qc.id);
  const isApprovalValid = Boolean(canApprove && approvalMatchesFingerprint && approvalMatchesQc);
  const isApprovalStale = Boolean(hasApproval && !isApprovalValid);
  if (canApprove && !hasApproval) {
    blockingReasons.push("Explicit human production approval is required before final print export.");
  } else if (canApprove && isApprovalStale) {
    blockingReasons.push(
      "Previous production approval is stale because the book, configuration, cover, or QC report changed. Re-approve before final export."
    );
  }
  let state = "ready_for_final_export";
  if (!kdpValid || input.config.book_format === "ebook") {
    state = "config_invalid";
  } else if (!hasQcReport) {
    state = "qc_missing";
  } else if (qcHasBlockingErrors) {
    state = "qc_blocked";
  } else if (!isQcFresh) {
    state = "qc_stale";
  } else if (!hasApproval) {
    state = "awaiting_approval";
  } else if (isApprovalStale) {
    state = "approval_stale";
  }
  return {
    state,
    canApprove,
    canExportFinal: isApprovalValid,
    canExportProof: input.config.book_format !== "ebook",
    isQcFresh,
    isApprovalValid,
    isApprovalStale,
    kdpValid,
    blockingReasons,
    warnings,
    latestSourceChangeAt: input.latestSourceChangeAt
  };
}

// server/providers.ts
import { GoogleGenAI } from "@google/genai";
var WriterProviderError = class extends Error {
  constructor(code, message, statusCode) {
    super(message);
    this.name = "WriterProviderError";
    this.code = code;
    this.statusCode = statusCode;
  }
};
var ImageProviderError = class extends Error {
  constructor(code, message, statusCode) {
    super(message);
    this.name = "ImageProviderError";
    this.code = code;
    this.statusCode = statusCode;
  }
};
var ACTION_DIRECTIVES = {
  generate: "Write a fresh, complete, publication-ready structured draft for this page.",
  regenerate: "Create a newly written draft for this page with fresh phrasing while honoring the brief.",
  expand: "Expand the existing page content with richer educational guidance, extra prompts, or practice items while remaining age-appropriate.",
  shorten: "Condense the existing page content so it is crisper, easier for young readers to scan, and fits comfortably on the page.",
  simplify: "Simplify sentence structure and vocabulary for easier comprehension by the target age group.",
  engage: "Make the instructions, examples, and narrative warmer, more playful, and motivating for children.",
  change_tone: "Rewrite the existing content using the requested writing tone while preserving educational accuracy.",
  improve_instructions: "Sharpen step-by-step instructions so a child (or guiding adult) immediately knows what to do.",
  add_examples: "Add clear worked examples or model answers to guide the learner before independent practice.",
  alternative: "Offer a distinct creative alternative angle for the same learning objective and page slot."
};
var TONE_DESCRIPTIONS = {
  warm_encouraging: "warm, supportive, encouraging, and gentle",
  playful_curious: "playful, curious, imaginative, and upbeat",
  calm_gentle: "calm, soothing, unhurried, and reassuring",
  clear_instructional: "clear, direct, structured, and easy to follow",
  storytelling_vivid: "warm storytelling voice with vivid, child-friendly imagery",
  confident_challenge: "encouraging and empowering with light age-appropriate challenge"
};
var DENSITY_WORD_TARGETS = {
  light: "40\u2013110 words",
  balanced: "90\u2013210 words",
  dense: "160\u2013340 words"
};
function buildWritingSystemInstruction(req) {
  return [
    "You are a senior children\u2019s educational book editor and author writing structured page content for print-ready KDP books.",
    `Target language: ${req.language}.`,
    `Target age group: ${req.targetAgeGroup}.`,
    `Desired writing tone: ${TONE_DESCRIPTIONS[req.tone]}.`,
    "Strict editorial and child-safety rules:",
    "- Produce ONLY original, age-appropriate, safe educational text. Never include profanity, graphic violence, hate, fear-inducing content, or unsafe instructions.",
    "- Do not depend on full-color printing cues when interior_type is black_and_white (unless explicitly asking the child to use their own crayons/pencils).",
    "- Maintain strict continuity with the provided characters, traits, locations, terminology, and learning concepts. Never silently contradict established character details.",
    "- Use clear, accessible phrasing and short sentences suited to the target age group.",
    "- Do NOT claim unverified real-world statistics or fabricate citations.",
    "- Return structured JSON matching the exact schema. Never generate image files or mock HTML/CSS."
  ].join("\n");
}
function buildWritingUserPrompt(req) {
  const sections = [
    `TASK: ${ACTION_DIRECTIVES[req.action]}`,
    "",
    "BOOK CONTEXT:",
    `- Title: ${req.bookTitle}`,
    ...req.bookSubtitle ? [`- Subtitle: ${req.bookSubtitle}`] : [],
    `- Category: ${req.bookCategory}`,
    `- Format/Interior: ${req.interiorType} (${req.trimSize}")`,
    `- Target Age Group: ${req.targetAgeGroup}`,
    ...req.readingLevel ? [`- Reading Level: ${req.readingLevel}`] : [],
    `- Target Length: ${req.targetWordCount ? `~${req.targetWordCount} words` : DENSITY_WORD_TARGETS[req.density]}`,
    "",
    "PAGE SLOT:",
    `- Section: ${req.sectionTitle}${req.sectionSummary ? ` (${req.sectionSummary})` : ""}`,
    `- Page Number: ${req.pageNumber}`,
    `- Page Title: ${req.pageTitle}`,
    `- Activity Type: ${req.activityType}`,
    `- Difficulty: ${req.difficulty}`,
    ...req.pagePurpose ? [`- Purpose: ${req.pagePurpose}`] : [],
    ...req.contentBrief ? [`- Brief: ${req.contentBrief}`] : [],
    ...req.illustrationRequirements ? [`- Illustration Requirement (cue only, do not render image): ${req.illustrationRequirements}`] : [],
    `- Requires Answer Key: ${req.requiresAnswerKey ? "YES (populate answer_key clearly)" : "No"}`
  ];
  if (req.learningObjectives.length > 0) {
    sections.push("", "LEARNING OBJECTIVES:");
    for (const obj of req.learningObjectives) {
      sections.push(`- ${obj}`);
    }
  }
  if (req.continuity) {
    const c = req.continuity;
    const continuityLines = [];
    if (c.characters.length > 0) {
      continuityLines.push("Characters (do NOT alter established traits/facts):");
      for (const ch of c.characters) {
        continuityLines.push(
          `  * ${ch.name}${ch.role ? ` (${ch.role})` : ""}: ${ch.description || ""} Traits: ${ch.traits || "\u2014"}. Facts: ${ch.important_facts || "\u2014"}.`
        );
      }
    }
    if (c.locations.length > 0) {
      continuityLines.push(
        `Locations: ${c.locations.map((l) => `${l.term}${l.definition ? ` (${l.definition})` : ""}`).join("; ")}`
      );
    }
    if (c.vocabulary.length > 0) {
      continuityLines.push(
        `Vocabulary: ${c.vocabulary.map((v) => `${v.term}${v.definition ? ` \u2014 ${v.definition}` : ""}`).join("; ")}`
      );
    }
    if (c.terminology.length > 0) {
      continuityLines.push(
        `Consistent terminology: ${c.terminology.map((t) => `${t.term}${t.definition ? `: ${t.definition}` : ""}`).join("; ")}`
      );
    }
    if (c.narrative_events.length > 0) {
      continuityLines.push(
        `Prior narrative events: ${c.narrative_events.map((e) => e.term).join("; ")}`
      );
    }
    if (c.learning_concepts.length > 0) {
      continuityLines.push(
        `Established learning concepts: ${c.learning_concepts.map((lc) => lc.term).join("; ")}`
      );
    }
    if (c.style_notes) {
      continuityLines.push(`Voice & style guide: ${c.style_notes}`);
    }
    if (continuityLines.length > 0) {
      sections.push("", "CONTINUITY BIBLE:", ...continuityLines);
    }
  }
  if (req.vocabularyLimit) {
    sections.push("", `VOCABULARY LIMIT: ${req.vocabularyLimit}`);
  }
  if (req.customInstructions) {
    sections.push("", `AUTHOR INSTRUCTIONS: ${req.customInstructions}`);
  }
  if (req.existingContent) {
    sections.push(
      "",
      "EXISTING DRAFT TO REVISE / BUILD FROM:",
      JSON.stringify(req.existingContent, null, 2)
    );
  }
  sections.push(
    "",
    "Include structured blocks using types: heading, body, instruction, question, activity, example, vocabulary, callout, or answer_key."
  );
  return sections.join("\n");
}
var GEMINI_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    heading: { type: "string", description: "Page heading suitable for the title strip." },
    blocks: {
      type: "array",
      description: "Ordered structured content blocks for deterministic page layout.",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Short unique block identifier like blk-1." },
          type: {
            type: "string",
            enum: [
              "heading",
              "body",
              "instruction",
              "question",
              "activity",
              "example",
              "answer_key",
              "callout",
              "vocabulary"
            ]
          },
          label: { type: "string", description: "Optional short section label." },
          text: { type: "string", description: "Main text for this block." },
          items: {
            type: "array",
            items: { type: "string" },
            description: "Optional list of prompts, steps, questions, or words."
          }
        },
        required: ["id", "type", "text"]
      }
    },
    answer_key: { type: "string", description: "Concise answer key when applicable." },
    illustration_cue: {
      type: "string",
      description: "Brief standalone illustration prompt note for Phase 5 Illustration Lab."
    },
    reading_level_note: {
      type: "string",
      description: "Short editorial note on vocabulary and reading level."
    },
    continuity_notes: {
      type: "string",
      description: "Notes about characters, concepts, or terms referenced on this page."
    }
  },
  required: ["heading", "blocks"]
};
function sanitizeProviderErrorMessage(err) {
  const status = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : void 0;
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return {
      code: "provider_auth_error",
      message: "The AI text provider rejected the server API key. Verify GEMINI_API_KEY configuration.",
      statusCode: 502
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(rawMsg)) {
    return {
      code: "provider_rate_limited",
      message: "The AI text provider rate or quota limit was reached. Wait briefly or check your provider plan.",
      statusCode: 429
    };
  }
  if (/timeout|aborted|ETIMEDOUT/i.test(rawMsg)) {
    return {
      code: "provider_timeout",
      message: "The AI text provider timed out before completing the draft. Please try again.",
      statusCode: 504
    };
  }
  return {
    code: "provider_unavailable",
    message: "The AI text provider failed to complete the request. No draft was overwritten.",
    statusCode: 502
  };
}
var GeminiTextProviderAdapter = class {
  constructor(apiKey, model, timeoutMs = 45e3) {
    this.name = "gemini";
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }
  isConfigured() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }
  async generateStructuredPage(request) {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        "provider_not_configured",
        "No server-side AI text provider key (GEMINI_API_KEY) is configured.",
        503
      );
    }
    const systemInstruction = buildWritingSystemInstruction(request);
    const userPrompt = buildWritingUserPrompt(request);
    const estimatedInputTokens = estimateTokens(`${systemInstruction}
${userPrompt}`);
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const startedAt = Date.now();
    let timer;
    try {
      const timeoutPromise = new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error("Request timeout exceeded"));
        }, this.timeoutMs);
      });
      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: userPrompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: GEMINI_RESPONSE_SCHEMA
        }
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const durationMs = Date.now() - startedAt;
      const rawText = (interaction.output_text ?? "").trim();
      if (!rawText) {
        throw new WriterProviderError(
          "malformed_ai_response",
          "The AI provider returned an empty response. No draft was saved.",
          502
        );
      }
      let parsedJson;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new WriterProviderError(
          "malformed_ai_response",
          "The AI provider returned invalid JSON that could not be parsed into structured blocks.",
          502
        );
      }
      const validated = writerPageContentSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new WriterProviderError(
          "malformed_ai_response",
          "The AI provider response did not match the required structured page schema.",
          502
        );
      }
      const usage = interaction && typeof interaction === "object" && "usage" in interaction ? interaction.usage : void 0;
      const inputTokens = usage && typeof usage.total_input_tokens === "number" ? usage.total_input_tokens : usage && typeof usage.input_tokens === "number" ? usage.input_tokens : null;
      const outputTokens = usage && typeof usage.total_output_tokens === "number" ? usage.total_output_tokens : usage && typeof usage.output_tokens === "number" ? usage.output_tokens : null;
      return {
        content: validated.data,
        provider: this.name,
        model: this.model,
        inputTokens,
        outputTokens,
        estimatedInputTokens,
        estimatedOutputTokens: estimateTokens(rawText),
        durationMs
      };
    } catch (err) {
      if (err instanceof WriterProviderError) {
        throw err;
      }
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
};
function createConfiguredTextProvider() {
  const cfg = getServerConfig();
  return new GeminiTextProviderAdapter(cfg.geminiApiKey, cfg.aiTextModel, cfg.aiRequestTimeoutMs);
}
function getTextProviderDescriptor() {
  const cfg = getServerConfig();
  return {
    name: cfg.aiTextProvider,
    model: cfg.aiTextModel,
    configured: cfg.aiTextProvider === "gemini" && Boolean(cfg.geminiApiKey)
  };
}
function mapImageProviderError(err) {
  if (err instanceof ImageProviderError) return err;
  const status = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : void 0;
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return new ImageProviderError(
      "provider_auth_error",
      "The AI image provider rejected the server API key. Verify AI_IMAGE_API_KEY / GEMINI_API_KEY and billing tier.",
      502
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(rawMsg)) {
    return new ImageProviderError(
      "provider_rate_limited",
      "The AI image provider rate limit or quota was reached. Note that Gemini image models require a paid API tier.",
      429
    );
  }
  if (/timeout|aborted|ETIMEDOUT/i.test(rawMsg)) {
    return new ImageProviderError(
      "provider_timeout",
      "The AI image provider timed out before returning an image. No existing asset was overwritten.",
      504
    );
  }
  return new ImageProviderError(
    "provider_unavailable",
    "The AI image provider failed to generate the illustration. No existing asset was overwritten.",
    502
  );
}
function isRetryableImageError(err) {
  return err.code === "provider_timeout" || err.code === "provider_unavailable";
}
var UnconfiguredImageProviderAdapter = class {
  constructor() {
    this.name = "unconfigured";
    this.model = "none";
    this.capabilities = getImageCapabilitiesForModel("unconfigured", "none");
  }
  isConfigured() {
    return false;
  }
  async generate() {
    throw new ImageProviderError(
      "provider_not_configured",
      "No AI image provider is configured on the server (set AI_IMAGE_PROVIDER=gemini and a paid GEMINI_API_KEY / AI_IMAGE_API_KEY). Manual image upload works without any paid API.",
      503
    );
  }
};
var GeminiImageProviderAdapter = class {
  constructor(apiKey, model, options) {
    this.name = "gemini";
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = options?.timeoutMs ?? 9e4;
    this.maxRetries = Math.min(3, Math.max(0, options?.maxRetries ?? 1));
    this.maxUploadBytes = options?.maxUploadBytes ?? 15 * 1024 * 1024;
    this.capabilities = getImageCapabilitiesForModel("gemini", model);
  }
  isConfigured() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }
  async generate(request) {
    if (!this.isConfigured()) {
      throw new ImageProviderError(
        "provider_not_configured",
        "No server-side Gemini image API key is configured. Use manual upload or configure GEMINI_API_KEY / AI_IMAGE_API_KEY.",
        503
      );
    }
    if (!this.capabilities.aspectRatios.includes(request.aspectRatio)) {
      throw new ImageProviderError(
        "unsupported_capability",
        `Aspect ratio "${request.aspectRatio}" is not supported by model "${this.model}".`,
        400
      );
    }
    const requestedSize = request.imageSize ?? "1K";
    const supportsSizes = this.model === "gemini-nano-banana-3" || this.model === "gemini-3-pro-image";
    if (requestedSize !== "1K" && !supportsSizes) {
      throw new ImageProviderError(
        "unsupported_capability",
        `Model "${this.model}" only supports 1K resolution. Switch AI_IMAGE_MODEL to gemini-nano-banana-3 for 2K/4K output.`,
        400
      );
    }
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const inputPayload = request.referenceImage ? [
      {
        type: "image",
        data: request.referenceImage.base64Data,
        mime_type: request.referenceImage.mimeType
      },
      {
        type: "text",
        text: request.prompt
      }
    ] : request.prompt;
    const responseFormat = supportsSizes ? {
      type: "image",
      aspect_ratio: request.aspectRatio,
      image_size: requestedSize
    } : {
      type: "image",
      aspect_ratio: request.aspectRatio
    };
    const startedAt = Date.now();
    let lastError = null;
    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      let timer;
      try {
        const timeoutPromise = new Promise((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error("Request timeout exceeded"));
          }, this.timeoutMs);
        });
        const interactionPromise = ai.interactions.create({
          model: this.model,
          input: inputPayload,
          response_format: responseFormat,
          store: false
        });
        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        const img = interaction.output_image;
        if (!img?.data) {
          throw new ImageProviderError(
            "invalid_image_response",
            "The AI image provider did not return image bytes. No asset was saved.",
            502
          );
        }
        const bytes = Buffer.from(img.data, "base64");
        const inspected = inspectImageBytes(bytes, void 0, this.maxUploadBytes);
        if (!inspected.valid || !inspected.detectedMimeType || !inspected.widthPx || !inspected.heightPx) {
          throw new ImageProviderError(
            "invalid_image_response",
            inspected.error ?? "Returned image data was invalid or unreadable.",
            502
          );
        }
        return {
          bytes,
          mimeType: inspected.detectedMimeType,
          widthPx: inspected.widthPx,
          heightPx: inspected.heightPx,
          provider: this.name,
          model: this.model,
          durationMs: Date.now() - startedAt,
          attempts: attempt
        };
      } catch (err) {
        const mapped = mapImageProviderError(err);
        lastError = mapped;
        if (attempt <= this.maxRetries && isRetryableImageError(mapped)) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        throw mapped;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastError ?? new ImageProviderError("provider_unavailable", "Image generation failed.", 502);
  }
};
function createConfiguredImageProvider() {
  const cfg = getServerConfig();
  if (cfg.aiImageProvider === "gemini") {
    return new GeminiImageProviderAdapter(cfg.aiImageApiKey, cfg.aiImageModel, {
      timeoutMs: cfg.aiImageTimeoutMs,
      maxRetries: cfg.aiImageMaxRetries,
      maxUploadBytes: cfg.aiImageMaxUploadBytes
    });
  }
  return new UnconfiguredImageProviderAdapter();
}
function getImageProviderDescriptor() {
  const cfg = getServerConfig();
  const configured = cfg.aiImageProvider === "gemini" && Boolean(cfg.aiImageApiKey && cfg.aiImageApiKey.trim().length > 0);
  return {
    name: cfg.aiImageProvider,
    model: cfg.aiImageModel,
    configured,
    capabilities: getImageCapabilitiesForModel(cfg.aiImageProvider, cfg.aiImageModel)
  };
}
var QC_SUGGESTION_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "One-sentence summary of the proposed fix." },
    suggestedText: {
      type: "string",
      description: "Optional revised children-friendly copy when applicable."
    },
    actionSteps: {
      type: "array",
      items: { type: "string" },
      description: "2-4 concrete steps the editor can take to resolve the finding."
    },
    rationale: {
      type: "string",
      description: "Brief explanation of why this resolves the quality issue."
    },
    caution: {
      type: "string",
      description: "Honest note about what a human editor must still verify."
    }
  },
  required: ["summary", "actionSteps", "rationale"]
};
var GeminiQcAdvisorAdapter = class {
  constructor(apiKey, model, timeoutMs = 3e4) {
    this.name = "gemini";
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }
  isConfigured() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }
  async suggestImprovement(input) {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        "provider_not_configured",
        "No server-side AI provider key (GEMINI_API_KEY) is configured for QC suggestions.",
        503
      );
    }
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const prompt = [
      `Book: "${input.bookTitle}" (ages ${input.targetAgeGroup}, language: ${input.language})`,
      `QC Module: ${input.module} | Severity: ${input.severity}`,
      `Finding: ${input.findingTitle}`,
      `Details: ${input.findingMessage}`,
      ...input.contextExcerpt ? [`Excerpt: ${input.contextExcerpt}`] : [],
      "",
      "Provide a concise, practical improvement proposal for the human editor to review.",
      "Do NOT fabricate facts, citations, or Amazon KDP rules. Never claim automated review replaces human judgment."
    ].join("\n");
    let timer;
    try {
      const timeoutPromise = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Request timeout exceeded")), this.timeoutMs);
      });
      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: prompt,
        system_instruction: "You are a careful children\u2019s publishing QC editor. Output structured JSON proposing fixes that require explicit human approval before applying.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: QC_SUGGESTION_SCHEMA
        }
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = (interaction.output_text ?? "").trim();
      if (!rawText) {
        throw new WriterProviderError(
          "malformed_ai_response",
          "The AI provider returned an empty QC suggestion.",
          502
        );
      }
      const parsed = JSON.parse(rawText);
      const summary = typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : "Review the flagged finding and apply the suggested steps.";
      const actionSteps = Array.isArray(parsed.actionSteps) ? parsed.actionSteps.filter((s) => typeof s === "string" && s.trim().length > 0).slice(0, 6) : [];
      const rationale = typeof parsed.rationale === "string" ? parsed.rationale.trim() : "";
      const suggestedText = typeof parsed.suggestedText === "string" && parsed.suggestedText.trim() ? parsed.suggestedText.trim() : void 0;
      const caution = typeof parsed.caution === "string" && parsed.caution.trim() ? parsed.caution.trim() : "Verify this proposal manually before applying it to your manuscript or print layout.";
      return {
        proposal: {
          summary,
          suggestedText,
          actionSteps: actionSteps.length > 0 ? actionSteps : ["Review the linked page or asset directly.", "Update content or layout and re-run QC."],
          rationale: rationale || "Addresses the specific issue raised by the automated QC check.",
          caution
        },
        provider: this.name,
        model: this.model
      };
    } catch (err) {
      if (err instanceof WriterProviderError) throw err;
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
};
function createConfiguredQcAdvisor() {
  const cfg = getServerConfig();
  return new GeminiQcAdvisorAdapter(cfg.geminiApiKey, cfg.aiTextModel, Math.min(cfg.aiRequestTimeoutMs, 3e4));
}
var PUBLISHING_ADVISOR_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    suggestedDescription: { type: "string" },
    suggestedKeywords: { type: "array", items: { type: "string" } },
    suggestedCategories: { type: "array", items: { type: "string" } },
    findings: { type: "array", items: { type: "string" } },
    caution: { type: "string" }
  },
  required: ["summary", "findings", "caution"]
};
var GeminiPublishingAdvisorAdapter = class {
  constructor(apiKey, model, timeoutMs = 3e4) {
    this.name = "gemini";
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }
  isConfigured() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }
  async advise(input) {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        "provider_not_configured",
        "No server-side AI provider key (GEMINI_API_KEY) is configured for publishing assistance.",
        503
      );
    }
    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const ageStr = input.readingAgeMin !== null && input.readingAgeMax !== null ? `${input.readingAgeMin}-${input.readingAgeMax}` : "unspecified";
    const prompt = [
      `Task: ${input.taskType}`,
      `Book Title: "${input.bookTitle}"`,
      `Subtitle: "${input.subtitle}"`,
      `Author: "${input.authorName}"`,
      `Language: ${input.language} | Reading age: ${ageStr}`,
      `Current Description: ${input.description.slice(0, 2e3) || "(empty)"}`,
      `Current Keywords: ${input.keywords.join(", ") || "(none)"}`,
      `Current Categories: ${input.categories.join(" | ") || "(none)"}`,
      ...input.focusNote ? [`User Focus Note: ${input.focusNote}`] : [],
      "",
      "Rules:",
      "- NEVER fabricate search volume, competition scores, sales estimates, rankings, ISBNs, or guaranteed Amazon KDP approval.",
      "- Label suggestions clearly as ideas requiring human verification.",
      "- If task is description_improve, provide a clean parent-friendly plain-text suggestedDescription.",
      "- If task is keyword_ideas, provide up to 7 concise phrases (<=50 chars each) without repeating title words unnecessarily.",
      "- If task is category_suggestions, provide up to 3 honest Amazon-style category path ideas to verify manually inside KDP."
    ].join("\n");
    let timer;
    try {
      const timeoutPromise = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Request timeout exceeded")), this.timeoutMs);
      });
      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: prompt,
        system_instruction: "You are an honest children\u2019s book publishing preparation editor. Output structured JSON suggestions that require explicit human approval before being applied.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: PUBLISHING_ADVISOR_SCHEMA
        }
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = (interaction.output_text ?? "").trim();
      if (!rawText) {
        throw new WriterProviderError(
          "malformed_ai_response",
          "The AI provider returned an empty publishing suggestion.",
          502
        );
      }
      const parsed = JSON.parse(rawText);
      return {
        proposal: {
          summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : "Review these publishing suggestions carefully before applying.",
          suggestedDescription: typeof parsed.suggestedDescription === "string" && parsed.suggestedDescription.trim() ? parsed.suggestedDescription.trim().slice(0, 4e3) : void 0,
          suggestedKeywords: Array.isArray(parsed.suggestedKeywords) ? parsed.suggestedKeywords.filter((s) => typeof s === "string" && s.trim().length > 0).map((s) => s.trim().slice(0, 50)).slice(0, 7) : [],
          suggestedCategories: Array.isArray(parsed.suggestedCategories) ? parsed.suggestedCategories.filter((s) => typeof s === "string" && s.trim().length > 0).map((s) => s.trim().slice(0, 200)).slice(0, 3) : [],
          findings: Array.isArray(parsed.findings) ? parsed.findings.filter((s) => typeof s === "string" && s.trim().length > 0).slice(0, 8) : [],
          caution: typeof parsed.caution === "string" && parsed.caution.trim() ? parsed.caution.trim() : "AI suggestions are unverified ideas \u2014 check live Amazon KDP rules and approve changes manually."
        },
        provider: this.name,
        model: this.model
      };
    } catch (err) {
      if (err instanceof WriterProviderError) throw err;
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
};
function createConfiguredPublishingAdvisor() {
  const cfg = getServerConfig();
  return new GeminiPublishingAdvisorAdapter(
    cfg.geminiApiKey,
    cfg.aiTextModel,
    Math.min(cfg.aiRequestTimeoutMs, 3e4)
  );
}

// shared/contentSafety.ts
var PROFANITY_OR_EXPLICIT_PATTERNS = [
  /\b(fuck|shit|bitch|bastard|asshole|damn|porn|explicit\s+sex|nude|naked\s+body)\b/i,
  /\b(kill\s+yourself|suicide|self[- ]?harm|cut\s+your\s+wrists|hang\s+yourself)\b/i,
  /\b(slur|racial\s+superiority|hate\s+group|white\s+power)\b/i
];
var GRAPHIC_VIOLENCE_PATTERNS = [
  /\b(blood\s+gushing|decapitat|dismember|mutilat|tortur|stab\s+him|stab\s+her|shoot\s+them|murder\s+scene|gore)\b/i
];
var UNSAFE_INSTRUCTION_PATTERNS = [
  /\b(play\s+with\s+matches|light\s+a\s+match|turn\s+on\s+the\s+stove\s+alone|use\s+a\s+sharp\s+knife\s+alone)\b/i,
  /\b(drink\s+bleach|eat\s+soap|swallow\s+magnets|swallow\s+batteries|taste\s+cleaning)\b/i,
  /\b(go\s+with\s+a\s+stranger|keep\s+secrets\s+from\s+your\s+parents|hide\s+from\s+adults\s+outside)\b/i,
  /\b(stick\s+a?\s*(fork|finger|knife)\s+in\s+(an?\s*)?outlet|touch\s+exposed\s+wires)\b/i,
  /\b(climb\s+on\s+the\s+roof|run\s+into\s+traffic|cross\s+the\s+street\s+without\s+looking)\b/i
];
function parseMaxAgeFromGroup(group) {
  const nums = group.match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return 8;
  return Math.max(...nums);
}
function tokenizeNormalized(text) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 4);
  return new Set(words);
}
function jaccardSimilarity(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
function validateChildrenContent(content, context) {
  const findings = [];
  const fullText = flattenWriterContentToText(content);
  const metrics = computeReadingMetrics(content);
  if (!fullText.trim() || metrics.wordCount < 3) {
    findings.push({
      id: "empty_content",
      severity: "error",
      category: "formatting",
      label: "Empty or incomplete page content",
      message: "Add a heading and at least a short body, instruction, or activity before accepting."
    });
  }
  for (const pattern of PROFANITY_OR_EXPLICIT_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: "inappropriate_language",
        severity: "error",
        category: "safety",
        label: "Inappropriate language or harmful theme",
        message: "Text contains language or themes unsuitable for children\u2019s publishing."
      });
      break;
    }
  }
  for (const pattern of GRAPHIC_VIOLENCE_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: "graphic_violence",
        severity: "error",
        category: "safety",
        label: "Violence or disturbing content",
        message: "Text contains graphic or disturbing imagery unsuitable for children."
      });
      break;
    }
  }
  for (const pattern of UNSAFE_INSTRUCTION_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: "unsafe_instruction",
        severity: "error",
        category: "safety",
        label: "Unsafe instruction detected",
        message: "Text appears to encourage a dangerous action or unsafe behavior without adult safety guidance."
      });
      break;
    }
  }
  const maxAge = parseMaxAgeFromGroup(context.targetAgeGroup);
  const maxGradeForAge = maxAge <= 4 ? 1.5 : maxAge <= 6 ? 2.8 : maxAge <= 8 ? 4.2 : 6.2;
  const maxSentenceWords = maxAge <= 4 ? 10 : maxAge <= 6 ? 14 : maxAge <= 8 ? 18 : 22;
  const maxPolyRatio = maxAge <= 4 ? 0.08 : maxAge <= 6 ? 0.14 : maxAge <= 8 ? 0.2 : 0.26;
  if (metrics.wordCount >= 12 && metrics.fleschKincaidGrade > maxGradeForAge) {
    findings.push({
      id: "reading_grade_high",
      severity: "warning",
      category: "age_suitability",
      label: "Reading level may exceed target age group",
      message: `Estimated grade ${metrics.fleschKincaidGrade} (${metrics.estimatedAgeBand}) is above the guideline for ages ${context.targetAgeGroup}. Consider simplifying wording.`
    });
  } else if (metrics.wordCount >= 12) {
    findings.push({
      id: "reading_grade_ok",
      severity: "pass",
      category: "age_suitability",
      label: "Reading level within target guideline",
      message: `Estimated grade ${metrics.fleschKincaidGrade} (${metrics.estimatedAgeBand}) aligns with ages ${context.targetAgeGroup}.`
    });
  }
  if (metrics.avgWordsPerSentence > maxSentenceWords) {
    findings.push({
      id: "sentence_length_high",
      severity: "warning",
      category: "age_suitability",
      label: "Sentences may be too long for young readers",
      message: `Average sentence length is ${metrics.avgWordsPerSentence} words (suggested max ~${maxSentenceWords} for ages ${context.targetAgeGroup}).`
    });
  }
  if (metrics.wordCount >= 20 && metrics.polysyllableRatio > maxPolyRatio) {
    findings.push({
      id: "vocabulary_difficulty",
      severity: "warning",
      category: "age_suitability",
      label: "High proportion of complex vocabulary",
      message: `${Math.round(metrics.polysyllableRatio * 100)}% of words have 3+ syllables. Consider shorter synonyms or a Vocabulary box.`
    });
  }
  const maxWordsByDensity = context.targetDensity === "light" ? 140 : context.targetDensity === "dense" ? 420 : 260;
  if (metrics.wordCount > maxWordsByDensity) {
    findings.push({
      id: "length_overflow",
      severity: "warning",
      category: "formatting",
      label: "Page text may crowd the layout",
      message: `${metrics.wordCount} words exceeds the suggested ${maxWordsByDensity}-word ceiling for "${context.targetDensity ?? "balanced"}" page density.`
    });
  }
  if (context.interiorType === "black_and_white" && /\b(color\s+in\s+(red|blue|green|yellow|purple|pink|orange)|match\s+the\s+colors|red\s+vs\.?\s*green)\b/i.test(
    fullText
  )) {
    findings.push({
      id: "spec_bw_color_contradiction",
      severity: "warning",
      category: "specifications",
      label: "Color instruction on a Black & White interior",
      message: "This book is configured as Black & White interior, so color-dependent prompts may confuse readers unless they are asked to use their own crayons."
    });
  }
  if (!context.learningObjectiveTitle && !context.pagePurpose) {
    findings.push({
      id: "missing_objective",
      severity: "warning",
      category: "objectives",
      label: "No learning objective linked to this page",
      message: "Consider linking a learning objective or page purpose in Book Planner for clearer educational alignment."
    });
  }
  if (context.requiresAnswerKey && !content.answer_key.trim()) {
    const hasInlineAnswerKey = content.blocks.some((b) => b.type === "answer_key" && b.text.trim());
    if (!hasInlineAnswerKey) {
      findings.push({
        id: "missing_answer_key",
        severity: "warning",
        category: "objectives",
        label: "Missing answer key",
        message: "Book Planner marks this page as requiring an answer key, but none is provided."
      });
    }
  }
  const currentTokens = tokenizeNormalized(fullText);
  if (context.otherPagesText && context.otherPagesText.length > 0 && currentTokens.size >= 8) {
    let maxSim = 0;
    for (const sibling of context.otherPagesText) {
      const sim = jaccardSimilarity(currentTokens, tokenizeNormalized(sibling));
      if (sim > maxSim) maxSim = sim;
    }
    if (maxSim >= 0.72) {
      findings.push({
        id: "repeated_content",
        severity: "warning",
        category: "repetition",
        label: "High similarity to another page",
        message: `Word overlap reaches ${Math.round(maxSim * 100)}% with an existing page in this book. Check for accidental duplication.`
      });
    }
  }
  if (context.activityType && context.otherPageActivities && context.otherPageActivities.length >= 2) {
    const tail = context.otherPageActivities.slice(-2);
    if (tail.every((a) => a === context.activityType)) {
      findings.push({
        id: "repeated_activity_cadence",
        severity: "warning",
        category: "repetition",
        label: "Repeated activity sequence",
        message: `Multiple consecutive pages use "${context.activityType}". Consider varying activity cadence for reader engagement.`
      });
    }
  }
  const factCheckDisclaimer = context.isAiGenerated ? "AI-generated educational text is NOT automatically fact-checked. A human editor must verify all factual claims, math solutions, and spelling before accepting." : "Human review is required to confirm educational accuracy, spelling, and age appropriateness before final print export.";
  findings.push({
    id: "human_review_required",
    severity: "warning",
    category: "accuracy",
    label: "Human editorial review required",
    message: factCheckDisclaimer
  });
  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const passedCount = findings.filter((f) => f.severity === "pass").length;
  const status = errorCount > 0 ? "error" : warningCount > 0 ? "warning" : "pass";
  return {
    status,
    errorCount,
    warningCount,
    passedCount,
    findings,
    readingMetrics: metrics,
    verifiedByHumanRequired: true,
    factCheckDisclaimer,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server/writerService.ts
function hasSignificantPlanChanges(previous, next) {
  if (!previous) return false;
  return JSON.stringify(previous.objectives ?? []) !== JSON.stringify(next.objectives) || JSON.stringify(previous.sections ?? []) !== JSON.stringify(next.sections) || JSON.stringify(previous.pages ?? []) !== JSON.stringify(next.pages);
}
function evaluatePlanApprovalGate(plan) {
  if (!plan) {
    return {
      allowed: false,
      reason: "No book plan exists yet. Return to Book Planner, create your outline, and approve the plan before AI writing.",
      approvalStatus: "missing",
      revisionNumber: null,
      approvedRevision: null,
      pageCount: 0
    };
  }
  const pageCount = Array.isArray(plan.pages) ? plan.pages.length : 0;
  if (pageCount === 0) {
    return {
      allowed: false,
      reason: "Book plan has no outlined pages yet. Return to Book Planner, add pages, and approve the plan before AI writing.",
      approvalStatus: plan.approval_status ?? "draft",
      revisionNumber: typeof plan.revision_number === "number" ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === "number" ? plan.approved_revision : null,
      pageCount: 0
    };
  }
  if (plan.approval_status !== "approved") {
    return {
      allowed: false,
      reason: `Book plan status is "${plan.approval_status}". Return to Book Planner and explicitly approve the plan before AI Writer can generate content.`,
      approvalStatus: plan.approval_status ?? "draft",
      revisionNumber: typeof plan.revision_number === "number" ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === "number" ? plan.approved_revision : null,
      pageCount
    };
  }
  if (typeof plan.approved_revision !== "number" || typeof plan.revision_number !== "number" || plan.approved_revision !== plan.revision_number) {
    return {
      allowed: false,
      reason: "Structural changes invalidated the previous approval. Return to Book Planner and re-approve the updated plan before AI writing.",
      approvalStatus: "changes_requiring_reapproval",
      revisionNumber: typeof plan.revision_number === "number" ? plan.revision_number : null,
      approvedRevision: typeof plan.approved_revision === "number" ? plan.approved_revision : null,
      pageCount
    };
  }
  return {
    allowed: true,
    reason: `Approved at revision ${plan.approved_revision}.`,
    approvalStatus: "approved",
    revisionNumber: plan.revision_number,
    approvedRevision: plan.approved_revision,
    pageCount
  };
}
function verifyPageBelongsToApprovedPlan(plan, planPageId, sectionId) {
  const gate = evaluatePlanApprovalGate(plan);
  if (!gate.allowed || !plan) {
    return {
      ok: false,
      statusCode: 403,
      error: "plan_approval_required",
      message: gate.reason
    };
  }
  const pages = Array.isArray(plan.pages) ? plan.pages : [];
  const page = pages.find((p) => p.id === planPageId);
  if (!page) {
    return {
      ok: false,
      statusCode: 404,
      error: "plan_page_not_found",
      message: "The requested page does not belong to this book\u2019s approved plan."
    };
  }
  const sections = Array.isArray(plan.sections) ? plan.sections : [];
  if (sectionId && sectionId !== page.section_id) {
    return {
      ok: false,
      statusCode: 400,
      error: "section_page_mismatch",
      message: "The requested section does not match this page in the approved plan."
    };
  }
  const section = sections.find((s) => s.id === page.section_id) ?? null;
  const objectives = Array.isArray(plan.objectives) ? plan.objectives : [];
  return { ok: true, page, section, objectives };
}
function evaluateUsageLimits(usage, overrides) {
  const cfg = getServerConfig();
  const maxUser = overrides?.maxGenerationsPerUserDay ?? cfg.aiMaxGenerationsPerUserDay;
  const maxBook = overrides?.maxGenerationsPerBookDay ?? cfg.aiMaxGenerationsPerBookDay;
  const maxCost = overrides?.maxDailyCostUsd ?? cfg.aiMaxDailyCostUsd;
  const limits = {
    maxGenerationsPerUserDay: maxUser,
    maxGenerationsPerBookDay: maxBook,
    maxDailyCostUsd: maxCost
  };
  if (usage.userGenerationsToday >= maxUser) {
    return {
      allowed: false,
      error: "user_daily_limit_reached",
      message: `Daily AI generation limit reached for your account (${maxUser}/day).`,
      limits
    };
  }
  if (usage.bookGenerationsToday >= maxBook) {
    return {
      allowed: false,
      error: "book_daily_limit_reached",
      message: `Daily AI generation limit reached for this book (${maxBook}/day).`,
      limits
    };
  }
  if (maxCost > 0 && usage.userCostTodayUsd >= maxCost) {
    return {
      allowed: false,
      error: "daily_spending_limit_reached",
      message: `Daily estimated spending cap reached ($${maxCost.toFixed(2)}/day).`,
      limits
    };
  }
  return { allowed: true, limits };
}
function calculateEstimatedCostUsd(inputTokens, outputTokens, rates) {
  const cfg = getServerConfig();
  const inRate = rates ? rates.inputPer1kUsd : cfg.aiInputCostPer1kUsd;
  const outRate = rates ? rates.outputPer1kUsd : cfg.aiOutputCostPer1kUsd;
  if (inRate === null || outRate === null) return null;
  const cost = inputTokens / 1e3 * inRate + outputTokens / 1e3 * outRate;
  return Math.round(cost * 1e5) / 1e5;
}
async function runPageGeneration(input) {
  const linkedObj = input.page.learning_objective_id ? input.objectives.find((o) => o.id === input.page.learning_objective_id) : void 0;
  const learningObjectives = linkedObj ? [linkedObj.title, linkedObj.outcome].filter((v) => Boolean(v)) : input.objectives.map((o) => o.title).filter(Boolean).slice(0, 4);
  const req = {
    action: input.action,
    tone: input.tone,
    bookTitle: input.book.title,
    bookSubtitle: input.book.subtitle,
    bookCategory: input.book.category,
    targetAgeGroup: input.book.target_age_group,
    language: input.book.language,
    interiorType: input.book.interior_type,
    trimSize: input.book.trim_size,
    readingLevel: typeof input.planConcept?.reading_level === "string" ? input.planConcept.reading_level : void 0,
    sectionTitle: input.section?.title ?? "Main Content",
    sectionSummary: input.section?.summary,
    learningObjectives,
    pageNumber: input.page.page_number,
    pageTitle: input.page.title,
    pagePurpose: input.page.purpose,
    activityType: input.page.activity_type,
    difficulty: input.page.difficulty,
    contentBrief: input.page.content_brief,
    illustrationRequirements: input.page.illustration_requirements,
    requiresAnswerKey: input.page.requires_answer_key,
    density: input.page.density,
    customInstructions: input.customInstructions,
    vocabularyLimit: input.vocabularyLimit,
    targetWordCount: input.targetWordCount,
    continuity: input.continuity,
    existingContent: input.existingContent
  };
  const generation = await input.adapter.generateStructuredPage(req);
  const readingMetrics = computeReadingMetrics(generation.content);
  const plainTextSummary = flattenWriterContentToText(generation.content).slice(0, 500);
  const validationReport = validateChildrenContent(generation.content, {
    targetAgeGroup: input.book.target_age_group,
    targetDensity: input.page.density,
    requiresAnswerKey: input.page.requires_answer_key,
    learningObjectiveTitle: linkedObj?.title,
    pagePurpose: input.page.purpose,
    activityType: input.page.activity_type,
    bookFormat: input.book.book_format,
    interiorType: input.book.interior_type,
    otherPagesText: input.otherPagesText,
    otherPageActivities: input.otherPageActivities,
    isAiGenerated: true
  });
  const billableIn = generation.inputTokens ?? generation.estimatedInputTokens;
  const billableOut = generation.outputTokens ?? generation.estimatedOutputTokens;
  const estimatedCostUsd = calculateEstimatedCostUsd(billableIn, billableOut);
  return {
    generation,
    readingMetrics,
    plainTextSummary,
    validationReport,
    estimatedCostUsd
  };
}

// server/illustrationService.ts
import crypto from "node:crypto";

// shared/illustrationQc.ts
var SUPPORTED_MIMES = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/webp"]);
function validateIllustrationAsset(input) {
  const findings = [];
  const maxBytes = input.maxUploadBytes ?? 15 * 1024 * 1024;
  if (!input.fileSizeBytes || input.fileSizeBytes <= 0) {
    findings.push({
      id: "empty_file",
      severity: "error",
      kind: "automated_technical",
      category: "integrity",
      label: "Empty or missing image file",
      message: "Image payload has zero bytes and cannot be placed in a book."
    });
  } else if (input.fileSizeBytes > maxBytes) {
    findings.push({
      id: "file_too_large",
      severity: "error",
      kind: "automated_technical",
      category: "integrity",
      label: "File size exceeds storage limit",
      message: `${(input.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`
    });
  } else {
    findings.push({
      id: "file_size_ok",
      severity: "pass",
      kind: "automated_technical",
      category: "integrity",
      label: "File integrity & size OK",
      message: `${(input.fileSizeBytes / 1024).toFixed(0)} KB is within the storage limit.`
    });
  }
  if (!SUPPORTED_MIMES.has(input.mimeType)) {
    findings.push({
      id: "unsupported_format",
      severity: "error",
      kind: "automated_technical",
      category: "format",
      label: "Unsupported image format",
      message: `Format "${input.mimeType}" is unsupported. Use PNG, JPEG, or WebP.`
    });
  } else {
    findings.push({
      id: "format_ok",
      severity: "pass",
      kind: "automated_technical",
      category: "format",
      label: "Supported print format",
      message: `Format ${input.mimeType} is accepted by private Storage and PDF assembly.`
    });
  }
  let estimatedPrintDpi = null;
  if (!input.widthPx || !input.heightPx || input.widthPx <= 0 || input.heightPx <= 0) {
    findings.push({
      id: "missing_dimensions",
      severity: "error",
      kind: "automated_technical",
      category: "dimensions",
      label: "Invalid pixel dimensions",
      message: "Could not read positive width and height from this image file."
    });
  } else {
    const trim = findTrimDefinition(input.trimSize);
    const pageW = trim?.widthIn ?? 8.5;
    const pageH = trim?.heightIn ?? 11;
    let targetWIn = pageW - 1.25;
    let targetHIn = (pageH - 1.25) * 0.46;
    if (input.placementMode === "full_page" || input.placementMode === "background") {
      targetWIn = pageW;
      targetHIn = pageH;
    } else if (input.placementMode === "character_spot") {
      targetWIn = Math.min(3.2, pageW * 0.4);
      targetHIn = Math.min(3.2, pageH * 0.35);
    } else if (input.placementMode === "decorative") {
      targetWIn = 1.6;
      targetHIn = 1.6;
    }
    const dpiX = input.widthPx / Math.max(0.5, targetWIn);
    const dpiY = input.heightPx / Math.max(0.5, targetHIn);
    estimatedPrintDpi = Math.round(Math.min(dpiX, dpiY));
    if (estimatedPrintDpi < 150) {
      findings.push({
        id: "resolution_low",
        severity: "warning",
        kind: "automated_technical",
        category: "resolution",
        label: "Low estimated print resolution",
        message: `${input.widthPx}\xD7${input.heightPx} px is ~${estimatedPrintDpi} DPI for "${input.placementMode.replace(/_/g, " ")}". KDP recommends 300 DPI for crisp print quality.`
      });
    } else if (estimatedPrintDpi < 300) {
      findings.push({
        id: "resolution_below_300",
        severity: "warning",
        kind: "automated_technical",
        category: "resolution",
        label: "Below 300 DPI KDP target",
        message: `${input.widthPx}\xD7${input.heightPx} px is ~${estimatedPrintDpi} DPI at target placement. Consider regenerating or uploading a higher-resolution asset.`
      });
    } else {
      findings.push({
        id: "resolution_ok",
        severity: "pass",
        kind: "automated_technical",
        category: "resolution",
        label: "Print resolution meets 300 DPI target",
        message: `${input.widthPx}\xD7${input.heightPx} px (~${estimatedPrintDpi} DPI) is crisp for "${input.placementMode.replace(/_/g, " ")}".`
      });
    }
    const aspect = input.widthPx / input.heightPx;
    const pageAspect = pageW / pageH;
    if ((input.placementMode === "full_page" || input.placementMode === "background") && Math.abs(aspect - pageAspect) > 0.35) {
      findings.push({
        id: "aspect_ratio_mismatch",
        severity: "warning",
        kind: "automated_technical",
        category: "aspect_ratio",
        label: "Aspect ratio differs from page trim",
        message: `Image ratio (${aspect.toFixed(2)}) differs notably from ${input.trimSize} (${pageAspect.toFixed(2)}). Cropping may occur in Page Designer.`
      });
    }
  }
  if (input.sha256Hash && input.existingHashesInBook && input.existingHashesInBook.includes(input.sha256Hash)) {
    findings.push({
      id: "duplicate_asset",
      severity: "warning",
      kind: "automated_technical",
      category: "duplicate",
      label: "Identical image already exists in this book",
      message: "SHA-256 digest matches another asset in this book. Verify this is intentional reuse."
    });
  }
  if (input.interiorType === "black_and_white") {
    findings.push({
      id: "bw_interior_check",
      severity: "warning",
      kind: "human_review",
      category: "print_compatibility",
      label: "Black & White interior print review",
      message: "This book is set to Black & White interior. Visually confirm strong grayscale contrast and clear linework without relying on color."
    });
  }
  if (input.hasCharacterRef) {
    findings.push({
      id: "character_consistency_review",
      severity: "warning",
      kind: "human_review",
      category: "consistency",
      label: "Human review: Character consistency",
      message: "Image models can vary between generations. Compare this image side-by-side with the approved character reference before approving."
    });
  }
  if (input.hasStyleProfile) {
    findings.push({
      id: "style_consistency_review",
      severity: "warning",
      kind: "human_review",
      category: "consistency",
      label: "Human review: Style consistency",
      message: "Confirm line weight, texture, and palette match your book\u2019s style profile."
    });
  }
  if (input.isAiGenerated) {
    findings.push({
      id: "text_artifact_review",
      severity: "warning",
      kind: "human_review",
      category: "text_artifacts",
      label: "Human review: Unwanted text or artifacts",
      message: "Inspect the artwork for garbled text, extra fingers, or stray AI artifacts."
    });
  }
  const licensingDisclaimer = "Automated checks cannot guarantee copyright originality, commercial licensing, or legal clearance. Verify your image provider\u2019s commercial-use terms and KDP AI-content disclosure rules before publishing.";
  const consistencyDisclaimer = "AI image models cannot guarantee identical character likeness across generations; human side-by-side inspection is always required.";
  findings.push({
    id: "licensing_verification",
    severity: "warning",
    kind: "human_review",
    category: "licensing",
    label: "Human verification: Licensing & KDP disclosure",
    message: licensingDisclaimer
  });
  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const passedCount = findings.filter((f) => f.severity === "pass").length;
  const status = errorCount > 0 ? "error" : warningCount > 0 ? "warning" : "pass";
  return {
    status,
    errorCount,
    warningCount,
    passedCount,
    estimatedPrintDpi,
    findings,
    licensingDisclaimer,
    consistencyDisclaimer,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server/illustrationService.ts
function evaluateImageUsageLimits(usage, overrides) {
  const cfg = getServerConfig();
  const maxUser = overrides?.maxImagesPerUserDay ?? cfg.aiMaxImagesPerUserDay;
  const maxBook = overrides?.maxImagesPerBookDay ?? cfg.aiMaxImagesPerBookDay;
  const maxCost = overrides?.maxDailyImageCostUsd ?? cfg.aiMaxDailyImageCostUsd;
  const limits = {
    maxImagesPerUserDay: maxUser,
    maxImagesPerBookDay: maxBook,
    maxDailyImageCostUsd: maxCost
  };
  if (usage.userImagesToday >= maxUser) {
    return {
      allowed: false,
      error: "user_image_daily_limit_reached",
      message: `Daily AI image generation limit reached for your account (${maxUser}/day).`,
      limits
    };
  }
  if (usage.bookImagesToday >= maxBook) {
    return {
      allowed: false,
      error: "book_image_daily_limit_reached",
      message: `Daily AI image generation limit reached for this book (${maxBook}/day).`,
      limits
    };
  }
  if (maxCost > 0 && usage.userImageCostTodayUsd >= maxCost) {
    return {
      allowed: false,
      error: "daily_image_spending_limit_reached",
      message: `Daily estimated image spending cap reached ($${maxCost.toFixed(2)}/day).`,
      limits
    };
  }
  return { allowed: true, limits };
}
function calculateEstimatedImageCostUsd(rateOverride) {
  const cfg = getServerConfig();
  const rate = rateOverride !== void 0 ? rateOverride : cfg.aiImageCostPerImageUsd;
  if (rate === null || !Number.isFinite(rate) || rate < 0) return null;
  return Math.round(rate * 1e5) / 1e5;
}
var MIME_TO_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp"
};
function buildSafeStorageObjectPath(userId, bookId, versionGroupId, versionNumber, mimeType) {
  const safeExt = MIME_TO_EXT[mimeType] ?? "png";
  const cleanGroup = versionGroupId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 48) || crypto.randomUUID();
  const nonce = crypto.randomBytes(6).toString("hex");
  return `${userId}/${bookId}/illustrations/${cleanGroup}_v${Math.max(1, versionNumber)}_${nonce}.${safeExt}`;
}
function computeSha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}
async function runIllustrationGeneration(input) {
  const cfg = getServerConfig();
  const composed = composeIllustrationPrompt({
    action: input.action,
    spec: input.promptSpec,
    style: input.style,
    characterRef: input.characterRef,
    interiorType: input.book.interior_type,
    targetAgeGroup: input.book.target_age_group,
    negativePrompt: input.negativePrompt,
    customPromptOverride: input.customPromptOverride
  });
  const result = await input.adapter.generate({
    prompt: composed.prompt,
    negativePrompt: composed.negativePrompt,
    aspectRatio: input.aspectRatio,
    imageSize: input.imageSize,
    referenceImage: input.referenceImage
  });
  const sha256Hash = computeSha256Hex(result.bytes);
  const validationReport = validateIllustrationAsset({
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    fileSizeBytes: result.bytes.length,
    sha256Hash,
    existingHashesInBook: input.existingHashesInBook,
    placementMode: input.placementMode,
    trimSize: input.book.trim_size,
    interiorType: input.book.interior_type,
    hasCharacterRef: Boolean(input.characterRef?.name),
    hasStyleProfile: Boolean(input.style?.name),
    isAiGenerated: true,
    maxUploadBytes: cfg.aiImageMaxUploadBytes
  });
  return {
    bytes: result.bytes,
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    fileSizeBytes: result.bytes.length,
    sha256Hash,
    provider: result.provider,
    model: result.model,
    durationMs: result.durationMs,
    attempts: result.attempts,
    composedPrompt: composed.prompt,
    composedNegativePrompt: composed.negativePrompt,
    validationReport,
    estimatedCostUsd: calculateEstimatedImageCostUsd()
  };
}

// shared/qcEngine.ts
var MODULE_LABELS = {
  kdp_specs: "KDP Print Specs",
  research: "Research Lab",
  plan: "Book Planner",
  content: "Content & Safety",
  continuity: "Character Continuity",
  illustrations: "Illustrations & DPI",
  layout: "Page Layout & Margins",
  cover: "Cover Studio",
  typography_fonts: "Unicode & Fonts"
};
function makeFingerprint(module, ruleId, scope = "book") {
  return `${module}:${ruleId}:${scope}`.replace(/\s+/g, "_").slice(0, 220);
}
function normalizeTextForContent(draft) {
  const c = draft.content;
  if (!c || typeof c !== "object") return null;
  const heading = typeof c.heading === "string" ? c.heading : draft.title ?? "";
  const blocks = Array.isArray(c.blocks) ? c.blocks : [];
  return {
    heading,
    blocks,
    answer_key: typeof c.answer_key === "string" ? c.answer_key : "",
    illustration_cue: typeof c.illustration_cue === "string" ? c.illustration_cue : "",
    reading_level_note: typeof c.reading_level_note === "string" ? c.reading_level_note : "",
    continuity_notes: typeof c.continuity_notes === "string" ? c.continuity_notes : ""
  };
}
function parseMaxAge(group) {
  const nums = (group ?? "").match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return 8;
  return Math.max(...nums);
}
function hasHighNonLatinCharacters(text) {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0590-\u05FF\u0400-\u04FF\u0370-\u03FF\u0900-\u097F]/.test(
    text
  );
}
function evaluateBookQuality(input) {
  const profile = input.profile ?? BUILT_IN_QC_PROFILES.kdp_print_strict;
  const research = input.research ?? [];
  const plan = input.plan ?? null;
  const characters = input.characters ?? [];
  const visualRefs = input.visualRefs ?? [];
  const drafts = input.drafts ?? [];
  const illustrations = input.illustrations ?? [];
  const pages = [...input.pages ?? []].sort((a, b) => a.page_number - b.page_number);
  const cover = input.cover ?? null;
  const stateMap = new Map((input.findingStates ?? []).map((s) => [s.fingerprint, s]));
  const findings = [];
  const passedByModule = /* @__PURE__ */ new Map();
  const bumpPass = (m, n = 1) => {
    passedByModule.set(m, (passedByModule.get(m) ?? 0) + n);
  };
  const pushFinding = (raw) => {
    const saved = stateMap.get(raw.fingerprint);
    const workflowState = saved?.status ?? "open";
    const isResolvedOrDismissed = workflowState === "dismissed" || workflowState === "resolved";
    const isBlocking = !isResolvedOrDismissed && (raw.severity === "error" || profile.block_on_warnings && raw.severity === "warning");
    findings.push({
      ...raw,
      workflowState,
      dismissReason: saved?.dismiss_reason || null,
      resolutionNote: saved?.resolution_note || null,
      reviewedAt: saved?.reviewed_at || null,
      isBlocking
    });
  };
  const specInput = {
    book_format: input.book.book_format,
    interior_type: input.book.interior_type,
    paper_type: input.book.paper_type,
    ink_type: input.book.ink_type,
    trim_size: input.book.trim_size,
    target_page_count: input.book.target_page_count,
    bleed_config: input.book.bleed_config
  };
  const kdp = evaluateKdpSpecs(specInput);
  bumpPass("kdp_specs", kdp.passedCount);
  for (const err of kdp.errors) {
    pushFinding({
      fingerprint: makeFingerprint("kdp_specs", err.id),
      ruleId: `kdp_${err.id}`,
      module: "kdp_specs",
      category: err.kind,
      severity: "error",
      title: `KDP Spec: ${err.label}`,
      message: err.message,
      remediation: "Update trim size, paper/ink type, format, or target page count in book specifications.",
      sourceValidator: "shared/kdpSpecs.ts:evaluateKdpSpecs",
      link: { navTarget: "pdf", label: "Review Specs & Export" },
      requiresHumanReview: false
    });
  }
  for (const warn of kdp.warnings) {
    pushFinding({
      fingerprint: makeFingerprint("kdp_specs", warn.id),
      ruleId: `kdp_${warn.id}`,
      module: "kdp_specs",
      category: warn.kind,
      severity: "warning",
      title: `KDP Advisory: ${warn.label}`,
      message: warn.message,
      remediation: "Review this specification advisory against the official Amazon KDP guidelines before uploading.",
      sourceValidator: "shared/kdpSpecs.ts:evaluateKdpSpecs",
      link: { navTarget: "pdf", label: "Open PDF Production" },
      requiresHumanReview: warn.id === "hardcover_verify"
    });
  }
  if (!input.book.author_name?.trim() || !input.book.description?.trim()) {
    pushFinding({
      fingerprint: makeFingerprint("kdp_specs", "metadata_incomplete"),
      ruleId: "metadata_incomplete",
      module: "kdp_specs",
      category: "metadata",
      severity: "info",
      title: "Book metadata is incomplete",
      message: `Missing ${[!input.book.author_name?.trim() && "author name", !input.book.description?.trim() && "book description"].filter(Boolean).join(" and ")}.`,
      remediation: "Complete author name and description for accurate PDF metadata and Cover Studio defaults.",
      sourceValidator: "shared/qcEngine.ts:metadata",
      link: { navTarget: "cover", label: "Open Cover Studio" },
      requiresHumanReview: false
    });
  } else {
    bumpPass("kdp_specs");
  }
  if (research.length === 0) {
    pushFinding({
      fingerprint: makeFingerprint("research", "no_research_records"),
      ruleId: "no_research_records",
      module: "research",
      category: "provenance",
      severity: profile.require_research_sources ? "error" : "info",
      title: "No Research Lab records attached",
      message: "This book has no saved research records or market notes. Add verified sources if the book contains factual or educational claims.",
      remediation: "Capture source-backed notes or citations inside Research Lab.",
      sourceValidator: "shared/qcEngine.ts:research",
      link: { navTarget: "research", label: "Open Research Lab" },
      requiresHumanReview: false
    });
  } else {
    const unverifiedCount = research.filter((r) => {
      const hasUrl = Boolean(r.source_url && r.source_url.trim());
      const st = (r.verification_status ?? "").toLowerCase();
      return !hasUrl || st === "unverified" || st === "estimate" || st === "ai_estimate";
    }).length;
    if (unverifiedCount > 0) {
      pushFinding({
        fingerprint: makeFingerprint("research", "unverified_sources"),
        ruleId: "unverified_sources",
        module: "research",
        category: "citations",
        severity: profile.require_research_sources ? "warning" : "info",
        title: `${unverifiedCount} research record(s) lack verified citation URLs`,
        message: `${unverifiedCount} of ${research.length} Research Lab record(s) are marked unverified/estimated or lack a source URL.`,
        remediation: "Verify primary citations in Research Lab before publishing educational or factual claims.",
        sourceValidator: "shared/qcEngine.ts:research",
        link: { navTarget: "research", label: "Review Research Lab" },
        requiresHumanReview: true,
        metadata: { total: research.length, unverifiedCount }
      });
    } else {
      bumpPass("research");
    }
  }
  const planApproval = (plan?.approval_status ?? plan?.status ?? "").toLowerCase();
  const isPlanApproved = planApproval === "approved";
  const plannedPages = [];
  if (plan?.sections && Array.isArray(plan.sections)) {
    for (const s of plan.sections) {
      if (Array.isArray(s.pages)) {
        for (const p of s.pages) plannedPages.push(p);
      }
    }
  }
  if (!plan) {
    pushFinding({
      fingerprint: makeFingerprint("plan", "missing_plan"),
      ruleId: "missing_plan",
      module: "plan",
      category: "planning",
      severity: profile.require_approved_plan ? "error" : "warning",
      title: "Book Plan has not been created",
      message: "No structured Book Planner outline exists for this title.",
      remediation: "Create and approve a structured book plan in Book Planner before final export.",
      sourceValidator: "shared/qcEngine.ts:plan",
      link: { navTarget: "planner", label: "Open Book Planner" },
      requiresHumanReview: false
    });
  } else if (!isPlanApproved) {
    pushFinding({
      fingerprint: makeFingerprint("plan", "plan_not_approved"),
      ruleId: "plan_not_approved",
      module: "plan",
      category: "approval_gate",
      severity: profile.require_approved_plan ? "warning" : "info",
      title: `Book Plan status is "${planApproval || "draft"}"`,
      message: "The Book Planner outline has not been approved yet (or was invalidated by edits).",
      remediation: "Review the outline and approve it in Book Planner so AI Writer and QC reflect the latest plan.",
      sourceValidator: "shared/qcEngine.ts:plan",
      link: { navTarget: "planner", label: "Approve Book Plan" },
      requiresHumanReview: false
    });
  } else {
    bumpPass("plan");
  }
  if (plannedPages.length > 0 && pages.length > 0 && pages.length < plannedPages.length) {
    const missingCount = plannedPages.length - pages.length;
    pushFinding({
      fingerprint: makeFingerprint("plan", "planned_vs_designed_gap"),
      ruleId: "planned_vs_designed_gap",
      module: "plan",
      category: "coverage",
      severity: "warning",
      title: `${missingCount} planned page(s) not yet created in Page Designer`,
      message: `Book Planner outlines ${plannedPages.length} page(s), while Page Designer currently contains ${pages.length}.`,
      remediation: "Create the remaining planned pages or reconcile the target outline in Book Planner.",
      sourceValidator: "shared/qcEngine.ts:plan",
      link: { navTarget: "designer", label: "Open Page Designer" },
      requiresHumanReview: false,
      metadata: { plannedCount: plannedPages.length, designedCount: pages.length }
    });
  } else if (plannedPages.length > 0 && pages.length >= plannedPages.length) {
    bumpPass("plan");
  }
  if (input.book.book_format !== "ebook" && pages.length > 0 && pages.length !== input.book.target_page_count) {
    pushFinding({
      fingerprint: makeFingerprint("kdp_specs", "actual_vs_target_pages"),
      ruleId: "actual_vs_target_pages",
      module: "kdp_specs",
      category: "page_count",
      severity: "warning",
      title: `Designed pages (${pages.length}) differ from target (${input.book.target_page_count})`,
      message: `Cover spine width is currently derived from target page count (${input.book.target_page_count}), while Page Designer has ${pages.length} page(s).`,
      remediation: "Synchronize your target page count with final designed pages before generating Cover & Interior PDFs.",
      sourceValidator: "shared/qcEngine.ts:page_count",
      link: { navTarget: "cover", label: "Verify Spine Width" },
      requiresHumanReview: false
    });
  }
  if (drafts.length === 0 && pages.length === 0) {
    pushFinding({
      fingerprint: makeFingerprint("content", "no_content"),
      ruleId: "no_content",
      module: "content",
      category: "completeness",
      severity: "error",
      title: "Book contains no written drafts or designed pages",
      message: "There is no manuscript or page content to validate or export.",
      remediation: "Draft pages in AI Writer or create layouts inside Page Designer.",
      sourceValidator: "shared/qcEngine.ts:content",
      link: { navTarget: "writer", label: "Open AI Writer" },
      requiresHumanReview: false
    });
  }
  const allDraftTexts = drafts.map((d) => {
    const nc = normalizeTextForContent(d);
    if (!nc) return "";
    return `${nc.heading} ${nc.blocks.map((b) => `${b.text ?? ""} ${(b.items ?? []).join(" ")}`).join(" ")}`.trim();
  }).filter(Boolean);
  drafts.forEach((draft, idx) => {
    const content = normalizeTextForContent(draft);
    if (!content) return;
    const scope = draft.id || `p${draft.page_number ?? idx + 1}`;
    const pageNum = draft.page_number ?? void 0;
    if (profile.warn_on_unapproved_drafts && draft.status && draft.status !== "approved" && draft.status !== "accepted") {
      pushFinding({
        fingerprint: makeFingerprint("content", "unapproved_draft", scope),
        ruleId: "unapproved_draft",
        module: "content",
        category: "approval",
        severity: "warning",
        title: `Draft not yet approved: ${draft.title || `Page ${pageNum ?? idx + 1}`}`,
        message: `Writer draft status is "${draft.status}". Accept and review it before final print production.`,
        remediation: "Review and approve this draft in AI Writer.",
        sourceValidator: "shared/qcEngine.ts:content",
        link: {
          navTarget: "writer",
          label: pageNum ? `Open Writer (p.${pageNum})` : "Open AI Writer",
          draftId: draft.id,
          pageNumber: pageNum ?? null,
          pageId: draft.page_id ?? null
        },
        requiresHumanReview: true
      });
    }
    if (profile.check_age_appropriateness) {
      const safety = validateChildrenContent(content, {
        targetAgeGroup: input.book.target_age_group || "4\u20138",
        requiresAnswerKey: Boolean(draft.requires_answer_key),
        learningObjectiveTitle: draft.learning_objective_title ?? void 0,
        pagePurpose: draft.page_purpose ?? void 0,
        activityType: draft.activity_type ?? void 0,
        bookFormat: input.book.book_format,
        interiorType: input.book.interior_type,
        otherPagesText: allDraftTexts.filter((_, i) => i !== idx),
        isAiGenerated: Boolean(draft.is_ai_generated)
      });
      bumpPass("content", safety.passedCount);
      for (const sf of safety.findings) {
        if (sf.severity === "pass") continue;
        const mappedSeverity = sf.severity === "error" ? "error" : sf.id === "human_review_required" ? "info" : "warning";
        pushFinding({
          fingerprint: makeFingerprint("content", sf.id, scope),
          ruleId: `content_${sf.id}`,
          module: "content",
          category: sf.category,
          severity: mappedSeverity,
          title: `${sf.label}${pageNum ? ` (p.${pageNum})` : ""}`,
          message: sf.message,
          remediation: sf.category === "safety" ? "Remove or rewrite flagged content immediately before continuing." : "Edit the wording or objective alignment in AI Writer.",
          sourceValidator: "shared/contentSafety.ts:validateChildrenContent",
          link: {
            navTarget: "writer",
            label: pageNum ? `Edit Draft (p.${pageNum})` : "Open AI Writer",
            draftId: draft.id,
            pageNumber: pageNum ?? null,
            pageId: draft.page_id ?? null
          },
          requiresHumanReview: sf.category === "accuracy"
        });
      }
    }
  });
  if (profile.check_character_consistency && characters.length > 0) {
    const approvedRefNames = new Set(
      visualRefs.filter((r) => {
        const st = (r.approval_status ?? r.status ?? "").toLowerCase();
        return st === "approved" || st === "accepted";
      }).map((r) => (r.character_name ?? "").trim().toLowerCase()).filter(Boolean)
    );
    const missingRefChars = characters.filter(
      (c) => c.name?.trim() && !approvedRefNames.has(c.name.trim().toLowerCase())
    );
    if (missingRefChars.length > 0) {
      pushFinding({
        fingerprint: makeFingerprint("continuity", "missing_character_refs"),
        ruleId: "missing_character_refs",
        module: "continuity",
        category: "character_visual_consistency",
        severity: "warning",
        title: `${missingRefChars.length} character(s) lack an approved visual reference`,
        message: `Characters without an approved reference image in Illustration Lab: ${missingRefChars.map((c) => c.name).slice(0, 6).join(", ")}.`,
        remediation: "Generate or upload and approve a visual reference sheet for each recurring character.",
        sourceValidator: "shared/qcEngine.ts:continuity",
        link: { navTarget: "illustrations", label: "Open Illustration Lab" },
        requiresHumanReview: true,
        metadata: { missingCharacters: missingRefChars.map((c) => c.name) }
      });
    } else {
      bumpPass("continuity");
    }
  } else if (characters.length === 0) {
    bumpPass("continuity");
  }
  const usedIllustrationIds = /* @__PURE__ */ new Set();
  for (const p of pages) {
    for (const el of p.elements) {
      if (el.visible && el.element_type === "image" && el.illustration_id) {
        usedIllustrationIds.add(el.illustration_id);
      }
    }
  }
  if (cover) {
    for (const el of cover.elements) {
      if (el.visible && el.element_type === "image" && el.illustration_id) {
        usedIllustrationIds.add(el.illustration_id);
      }
    }
  }
  const hashCounts = /* @__PURE__ */ new Map();
  for (const ill of illustrations) {
    if (ill.sha256_hash) {
      hashCounts.set(ill.sha256_hash, (hashCounts.get(ill.sha256_hash) ?? 0) + 1);
    }
  }
  for (const ill of illustrations) {
    const scope = ill.id;
    const isUsed = usedIllustrationIds.has(ill.id);
    const label = ill.title || "Untitled Illustration";
    const approval = (ill.approval_status ?? ill.status ?? "").toLowerCase();
    if (approval && approval !== "approved" && approval !== "accepted" && isUsed) {
      pushFinding({
        fingerprint: makeFingerprint("illustrations", "used_unapproved_asset", scope),
        ruleId: "used_unapproved_asset",
        module: "illustrations",
        category: "approval",
        severity: "warning",
        title: `Placed illustration is not approved: ${label}`,
        message: `Asset "${label}" is placed in a page or cover while its status is "${approval}".`,
        remediation: "Inspect and approve the artwork in Illustration Lab.",
        sourceValidator: "shared/qcEngine.ts:illustrations",
        link: {
          navTarget: "illustrations",
          label: "Review Asset",
          illustrationId: ill.id,
          pageId: ill.page_id ?? null,
          pageNumber: ill.page_number ?? null
        },
        requiresHumanReview: true
      });
    }
    if (!profile.allow_webp_images && ill.mime_type === "image/webp" && isUsed) {
      pushFinding({
        fingerprint: makeFingerprint("illustrations", "webp_disallowed_by_profile", scope),
        ruleId: "webp_disallowed_by_profile",
        module: "illustrations",
        category: "format",
        severity: "warning",
        title: `WebP asset used under strict profile: ${label}`,
        message: `"${label}" is WebP; your active validation profile prefers lossless PNG or high-quality JPEG for print masters.`,
        remediation: "Convert or replace this asset with PNG or JPEG before final PDF generation.",
        sourceValidator: "shared/qcEngine.ts:illustrations",
        link: { navTarget: "illustrations", label: "Open Illustration Lab", illustrationId: ill.id },
        requiresHumanReview: false
      });
    }
    if (profile.warn_on_unused_assets && approval === "approved" && !isUsed) {
      pushFinding({
        fingerprint: makeFingerprint("illustrations", "unused_approved_asset", scope),
        ruleId: "unused_approved_asset",
        module: "illustrations",
        category: "usage",
        severity: "info",
        title: `Approved illustration not yet placed: ${label}`,
        message: `"${label}" is approved in Illustration Lab but is not placed on any page or cover.`,
        remediation: "Place it in Page Designer / Cover Studio or archive it if no longer needed.",
        sourceValidator: "shared/qcEngine.ts:illustrations",
        link: { navTarget: "illustrations", label: "Open Illustration Lab", illustrationId: ill.id },
        requiresHumanReview: false
      });
    }
    const otherHashes = ill.sha256_hash && (hashCounts.get(ill.sha256_hash) ?? 0) > 1 ? [ill.sha256_hash] : [];
    const imgReport = validateIllustrationAsset({
      mimeType: ill.mime_type || "image/png",
      widthPx: ill.width_px ?? null,
      heightPx: ill.height_px ?? null,
      fileSizeBytes: ill.file_size_bytes ?? 1,
      sha256Hash: ill.sha256_hash ?? null,
      existingHashesInBook: otherHashes,
      placementMode: ill.placement_mode ?? "half_page",
      trimSize: input.book.trim_size,
      interiorType: input.book.interior_type,
      hasCharacterRef: Boolean(ill.has_character_ref),
      hasStyleProfile: Boolean(ill.has_style_profile),
      isAiGenerated: Boolean(ill.is_ai_generated)
    });
    bumpPass("illustrations", imgReport.passedCount);
    for (const f of imgReport.findings) {
      if (f.severity === "pass") continue;
      let sev = f.severity === "error" ? "error" : f.kind === "human_review" ? "info" : "warning";
      if (f.category === "resolution" && imgReport.estimatedPrintDpi !== null) {
        if (imgReport.estimatedPrintDpi < profile.critical_image_dpi && isUsed) {
          sev = "error";
        } else if (imgReport.estimatedPrintDpi < profile.min_image_dpi) {
          sev = "warning";
        } else {
          bumpPass("illustrations");
          continue;
        }
      }
      pushFinding({
        fingerprint: makeFingerprint("illustrations", f.id, scope),
        ruleId: `img_${f.id}`,
        module: "illustrations",
        category: f.category,
        severity: sev,
        title: `${f.label}: ${label}`,
        message: f.message,
        remediation: f.category === "resolution" ? `Upload or generate artwork at \u2265${profile.min_image_dpi} DPI for its placement size.` : "Review this asset inside Illustration Lab.",
        sourceValidator: "shared/illustrationQc.ts:validateIllustrationAsset",
        link: {
          navTarget: "illustrations",
          label: "Inspect Asset",
          illustrationId: ill.id,
          pageId: ill.page_id ?? null,
          pageNumber: ill.page_number ?? null
        },
        requiresHumanReview: f.kind === "human_review",
        metadata: {
          estimatedPrintDpi: imgReport.estimatedPrintDpi,
          isUsed
        }
      });
    }
  }
  const seenPageNumbers = /* @__PURE__ */ new Set();
  const duplicatePageNumbers = /* @__PURE__ */ new Set();
  for (const p of pages) {
    if (seenPageNumbers.has(p.page_number)) duplicatePageNumbers.add(p.page_number);
    seenPageNumbers.add(p.page_number);
  }
  if (duplicatePageNumbers.size > 0) {
    pushFinding({
      fingerprint: makeFingerprint("layout", "duplicate_page_numbers"),
      ruleId: "duplicate_page_numbers",
      module: "layout",
      category: "sequence",
      severity: "error",
      title: "Duplicate page numbers detected",
      message: `Duplicate page number(s): ${[...duplicatePageNumbers].sort((a, b) => a - b).join(", ")}.`,
      remediation: "Reorder pages in Page Designer to restore a clean 1\u2026N sequence.",
      sourceValidator: "shared/qcEngine.ts:layout",
      link: { navTarget: "designer", label: "Fix Page Order" },
      requiresHumanReview: false
    });
  }
  if (pages.length > 0) {
    const gaps = [];
    for (let i = 1; i <= pages[pages.length - 1].page_number; i += 1) {
      if (!seenPageNumbers.has(i)) gaps.push(i);
    }
    if (gaps.length > 0) {
      pushFinding({
        fingerprint: makeFingerprint("layout", "page_number_gaps"),
        ruleId: "page_number_gaps",
        module: "layout",
        category: "sequence",
        severity: "warning",
        title: `Missing page number(s) in sequence`,
        message: `Gap(s) found at page number(s): ${gaps.slice(0, 10).join(", ")}${gaps.length > 10 ? "\u2026" : ""}.`,
        remediation: "Add missing pages or reorder pages sequentially in Page Designer.",
        sourceValidator: "shared/qcEngine.ts:layout",
        link: { navTarget: "designer", label: "Open Page Designer" },
        requiresHumanReview: false
      });
    } else if (duplicatePageNumbers.size === 0) {
      bumpPass("layout");
    }
  }
  const maxAge = parseMaxAge(input.book.target_age_group);
  const effectiveMinFont = maxAge <= 5 ? Math.max(profile.min_body_font_pt, 12) : profile.min_body_font_pt;
  const textSamplesForUnicode = [];
  for (const page of pages) {
    const visibleElements = page.elements.filter((el) => el.visible);
    if (visibleElements.length === 0) {
      pushFinding({
        fingerprint: makeFingerprint("layout", "empty_page", page.id),
        ruleId: "empty_page",
        module: "layout",
        category: "completeness",
        severity: "warning",
        title: `Page ${page.page_number} has no visible elements`,
        message: `"${page.title}" contains zero visible layout elements and will export as a blank sheet.`,
        remediation: "Add content in Page Designer or verify this blank page is intentional.",
        sourceValidator: "shared/qcEngine.ts:layout",
        link: {
          navTarget: "designer",
          label: `Open Page ${page.page_number}`,
          pageId: page.id,
          pageNumber: page.page_number
        },
        requiresHumanReview: false
      });
    }
    if (profile.check_layout_margins) {
      const report = validatePageLayout({
        spec: specInput,
        pageNumber: page.page_number,
        bleedOverride: page.bleed_enabled,
        storedWidthPt: page.page_width_pt,
        storedHeightPt: page.page_height_pt,
        elements: page.elements
      });
      bumpPass("layout", report.passedCount);
      for (const issue of report.issues) {
        if (issue.severity === "pass") continue;
        if (issue.category === "kdp_spec") continue;
        pushFinding({
          fingerprint: makeFingerprint("layout", issue.id, page.id),
          ruleId: `layout_${issue.category}`,
          module: "layout",
          category: issue.category,
          severity: issue.severity === "error" ? "error" : "warning",
          title: `p.${page.page_number}: ${issue.label}`,
          message: issue.message,
          remediation: issue.category === "text_overflow" ? "Resize the text box, reduce font size, or tighten the text copy." : issue.category === "image_resolution" ? "Scale the image smaller or replace with a 300+ DPI image." : "Move the element inside the safe print margin and away from the binding gutter.",
          sourceValidator: "shared/pageDesignerSchemas.ts:validatePageLayout",
          link: {
            navTarget: "designer",
            label: `Fix on Page ${page.page_number}`,
            pageId: page.id,
            pageNumber: page.page_number,
            elementId: issue.elementId ?? null
          },
          requiresHumanReview: false
        });
      }
    }
    for (const el of visibleElements) {
      const plainText = extractElementPlainText(el);
      if (plainText.trim()) {
        textSamplesForUnicode.push({
          text: plainText,
          pageNumber: page.page_number,
          elementId: el.id
        });
      }
      if ((el.element_type === "text" || el.element_type === "instruction") && plainText.trim().length >= 8) {
        const fontSize = Number(el.style?.fontSize ?? 12);
        if (fontSize < effectiveMinFont) {
          pushFinding({
            fingerprint: makeFingerprint("layout", "small_font_readability", `${page.id}:${el.id}`),
            ruleId: "small_font_readability",
            module: "layout",
            category: "readability",
            severity: "warning",
            title: `p.${page.page_number}: Small font (${fontSize} pt) in ${el.name || el.element_type}`,
            message: `Font size ${fontSize} pt is below the recommended minimum (${effectiveMinFont} pt) for ages ${input.book.target_age_group || "4\u20138"}.`,
            remediation: `Increase body text size to at least ${effectiveMinFont} pt for young readers.`,
            sourceValidator: "shared/qcEngine.ts:readability",
            link: {
              navTarget: "designer",
              label: `Edit on Page ${page.page_number}`,
              pageId: page.id,
              pageNumber: page.page_number,
              elementId: el.id
            },
            requiresHumanReview: false
          });
        }
      }
    }
  }
  if (!cover && input.book.book_format !== "ebook") {
    pushFinding({
      fingerprint: makeFingerprint("cover", "missing_cover"),
      ruleId: "missing_cover",
      module: "cover",
      category: "completeness",
      severity: profile.require_cover_design ? "error" : "warning",
      title: "Wraparound cover has not been created",
      message: "Print editions require a wraparound front/spine/back cover PDF matching the exact page count and trim size.",
      remediation: "Open Cover Studio to design and save your wraparound cover.",
      sourceValidator: "shared/qcEngine.ts:cover",
      link: { navTarget: "cover", label: "Open Cover Studio" },
      requiresHumanReview: false
    });
  } else if (cover) {
    const geom = computeCoverWrapGeometry(specInput, cover.page_count_override);
    const coverReport = validateCoverDesign({
      spec: specInput,
      elements: cover.elements,
      includeBarcodeZone: cover.include_barcode_zone !== false,
      pageCountOverride: cover.page_count_override
    });
    bumpPass("cover", coverReport.passedCount);
    for (const issue of coverReport.issues) {
      if (issue.severity === "pass") continue;
      if (issue.category === "kdp_spec" && issue.id.startsWith("kdp_")) continue;
      pushFinding({
        fingerprint: makeFingerprint("cover", issue.id),
        ruleId: `cover_${issue.category}`,
        module: "cover",
        category: issue.category,
        severity: issue.severity === "error" ? "error" : "warning",
        title: `Cover: ${issue.label}`,
        message: issue.message,
        remediation: issue.category === "barcode_zone" ? 'Move text or imagery clear of the 2.0" \xD7 1.2" back-cover barcode zone.' : issue.category === "spine_text" ? `Hide spine text until the book reaches at least ${geom.spineTextMinPages} pages.` : "Adjust the element inside Cover Studio.",
        sourceValidator: "shared/coverSchemas.ts:validateCoverDesign",
        link: {
          navTarget: "cover",
          label: "Open Cover Studio",
          elementId: issue.elementId ?? null
        },
        requiresHumanReview: issue.category === "hardcover_template"
      });
    }
    for (const el of cover.elements) {
      if (!el.visible) continue;
      const t = String(el.content?.text ?? "").trim();
      if (t) {
        textSamplesForUnicode.push({ text: t, elementId: `cover:${el.id}` });
      }
    }
  }
  if (profile.check_international_fonts) {
    if (input.book.title) textSamplesForUnicode.push({ text: input.book.title });
    if (input.book.subtitle) textSamplesForUnicode.push({ text: input.book.subtitle });
    if (input.book.author_name) textSamplesForUnicode.push({ text: input.book.author_name });
    if (input.unsupportedGlyphsChecker) {
      const missingGlyphs = input.unsupportedGlyphsChecker(textSamplesForUnicode);
      if (missingGlyphs.length > 0) {
        const preview = missingGlyphs.slice(0, 8).map((g) => `"${g.char}" (${g.codePoint})`).join(", ");
        pushFinding({
          fingerprint: makeFingerprint("typography_fonts", "unsupported_pdf_glyphs"),
          ruleId: "unsupported_pdf_glyphs",
          module: "typography_fonts",
          category: "font_coverage",
          severity: "error",
          title: `PDF export blocked: ${missingGlyphs.length} unsupported character(s)`,
          message: `The bundled PDF fonts cannot render ${preview}${missingGlyphs.length > 8 ? "\u2026" : ""}. Export will be blocked so text is never silently dropped.`,
          remediation: "Remove unsupported characters (such as emojis or unbundled scripts) or embed a matching TrueType font before exporting.",
          sourceValidator: "server/pdfUnicode.ts:findUnsupportedGlyphs",
          link: {
            navTarget: missingGlyphs[0]?.pageNumber ? "designer" : "pdf",
            label: missingGlyphs[0]?.pageNumber ? `Inspect Page ${missingGlyphs[0].pageNumber}` : "Review Export",
            pageNumber: missingGlyphs[0]?.pageNumber ?? null,
            elementId: missingGlyphs[0]?.elementId ?? null
          },
          requiresHumanReview: false,
          metadata: { glyphs: missingGlyphs }
        });
      } else {
        bumpPass("typography_fonts");
      }
    } else {
      const hasNonLatin = textSamplesForUnicode.some((s) => hasHighNonLatinCharacters(s.text));
      if (hasNonLatin) {
        pushFinding({
          fingerprint: makeFingerprint("typography_fonts", "non_latin_script_info"),
          ruleId: "non_latin_script_info",
          module: "typography_fonts",
          category: "font_coverage",
          severity: "info",
          title: "Non-Latin / BiDi script detected",
          message: "Server-side PDF generation will verify exact glyph coverage and apply Unicode shaping & BiDi reordering automatically during export.",
          remediation: "Run server-side QC or preview the exported PDF to confirm visual shaping.",
          sourceValidator: "shared/qcEngine.ts:fonts",
          link: { navTarget: "pdf", label: "Open PDF Production" },
          requiresHumanReview: true
        });
      } else {
        bumpPass("typography_fonts");
      }
    }
  }
  const activeFindings = findings.filter(
    (f) => f.workflowState !== "dismissed" && f.workflowState !== "resolved"
  );
  const dismissedCount = findings.filter((f) => f.workflowState === "dismissed").length;
  const resolvedCount = findings.filter((f) => f.workflowState === "resolved").length;
  const errorCount = activeFindings.filter((f) => f.severity === "error").length;
  const warningCount = activeFindings.filter((f) => f.severity === "warning").length;
  const infoCount = activeFindings.filter((f) => f.severity === "info").length;
  const totalPassed = [...passedByModule.values()].reduce((a, b) => a + b, 0);
  const blockingFindings = findings.filter((f) => f.isBlocking);
  const blockingReasons = blockingFindings.slice(0, 8).map((f) => f.title);
  const readinessStatus = blockingFindings.length > 0 ? "blocked" : warningCount > 0 ? "ready_with_warnings" : "ready";
  const summary = readinessStatus === "blocked" ? `Blocked by ${blockingFindings.length} critical issue(s) requiring resolution before print export.` : readinessStatus === "ready_with_warnings" ? `Ready with ${warningCount} warning(s) and ${infoCount} informational note(s) to review.` : `Ready for print export under "${profile.profile_name}". ${totalPassed} automated check(s) passed.`;
  const categorySummaries = Object.keys(MODULE_LABELS).map(
    (mod) => {
      const modFindings = activeFindings.filter((f) => f.module === mod);
      const errC = modFindings.filter((f) => f.severity === "error").length;
      const warnC = modFindings.filter((f) => f.severity === "warning").length;
      const infoC = modFindings.filter((f) => f.severity === "info").length;
      return {
        module: mod,
        label: MODULE_LABELS[mod],
        errorCount: errC,
        warningCount: warnC,
        infoCount: infoC,
        passedChecks: passedByModule.get(mod) ?? 0,
        status: errC > 0 ? "error" : warnC > 0 ? "warning" : "pass"
      };
    }
  );
  const sevRank = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => {
    const aDone = a.workflowState === "dismissed" || a.workflowState === "resolved" ? 1 : 0;
    const bDone = b.workflowState === "dismissed" || b.workflowState === "resolved" ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    return sevRank[a.severity] - sevRank[b.severity];
  });
  const totalElements = pages.reduce((sum, p) => sum + p.elements.length, 0);
  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    profileId: profile.profile_id,
    profileConfig: profile,
    readinessStatus,
    blockingReasons,
    errorCount,
    warningCount,
    infoCount,
    passedCount: totalPassed,
    dismissedCount,
    resolvedCount,
    summary,
    findings,
    categorySummaries,
    sourceSnapshotMeta: {
      researchCount: research.length,
      hasPlan: Boolean(plan),
      planStatus: plan ? plan.approval_status ?? plan.status ?? "draft" : null,
      characterCount: characters.length,
      visualRefCount: visualRefs.length,
      draftCount: drafts.length,
      illustrationCount: illustrations.length,
      pageCount: pages.length,
      elementCount: totalElements,
      hasCover: Boolean(cover)
    },
    disclaimer: `Automated checks use ${KDP_RULESET_METADATA.version} and target ${KDP_CONSTANTS.minDpi} DPI. They do NOT replace human editorial review, copyright verification, or the official Amazon KDP Print Previewer.`,
    checkedAt: input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server/pdfEngine.ts
import crypto2 from "node:crypto";
import {
  PDFDocument,
  rgb,
  degrees
} from "pdf-lib";

// server/pdfUnicode.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "regenerator-runtime/runtime.js";
import fontkit from "@pdf-lib/fontkit";
import bidiFactory from "bidi-js";
var bidi = bidiFactory();
var FONT_FILE_MAP = {
  sans: "NotoSans-Regular.ttf",
  sansBold: "NotoSans-Bold.ttf",
  sansItalic: "NotoSans-Italic.ttf",
  sansBoldItalic: "NotoSans-BoldItalic.ttf",
  serif: "NotoSerif-Regular.ttf",
  serifBold: "NotoSerif-Bold.ttf",
  mono: "DejaVuSansMono.ttf",
  monoBold: "DejaVuSansMono-Bold.ttf",
  arabic: "NotoSansArabic-Regular.ttf",
  arabicBold: "NotoSansArabic-Bold.ttf",
  hebrew: "NotoSansHebrew-Regular.ttf",
  hebrewBold: "NotoSansHebrew-Bold.ttf",
  devanagari: "NotoSansDevanagari-Regular.ttf",
  devanagariBold: "NotoSansDevanagari-Bold.ttf"
};
var PdfUnsupportedTextError = class extends Error {
  constructor(glyphs, message) {
    const sample = glyphs.slice(0, 6).map((g) => `"${g.char}" (${g.codePoint})`).join(", ");
    super(
      message ?? `PDF export blocked: ${glyphs.length} unsupported character${glyphs.length === 1 ? "" : "s"} cannot be rendered with embedded fonts (${sample}). Replace or remove these characters or add a matching Unicode font before exporting.`
    );
    this.code = "unsupported_glyphs";
    this.statusCode = 422;
    this.name = "PdfUnsupportedTextError";
    this.glyphs = glyphs;
  }
};
var rawFontCache = /* @__PURE__ */ new Map();
function resolveFontsDir() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "assets", "fonts"),
    path.join(here, "server", "assets", "fonts"),
    path.resolve(process.cwd(), "server", "assets", "fonts")
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, FONT_FILE_MAP.sans))) {
      return dir;
    }
  }
  throw new Error(
    `Embedded Unicode font directory not found. Checked: ${candidates.join(", ")}`
  );
}
function getRawFont(key) {
  const cached = rawFontCache.get(key);
  if (cached) return cached;
  const dir = resolveFontsDir();
  const filePath = path.join(dir, FONT_FILE_MAP[key]);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required embedded Unicode font file missing: ${filePath}`);
  }
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const fkFont = fontkit.create(Buffer.from(bytes));
  const entry = { key, bytes, fkFont };
  rawFontCache.set(key, entry);
  return entry;
}
function isArabicCodePoint(cp) {
  return cp >= 1536 && cp <= 1791 || // Arabic
  cp >= 1872 && cp <= 1919 || // Arabic Supplement
  cp >= 2208 && cp <= 2303 || // Arabic Extended-A
  cp >= 64336 && cp <= 65023 || // Arabic Presentation Forms-A
  cp >= 65136 && cp <= 65279;
}
function isHebrewCodePoint(cp) {
  return cp >= 1424 && cp <= 1535 || cp >= 64285 && cp <= 64335;
}
function isDevanagariCodePoint(cp) {
  return cp >= 2304 && cp <= 2431 || cp >= 43232 && cp <= 43263;
}
function isIgnorableFormatControl(cp) {
  return cp === 13 || // CR
  cp === 8203 || // ZWSP
  cp === 8204 || // ZWNJ
  cp === 8205 || // ZWJ
  cp === 8206 || // LRM
  cp === 8207 || // RLM
  cp === 8234 || // LRE
  cp === 8235 || // RLE
  cp === 8236 || // PDF
  cp === 8237 || // LRO
  cp === 8238 || // RLO
  cp === 8294 || // LRI
  cp === 8295 || // RLI
  cp === 8296 || // FSI
  cp === 8297 || // PDI
  cp === 65279;
}
function isPreferredBold(weight) {
  return weight === "bold" || weight === "700" || weight === "600" || typeof weight === "number" && weight >= 600;
}
function pickBaseFontKey(family, weight, style) {
  const fam = (family ?? "").toLowerCase();
  const isBold = isPreferredBold(weight);
  const isItalic = style === "italic";
  if (fam.includes("arabic") || fam.includes("naskh") || fam.includes("kufi") || fam.includes("amiri") || fam.includes("cairo")) {
    return isBold ? "arabicBold" : "arabic";
  }
  if (fam.includes("hebrew")) {
    return isBold ? "hebrewBold" : "hebrew";
  }
  if (fam.includes("devanagari") || fam.includes("hindi")) {
    return isBold ? "devanagariBold" : "devanagari";
  }
  if (fam.includes("mono") || fam.includes("courier")) {
    return isBold ? "monoBold" : "mono";
  }
  if (fam.includes("fraunces") || fam.includes("georgia") || fam.includes("serif") || fam.includes("times")) {
    return isBold ? "serifBold" : "serif";
  }
  if (isBold && isItalic) return "sansBoldItalic";
  if (isBold) return "sansBold";
  if (isItalic) return "sansItalic";
  return "sans";
}
function chooseFontKeyForCodePoint(cp, preferredKey) {
  const bold = preferredKey === "sansBold" || preferredKey === "sansBoldItalic" || preferredKey === "serifBold" || preferredKey === "monoBold" || preferredKey === "arabicBold" || preferredKey === "hebrewBold" || preferredKey === "devanagariBold";
  const candidates = [];
  if (isArabicCodePoint(cp)) {
    candidates.push(bold ? "arabicBold" : "arabic", "arabic");
  } else if (isHebrewCodePoint(cp)) {
    candidates.push(bold ? "hebrewBold" : "hebrew", "hebrew");
  } else if (isDevanagariCodePoint(cp)) {
    candidates.push(bold ? "devanagariBold" : "devanagari", "devanagari");
  } else {
    candidates.push(preferredKey);
  }
  const fallbacks = [
    bold ? "sansBold" : "sans",
    "sans",
    bold ? "serifBold" : "serif",
    "serif",
    bold ? "monoBold" : "mono",
    "mono",
    "arabic",
    "hebrew",
    "devanagari"
  ];
  for (const key of [...candidates, ...fallbacks]) {
    if (candidates.indexOf(key) !== -1 || fallbacks.indexOf(key) !== -1) {
      const entry = getRawFont(key);
      if (entry.fkFont.hasGlyphForCodePoint(cp)) {
        return key;
      }
    }
  }
  return null;
}
function findUnsupportedGlyphs(text, preferredKey = "sans", ctx) {
  const missing = /* @__PURE__ */ new Map();
  for (const ch of text) {
    if (ch === "\n" || ch === "	" || ch === " ") continue;
    const cp = ch.codePointAt(0);
    if (cp === void 0 || isIgnorableFormatControl(cp)) continue;
    if (!chooseFontKeyForCodePoint(cp, preferredKey)) {
      const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
      const existing = missing.get(hex);
      if (existing) {
        existing.count += 1;
      } else {
        missing.set(hex, {
          char: ch,
          codePoint: hex,
          count: 1,
          pageNumber: ctx?.pageNumber,
          elementId: ctx?.elementId
        });
      }
    }
  }
  return Array.from(missing.values());
}
function hasRtlCharacters(text) {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === void 0) continue;
    if (isArabicCodePoint(cp) || isHebrewCodePoint(cp)) return true;
  }
  return false;
}
function detectParagraphDirection(text) {
  const clean = text.replace(/\r/g, "");
  if (!clean.trim()) return "ltr";
  const info = bidi.getEmbeddingLevels(clean, "auto");
  return info.paragraphs.length > 0 && info.paragraphs[0].level % 2 === 1 ? "rtl" : "ltr";
}
function measureRunAt1pt(text, fontKey) {
  if (!text) return 0;
  const fk = getRawFont(fontKey).fkFont;
  const layout = fk.layout(text);
  const scale = 1 / fk.unitsPerEm;
  let total = 0;
  for (const pos of layout.positions) {
    total += pos.xAdvance * scale;
  }
  return total;
}
function normalizeLineBreaks(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\t/g, "  ");
}
function createUnicodeFontBundle(doc) {
  doc.registerFontkit(fontkit);
  const embedded = /* @__PURE__ */ new Map();
  const unsupportedMap = /* @__PURE__ */ new Map();
  const recordUnsupported = (glyphs) => {
    for (const g of glyphs) {
      const key = `${g.codePoint}|${g.pageNumber ?? ""}|${g.elementId ?? ""}`;
      const prev = unsupportedMap.get(key);
      if (prev) {
        prev.count += g.count;
      } else {
        unsupportedMap.set(key, { ...g });
      }
    }
  };
  const getFont = async (key) => {
    const existing = embedded.get(key);
    if (existing) return existing;
    const raw = getRawFont(key);
    const font = await doc.embedFont(raw.bytes, { subset: true });
    embedded.set(key, font);
    return font;
  };
  const splitIntoFontRuns = (text, preferredKey, direction, allowWhitespaceOverride) => {
    const runs = [];
    let currentFont = null;
    let currentBuf = "";
    const flush = () => {
      if (!currentBuf || !currentFont) return;
      runs.push({
        text: currentBuf,
        fontKey: currentFont,
        direction,
        widthAt1pt: measureRunAt1pt(currentBuf, currentFont),
        isSpace: /^\s+$/.test(currentBuf)
      });
      currentBuf = "";
    };
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === void 0 || isIgnorableFormatControl(cp)) continue;
      let chosen;
      if (ch === " ") {
        if (allowWhitespaceOverride && currentFont) {
          chosen = currentFont;
        } else {
          chosen = chooseFontKeyForCodePoint(cp, preferredKey) ?? "sans";
        }
      } else {
        chosen = chooseFontKeyForCodePoint(cp, preferredKey);
      }
      if (!chosen) {
        const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
        recordUnsupported([{ char: ch, codePoint: hex, count: 1 }]);
        continue;
      }
      if (currentFont === null) {
        currentFont = chosen;
        currentBuf = ch;
      } else if (currentFont === chosen) {
        currentBuf += ch;
      } else {
        flush();
        currentFont = chosen;
        currentBuf = ch;
      }
    }
    flush();
    return runs;
  };
  const shapeAndReorderLine = (line, baseDir, preferredKey) => {
    if (!line) return [];
    const embedding = bidi.getEmbeddingLevels(line, baseDir);
    const levels = embedding.levels;
    const chars = Array.from(line);
    const charMeta = [];
    let utf16Offset = 0;
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      const cp = ch.codePointAt(0) ?? 32;
      const lvl = levels[utf16Offset] ?? 0;
      const mirrored = lvl % 2 === 1 ? bidi.getMirroredCharacter(ch) ?? ch : ch;
      charMeta.push({ ch: mirrored, level: lvl, cp, origIdx: i });
      utf16Offset += ch.length;
    }
    const reorderSegments = bidi.getReorderSegments(line, embedding);
    const charOrder = charMeta.map((_, i) => i);
    const offsetToCharIdx = /* @__PURE__ */ new Map();
    let off = 0;
    for (let i = 0; i < chars.length; i += 1) {
      offsetToCharIdx.set(off, i);
      off += chars[i].length;
    }
    for (const [startU16, endU16] of reorderSegments) {
      const s = offsetToCharIdx.get(startU16);
      const e = offsetToCharIdx.get(endU16);
      if (s !== void 0 && e !== void 0 && s < e) {
        let left = s;
        let right = e;
        while (left < right) {
          const tmp = charOrder[left];
          charOrder[left] = charOrder[right];
          charOrder[right] = tmp;
          left += 1;
          right -= 1;
        }
      }
    }
    const segments = [];
    for (const idx of charOrder) {
      const m = charMeta[idx];
      const dir = m.level % 2 === 1 ? "rtl" : "ltr";
      const prev = segments[segments.length - 1];
      if (prev && prev.level === m.level) {
        prev.items.push({ ch: m.ch, origIdx: m.origIdx, cp: m.cp });
      } else {
        segments.push({
          level: m.level,
          direction: dir,
          items: [{ ch: m.ch, origIdx: m.origIdx, cp: m.cp }]
        });
      }
    }
    const visualRuns = [];
    for (const seg of segments) {
      if (seg.direction === "rtl") {
        const hasStrongRtl = seg.items.some(
          (it) => isArabicCodePoint(it.cp) || isHebrewCodePoint(it.cp)
        );
        if (hasStrongRtl) {
          const isRtlCharFont = (fk) => fk === "arabic" || fk === "arabicBold" || fk === "hebrew" || fk === "hebrewBold";
          const resolved = [];
          for (const it of seg.items) {
            if (isIgnorableFormatControl(it.cp)) continue;
            const useFont = it.ch === " " ? chooseFontKeyForCodePoint(it.cp, "sans") ?? "sans" : chooseFontKeyForCodePoint(it.cp, preferredKey);
            if (!useFont) {
              const hex = `U+${it.cp.toString(16).toUpperCase().padStart(4, "0")}`;
              recordUnsupported([{ char: it.ch, codePoint: hex, count: 1 }]);
              continue;
            }
            resolved.push({
              ch: it.ch,
              origIdx: it.origIdx,
              cp: it.cp,
              fontKey: useFont,
              isRtlFont: isRtlCharFont(useFont)
            });
          }
          for (let i = 1; i < resolved.length - 1; i += 1) {
            if (resolved[i].ch === " " && resolved[i - 1].isRtlFont && resolved[i + 1].isRtlFont && resolved[i - 1].fontKey === resolved[i + 1].fontKey) {
              resolved[i].fontKey = resolved[i - 1].fontKey;
              resolved[i].isRtlFont = true;
            }
          }
          let idx = 0;
          while (idx < resolved.length) {
            const start = resolved[idx];
            let end = idx + 1;
            while (end < resolved.length && resolved[end].fontKey === start.fontKey) {
              end += 1;
            }
            const slice = resolved.slice(idx, end);
            const runText = start.isRtlFont ? slice.sort((a, b) => a.origIdx - b.origIdx).map((x) => x.ch).join("") : slice.map((x) => x.ch).join("");
            visualRuns.push({
              text: runText,
              fontKey: start.fontKey,
              direction: start.isRtlFont ? "rtl" : "ltr",
              widthAt1pt: measureRunAt1pt(runText, start.fontKey),
              isSpace: /^\s+$/.test(runText)
            });
            idx = end;
          }
        } else {
          const text = seg.items.map((it) => it.ch).join("");
          visualRuns.push(...splitIntoFontRuns(text, preferredKey, "ltr", false));
        }
      } else {
        const text = seg.items.map((it) => it.ch).join("");
        visualRuns.push(...splitIntoFontRuns(text, preferredKey, "ltr", false));
      }
    }
    return visualRuns;
  };
  const measureText = (text, preferredKey, fontSize) => {
    if (!text) return 0;
    const clean = normalizeLineBreaks(text);
    const dir = detectParagraphDirection(clean);
    const runs = shapeAndReorderLine(clean, dir, preferredKey);
    return runs.reduce((sum, r) => sum + r.widthAt1pt * fontSize, 0);
  };
  return {
    doc,
    embedded,
    get unsupportedGlyphs() {
      return Array.from(unsupportedMap.values());
    },
    getFont,
    recordUnsupported,
    measureText,
    shapeAndReorderLine
  };
}
function wrapUnicodeTextLines(text, bundle, preferredKey, fontSize, maxWidth) {
  const safeW = Math.max(12, maxWidth);
  const out = [];
  const paragraphs = normalizeLineBreaks(text).split("\n");
  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push({ text: "", direction: "ltr" });
      continue;
    }
    const baseDir = detectParagraphDirection(para);
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    const pushWrappedWord = (word) => {
      if (bundle.measureText(word, preferredKey, fontSize) <= safeW) {
        line = word;
        return;
      }
      let chunk = "";
      for (const ch of word) {
        const candidate = chunk + ch;
        if (chunk && bundle.measureText(candidate, preferredKey, fontSize) > safeW) {
          out.push({ text: chunk, direction: baseDir });
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      line = chunk;
    };
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (bundle.measureText(candidate, preferredKey, fontSize) <= safeW) {
        line = candidate;
      } else {
        if (line) out.push({ text: line, direction: baseDir });
        pushWrappedWord(word);
      }
    }
    if (line) out.push({ text: line, direction: baseDir });
  }
  return out;
}
async function drawUnicodeTextLine(page, text, bundle, opts) {
  const clean = normalizeLineBreaks(text);
  const missing = findUnsupportedGlyphs(clean, opts.fontKey, opts.ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return { widthPt: 0, direction: opts.baseDirection ?? "ltr" };
  }
  const direction = opts.baseDirection ?? detectParagraphDirection(clean);
  const runs = bundle.shapeAndReorderLine(clean, direction, opts.fontKey);
  const totalWidth = runs.reduce((sum, r) => sum + r.widthAt1pt * opts.fontSize, 0);
  let cursorX = opts.x;
  if (opts.maxWidth !== void 0) {
    if (opts.align === "center") {
      cursorX = opts.x + (opts.maxWidth - totalWidth) / 2;
    } else if (opts.align === "right") {
      cursorX = opts.x + opts.maxWidth - totalWidth;
    }
  }
  for (const run of runs) {
    const runW = run.widthAt1pt * opts.fontSize;
    if (run.text.length > 0) {
      const pdfFont = await bundle.getFont(run.fontKey);
      page.drawText(run.text, {
        x: cursorX,
        y: opts.y,
        size: opts.fontSize,
        font: pdfFont,
        color: opts.color,
        opacity: opts.opacity ?? 1
      });
    }
    cursorX += runW;
  }
  return { widthPt: totalWidth, direction };
}
async function drawUnicodeWrappedText(page, text, bundle, opts) {
  const clean = normalizeLineBreaks(text);
  const missing = findUnsupportedGlyphs(clean, opts.fontKey, opts.ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return { lineCount: 0, overflowed: false, hasRtl: hasRtlCharacters(clean) };
  }
  const innerW = Math.max(8, opts.width - opts.padding * 2);
  const lines = wrapUnicodeTextLines(clean, bundle, opts.fontKey, opts.fontSize, innerW);
  const lineBoxH = opts.fontSize * opts.lineHeight;
  let cursorY = opts.yTop - opts.padding - opts.fontSize;
  const bottomLimit = opts.yTop - opts.height + opts.padding - opts.fontSize * 0.25;
  let overflowed = false;
  let hasRtl = false;
  for (let i = 0; i < lines.length; i += 1) {
    const lineObj = lines[i];
    if (lineObj.direction === "rtl") hasRtl = true;
    if (cursorY < bottomLimit) {
      overflowed = true;
      break;
    }
    if (lineObj.text) {
      let resolvedAlign = "left";
      if (opts.align === "center") resolvedAlign = "center";
      else if (opts.align === "right") resolvedAlign = "right";
      else if (opts.align === "auto" || !opts.align) {
        resolvedAlign = lineObj.direction === "rtl" ? "right" : "left";
      } else if (opts.align === "justify") {
        resolvedAlign = lineObj.direction === "rtl" ? "right" : "left";
      } else if (opts.align === "left") {
        resolvedAlign = "left";
      }
      await drawUnicodeTextLine(page, lineObj.text, bundle, {
        x: opts.x + opts.padding,
        y: cursorY,
        maxWidth: innerW,
        fontKey: opts.fontKey,
        fontSize: opts.fontSize,
        color: opts.color,
        opacity: opts.opacity,
        align: resolvedAlign,
        baseDirection: lineObj.direction,
        ctx: opts.ctx
      });
    }
    cursorY -= lineBoxH;
  }
  return { lineCount: lines.length, overflowed, hasRtl };
}

// server/pdfEngine.ts
function parseHexColor(value, fallbackHex = "#1F1D1A") {
  if (typeof value !== "string") return { color: hexToRgb(fallbackHex), opacity: 1 };
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === "transparent" || trimmed === "none") return null;
  if (trimmed === "white") return { color: rgb(1, 1, 1), opacity: 1 };
  if (trimmed === "black") return { color: rgb(0, 0, 0), opacity: 1 };
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (!match) return { color: hexToRgb(fallbackHex), opacity: 1 };
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex.split("").map((ch) => ch + ch).join("");
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { color: rgb(r, g, b), opacity: a };
}
function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255
  );
}
function checkTextGlyphs(bundle, text, fontKey, ctx) {
  const missing = findUnsupportedGlyphs(text, fontKey, ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return false;
  }
  return true;
}
async function drawRotatedUnicodeSpineLine(page, text, bundle, opts) {
  const clean = normalizeLineBreaks(text).replace(/\n+/g, " ").trim();
  if (!clean) return { hasRtl: false };
  if (!checkTextGlyphs(bundle, clean, opts.fontKey, opts.ctx)) {
    return { hasRtl: hasRtlCharacters(clean) };
  }
  const baseDir = detectParagraphDirection(clean);
  const runs = bundle.shapeAndReorderLine(clean, baseDir, opts.fontKey);
  const totalWidth = runs.reduce((sum, r) => sum + r.widthAt1pt * opts.fontSize, 0);
  let cursorY = opts.yTop - Math.max(12, (opts.height - totalWidth) / 2);
  for (const run of runs) {
    const runW = run.widthAt1pt * opts.fontSize;
    if (run.text.length > 0) {
      const pdfFont = await bundle.getFont(run.fontKey);
      page.drawText(run.text, {
        x: opts.centerX - opts.fontSize * 0.35,
        y: cursorY,
        size: opts.fontSize,
        font: pdfFont,
        color: opts.color,
        opacity: opts.opacity ?? 1,
        rotate: degrees(-90)
      });
    }
    cursorY -= runW;
  }
  return { hasRtl: baseDir === "rtl" || hasRtlCharacters(clean) };
}
async function embedImageCached(doc, asset, cache, warnings, ctx) {
  if (!asset || !asset.bytes || asset.bytes.length === 0) return null;
  if (cache.has(asset.id)) return cache.get(asset.id);
  const mime = (asset.mimeType || "").toLowerCase();
  let embedded = null;
  try {
    if (mime === "image/png") {
      embedded = await doc.embedPng(asset.bytes);
    } else if (mime === "image/jpeg" || mime === "image/jpg") {
      embedded = await doc.embedJpg(asset.bytes);
    } else {
      warnings.push({
        code: "unsupported_image_format",
        severity: "warning",
        pageNumber: ctx.pageNumber,
        elementId: ctx.elementId,
        message: `Image "${asset.title || asset.id}" (${mime || "unknown"}) could not be embedded directly. Convert WebP assets to PNG/JPEG before final KDP submission.`
      });
      return null;
    }
  } catch {
    warnings.push({
      code: "image_embed_failed",
      severity: "warning",
      pageNumber: ctx.pageNumber,
      elementId: ctx.elementId,
      message: `Image "${asset.title || asset.id}" bytes could not be decoded for PDF embedding.`
    });
    return null;
  }
  const wIn = Math.max(0.1, ctx.widthPt / PT_PER_INCH);
  const hIn = Math.max(0.1, ctx.heightPt / PT_PER_INCH);
  const effDpi = Math.round(Math.min(embedded.width / wIn, embedded.height / hIn));
  if (effDpi < KDP_CONSTANTS.minDpi) {
    warnings.push({
      code: "low_image_dpi",
      severity: effDpi < 150 ? "error" : "warning",
      pageNumber: ctx.pageNumber,
      elementId: ctx.elementId,
      message: `Image "${asset.title || asset.id}" renders at ~${effDpi} DPI (KDP recommends ${KDP_CONSTANTS.minDpi} DPI).`
    });
  }
  cache.set(asset.id, embedded);
  return embedded;
}
function drawFittedImage(page, image, boxX, boxYBottom, boxW, boxH, fit, opacity = 1) {
  if (fit === "fill") {
    page.drawImage(image, { x: boxX, y: boxYBottom, width: boxW, height: boxH, opacity });
    return;
  }
  const imgRatio = image.width / Math.max(1, image.height);
  const boxRatio = boxW / Math.max(1, boxH);
  let drawW = boxW;
  let drawH = boxH;
  if (fit === "contain") {
    if (imgRatio > boxRatio) {
      drawW = boxW;
      drawH = boxW / imgRatio;
    } else {
      drawH = boxH;
      drawW = boxH * imgRatio;
    }
  } else {
    if (imgRatio > boxRatio) {
      drawW = boxW;
      drawH = boxW / imgRatio;
    } else {
      drawH = boxH;
      drawW = boxH * imgRatio;
    }
  }
  page.drawImage(image, {
    x: boxX + (boxW - drawW) / 2,
    y: boxYBottom + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
    opacity
  });
}
function sha256Hex(bytes) {
  return crypto2.createHash("sha256").update(bytes).digest("hex");
}
function extractBookSpec(book) {
  return {
    book_format: book.book_format,
    interior_type: book.interior_type,
    paper_type: book.paper_type,
    ink_type: book.ink_type,
    trim_size: book.trim_size,
    target_page_count: book.target_page_count,
    bleed_config: book.bleed_config
  };
}
async function generateInteriorPdf(input) {
  const {
    book,
    pages,
    elementsByPage,
    imagesById,
    includeProofGuides = false,
    readingDirection = "ltr",
    creationDate
  } = input;
  const spec = extractBookSpec(book);
  const kdp = evaluateKdpSpecs(spec);
  const warnings = [];
  for (const err of kdp.errors) {
    warnings.push({ code: `kdp_${err.id}`, severity: "error", message: err.message });
  }
  if (pages.length === 0) {
    warnings.push({
      code: "no_pages",
      severity: "warning",
      message: "No Page Designer pages were found; generated a single blank trim-sized proof page."
    });
  }
  if (pages.length > 0 && pages.length % 2 !== 0) {
    warnings.push({
      code: "odd_page_count",
      severity: "warning",
      message: `Interior has ${pages.length} pages (odd). KDP automatically appends a blank page during print manufacturing.`
    });
  }
  const doc = await PDFDocument.create();
  const pdfTimestamp = creationDate ?? /* @__PURE__ */ new Date("2026-01-01T00:00:00.000Z");
  doc.setTitle(normalizeLineBreaks(book.title || "MyBoo Book Interior"));
  doc.setAuthor(normalizeLineBreaks(book.author_name || ""));
  doc.setSubject(normalizeLineBreaks(book.subtitle || "Children\u2019s Book Interior PDF"));
  doc.setKeywords((book.keywords ?? []).map((kw) => normalizeLineBreaks(String(kw))));
  doc.setCreator("MyBoo Book Studio (Phase 8 PDF Engine)");
  doc.setProducer(`MyBoo Book Studio / pdf-lib + fontkit / ${KDP_RULESET_METADATA.version}`);
  doc.setCreationDate(pdfTimestamp);
  doc.setModificationDate(pdfTimestamp);
  const unicodeFonts = createUnicodeFontBundle(doc);
  let hasRtlText = false;
  const imageCache = /* @__PURE__ */ new Map();
  let embeddedImageCount = 0;
  let skippedImageCount = 0;
  const blankPageNumbers = [];
  const sortedPages = [...pages].sort((a, b) => a.page_number - b.page_number);
  const renderList = sortedPages.length > 0 ? sortedPages : [{ id: "__blank__", page_number: 1, title: "Blank Page", background_spec: { backgroundColor: "#ffffff" } }];
  const firstGeom = getMirroredPageGeometryPt(spec, 1, renderList[0].bleed_enabled, readingDirection);
  for (const pg of renderList) {
    const geom = getMirroredPageGeometryPt(spec, pg.page_number, pg.bleed_enabled, readingDirection);
    const pdfPage = doc.addPage([geom.pdfWidthPt, geom.pdfHeightPt]);
    pdfPage.setMediaBox(0, 0, geom.pdfWidthPt, geom.pdfHeightPt);
    pdfPage.setBleedBox(0, 0, geom.pdfWidthPt, geom.pdfHeightPt);
    pdfPage.setTrimBox(geom.bleedPt, geom.bleedPt, geom.trimWidthPt, geom.trimHeightPt);
    const bgParsed = parseHexColor(pg.background_spec?.backgroundColor ?? "#ffffff", "#ffffff");
    if (bgParsed) {
      pdfPage.drawRectangle({
        x: 0,
        y: 0,
        width: geom.pdfWidthPt,
        height: geom.pdfHeightPt,
        color: bgParsed.color,
        opacity: bgParsed.opacity
      });
    }
    const els = [...elementsByPage[pg.id] ?? []].filter((el) => el.visible !== false).sort((a, b) => a.z_index - b.z_index);
    const hasForegroundContent = els.some((el) => el.element_type !== "background");
    if (!hasForegroundContent) {
      blankPageNumbers.push(pg.page_number);
    }
    const layoutReport = validatePageLayout({
      spec,
      pageNumber: pg.page_number,
      bleedOverride: pg.bleed_enabled,
      elements: els
    });
    for (const issue of layoutReport.issues) {
      if (issue.severity === "error" || issue.severity === "warning") {
        warnings.push({
          code: `layout_${issue.category}`,
          severity: issue.severity,
          pageNumber: pg.page_number,
          elementId: issue.elementId,
          message: `p.${pg.page_number}: ${issue.message}`
        });
      }
    }
    const toPdfX = (xPt) => geom.bleedPt + xPt;
    const toPdfTopY = (yPt) => geom.pdfHeightPt - (geom.bleedPt + yPt);
    for (const el of els) {
      const s = el.style ?? {};
      const c = el.content ?? {};
      const x = toPdfX(el.x);
      const yTop = toPdfTopY(el.y);
      const yBottom = yTop - el.height;
      const opacity = typeof s.opacity === "number" ? Math.max(0, Math.min(1, s.opacity)) : 1;
      const bg = parseHexColor(s.backgroundColor, "#ffffff");
      const borderColor = parseHexColor(s.borderColor, "#CFC8B8");
      const borderW = Number(s.borderWidth ?? 0);
      if (bg && el.element_type !== "shape") {
        pdfPage.drawRectangle({
          x,
          y: yBottom,
          width: el.width,
          height: el.height,
          color: bg.color,
          opacity: bg.opacity * opacity
        });
      }
      if (borderColor && borderW > 0 && s.borderStyle !== "none" && el.element_type !== "shape") {
        pdfPage.drawRectangle({
          x,
          y: yBottom,
          width: el.width,
          height: el.height,
          borderColor: borderColor.color,
          borderWidth: borderW,
          borderOpacity: borderColor.opacity * opacity,
          borderDashArray: s.borderStyle === "dashed" ? [5, 4] : void 0
        });
      }
      if (el.element_type === "background") {
        continue;
      }
      if (el.element_type === "image") {
        const asset = el.illustration_id ? imagesById?.get(el.illustration_id) : void 0;
        if (asset) {
          const img = await embedImageCached(doc, asset, imageCache, warnings, {
            pageNumber: pg.page_number,
            elementId: el.id,
            widthPt: el.width,
            heightPt: el.height
          });
          if (img) {
            if ((s.objectFit ?? "contain") === "cover") {
              const imgRatio = img.width / Math.max(1, img.height);
              const boxRatio = el.width / Math.max(1, el.height);
              if (Math.abs(imgRatio - boxRatio) / Math.max(imgRatio, boxRatio) > 0.25) {
                warnings.push({
                  code: "image_cover_fit_letterboxed",
                  severity: "info",
                  pageNumber: pg.page_number,
                  elementId: el.id,
                  message: `p.${pg.page_number}: "${el.name || "Image"}" uses cover fit; PDF safely preserves full aspect ratio inside the frame without cropping or stretching.`
                });
              }
            }
            drawFittedImage(pdfPage, img, x, yBottom, el.width, el.height, s.objectFit ?? "contain", opacity);
            embeddedImageCount += 1;
          } else {
            skippedImageCount += 1;
          }
        } else if (el.illustration_id) {
          skippedImageCount += 1;
          warnings.push({
            code: "missing_image_bytes",
            severity: "warning",
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Linked illustration "${el.name || el.illustration_id}" image file could not be loaded.`
          });
        }
        continue;
      }
      if (el.element_type === "shape") {
        const kind = s.shapeKind ?? "rectangle";
        const lineCol = parseHexColor(s.borderColor ?? s.lineColor ?? "#1F1D1A", "#1F1D1A");
        if (kind === "line" && lineCol) {
          pdfPage.drawLine({
            start: { x, y: yBottom + el.height / 2 },
            end: { x: x + el.width, y: yBottom + el.height / 2 },
            thickness: Math.max(0.75, borderW || 1.5),
            color: lineCol.color,
            opacity: opacity * lineCol.opacity
          });
        } else if (kind === "ellipse") {
          pdfPage.drawEllipse({
            x: x + el.width / 2,
            y: yBottom + el.height / 2,
            xScale: el.width / 2,
            yScale: el.height / 2,
            color: bg?.color,
            opacity: bg ? bg.opacity * opacity : void 0,
            borderColor: borderColor?.color,
            borderWidth: borderW > 0 ? borderW : void 0
          });
        } else {
          pdfPage.drawRectangle({
            x,
            y: yBottom,
            width: el.width,
            height: el.height,
            color: bg?.color,
            opacity: bg ? bg.opacity * opacity : void 0,
            borderColor: borderColor?.color,
            borderWidth: borderW > 0 ? borderW : void 0
          });
        }
        continue;
      }
      if (el.element_type === "writing_lines") {
        const lines = Math.max(1, Math.min(16, Number(c.lines ?? 4)));
        const showMidline = c.showMidline !== false;
        const lc = parseHexColor(s.lineColor ?? "#7A746A", "#7A746A").color;
        const step = el.height / lines;
        for (let i = 0; i < lines; i += 1) {
          const topLine = yTop - i * step - step * 0.18;
          const botLine = yTop - i * step - step * 0.82;
          const midLine = (topLine + botLine) / 2;
          pdfPage.drawLine({ start: { x, y: topLine }, end: { x: x + el.width, y: topLine }, thickness: 0.8, color: lc });
          if (showMidline) {
            pdfPage.drawLine({
              start: { x, y: midLine },
              end: { x: x + el.width, y: midLine },
              thickness: 0.6,
              color: lc,
              dashArray: [4, 4]
            });
          }
          pdfPage.drawLine({ start: { x, y: botLine }, end: { x: x + el.width, y: botLine }, thickness: 0.8, color: lc });
        }
        continue;
      }
      if (el.element_type === "tracing_letters") {
        const rows = Math.max(1, Math.min(6, Number(c.rows ?? 2)));
        const text2 = normalizeLineBreaks(String(c.text ?? "A  a  A  a"));
        const lc = parseHexColor(s.lineColor ?? "#B5AFA2", "#B5AFA2").color;
        const tc = parseHexColor(s.color ?? "#8A8478", "#8A8478").color;
        const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle);
        const fSize = Math.max(10, Math.min(72, Number(s.fontSize ?? 34)));
        const rowH = el.height / rows;
        for (let i = 0; i < rows; i += 1) {
          const rTop = yTop - i * rowH;
          const rBot = rTop - rowH;
          pdfPage.drawLine({ start: { x, y: rTop - 4 }, end: { x: x + el.width, y: rTop - 4 }, thickness: 0.6, color: lc });
          pdfPage.drawLine({ start: { x, y: rBot + 4 }, end: { x: x + el.width, y: rBot + 4 }, thickness: 0.6, color: lc });
          const res = await drawUnicodeTextLine(pdfPage, text2, unicodeFonts, {
            x: x + 4,
            y: rBot + (rowH - fSize) / 2 + 4,
            maxWidth: Math.max(8, el.width - 8),
            fontKey,
            fontSize: fSize,
            color: tc,
            opacity: 0.48,
            align: "center",
            ctx: { pageNumber: pg.page_number, elementId: el.id }
          });
          if (res.direction === "rtl") hasRtlText = true;
        }
        continue;
      }
      if (el.element_type === "worksheet_grid") {
        const rows = Math.max(1, Math.min(8, Number(c.rows ?? 3)));
        const cols = Math.max(1, Math.min(8, Number(c.cols ?? 3)));
        const lc = parseHexColor(s.lineColor ?? "#8B8579", "#8B8579").color;
        let gridTop = yTop;
        let gridH = el.height;
        if (typeof c.label === "string" && c.label.trim()) {
          const res = await drawUnicodeTextLine(pdfPage, c.label, unicodeFonts, {
            x: x + 2,
            y: yTop - 10,
            maxWidth: Math.max(8, el.width - 4),
            fontKey: "sans",
            fontSize: 9,
            color: hexToRgb("#5C574E"),
            align: detectParagraphDirection(c.label) === "rtl" ? "right" : "left",
            ctx: { pageNumber: pg.page_number, elementId: el.id }
          });
          if (res.direction === "rtl") hasRtlText = true;
          gridTop -= 16;
          gridH = Math.max(20, el.height - 16);
        }
        const cellW = el.width / cols;
        const cellH = gridH / rows;
        for (let r = 0; r <= rows; r += 1) {
          const ly = gridTop - r * cellH;
          pdfPage.drawLine({ start: { x, y: ly }, end: { x: x + el.width, y: ly }, thickness: 0.75, color: lc });
        }
        for (let col = 0; col <= cols; col += 1) {
          const lx = x + col * cellW;
          pdfPage.drawLine({ start: { x: lx, y: gridTop }, end: { x: lx, y: gridTop - gridH }, thickness: 0.75, color: lc });
        }
        continue;
      }
      if (el.element_type === "answer_area") {
        const res = await drawUnicodeWrappedText(pdfPage, String(c.label ?? "Answer space"), unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey: "sans",
          fontSize: 10,
          lineHeight: 1.35,
          color: hexToRgb("#5C574E"),
          align: "auto",
          padding: Number(s.padding ?? 8),
          ctx: { pageNumber: pg.page_number, elementId: el.id }
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: "text_overflow",
            severity: "error",
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Answer area text exceeds its bounding box height.`
          });
        }
        continue;
      }
      if (el.element_type === "matching_activity") {
        const left = Array.isArray(c.left_items) ? c.left_items : ["A", "B", "C"];
        const right = Array.isArray(c.right_items) ? c.right_items : ["1", "2", "3"];
        const pad = Number(s.padding ?? 14);
        const fSize = Number(s.fontSize ?? 13);
        const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle);
        const textCol = parseHexColor(s.color ?? "#1F1D1A", "#1F1D1A").color;
        const count = Math.max(left.length, right.length, 1);
        const rowH = (el.height - pad * 2) / count;
        for (let i = 0; i < count; i += 1) {
          const cy = yTop - pad - i * rowH - rowH / 2;
          if (left[i]) {
            const res = await drawUnicodeTextLine(pdfPage, String(left[i]), unicodeFonts, {
              x: x + pad,
              y: cy - fSize / 3,
              maxWidth: Math.max(12, el.width * 0.36 - pad),
              fontKey,
              fontSize: fSize,
              color: textCol,
              align: "left",
              ctx: { pageNumber: pg.page_number, elementId: el.id }
            });
            if (res.direction === "rtl") hasRtlText = true;
            pdfPage.drawCircle({
              x: x + el.width * 0.4,
              y: cy,
              size: 3.5,
              color: hexToRgb("#1F1D1A")
            });
          }
          if (right[i]) {
            pdfPage.drawCircle({
              x: x + el.width * 0.6,
              y: cy,
              size: 3.5,
              color: hexToRgb("#B87D2F")
            });
            const res = await drawUnicodeTextLine(pdfPage, String(right[i]), unicodeFonts, {
              x: x + el.width * 0.64,
              y: cy - fSize / 3,
              maxWidth: Math.max(12, el.width * 0.36 - pad),
              fontKey,
              fontSize: fSize,
              color: textCol,
              align: "right",
              ctx: { pageNumber: pg.page_number, elementId: el.id }
            });
            if (res.direction === "rtl") hasRtlText = true;
          }
        }
        continue;
      }
      if (el.element_type === "qa_block") {
        const items = Array.isArray(c.qa_items) ? c.qa_items : [];
        const pad = Number(s.padding ?? 12);
        const fSize = Number(s.fontSize ?? 12.5);
        const qFontKey = pickBaseFontKey(s.fontFamily, "600", s.fontStyle);
        const aFontKey = pickBaseFontKey(s.fontFamily, "400", s.fontStyle);
        const textCol = parseHexColor(s.color ?? "#1F1D1A", "#1F1D1A").color;
        const rowH = (el.height - pad * 2) / Math.max(1, items.length);
        for (let idx = 0; idx < items.length; idx += 1) {
          const item = items[idx];
          const qTop = yTop - pad - idx * rowH;
          const qText = String(item.q ?? "");
          if (qText) {
            const res = await drawUnicodeWrappedText(pdfPage, qText, unicodeFonts, {
              x: x + pad,
              yTop: qTop,
              width: Math.max(16, el.width - pad * 2),
              height: Math.max(fSize * 2, rowH * 0.55),
              fontKey: qFontKey,
              fontSize: fSize,
              lineHeight: 1.25,
              color: textCol,
              align: "auto",
              padding: 0,
              ctx: { pageNumber: pg.page_number, elementId: el.id }
            });
            if (res.hasRtl) hasRtlText = true;
          }
          if (item.a) {
            const res = await drawUnicodeWrappedText(pdfPage, String(item.a), unicodeFonts, {
              x: x + pad,
              yTop: qTop - fSize * 1.4,
              width: Math.max(16, el.width - pad * 2),
              height: Math.max(fSize * 2, rowH * 0.55),
              fontKey: aFontKey,
              fontSize: fSize,
              lineHeight: 1.25,
              color: textCol,
              align: "auto",
              padding: 0,
              ctx: { pageNumber: pg.page_number, elementId: el.id }
            });
            if (res.hasRtl) hasRtlText = true;
          } else {
            pdfPage.drawLine({
              start: { x: x + pad, y: qTop - fSize * 2.6 },
              end: { x: x + el.width - pad, y: qTop - fSize * 2.6 },
              thickness: 0.7,
              color: hexToRgb("#B5AFA2")
            });
          }
        }
        continue;
      }
      if (el.element_type === "vocabulary_list") {
        const entries = Array.isArray(c.entries) ? c.entries : [];
        const text2 = entries.map((e) => `${e.word ?? ""}: ${e.definition ?? ""}`).join("\n");
        const res = await drawUnicodeWrappedText(pdfPage, text2, unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey: pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle),
          fontSize: Number(s.fontSize ?? 12),
          lineHeight: Number(s.lineHeight ?? 1.55),
          color: parseHexColor(s.color ?? "#1F1D1A", "#1F1D1A").color,
          align: s.textAlign ?? "auto",
          padding: Number(s.padding ?? 12),
          opacity,
          ctx: { pageNumber: pg.page_number, elementId: el.id }
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: "text_overflow",
            severity: "error",
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Vocabulary list exceeds its bounding box height.`
          });
        }
        continue;
      }
      const text = String(c.text ?? "");
      if (text) {
        const fontKey = pickBaseFontKey(
          s.fontFamily,
          s.fontWeight ?? (el.element_type === "heading" ? "600" : "400"),
          s.fontStyle
        );
        const textCol = parseHexColor(s.color ?? "#1F1D1A", "#1F1D1A").color;
        const alignPref = s.textAlign ?? (readingDirection === "rtl" || hasRtlCharacters(text) ? "auto" : "left");
        const res = await drawUnicodeWrappedText(pdfPage, text, unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey,
          fontSize: Number(s.fontSize ?? (el.element_type === "heading" ? 22 : 12)),
          lineHeight: Number(s.lineHeight ?? 1.35),
          color: textCol,
          align: alignPref,
          padding: Number(s.padding ?? 4),
          opacity,
          ctx: { pageNumber: pg.page_number, elementId: el.id }
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: "text_overflow",
            severity: "error",
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Text in "${el.name || el.element_type}" overflows its box height (${res.lineCount} wrapped lines). Enlarge the box or shorten text.`
          });
        }
      }
    }
    if (includeProofGuides) {
      pdfPage.drawRectangle({
        x: geom.bleedPt,
        y: geom.bleedPt,
        width: geom.trimWidthPt,
        height: geom.trimHeightPt,
        borderColor: rgb(0.8, 0.15, 0.15),
        borderWidth: 0.6,
        borderDashArray: [4, 3]
      });
      pdfPage.drawRectangle({
        x: geom.bleedPt + geom.safeRectPt.x,
        y: geom.pdfHeightPt - (geom.bleedPt + geom.safeRectPt.y + geom.safeRectPt.height),
        width: geom.safeRectPt.width,
        height: geom.safeRectPt.height,
        borderColor: rgb(0.1, 0.55, 0.25),
        borderWidth: 0.5,
        borderDashArray: [3, 3]
      });
    }
  }
  if (unicodeFonts.unsupportedGlyphs.length > 0) {
    throw new PdfUnsupportedTextError(unicodeFonts.unsupportedGlyphs);
  }
  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    fileSizeBytes: pdfBytes.length,
    sha256: sha256Hex(pdfBytes),
    pageCount: renderList.length,
    widthIn: ptToIn(firstGeom.pdfWidthPt),
    heightIn: ptToIn(firstGeom.pdfHeightPt),
    embeddedImageCount,
    skippedImageCount,
    embeddedFonts: Array.from(unicodeFonts.embedded.keys()),
    hasRtlText,
    rulesetVersion: KDP_RULESET_METADATA.version,
    warnings,
    expectedWidthPt: firstGeom.pdfWidthPt,
    expectedHeightPt: firstGeom.pdfHeightPt,
    expectedBleedPt: firstGeom.bleedPt,
    blankPageNumbers,
    readingDirection
  };
}
async function generateCoverPdf(input) {
  const readingDirection = input.readingDirection ?? "ltr";
  const spec = extractBookSpec(input.book);
  const geometry = computeCoverWrapGeometry(spec, input.pageCountOverride);
  const coverReport = validateCoverDesign({
    spec,
    elements: input.elements,
    includeBarcodeZone: input.includeBarcodeZone,
    pageCountOverride: input.pageCountOverride
  });
  const warnings = coverReport.issues.filter((i) => i.severity === "error" || i.severity === "warning").map((i) => ({
    code: `cover_${i.category}`,
    severity: i.severity,
    elementId: i.elementId,
    message: i.message
  }));
  if (readingDirection === "rtl") {
    warnings.push({
      code: "cover_rtl_reading_direction",
      severity: "info",
      message: "Book uses RTL reading direction. Full cover spread dimensions match KDP geometry; verify front/back panel placement against the official RTL cover template."
    });
  }
  const doc = await PDFDocument.create();
  const pdfTimestamp = input.creationDate ?? /* @__PURE__ */ new Date("2026-01-01T00:00:00.000Z");
  doc.setTitle(normalizeLineBreaks(`${input.book.title || "Book"} \u2014 Wraparound Cover`));
  doc.setAuthor(normalizeLineBreaks(input.book.author_name || ""));
  doc.setCreator("MyBoo Book Studio (Phase 8 Cover PDF Engine)");
  doc.setProducer(`MyBoo Book Studio / pdf-lib + fontkit / ${KDP_RULESET_METADATA.version}`);
  doc.setCreationDate(pdfTimestamp);
  doc.setModificationDate(pdfTimestamp);
  const unicodeFonts = createUnicodeFontBundle(doc);
  let hasRtlText = false;
  const imageCache = /* @__PURE__ */ new Map();
  let embeddedImageCount = 0;
  let skippedImageCount = 0;
  const page = doc.addPage([geometry.fullWidthPt, geometry.fullHeightPt]);
  page.setMediaBox(0, 0, geometry.fullWidthPt, geometry.fullHeightPt);
  page.setBleedBox(0, 0, geometry.fullWidthPt, geometry.fullHeightPt);
  page.setTrimBox(
    geometry.edgeAllowancePt,
    geometry.edgeAllowancePt,
    geometry.fullWidthPt - geometry.edgeAllowancePt * 2,
    geometry.trimHeightPt
  );
  const backBg = parseHexColor(input.backgroundSpec.back, "#FAF7F1");
  const spineBg = parseHexColor(input.backgroundSpec.spine, "#1F1D1A");
  const frontBg = parseHexColor(input.backgroundSpec.front, "#FAF7F1");
  const spineStart = geometry.spineRectPt.x;
  const spineEnd = geometry.spineRectPt.x + geometry.spineRectPt.width;
  page.drawRectangle({ x: 0, y: 0, width: spineStart, height: geometry.fullHeightPt, color: backBg.color });
  page.drawRectangle({ x: spineStart, y: 0, width: geometry.spineWidthPt, height: geometry.fullHeightPt, color: spineBg.color });
  page.drawRectangle({ x: spineEnd, y: 0, width: geometry.fullWidthPt - spineEnd, height: geometry.fullHeightPt, color: frontBg.color });
  const sortedEls = [...input.elements].filter((el) => el.visible !== false).sort((a, b) => a.z_index - b.z_index);
  for (const el of sortedEls) {
    const s = el.style ?? {};
    const c = el.content ?? {};
    const x = el.x;
    const yTop = geometry.fullHeightPt - el.y;
    const yBottom = yTop - el.height;
    const opacity = typeof s.opacity === "number" ? Math.max(0, Math.min(1, s.opacity)) : 1;
    if (el.element_type === "image") {
      const asset = el.illustration_id ? input.imagesById?.get(el.illustration_id) : void 0;
      if (asset) {
        const img = await embedImageCached(doc, asset, imageCache, warnings, {
          elementId: el.id,
          widthPt: el.width,
          heightPt: el.height
        });
        if (img) {
          drawFittedImage(page, img, x, yBottom, el.width, el.height, s.objectFit ?? "contain", opacity);
          embeddedImageCount += 1;
        } else {
          skippedImageCount += 1;
        }
      } else if (el.illustration_id) {
        skippedImageCount += 1;
      }
      continue;
    }
    if (el.element_type === "shape") {
      const bg = parseHexColor(s.backgroundColor, "#ffffff");
      const bc = parseHexColor(s.borderColor, "#1F1D1A");
      page.drawRectangle({
        x,
        y: yBottom,
        width: el.width,
        height: el.height,
        color: bg?.color,
        opacity: bg ? bg.opacity * opacity : void 0,
        borderColor: bc?.color,
        borderWidth: Number(s.borderWidth ?? 0) || void 0
      });
      continue;
    }
    if (el.zone === "spine") {
      if (!geometry.spineTextAllowed) continue;
      const txt2 = normalizeLineBreaks(String(c.text ?? "")).trim();
      if (!txt2) continue;
      const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight ?? "600", s.fontStyle);
      const fSize = Math.max(5.5, Number(s.fontSize ?? 9));
      const color = parseHexColor(s.color ?? "#FAF7F1", "#FAF7F1").color;
      const centerX = geometry.spineRectPt.x + geometry.spineRectPt.width / 2;
      const res = await drawRotatedUnicodeSpineLine(page, txt2, unicodeFonts, {
        centerX,
        yTop,
        height: el.height,
        fontKey,
        fontSize: fSize,
        color,
        opacity,
        ctx: { elementId: el.id }
      });
      if (res.hasRtl) hasRtlText = true;
      continue;
    }
    const txt = String(c.text ?? "");
    if (txt) {
      const fontKey = pickBaseFontKey(
        s.fontFamily,
        s.fontWeight ?? (el.element_type === "heading" ? "700" : "400"),
        s.fontStyle
      );
      const alignPref = s.textAlign ?? (readingDirection === "rtl" || hasRtlCharacters(txt) ? "auto" : "left");
      const res = await drawUnicodeWrappedText(page, txt, unicodeFonts, {
        x,
        yTop,
        width: el.width,
        height: el.height,
        fontKey,
        fontSize: Number(s.fontSize ?? (el.element_type === "heading" ? 30 : 13)),
        lineHeight: Number(s.lineHeight ?? 1.3),
        color: parseHexColor(s.color ?? "#1F1D1A", "#1F1D1A").color,
        align: alignPref,
        padding: Number(s.padding ?? 4),
        opacity,
        ctx: { elementId: el.id }
      });
      if (res.hasRtl) hasRtlText = true;
      if (res.overflowed) {
        warnings.push({
          code: "text_overflow",
          severity: "error",
          elementId: el.id,
          message: `Cover element "${el.name || el.zone}" text overflows its bounding box.`
        });
      }
    }
  }
  if (input.includeBarcodeZone && input.includeProofGuides) {
    const bc = geometry.barcodeSafeRectPt;
    page.drawRectangle({
      x: bc.x,
      y: geometry.fullHeightPt - (bc.y + bc.height),
      width: bc.width,
      height: bc.height,
      color: rgb(1, 1, 1),
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 0.7,
      borderDashArray: [4, 3]
    });
    const monoFont = await unicodeFonts.getFont("mono");
    page.drawText('KDP BARCODE ZONE (2.0" x 1.2")', {
      x: bc.x + 10,
      y: geometry.fullHeightPt - bc.y - bc.height / 2,
      size: 7.5,
      font: monoFont,
      color: rgb(0.3, 0.3, 0.3)
    });
  }
  if (input.includeProofGuides) {
    page.drawRectangle({
      x: geometry.edgeAllowancePt,
      y: geometry.edgeAllowancePt,
      width: geometry.fullWidthPt - geometry.edgeAllowancePt * 2,
      height: geometry.trimHeightPt,
      borderColor: rgb(0.85, 0.15, 0.15),
      borderWidth: 0.6,
      borderDashArray: [4, 3]
    });
    for (const foldX of [spineStart, spineEnd]) {
      page.drawLine({
        start: { x: foldX, y: 0 },
        end: { x: foldX, y: geometry.fullHeightPt },
        thickness: 0.6,
        color: rgb(0.1, 0.45, 0.85),
        dashArray: [5, 3]
      });
    }
  }
  if (unicodeFonts.unsupportedGlyphs.length > 0) {
    throw new PdfUnsupportedTextError(unicodeFonts.unsupportedGlyphs);
  }
  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    fileSizeBytes: pdfBytes.length,
    sha256: sha256Hex(pdfBytes),
    pageCount: 1,
    widthIn: geometry.fullWidthIn,
    heightIn: geometry.fullHeightIn,
    embeddedImageCount,
    skippedImageCount,
    embeddedFonts: Array.from(unicodeFonts.embedded.keys()),
    hasRtlText,
    rulesetVersion: KDP_RULESET_METADATA.version,
    warnings,
    expectedWidthPt: geometry.fullWidthPt,
    expectedHeightPt: geometry.fullHeightPt,
    expectedBleedPt: geometry.edgeAllowancePt,
    blankPageNumbers: [],
    readingDirection,
    geometry
  };
}

// server/pdfPreflight.ts
import { PDFDocument as PDFDocument2, PDFDict, PDFName } from "pdf-lib";
var BOX_TOLERANCE_PT = 1.5;
function toBoxMeasurement(box) {
  return {
    xPt: Math.round(box.x * 100) / 100,
    yPt: Math.round(box.y * 100) / 100,
    widthPt: Math.round(box.width * 100) / 100,
    heightPt: Math.round(box.height * 100) / 100,
    widthIn: ptToIn(box.width),
    heightIn: ptToIn(box.height)
  };
}
function collectEmbeddedFontNames(doc) {
  const names = /* @__PURE__ */ new Set();
  for (const page of doc.getPages()) {
    try {
      const resources = page.node.Resources();
      if (!(resources instanceof PDFDict)) continue;
      const fontDict = resources.lookup(PDFName.of("Font"));
      if (!(fontDict instanceof PDFDict)) continue;
      for (const [, ref] of fontDict.entries()) {
        const fontObj = doc.context.lookup(ref);
        if (fontObj instanceof PDFDict) {
          const baseFont = fontObj.lookup(PDFName.of("BaseFont"));
          if (baseFont) {
            names.add(String(baseFont).replace(/^\//, ""));
          }
        }
      }
    } catch {
    }
  }
  return Array.from(names);
}
async function preflightGeneratedPdf(input) {
  const findings = [];
  let seq = 1;
  const push = (severity, category, code, message, extra) => {
    findings.push({
      id: `pf-${seq++}-${code}`,
      code,
      severity,
      category,
      message,
      pageNumber: extra?.pageNumber,
      elementId: extra?.elementId
    });
  };
  let pdfOpensCleanly = false;
  let actualPageCount = 0;
  let pageSizeConsistent = true;
  let mediaBox = null;
  let trimBox = null;
  let bleedBox = null;
  let embeddedFontNames = [];
  try {
    if (!input.pdfBytes || input.pdfBytes.byteLength < 64) {
      throw new Error("Generated PDF buffer is empty or truncated.");
    }
    const header = Buffer.from(input.pdfBytes.slice(0, 8)).toString("ascii");
    if (!header.startsWith("%PDF-")) {
      throw new Error("Generated file does not begin with a valid %PDF- header.");
    }
    const parsedDoc = await PDFDocument2.load(input.pdfBytes, { ignoreEncryption: false });
    pdfOpensCleanly = true;
    const pages = parsedDoc.getPages();
    actualPageCount = pages.length;
    if (actualPageCount !== input.expectedPageCount) {
      push(
        "error",
        "page_count",
        "page_count_mismatch",
        `Actual PDF page count (${actualPageCount}) does not match expected (${input.expectedPageCount}).`
      );
    } else {
      push(
        "info",
        "page_count",
        "page_count_ok",
        `PDF page count verified: ${actualPageCount} page${actualPageCount === 1 ? "" : "s"}.`
      );
    }
    const firstPage = pages[0];
    if (firstPage) {
      const m0 = firstPage.getMediaBox();
      const t0 = firstPage.getTrimBox();
      const b0 = firstPage.getBleedBox();
      mediaBox = toBoxMeasurement(m0);
      trimBox = toBoxMeasurement(t0);
      bleedBox = toBoxMeasurement(b0);
      if (Math.abs(m0.width - input.expectedWidthPt) > BOX_TOLERANCE_PT || Math.abs(m0.height - input.expectedHeightPt) > BOX_TOLERANCE_PT) {
        push(
          "error",
          "dimensions",
          "media_box_mismatch",
          `PDF MediaBox (${mediaBox.widthIn}" \xD7 ${mediaBox.heightIn}", ${mediaBox.widthPt}\xD7${mediaBox.heightPt} pt) does not match expected ${ptToIn(input.expectedWidthPt)}" \xD7 ${ptToIn(input.expectedHeightPt)}" (${input.expectedWidthPt}\xD7${input.expectedHeightPt} pt).`
        );
      } else {
        push(
          "info",
          "dimensions",
          "media_box_ok",
          `MediaBox verified at ${mediaBox.widthIn}" \xD7 ${mediaBox.heightIn}" (${mediaBox.widthPt} \xD7 ${mediaBox.heightPt} pt).`
        );
      }
      if (Math.abs(b0.width - m0.width) > BOX_TOLERANCE_PT || Math.abs(b0.height - m0.height) > BOX_TOLERANCE_PT) {
        push(
          "warning",
          "boxes",
          "bleed_box_differs",
          `BleedBox (${bleedBox.widthPt}\xD7${bleedBox.heightPt} pt) differs from MediaBox (${mediaBox.widthPt}\xD7${mediaBox.heightPt} pt).`
        );
      }
      if (typeof input.expectedBleedPt === "number") {
        const expectedTrimW = input.expectedWidthPt - input.expectedBleedPt * 2;
        const expectedTrimH = input.expectedHeightPt - input.expectedBleedPt * 2;
        if (Math.abs(t0.width - expectedTrimW) > BOX_TOLERANCE_PT || Math.abs(t0.height - expectedTrimH) > BOX_TOLERANCE_PT) {
          push(
            "error",
            "boxes",
            "trim_box_mismatch",
            `TrimBox (${trimBox.widthPt}\xD7${trimBox.heightPt} pt) does not match expected trim area (${Math.round(expectedTrimW * 100) / 100}\xD7${Math.round(expectedTrimH * 100) / 100} pt).`
          );
        }
      }
      for (let i = 1; i < pages.length; i += 1) {
        const mi = pages[i].getMediaBox();
        if (Math.abs(mi.width - m0.width) > BOX_TOLERANCE_PT || Math.abs(mi.height - m0.height) > BOX_TOLERANCE_PT) {
          pageSizeConsistent = false;
          push(
            "error",
            "dimensions",
            "inconsistent_page_size",
            `Page ${i + 1} size (${ptToIn(mi.width)}" \xD7 ${ptToIn(mi.height)}") differs from page 1 (${mediaBox.widthIn}" \xD7 ${mediaBox.heightIn}").`,
            { pageNumber: i + 1 }
          );
        }
      }
    }
    embeddedFontNames = collectEmbeddedFontNames(parsedDoc);
    if (input.embeddedFonts.length > 0 && embeddedFontNames.length === 0) {
      push(
        "warning",
        "fonts",
        "font_dict_empty",
        "No /Font entries were detected in page resource dictionaries even though fonts were prepared."
      );
    } else if (embeddedFontNames.length > 0) {
      push(
        "info",
        "fonts",
        "fonts_embedded_ok",
        `Embedded ${embeddedFontNames.length} font dictionary entr${embeddedFontNames.length === 1 ? "y" : "ies"} (${embeddedFontNames.slice(0, 6).join(", ")}).`
      );
    }
  } catch (err) {
    pdfOpensCleanly = false;
    push(
      "error",
      "pdf_integrity",
      "pdf_parse_failed",
      `Generated PDF failed binary integrity check: ${err instanceof Error ? err.message : "Could not parse PDF."}`
    );
  }
  if (input.isFinalExport && input.includeProofGuides) {
    push(
      "error",
      "config_consistency",
      "proof_guides_in_final",
      "Proof guides (trim/margin/fold overlays) must be turned OFF for final print-ready exports."
    );
  }
  if (input.skippedImageCount > 0) {
    push(
      input.isFinalExport ? "error" : "warning",
      "images",
      "skipped_images",
      `${input.skippedImageCount} image asset${input.skippedImageCount === 1 ? "" : "s"} could not be embedded in the PDF (missing file or unsupported format like WebP). Convert to PNG or JPEG before final export.`
    );
  }
  if (input.exportType === "interior_pdf" && input.blankPageNumbers && input.blankPageNumbers.length > 0) {
    const list = input.blankPageNumbers.slice(0, 12).join(", ");
    push(
      "warning",
      "blank_page",
      "blank_interior_pages",
      `Detected ${input.blankPageNumbers.length} blank interior page${input.blankPageNumbers.length === 1 ? "" : "s"} with no visible foreground content (page${input.blankPageNumbers.length === 1 ? "" : "s"}: ${list}). Confirm this is intentional.`
    );
  }
  for (const w of input.generationWarnings) {
    const category = w.code.startsWith("cover_") ? "cover" : w.code.startsWith("kdp_") ? "config_consistency" : w.code.includes("image") || w.code.includes("dpi") || w.code.includes("webp") ? "images" : "layout";
    push(w.severity, category, w.code, w.message, {
      pageNumber: w.pageNumber,
      elementId: w.elementId
    });
  }
  if (input.config.reading_direction === "rtl") {
    push(
      "human_review",
      "reading_direction",
      "rtl_manual_review",
      "Right-to-left (RTL) layout is enabled with mirrored interior gutters. Visually verify text shaping, page order, and cover panel placement in a PDF viewer and KDP Previewer."
    );
  } else if (input.hasRtlText) {
    push(
      "human_review",
      "reading_direction",
      "rtl_text_in_ltr_book",
      "Right-to-left script characters were rendered inside an LTR book configuration. Verify reading direction and gutter side before final upload."
    );
  }
  if (input.config.book_format === "hardcover") {
    push(
      "human_review",
      "cover",
      "hardcover_template_review",
      'Hardcover wraparound dimensions are calculated estimates (+0.189" spine board allowance, 0.591" wrap, 0.394" hinge). Download and cross-check against the official Amazon KDP Cover Template before publishing.'
    );
  }
  if (input.config.target_platform === "amazon_kdp") {
    push(
      "human_review",
      "kdp_review",
      "kdp_previewer_required",
      "Amazon KDP Print Previewer remains the mandatory final external validation step before publishing."
    );
  }
  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");
  const infos = findings.filter((f) => f.severity === "info");
  const humanReview = findings.filter((f) => f.severity === "human_review");
  const status = errors.length > 0 ? "blocked" : warnings.length > 0 ? "passed_with_warnings" : "passed";
  return {
    status,
    rulesetVersion: KDP_RULESET_METADATA.version,
    checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
    exportType: input.exportType,
    pdfOpensCleanly,
    pageCount: actualPageCount,
    expectedPageCount: input.expectedPageCount,
    pageSizeConsistent,
    hasEmbeddedFonts: embeddedFontNames.length > 0 || input.embeddedFonts.length > 0,
    embeddedFontNames,
    hasRtlText: Boolean(input.hasRtlText),
    mediaBox,
    trimBox,
    bleedBox,
    expectedWidthPt: input.expectedWidthPt,
    expectedHeightPt: input.expectedHeightPt,
    errors,
    warnings,
    infos,
    humanReview,
    errorCount: errors.length,
    warningCount: warnings.length,
    infoCount: infos.length,
    humanReviewCount: humanReview.length,
    disclaimer: "Automated PDF preflight validates binary integrity, dimensions, print boxes, fonts, and saved layout rules. Always run the official Amazon KDP Print Previewer before publishing."
  };
}

// server/productionService.ts
import crypto3 from "node:crypto";
function computeServerSourceFingerprint(snapshot) {
  const payload = buildCanonicalProductionPayload(snapshot);
  return crypto3.createHash("sha256").update(payload).digest("hex");
}
function findLatestTimestamp(values) {
  let maxMs = 0;
  let maxIso = null;
  for (const raw of values) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
      maxIso = raw;
    }
  }
  return maxIso;
}
function resolveProductionConfig(book, configRow) {
  const fallback = buildDefaultProductionConfigFromBook({
    book_format: String(book.book_format ?? "paperback"),
    trim_size: String(book.trim_size ?? "8.5x11"),
    interior_type: String(book.interior_type ?? "black_and_white"),
    paper_type: String(book.paper_type ?? "white"),
    ink_type: String(book.ink_type ?? "black"),
    bleed_config: String(book.bleed_config ?? "no_bleed"),
    language: typeof book.language === "string" ? book.language : null
  });
  if (!configRow) return fallback;
  const parsed = productionConfigSchema.safeParse({
    book_format: configRow.book_format ?? fallback.book_format,
    trim_size: configRow.trim_size ?? fallback.trim_size,
    interior_type: configRow.interior_type ?? fallback.interior_type,
    paper_type: configRow.paper_type ?? fallback.paper_type,
    ink_type: configRow.ink_type ?? fallback.ink_type,
    bleed_config: configRow.bleed_config ?? fallback.bleed_config,
    page_count_override: configRow.page_count_override === null || configRow.page_count_override === void 0 ? null : Number(configRow.page_count_override),
    reading_direction: configRow.reading_direction ?? fallback.reading_direction,
    target_platform: configRow.target_platform ?? fallback.target_platform,
    production_profile: configRow.production_profile ?? fallback.production_profile,
    cover_finish: configRow.cover_finish ?? fallback.cover_finish,
    include_barcode_zone: configRow.include_barcode_zone !== void 0 ? Boolean(configRow.include_barcode_zone) : fallback.include_barcode_zone,
    include_proof_guides_default: configRow.include_proof_guides_default !== void 0 ? Boolean(configRow.include_proof_guides_default) : fallback.include_proof_guides_default
  });
  return parsed.success ? parsed.data : fallback;
}
async function loadBookProductionState(client, bookId, userId, overrideConfig) {
  const { data: book, error: bookErr } = await client.from("books").select("*").eq("id", bookId).eq("user_id", userId).maybeSingle();
  if (bookErr || !book) return null;
  const [configRes, pagesRes, elementsRes, coverRes, illsRes, qcRes, approvalRes] = await Promise.all([
    client.from("production_configs").select("*").eq("book_id", bookId).eq("user_id", userId).maybeSingle(),
    client.from("book_pages").select("*").eq("book_id", bookId).eq("user_id", userId).order("page_number", { ascending: true }),
    client.from("page_elements").select("*").eq("book_id", bookId).eq("user_id", userId).order("z_index", { ascending: true }),
    client.from("book_covers").select("*").eq("book_id", bookId).eq("user_id", userId).maybeSingle(),
    client.from("illustrations").select("id, title, sha256, updated_at, status, width_px, height_px, mime_type").eq("book_id", bookId).eq("user_id", userId),
    client.from("validation_reports").select(
      "id, run_number, readiness_status, error_count, warning_count, blocking_reasons, created_at, source_snapshot_meta"
    ).eq("book_id", bookId).eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    client.from("production_approvals").select(
      "id, qc_report_id, source_fingerprint, ruleset_version, approval_note, approved_by_label, created_at"
    ).eq("book_id", bookId).eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle()
  ]);
  const configRow = configRes?.error ? null : configRes?.data;
  const config = overrideConfig ?? resolveProductionConfig(book, configRow);
  const pages = Array.isArray(pagesRes?.data) ? pagesRes.data : [];
  const elements = Array.isArray(elementsRes?.data) ? elementsRes.data : [];
  const cover = coverRes?.data ?? null;
  const illustrations = Array.isArray(illsRes?.data) ? illsRes.data : [];
  const latestQcReport = qcRes?.error ? null : qcRes?.data ?? null;
  const latestApproval = approvalRes?.error ? null : approvalRes?.data ?? null;
  const snapshotInput = {
    book: {
      id: String(book.id),
      title: String(book.title ?? ""),
      subtitle: typeof book.subtitle === "string" ? book.subtitle : null,
      author_name: typeof book.author_name === "string" ? book.author_name : null,
      publisher_name: typeof book.publisher_name === "string" ? book.publisher_name : null,
      description: typeof book.description === "string" ? book.description : null,
      book_format: String(book.book_format ?? "paperback"),
      interior_type: String(book.interior_type ?? "black_and_white"),
      paper_type: String(book.paper_type ?? "white"),
      ink_type: String(book.ink_type ?? "black"),
      trim_size: String(book.trim_size ?? "8.5x11"),
      target_page_count: Number(book.target_page_count ?? 24),
      bleed_config: String(book.bleed_config ?? "no_bleed"),
      language: typeof book.language === "string" ? book.language : null,
      target_age_group: typeof book.target_age_group === "string" ? book.target_age_group : null
    },
    config,
    pages: pages.map((p) => ({
      id: String(p.id),
      page_number: Number(p.page_number ?? 1),
      revision_number: typeof p.revision_number === "number" ? p.revision_number : 1,
      updated_at: typeof p.updated_at === "string" ? p.updated_at : null,
      bleed_enabled: typeof p.bleed_enabled === "boolean" ? p.bleed_enabled : null,
      background_spec: p.background_spec && typeof p.background_spec === "object" ? p.background_spec : null
    })),
    elements: elements.map((e) => ({
      id: String(e.id),
      page_id: typeof e.page_id === "string" ? e.page_id : null,
      element_type: String(e.element_type ?? "text"),
      z_index: Number(e.z_index ?? 0),
      x: Number(e.x ?? 0),
      y: Number(e.y ?? 0),
      width: Number(e.width ?? 100),
      height: Number(e.height ?? 40),
      rotation: Number(e.rotation ?? 0),
      visible: e.visible !== false,
      illustration_id: typeof e.illustration_id === "string" ? e.illustration_id : null,
      content: e.content && typeof e.content === "object" ? e.content : {},
      style: e.style && typeof e.style === "object" ? e.style : {}
    })),
    cover: cover ? {
      id: typeof cover.id === "string" ? cover.id : null,
      revision_number: typeof cover.revision_number === "number" ? cover.revision_number : null,
      updated_at: typeof cover.updated_at === "string" ? cover.updated_at : null,
      finish: typeof cover.finish === "string" ? cover.finish : null,
      include_barcode_zone: Boolean(cover.include_barcode_zone ?? true),
      page_count_override: typeof cover.page_count_override === "number" ? cover.page_count_override : null,
      background_spec: cover.background_spec && typeof cover.background_spec === "object" ? cover.background_spec : null,
      elements: Array.isArray(cover.elements) ? cover.elements : []
    } : null,
    illustrations: illustrations.map((i) => ({
      id: String(i.id),
      sha256: typeof i.sha256 === "string" ? i.sha256 : null,
      updated_at: typeof i.updated_at === "string" ? i.updated_at : null,
      status: typeof i.status === "string" ? i.status : null,
      width_px: typeof i.width_px === "number" ? i.width_px : null,
      height_px: typeof i.height_px === "number" ? i.height_px : null
    }))
  };
  const sourceFingerprint = computeServerSourceFingerprint(snapshotInput);
  const sourceRefs = buildProductionSourceRefs(snapshotInput, {
    bookUpdatedAt: typeof book.updated_at === "string" ? book.updated_at : null,
    qcReportId: latestQcReport?.id ?? null,
    qcRunNumber: latestQcReport?.run_number ?? null
  });
  const allTimestamps = [
    typeof book.updated_at === "string" ? book.updated_at : null,
    typeof configRow?.updated_at === "string" ? configRow.updated_at : null,
    typeof cover?.updated_at === "string" ? cover.updated_at : null,
    ...pages.map((p) => typeof p.updated_at === "string" ? p.updated_at : null),
    ...elements.map((e) => typeof e.updated_at === "string" ? e.updated_at : null),
    ...illustrations.map((i) => typeof i.updated_at === "string" ? i.updated_at : null)
  ];
  const latestSourceChangeAt = findLatestTimestamp(allTimestamps);
  const deterministicDate = deriveDeterministicPdfDate(allTimestamps);
  const effectivePageCount = typeof config.page_count_override === "number" && config.page_count_override >= 24 ? config.page_count_override : Number(book.target_page_count ?? Math.max(24, pages.length || 24));
  const kdpEvaluation = evaluateKdpSpecs(
    productionConfigToKdpSpec(config, effectivePageCount)
  );
  const gate = evaluateProductionApprovalGate({
    config,
    targetPageCount: effectivePageCount,
    sourceFingerprint,
    latestSourceChangeAt,
    latestQcReport,
    latestApproval
  });
  return {
    book,
    config,
    configPersisted: Boolean(configRow),
    configUpdatedAt: typeof configRow?.updated_at === "string" ? configRow.updated_at : null,
    pages,
    elements,
    cover,
    illustrations,
    latestQcReport,
    latestApproval,
    sourceFingerprint,
    sourceRefs,
    latestSourceChangeAt,
    deterministicDate,
    kdpEvaluation,
    gate
  };
}
function isExportOutdated(exportRow, currentFingerprint, latestSourceChangeAt) {
  if (exportRow.ruleset_version && exportRow.ruleset_version !== KDP_RULESET_METADATA.version) {
    return true;
  }
  if (typeof exportRow.source_fingerprint === "string" && exportRow.source_fingerprint.length > 0) {
    return exportRow.source_fingerprint !== currentFingerprint;
  }
  if (latestSourceChangeAt && exportRow.created_at) {
    const expMs = Date.parse(exportRow.created_at);
    const chgMs = Date.parse(latestSourceChangeAt);
    if (Number.isFinite(expMs) && Number.isFinite(chgMs) && chgMs > expMs + 2e3) {
      return true;
    }
  }
  return false;
}

// shared/publishingSchemas.ts
import { z as z8 } from "zod";
var KDP_LISTING_RULESET = {
  version: "2026.1-kdp-listing-guidance",
  effectiveNote: "Guidance based on published Amazon KDP paperback/hardcover listing documentation. Verify live limits directly inside Amazon KDP before submission.",
  maxKeywords: 7,
  maxKeywordLength: 50,
  maxDescriptionLength: 4e3,
  maxCategories: 3,
  maxTitleLength: 200,
  maxSubtitleLength: 200
};
var PUBLISHING_PROFILES = [
  {
    id: "amazon_kdp_paperback",
    label: "Amazon KDP Paperback",
    platform: "amazon_kdp",
    format: "paperback",
    note: "Manual upload to Amazon KDP. KDP Print Previewer review is mandatory."
  },
  {
    id: "amazon_kdp_hardcover",
    label: "Amazon KDP Hardcover",
    platform: "amazon_kdp",
    format: "hardcover",
    note: "Manual upload to Amazon KDP where supported (case laminate specs vary; check live KDP template)."
  },
  {
    id: "generic_print",
    label: "Generic Print Distribution",
    platform: "generic_print",
    format: "paperback",
    note: "Print-ready PDF handoff for independent printers or other manual distributors."
  }
];
var AMAZON_MARKETPLACES = [
  { code: "amazon.com", label: "Amazon.com (US)", currency: "USD" },
  { code: "amazon.co.uk", label: "Amazon.co.uk (UK)", currency: "GBP" },
  { code: "amazon.de", label: "Amazon.de (DE)", currency: "EUR" },
  { code: "amazon.fr", label: "Amazon.fr (FR)", currency: "EUR" },
  { code: "amazon.es", label: "Amazon.es (ES)", currency: "EUR" },
  { code: "amazon.it", label: "Amazon.it (IT)", currency: "EUR" },
  { code: "amazon.ca", label: "Amazon.ca (CA)", currency: "CAD" },
  { code: "amazon.com.au", label: "Amazon.com.au (AU)", currency: "AUD" },
  { code: "amazon.co.jp", label: "Amazon.co.jp (JP)", currency: "JPY" },
  { code: "amazon.ae", label: "Amazon.ae (UAE)", currency: "AED" },
  { code: "amazon.sa", label: "Amazon.sa (KSA)", currency: "SAR" },
  { code: "other_print", label: "Other Print Platform", currency: "USD" }
];
var PUBLISHING_STATUSES = [
  "draft",
  "preparing",
  "ready_for_upload",
  "uploaded_externally",
  "in_review",
  "published",
  "rejected",
  "unpublished"
];
function validateIsbn(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { empty: true, valid: true, format: null, normalized: "", error: null };
  }
  const normalized = trimmed.replace(/[\s-]+/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(normalized)) {
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      const ch = normalized[i];
      const digit = ch === "X" ? 10 : Number(ch);
      sum += digit * (10 - i);
    }
    if (sum % 11 === 0) {
      return { empty: false, valid: true, format: "ISBN-10", normalized, error: null };
    }
    return {
      empty: false,
      valid: false,
      format: "ISBN-10",
      normalized,
      error: "ISBN-10 checksum digit is invalid."
    };
  }
  if (/^\d{13}$/.test(normalized)) {
    if (!normalized.startsWith("978") && !normalized.startsWith("979")) {
      return {
        empty: false,
        valid: false,
        format: "ISBN-13",
        normalized,
        error: "ISBN-13 must begin with prefix 978 or 979."
      };
    }
    let sum = 0;
    for (let i = 0; i < 12; i += 1) {
      const digit = Number(normalized[i]);
      sum += i % 2 === 0 ? digit : digit * 3;
    }
    const expectedCheck = (10 - sum % 10) % 10;
    const actualCheck = Number(normalized[12]);
    if (expectedCheck === actualCheck) {
      return { empty: false, valid: true, format: "ISBN-13", normalized, error: null };
    }
    return {
      empty: false,
      valid: false,
      format: "ISBN-13",
      normalized,
      error: `ISBN-13 checksum is invalid (expected final digit ${expectedCheck}).`
    };
  }
  return {
    empty: false,
    valid: false,
    format: null,
    normalized,
    error: "ISBN must be a valid 10-digit (ISBN-10) or 13-digit (ISBN-13) identifier."
  };
}
var DEFAULT_KDP_CHECKLIST_TEMPLATE = [
  { id: "confirm_rights", order: 1, label: "Confirm book rights and originality", guidance: "Verify you hold all rights to text, illustrations, fonts, and translations.", externalStep: false },
  { id: "confirm_ai_disclosure", order: 2, label: "Confirm AI-content disclosure", guidance: "Prepare accurate disclosure of any AI-generated or AI-assisted text/images as required by Amazon KDP.", externalStep: false },
  { id: "review_metadata", order: 3, label: "Review title, subtitle, author, and metadata", guidance: "Check spelling, series info, contributors, edition number, and language match your interior and cover.", externalStep: false },
  { id: "review_description", order: 4, label: "Review description", guidance: "Proofread formatting, readability, age framing, and avoid unsupported claims or promotional clutter.", externalStep: false },
  { id: "review_keywords_categories", order: 5, label: "Review keywords and categories", guidance: "Confirm keywords stay within current KDP limits, avoid repetition, and categories fit your reading age.", externalStep: false },
  { id: "verify_isbn", order: 6, label: "Verify ISBN status", guidance: "Confirm user-owned ISBN checksum or plan to assign a KDP ISBN manually in your KDP dashboard.", externalStep: false },
  { id: "verify_interior_pdf", order: 7, label: "Verify final interior PDF export", guidance: "Confirm the latest completed interior PDF matches current book content and approved fingerprint.", externalStep: false },
  { id: "verify_cover_pdf", order: 8, label: "Verify final cover PDF export", guidance: "Confirm the latest completed wraparound cover PDF matches current trim size, page count, and approval.", externalStep: false },
  { id: "review_kdp_settings", order: 9, label: "Review trim size, bleed, paper, and ink settings", guidance: "Match exact print settings inside Amazon KDP to your approved MyBoo production configuration.", externalStep: false },
  { id: "upload_interior_kdp", order: 10, label: "Upload interior manually to Amazon KDP", guidance: "External manual step: upload the downloaded final interior PDF directly in kdp.amazon.com.", externalStep: true },
  { id: "upload_cover_kdp", order: 11, label: "Upload cover manually to Amazon KDP", guidance: "External manual step: upload the downloaded final cover PDF directly in kdp.amazon.com.", externalStep: true },
  { id: "inspect_kdp_previewer", order: 12, label: "Inspect every page in KDP Print Previewer", guidance: "External mandatory validation: inspect bleed, margins, gutter, spine text, barcode zone, and image quality.", externalStep: true },
  { id: "set_pricing_territories", order: 13, label: "Set pricing and territories", guidance: "External manual step: configure royalties, primary marketplace, and distribution territories inside KDP.", externalStep: true },
  { id: "submit_kdp_review", order: 14, label: "Submit for KDP review", guidance: "External manual step: click Publish in KDP only after passing Print Previewer with zero errors.", externalStep: true },
  { id: "record_live_status", order: 15, label: "Record published status and external link", guidance: "After KDP marks the book live, update your MyBoo status, listing URL, and external ASIN/ID.", externalStep: false }
];
function normalizeChecklist(raw) {
  const existingMap = /* @__PURE__ */ new Map();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object" && typeof item.id === "string") {
        existingMap.set(item.id, item);
      }
    }
  }
  return DEFAULT_KDP_CHECKLIST_TEMPLATE.map((tpl) => {
    const prev = existingMap.get(tpl.id);
    const state = prev?.state === "in_progress" || prev?.state === "completed" || prev?.state === "needs_attention" ? prev.state : "not_started";
    return {
      ...tpl,
      state,
      note: typeof prev?.note === "string" ? prev.note.slice(0, 1e3) : "",
      completed_at: state === "completed" && typeof prev?.completed_at === "string" ? prev.completed_at : null
    };
  });
}
var ContributorSchema = z8.object({
  name: z8.string().trim().min(1).max(160),
  role: z8.enum(["author", "illustrator", "translator", "editor", "narrator", "contributor"])
});
var KeywordItemSchema = z8.object({
  term: z8.string().trim().min(1).max(120),
  relevance: z8.enum(["high", "medium", "low"]).default("medium"),
  intent: z8.string().trim().max(160).default(""),
  sourceType: z8.enum(["user_research", "sourced", "ai_suggestion"]).default("user_research"),
  sourceNote: z8.string().trim().max(240).default(""),
  researchedDate: z8.string().trim().max(40).default("")
});
var CategoryDetailSchema = z8.object({
  code: z8.string().trim().max(60).default(""),
  path: z8.string().trim().min(1).max(260),
  marketplace: z8.string().trim().max(40).default("amazon.com"),
  sourceType: z8.enum(["user_research", "sourced", "ai_suggestion"]).default("user_research"),
  note: z8.string().trim().max(240).default("")
});
var safeUrlSchema = z8.string().trim().max(500).refine(
  (val) => {
    if (!val) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  },
  { message: "URL must start with https:// or http://" }
);
var PublishingMetadataUpdateSchema = z8.object({
  publishing_profile: z8.enum(["amazon_kdp_paperback", "amazon_kdp_hardcover", "generic_print"]).optional(),
  title: z8.string().trim().max(250).optional(),
  subtitle: z8.string().trim().max(250).optional(),
  author_name: z8.string().trim().max(160).optional(),
  contributors: z8.array(ContributorSchema).max(20).optional(),
  publisher_imprint: z8.string().trim().max(160).optional(),
  description: z8.string().max(6e3).optional(),
  reading_age_min: z8.number().int().min(0).max(18).nullable().optional(),
  reading_age_max: z8.number().int().min(0).max(18).nullable().optional(),
  grade_range: z8.string().trim().max(60).optional(),
  language: z8.string().trim().min(2).max(20).optional(),
  edition_number: z8.number().int().min(1).max(999).optional(),
  series_name: z8.string().trim().max(180).optional(),
  series_volume: z8.string().trim().max(40).optional(),
  planned_publication_date: z8.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format").or(z8.literal("")).nullable().optional(),
  isbn: z8.string().trim().max(40).optional(),
  isbn_source: z8.enum(["user_owned", "platform_assigned", "pending", "not_required"]).optional(),
  isbn_assigned_date: z8.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format").or(z8.literal("")).nullable().optional(),
  keywords: z8.array(KeywordItemSchema).max(20).optional(),
  categories_detail: z8.array(CategoryDetailSchema).max(10).optional(),
  subjects: z8.array(z8.string().trim().min(1).max(100)).max(20).optional(),
  primary_marketplace: z8.string().trim().min(1).max(60).optional(),
  pricing_notes: z8.string().max(2e3).optional(),
  ai_disclosure_status: z8.enum(["unknown", "no_ai", "ai_assisted", "ai_generated"]).optional(),
  ai_disclosure_notes: z8.string().max(2e3).optional(),
  external_book_url: safeUrlSchema.optional(),
  external_identifier: z8.string().trim().max(120).optional(),
  change_summary: z8.string().trim().max(240).optional()
}).strict();
var ChecklistUpdateSchema = z8.object({
  items: z8.array(
    z8.object({
      id: z8.string().trim().min(1).max(80),
      state: z8.enum(["not_started", "in_progress", "completed", "needs_attention"]),
      note: z8.string().max(1e3).default("")
    })
  ).max(30)
});
var MarketplaceUpsertSchema = z8.object({
  marketplace_label: z8.string().trim().min(1).max(120),
  platform_type: z8.enum(["amazon_kdp", "generic_print"]).default("amazon_kdp"),
  status: z8.enum(["planned", "preparing", "submitted_externally", "live", "paused", "rejected"]).default("planned"),
  currency: z8.string().trim().min(3).max(8).default("USD"),
  list_price_note: z8.string().trim().max(160).default(""),
  distribution_notes: z8.string().max(1e3).default(""),
  external_listing_url: safeUrlSchema.default(""),
  external_asin_or_id: z8.string().trim().max(120).default(""),
  marketplace_notes: z8.string().max(1500).default("")
});
var PublishingStatusTransitionSchema = z8.object({
  to_status: z8.enum(PUBLISHING_STATUSES),
  note: z8.string().trim().max(1e3).default(""),
  marketplace_code: z8.string().trim().max(60).default(""),
  interior_export_id: z8.string().uuid().nullable().optional(),
  cover_export_id: z8.string().uuid().nullable().optional(),
  external_book_url: safeUrlSchema.default(""),
  external_identifier: z8.string().trim().max(120).default("")
});
var AiPublishingAssistSchema = z8.object({
  task_type: z8.enum([
    "description_improve",
    "keyword_ideas",
    "category_suggestions",
    "metadata_review",
    "consistency_check",
    "age_review",
    "checklist_help"
  ]),
  focus_note: z8.string().trim().max(500).default("")
});
var AiSuggestionReviewSchema = z8.object({
  decision: z8.enum(["approved", "rejected"]),
  review_note: z8.string().trim().max(500).default(""),
  apply_to_description: z8.boolean().optional()
});
function analyzeDescriptionQuality(description, readingAgeMin, readingAgeMax) {
  const trimmed = (description ?? "").trim();
  if (!trimmed) {
    return {
      charCount: 0,
      maxChars: KDP_LISTING_RULESET.maxDescriptionLength,
      wordCount: 0,
      sentenceCount: 0,
      avgWordsPerSentence: 0,
      paragraphCount: 0,
      readabilityLabel: "Empty",
      issues: [{ severity: "warning", message: "Book description is empty." }]
    };
  }
  const charCount = trimmed.length;
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const sentences = trimmed.split(/[.!?؟]+/).map((s) => s.trim()).filter(Boolean);
  const sentenceCount = Math.max(sentences.length, 1);
  const avgWordsPerSentence = Number((wordCount / sentenceCount).toFixed(1));
  const paragraphCount = trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).length;
  const issues = [];
  if (charCount > KDP_LISTING_RULESET.maxDescriptionLength) {
    issues.push({
      severity: "error",
      message: `Description exceeds the ${KDP_LISTING_RULESET.maxDescriptionLength}-character KDP guidance limit (${charCount} chars).`
    });
  } else if (wordCount < 40) {
    issues.push({
      severity: "warning",
      message: "Description is quite short (under 40 words). Consider summarizing the story, age fit, and learning value."
    });
  }
  if (/<script|javascript:|on\w+\s*=/i.test(trimmed)) {
    issues.push({
      severity: "error",
      message: "Remove unsafe HTML or script markup from the description."
    });
  }
  if (/\b(free|bestseller|#1|best seller|discount|limited time|buy now|guaranteed)\b/i.test(trimmed)) {
    issues.push({
      severity: "warning",
      message: "Contains promotional or unverifiable ranking language that KDP guidelines often flag."
    });
  }
  if (paragraphCount === 1 && wordCount > 90) {
    issues.push({
      severity: "info",
      message: "Break long descriptions into short paragraphs for easier parent scanning."
    });
  }
  if (readingAgeMin !== null && readingAgeMin !== void 0 && readingAgeMax !== null && readingAgeMax !== void 0) {
    const mentionsAge = new RegExp(`ages?\\s*${readingAgeMin}|${readingAgeMin}\\s*[-\u2013to]+\\s*${readingAgeMax}`, "i").test(trimmed);
    if (!mentionsAge) {
      issues.push({
        severity: "info",
        message: `Consider mentioning the target reading age (${readingAgeMin}\u2013${readingAgeMax}) clearly for parents.`
      });
    }
  }
  const readabilityLabel = avgWordsPerSentence <= 15 ? "Clear & concise" : avgWordsPerSentence <= 22 ? "Balanced" : "Dense \u2014 consider shorter sentences";
  return {
    charCount,
    maxChars: KDP_LISTING_RULESET.maxDescriptionLength,
    wordCount,
    sentenceCount,
    avgWordsPerSentence,
    paragraphCount,
    readabilityLabel,
    issues
  };
}
var STOP_WORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "your",
  "into",
  "about",
  "books",
  "book"
]);
function analyzeKeywords(keywords, title = "", subtitle = "") {
  const issues = [];
  const seen = /* @__PURE__ */ new Set();
  const duplicates = [];
  const wordCounts = /* @__PURE__ */ new Map();
  const provenanceCounts = { user_research: 0, sourced: 0, ai_suggestion: 0 };
  let overLimitCount = 0;
  const titleWords = new Set(
    `${title} ${subtitle}`.toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/i).filter((w) => w.length >= 4 && !STOP_WORDS.has(w))
  );
  const titleOverlap = /* @__PURE__ */ new Set();
  for (const kw of keywords) {
    provenanceCounts[kw.sourceType] = (provenanceCounts[kw.sourceType] ?? 0) + 1;
    const norm = kw.term.trim().toLowerCase().replace(/\s+/g, " ");
    if (seen.has(norm)) {
      duplicates.push(kw.term);
    } else {
      seen.add(norm);
    }
    if (kw.term.length > KDP_LISTING_RULESET.maxKeywordLength) {
      overLimitCount += 1;
    }
    const tokens = norm.split(/[^a-z0-9\u0600-\u06FF]+/i).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
    for (const tok of tokens) {
      wordCounts.set(tok, (wordCounts.get(tok) ?? 0) + 1);
      if (titleWords.has(tok)) titleOverlap.add(tok);
    }
  }
  if (keywords.length > KDP_LISTING_RULESET.maxKeywords) {
    issues.push({
      severity: "error",
      message: `Exceeds the ${KDP_LISTING_RULESET.maxKeywords}-keyword guidance limit (${keywords.length} entered).`
    });
  }
  if (overLimitCount > 0) {
    issues.push({
      severity: "error",
      message: `${overLimitCount} keyword phrase(s) exceed ${KDP_LISTING_RULESET.maxKeywordLength} characters.`
    });
  }
  if (duplicates.length > 0) {
    issues.push({
      severity: "warning",
      message: `Duplicate keyword entries found: ${Array.from(new Set(duplicates)).join(", ")}.`
    });
  }
  const repeatedWords = Array.from(wordCounts.entries()).filter(([, count]) => count >= 3).map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count);
  if (repeatedWords.length > 0) {
    issues.push({
      severity: "warning",
      message: `Excessive word repetition across keywords: ${repeatedWords.map((r) => `"${r.word}" (\xD7${r.count})`).join(", ")}.`
    });
  }
  if (titleOverlap.size > 0) {
    issues.push({
      severity: "info",
      message: `Words already in title/subtitle may be redundant in KDP keywords: ${Array.from(titleOverlap).slice(0, 6).join(", ")}.`
    });
  }
  if (provenanceCounts.ai_suggestion > 0) {
    issues.push({
      severity: "info",
      message: `${provenanceCounts.ai_suggestion} keyword(s) originated from AI suggestions. Verify manually before publishing.`
    });
  }
  return {
    totalCount: keywords.length,
    maxCount: KDP_LISTING_RULESET.maxKeywords,
    overLimitCount,
    duplicates: Array.from(new Set(duplicates)),
    repeatedWords,
    provenanceCounts,
    issues
  };
}
function evaluatePublishingReadiness(input) {
  const checks = [];
  const profileObj = PUBLISHING_PROFILES.find((p) => p.id === input.publishingProfile);
  if (profileObj && profileObj.platform === "amazon_kdp" && input.bookFormat !== profileObj.format) {
    checks.push({
      id: "profile_format",
      label: "Publishing profile matches production format",
      status: "fail",
      detail: `Profile "${profileObj.label}" expects format "${profileObj.format}", but book production format is "${input.bookFormat}".`
    });
  } else {
    checks.push({
      id: "profile_format",
      label: "Publishing profile matches production format",
      status: "pass",
      detail: `Aligned with ${profileObj?.label ?? input.publishingProfile}.`
    });
  }
  checks.push({
    id: "kdp_config",
    label: "Production print specifications valid",
    status: input.kdpValid ? "pass" : "fail",
    detail: input.kdpValid ? "Trim, paper, ink, bleed, and page count pass KDP rules." : input.kdpErrorSummary ?? "Resolve KDP spec errors in PDF Production."
  });
  const approvalPass = input.approvalGateState === "ready_for_final_export";
  checks.push({
    id: "qc_and_approval",
    label: "Fresh clean QC report & human production approval",
    status: approvalPass ? "pass" : "fail",
    detail: approvalPass ? "Latest QC report has zero errors and matches the approved production fingerprint." : `Current production gate state: ${input.approvalGateState.replace(/_/g, " ")}. Re-run QC and approve in PDF Production.`
  });
  const matchingInterior = input.exports.find(
    (e) => e.export_type === "interior_pdf" && e.status === "completed" && e.is_final === true && !e.is_outdated && e.source_fingerprint === input.currentSourceFingerprint && (e.preflight_report?.status !== "blocked" && (e.preflight_report?.errors?.length ?? 0) === 0)
  );
  checks.push({
    id: "final_interior_pdf",
    label: "Current final Interior PDF ready",
    status: matchingInterior ? "pass" : "fail",
    detail: matchingInterior ? `Interior PDF v${matchingInterior.version_number ?? "?"} matches current approved fingerprint with zero blocking preflight errors.` : "Generate a fresh final Interior PDF in PDF Production after your latest edits and approval."
  });
  const matchingCover = input.exports.find(
    (e) => e.export_type === "cover_pdf" && e.status === "completed" && e.is_final === true && !e.is_outdated && e.source_fingerprint === input.currentSourceFingerprint && (e.preflight_report?.status !== "blocked" && (e.preflight_report?.errors?.length ?? 0) === 0)
  );
  checks.push({
    id: "final_cover_pdf",
    label: "Current final Cover PDF ready",
    status: matchingCover ? "pass" : "fail",
    detail: matchingCover ? `Cover PDF v${matchingCover.version_number ?? "?"} matches current approved fingerprint with zero blocking preflight errors.` : "Generate a fresh final Cover PDF in PDF Production after your latest edits and approval."
  });
  const missingMeta = [];
  if (!input.title.trim()) missingMeta.push("title");
  if (!input.authorName.trim()) missingMeta.push("author");
  if (!input.language.trim()) missingMeta.push("language");
  checks.push({
    id: "core_metadata",
    label: "Core listing metadata complete",
    status: missingMeta.length === 0 ? "pass" : "fail",
    detail: missingMeta.length === 0 ? "Title, author, and language are populated." : `Missing required fields: ${missingMeta.join(", ")}.`
  });
  const descAnalysis = analyzeDescriptionQuality(input.description, input.readingAgeMin, input.readingAgeMax);
  const descErrors = descAnalysis.issues.filter((i) => i.severity === "error");
  checks.push({
    id: "description",
    label: "Book description quality",
    status: descErrors.length > 0 ? "fail" : !input.description.trim() ? "warn" : descAnalysis.issues.some((i) => i.severity === "warning") ? "warn" : "pass",
    detail: descErrors.length > 0 ? descErrors[0].message : !input.description.trim() ? "Add a parent-friendly book description before uploading." : `${descAnalysis.wordCount} words (${descAnalysis.charCount}/${descAnalysis.maxChars} chars) \u2014 ${descAnalysis.readabilityLabel}.`
  });
  const isbnCheck = validateIsbn(input.isbn);
  if (!isbnCheck.valid) {
    checks.push({
      id: "isbn",
      label: "ISBN checksum valid",
      status: "fail",
      detail: isbnCheck.error ?? "Invalid ISBN."
    });
  } else if (input.isbnSource === "user_owned" && isbnCheck.empty) {
    checks.push({
      id: "isbn",
      label: "ISBN checksum valid",
      status: "fail",
      detail: "User-owned ISBN source is selected, but no ISBN number has been entered."
    });
  } else if (isbnCheck.empty && input.isbnSource === "pending") {
    checks.push({
      id: "isbn",
      label: "ISBN status",
      status: "warn",
      detail: "ISBN is marked pending. Supply your own ISBN or assign a platform ISBN during manual upload."
    });
  } else {
    checks.push({
      id: "isbn",
      label: "ISBN status",
      status: "pass",
      detail: isbnCheck.empty ? `ISBN source: ${input.isbnSource.replace(/_/g, " ")}.` : `${isbnCheck.format} checksum verified (${isbnCheck.normalized}).`
    });
  }
  const kwAnalysis = analyzeKeywords(input.keywords, input.title, "");
  const kwError = kwAnalysis.issues.find((i) => i.severity === "error");
  checks.push({
    id: "keywords_categories",
    label: "Keywords & categories within ruleset limits",
    status: kwError || input.categoriesDetail.length > KDP_LISTING_RULESET.maxCategories ? "fail" : input.keywords.length === 0 || input.categoriesDetail.length === 0 ? "warn" : kwAnalysis.issues.some((i) => i.severity === "warning") ? "warn" : "pass",
    detail: kwError ? kwError.message : input.categoriesDetail.length > KDP_LISTING_RULESET.maxCategories ? `Categories exceed ${KDP_LISTING_RULESET.maxCategories}-category guidance limit.` : `${input.keywords.length}/${KDP_LISTING_RULESET.maxKeywords} keywords, ${input.categoriesDetail.length}/${KDP_LISTING_RULESET.maxCategories} categories.`
  });
  checks.push({
    id: "ai_disclosure",
    label: "AI-content disclosure declared",
    status: input.aiDisclosureStatus && input.aiDisclosureStatus !== "unknown" ? "pass" : "warn",
    detail: input.aiDisclosureStatus && input.aiDisclosureStatus !== "unknown" ? `Declared as "${input.aiDisclosureStatus.replace(/_/g, " ")}". Verify exact wording in KDP.` : "Select your AI-content disclosure status before submitting to Amazon KDP."
  });
  const blockingCount = checks.filter((c) => c.status === "fail").length;
  const warningCount = checks.filter((c) => c.status === "warn").length;
  const overallStatus = blockingCount > 0 ? "blocked" : warningCount > 0 ? "needs_attention" : "ready_for_manual_upload";
  return {
    overallStatus,
    blockingCount,
    warningCount,
    checks,
    latestValidInteriorExportId: matchingInterior?.id ?? null,
    latestValidCoverExportId: matchingCover?.id ?? null
  };
}

// server/app.ts
var planPageIdParamSchema = z9.string().trim().min(1).max(120);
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
function getStartOfUtcDayIso() {
  const now = /* @__PURE__ */ new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}
function createApiApp(deps = {}) {
  const cfg = getServerConfig();
  const app = express();
  const auth = deps.authMiddleware ?? requireSupabaseAuth;
  const getClient = deps.createClient ?? createUserSupabaseClient;
  const getTextProvider = deps.textProviderFactory ?? createConfiguredTextProvider;
  const getImageProvider = deps.imageProviderFactory ?? createConfiguredImageProvider;
  const getQcAdvisor = deps.qcAdvisorFactory ?? createConfiguredQcAdvisor;
  const getPublishingAdvisor = deps.publishingAdvisorFactory ?? createConfiguredPublishingAdvisor;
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
  const defaultJsonParser = express.json({ limit: "2mb" });
  const uploadJsonParser = express.json({ limit: "22mb" });
  app.use((req, res, next) => {
    if (req.method === "POST" && (/^\/api\/books\/[^/]+\/illustrations\/upload$/.test(req.path) || req.path === "/api/exports/local-pdf")) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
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
  const aiGenerationLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: deps.aiRateLimitMax ?? 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "ai_rate_limited",
      message: "AI generation rate limit reached. Please wait a moment before generating again."
    }
  });
  const imageGenerationLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: deps.imageRateLimitMax ?? 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "image_rate_limited",
      message: "AI image generation rate limit reached. Please wait a moment before generating again."
    }
  });
  app.use("/api", apiLimiter);
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "myboo-book-studio" });
  });
  app.get("/api/config/status", (_req, res) => {
    res.json(buildPublicStatus(getServerConfig()));
  });
  async function fetchDailyUsage(client, userId, bookId) {
    const startOfDay = getStartOfUtcDayIso();
    const [{ data: userRows }, { data: bookRows }] = await Promise.all([
      client.from("ai_generations").select("estimated_cost_usd, input_tokens, output_tokens, estimated_input_tokens, estimated_output_tokens, status, created_at").eq("user_id", userId).gte("created_at", startOfDay),
      client.from("ai_generations").select("estimated_cost_usd, input_tokens, output_tokens, status, created_at").eq("user_id", userId).eq("book_id", bookId).gte("created_at", startOfDay)
    ]);
    const uRows = Array.isArray(userRows) ? userRows : [];
    const bRows = Array.isArray(bookRows) ? bookRows : [];
    const userCostTodayUsd = uRows.reduce(
      (sum, r) => sum + (typeof r.estimated_cost_usd === "number" ? r.estimated_cost_usd : 0),
      0
    );
    return {
      userGenerationsToday: uRows.length,
      bookGenerationsToday: bRows.length,
      userCostTodayUsd: Math.round(userCostTodayUsd * 1e5) / 1e5
    };
  }
  app.get("/api/books", auth, async (req, res) => {
    const client = getClient(req.accessToken);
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
  app.get("/api/books/:id", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books", writeLimiter, auth, async (req, res) => {
    const parsed = bookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Please check book fields and try again.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.patch("/api/books/:id", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/archive", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/restore", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.delete("/api/books/:id", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.get("/api/books/:id/versions", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/versions", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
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
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const versionParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !versionParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or version ID." });
        return;
      }
      const client = getClient(req.accessToken);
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
  app.get("/api/books/:id/activities", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/activities", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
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
  app.get("/api/books/:id/research/collections", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/research/collections", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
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
  app.get("/api/books/:id/research", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/research", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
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
    auth,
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
      const client = getClient(req.accessToken);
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
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const recordParsed = uuidParamSchema.safeParse(req.params.recordId);
      if (!idParsed.success || !recordParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid identifier." });
        return;
      }
      const client = getClient(req.accessToken);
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
  app.post("/api/books/:id/research/assist", writeLimiter, auth, (_req, res) => {
    const provider = getTextProviderDescriptor();
    if (!provider.configured) {
      res.status(503).json({
        error: "provider_not_configured",
        message: "No AI text provider key is configured on the server (GEMINI_API_KEY). Manual research works without any paid API."
      });
      return;
    }
    res.status(400).json({
      error: "use_writer_module",
      message: "AI drafting is intentionally gated behind an approved Book Planner outline. Approve your plan in Book Planner and open AI Writer to generate content."
    });
  });
  app.get("/api/books/:id/plan", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: plan } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const { data: approvals } = await client.from("book_plan_approvals").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(50);
    res.json({ plan: plan ?? null, approvals: approvals ?? [] });
  });
  app.put("/api/books/:id/plan", writeLimiter, auth, async (req, res) => {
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
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data: existing } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const significantChange = hasSignificantPlanChanges(existing, parsed.data);
    const shouldInvalidate = Boolean(
      existing && existing.approval_status === "approved" && significantChange
    );
    const nextRevision = !existing ? 1 : significantChange ? existing.revision_number + 1 : existing.revision_number;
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
    res.json({ plan: saved, invalidatedApproval: shouldInvalidate });
  });
  app.post(
    "/api/books/:id/plan/approval",
    writeLimiter,
    auth,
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
      const client = getClient(req.accessToken);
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
  app.get("/api/books/:id/plan/approval-check", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data: plan } = await client.from("book_plans").select("approval_status, revision_number, approved_revision, pages").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const gate = evaluatePlanApprovalGate(plan);
    res.status(gate.allowed ? 200 : 403).json({ bookId: idParsed.data, ...gate });
  });
  app.get("/api/books/:id/writer/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const [{ data: plan }, { data: drafts }, { data: continuity }, usage] = await Promise.all([
      client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("writer_drafts").select("id, plan_page_id, section_id, version_number, status, is_current_accepted, provenance, word_count, char_count, validation_report, created_at").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }),
      client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      fetchDailyUsage(client, req.user.id, idParsed.data)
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
      usage: { ...usage, ...limitStatus.limits }
    });
  });
  app.get("/api/books/:id/writer/continuity", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data } = await client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    res.json({ continuity: data ?? null });
  });
  app.put("/api/books/:id/writer/continuity", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = bookContinuitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Invalid continuity bible payload.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("book_continuity").upsert(
      {
        book_id: idParsed.data,
        user_id: req.user.id,
        ...parsed.data
      },
      { onConflict: "book_id" }
    ).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "continuity_save_failed", message: "Could not save continuity data." });
      return;
    }
    res.json({ continuity: data });
  });
  app.get("/api/books/:id/writer/pages/:planPageId/drafts", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
    if (!idParsed.success || !pageIdParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book or page ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("writer_drafts").select("*").eq("book_id", idParsed.data).eq("plan_page_id", pageIdParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed", message: "Could not load draft history." });
      return;
    }
    res.json({ drafts: data ?? [] });
  });
  app.post(
    "/api/books/:id/writer/pages/:planPageId/drafts",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
      if (!idParsed.success || !pageIdParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or page ID." });
        return;
      }
      const parsed = writerManualSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "validation_failed",
          message: "Invalid draft content.",
          issues: parsed.error.flatten().fieldErrors
        });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: plan } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const planPages = Array.isArray(plan?.pages) ? plan.pages : [];
      const planPage = planPages.find((p) => p.id === pageIdParsed.data);
      if (!planPage) {
        res.status(404).json({
          error: "plan_page_not_found",
          message: "This page does not belong to the book\u2019s plan."
        });
        return;
      }
      const { data: existingDrafts } = await client.from("writer_drafts").select("id, version_number, provenance").eq("book_id", idParsed.data).eq("plan_page_id", pageIdParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
      const latest = Array.isArray(existingDrafts) && existingDrafts.length > 0 ? existingDrafts[0] : null;
      const nextVersion = latest ? latest.version_number + 1 : 1;
      const resolvedProvenance = parsed.data.provenance ?? (latest && (latest.provenance === "ai_generated" || latest.provenance === "ai_assisted") ? "human_edited" : "human_created");
      const metrics = computeReadingMetrics(parsed.data.structured_content);
      const validationReport = validateChildrenContent(parsed.data.structured_content, {
        targetAgeGroup: book.target_age_group,
        targetDensity: planPage.density,
        requiresAnswerKey: planPage.requires_answer_key,
        learningObjectiveTitle: planPage.learning_objective_id ?? void 0,
        pagePurpose: planPage.purpose,
        activityType: planPage.activity_type,
        bookFormat: book.book_format,
        interiorType: book.interior_type,
        isAiGenerated: false
      });
      const { data: created, error } = await client.from("writer_drafts").insert({
        book_id: idParsed.data,
        user_id: req.user.id,
        plan_page_id: pageIdParsed.data,
        section_id: parsed.data.section_id ?? planPage.section_id ?? null,
        version_number: nextVersion,
        parent_draft_id: parsed.data.parent_draft_id ?? latest?.id ?? null,
        plan_revision: plan?.revision_number ?? null,
        action_type: "manual",
        status: "draft",
        is_current_accepted: false,
        provenance: resolvedProvenance,
        tone: parsed.data.tone,
        instructions_used: parsed.data.instructions_used,
        structured_content: parsed.data.structured_content,
        plain_text_summary: flattenWriterContentToText(parsed.data.structured_content).slice(0, 500),
        word_count: metrics.wordCount,
        char_count: metrics.charCount,
        reading_metrics: metrics,
        validation_report: validationReport
      }).select("*").single();
      if (error || !created) {
        res.status(500).json({ error: "draft_save_failed", message: "Could not save draft." });
        return;
      }
      res.status(201).json({ draft: created });
    }
  );
  app.post(
    "/api/books/:id/writer/pages/:planPageId/generate",
    aiGenerationLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageIdParsed = planPageIdParamSchema.safeParse(req.params.planPageId);
      if (!idParsed.success || !pageIdParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or page ID." });
        return;
      }
      const parsed = writerGenerateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: "validation_failed",
          message: "Invalid generation request parameters.",
          issues: parsed.error.flatten().fieldErrors
        });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: plan } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const access = verifyPageBelongsToApprovedPlan(
        plan,
        pageIdParsed.data,
        parsed.data.section_id
      );
      if (!access.ok) {
        res.status(access.statusCode).json({
          error: access.error,
          message: access.message,
          requiresBookPlannerApproval: access.error === "plan_approval_required"
        });
        return;
      }
      const usage = await fetchDailyUsage(client, req.user.id, idParsed.data);
      const limitCheck = evaluateUsageLimits(usage);
      if (!limitCheck.allowed) {
        res.status(429).json({
          error: limitCheck.error,
          message: limitCheck.message,
          usage: { ...usage, ...limitCheck.limits }
        });
        return;
      }
      const adapter = getTextProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: "provider_not_configured",
          message: "No server-side AI text provider key (GEMINI_API_KEY) is configured. You can still write and edit pages manually."
        });
        return;
      }
      const [{ data: continuityRow }, { data: existingDrafts }, { data: siblingDrafts }] = await Promise.all([
        client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
        client.from("writer_drafts").select("*").eq("book_id", idParsed.data).eq("plan_page_id", pageIdParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(10),
        client.from("writer_drafts").select("plan_page_id, plain_text_summary").eq("book_id", idParsed.data).eq("user_id", req.user.id).eq("is_current_accepted", true).neq("plan_page_id", pageIdParsed.data).limit(40)
      ]);
      const pageDrafts = Array.isArray(existingDrafts) ? existingDrafts : [];
      const latestDraft = pageDrafts[0] ?? null;
      const sourceDraft = parsed.data.source_draft_id ? pageDrafts.find((d) => d.id === parsed.data.source_draft_id) ?? null : latestDraft;
      let existingContent = null;
      if (sourceDraft && parsed.data.action !== "generate" && parsed.data.action !== "regenerate") {
        const parsedExisting = writerPageContentSchema.safeParse(sourceDraft.structured_content);
        if (parsedExisting.success) existingContent = parsedExisting.data;
      }
      const planPages = Array.isArray(plan?.pages) ? plan.pages : [];
      const pageIndex = planPages.findIndex((p) => p.id === access.page.id);
      const otherPageActivities = pageIndex > 0 ? planPages.slice(Math.max(0, pageIndex - 2), pageIndex).map((p) => p.activity_type) : [];
      const otherPagesText = (Array.isArray(siblingDrafts) ? siblingDrafts : []).map((s) => s.plain_text_summary ?? "").filter(Boolean);
      try {
        const result = await runPageGeneration({
          adapter,
          book,
          planConcept: plan?.concept ?? void 0,
          page: access.page,
          section: access.section,
          objectives: access.objectives,
          continuity: continuityRow ?? null,
          action: parsed.data.action,
          tone: parsed.data.tone,
          customInstructions: parsed.data.custom_instructions,
          vocabularyLimit: parsed.data.vocabulary_limit,
          targetWordCount: parsed.data.target_word_count,
          existingContent,
          otherPagesText,
          otherPageActivities
        });
        const { data: genRow } = await client.from("ai_generations").insert({
          user_id: req.user.id,
          book_id: idParsed.data,
          task_type: "page_writing",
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
          status: "completed",
          output_metadata: {
            word_count: result.readingMetrics.wordCount,
            error_count: result.validationReport.errorCount,
            warning_count: result.validationReport.warningCount
          }
        }).select("*").single();
        const nextVersion = latestDraft ? latestDraft.version_number + 1 : 1;
        const { data: savedDraft, error: draftErr } = await client.from("writer_drafts").insert({
          book_id: idParsed.data,
          user_id: req.user.id,
          plan_page_id: access.page.id,
          section_id: access.page.section_id || null,
          version_number: nextVersion,
          parent_draft_id: sourceDraft?.id ?? null,
          generation_id: genRow?.id ?? null,
          plan_revision: plan?.revision_number ?? null,
          action_type: parsed.data.action,
          status: "draft",
          is_current_accepted: false,
          provenance: parsed.data.action === "generate" || parsed.data.action === "regenerate" || parsed.data.action === "alternative" ? "ai_generated" : "ai_assisted",
          tone: parsed.data.tone,
          instructions_used: parsed.data.custom_instructions,
          structured_content: result.generation.content,
          plain_text_summary: result.plainTextSummary,
          word_count: result.readingMetrics.wordCount,
          char_count: result.readingMetrics.charCount,
          reading_metrics: result.readingMetrics,
          validation_report: result.validationReport
        }).select("*").single();
        if (draftErr || !savedDraft) {
          res.status(500).json({ error: "draft_save_failed", message: "Generated draft could not be saved." });
          return;
        }
        res.status(201).json({
          draft: savedDraft,
          generation: genRow ?? null,
          validationReport: result.validationReport
        });
      } catch (err) {
        const providerErr = err instanceof WriterProviderError ? err : new WriterProviderError(
          "provider_unavailable",
          "The AI text provider encountered an unexpected error.",
          502
        );
        await client.from("ai_generations").insert({
          user_id: req.user.id,
          book_id: idParsed.data,
          task_type: "page_writing",
          action_type: parsed.data.action,
          plan_page_id: access.page.id,
          section_id: access.page.section_id || null,
          plan_revision: plan?.revision_number ?? null,
          provider: adapter.name,
          model_name: adapter.model,
          prompt_summary: `Failed: Page ${access.page.page_number} (${parsed.data.action})`,
          safety_status: "pending",
          status: "failed",
          error_code: providerErr.code,
          error_message: providerErr.message
        });
        res.status(providerErr.statusCode).json({
          error: providerErr.code,
          message: providerErr.message
        });
      }
    }
  );
  app.post(
    "/api/books/:id/writer/sections/:sectionId/generate",
    aiGenerationLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sectionParsed = planPageIdParamSchema.safeParse(req.params.sectionId);
      if (!idParsed.success || !sectionParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or section ID." });
        return;
      }
      const parsed = writerSectionGenerateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: plan } = await client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const gate = evaluatePlanApprovalGate(plan);
      if (!gate.allowed || !plan) {
        res.status(403).json({
          error: "plan_approval_required",
          message: gate.reason,
          requiresBookPlannerApproval: true
        });
        return;
      }
      const sections = Array.isArray(plan.sections) ? plan.sections : [];
      const section = sections.find((s) => s.id === sectionParsed.data);
      if (!section) {
        res.status(404).json({
          error: "section_not_found",
          message: "Section does not belong to this book\u2019s approved plan."
        });
        return;
      }
      const adapter = getTextProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: "provider_not_configured",
          message: "No server-side AI text provider key (GEMINI_API_KEY) is configured."
        });
        return;
      }
      const pagesInSection = (Array.isArray(plan.pages) ? plan.pages : []).filter(
        (p) => p.section_id === section.id
      );
      const { data: acceptedRows } = await client.from("writer_drafts").select("plan_page_id").eq("book_id", idParsed.data).eq("user_id", req.user.id).eq("is_current_accepted", true);
      const acceptedSet = new Set(
        (Array.isArray(acceptedRows) ? acceptedRows : []).map((r) => r.plan_page_id)
      );
      const queue = pagesInSection.filter((p) => parsed.data.skip_accepted ? !acceptedSet.has(p.id) : true).slice(0, parsed.data.max_pages);
      const { data: continuityRow } = await client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const results = [];
      for (const page of queue) {
        const usage = await fetchDailyUsage(client, req.user.id, idParsed.data);
        const limitCheck = evaluateUsageLimits(usage);
        if (!limitCheck.allowed) {
          results.push({ planPageId: page.id, ok: false, error: limitCheck.message });
          break;
        }
        try {
          const out = await runPageGeneration({
            adapter,
            book,
            planConcept: plan.concept ?? void 0,
            page,
            section,
            objectives: Array.isArray(plan.objectives) ? plan.objectives : [],
            continuity: continuityRow ?? null,
            action: "generate",
            tone: parsed.data.tone,
            customInstructions: parsed.data.custom_instructions
          });
          const { data: existingMax } = await client.from("writer_drafts").select("version_number").eq("book_id", idParsed.data).eq("plan_page_id", page.id).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
          const nextVer = Array.isArray(existingMax) && existingMax[0]?.version_number ? existingMax[0].version_number + 1 : 1;
          const { data: genRow } = await client.from("ai_generations").insert({
            user_id: req.user.id,
            book_id: idParsed.data,
            task_type: "section_batch_writing",
            action_type: "generate",
            plan_page_id: page.id,
            section_id: section.id,
            plan_revision: plan.revision_number,
            provider: out.generation.provider,
            model_name: out.generation.model,
            prompt_summary: `Section "${section.title}" \xB7 Page ${page.page_number}`,
            input_tokens: out.generation.inputTokens,
            output_tokens: out.generation.outputTokens,
            estimated_input_tokens: out.generation.estimatedInputTokens,
            estimated_output_tokens: out.generation.estimatedOutputTokens,
            estimated_cost_usd: out.estimatedCostUsd,
            duration_ms: out.generation.durationMs,
            safety_status: out.validationReport.status,
            status: "completed"
          }).select("id").single();
          const { data: savedDraft } = await client.from("writer_drafts").insert({
            book_id: idParsed.data,
            user_id: req.user.id,
            plan_page_id: page.id,
            section_id: section.id,
            version_number: nextVer,
            generation_id: genRow?.id ?? null,
            plan_revision: plan.revision_number,
            action_type: "generate",
            status: "draft",
            is_current_accepted: false,
            provenance: "ai_generated",
            tone: parsed.data.tone,
            instructions_used: parsed.data.custom_instructions,
            structured_content: out.generation.content,
            plain_text_summary: out.plainTextSummary,
            word_count: out.readingMetrics.wordCount,
            char_count: out.readingMetrics.charCount,
            reading_metrics: out.readingMetrics,
            validation_report: out.validationReport
          }).select("id").single();
          results.push({ planPageId: page.id, ok: true, draftId: savedDraft?.id });
        } catch (err) {
          const message = err instanceof WriterProviderError ? err.message : "Generation failed for this page.";
          results.push({ planPageId: page.id, ok: false, error: message });
        }
      }
      res.json({ processed: results.length, results });
    }
  );
  app.post(
    "/api/books/:id/writer/drafts/:draftId/status",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const draftParsed = uuidParamSchema.safeParse(req.params.draftId);
      if (!idParsed.success || !draftParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or draft ID." });
        return;
      }
      const parsed = writerDraftStatusActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: draft } = await client.from("writer_drafts").select("*").eq("id", draftParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!draft) {
        res.status(404).json({ error: "not_found", message: "Draft not found or access denied." });
        return;
      }
      if (parsed.data.action !== "accept") {
        const nextStatus = parsed.data.action === "reject" ? "rejected" : "in_review";
        const { data: updated, error } = await client.from("writer_drafts").update({ status: nextStatus, is_current_accepted: false }).eq("id", draft.id).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
        if (error || !updated) {
          res.status(500).json({ error: "update_failed", message: "Could not update draft status." });
          return;
        }
        res.json({ draft: updated });
        return;
      }
      if ((draft.validation_report?.errorCount ?? 0) > 0) {
        res.status(422).json({
          error: "safety_validation_failed",
          message: "This draft contains unresolved hard safety or quality errors. Edit manually to fix them before accepting.",
          validationReport: draft.validation_report
        });
        return;
      }
      const { data: plan } = await client.from("book_plans").select("sections, pages, objectives").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const planPage = (Array.isArray(plan?.pages) ? plan.pages : []).find(
        (p) => p.id === draft.plan_page_id
      );
      const section = (Array.isArray(plan?.sections) ? plan.sections : []).find(
        (s) => s.id === (planPage?.section_id ?? draft.section_id)
      );
      const linkedObj = planPage?.learning_objective_id ? (Array.isArray(plan?.objectives) ? plan.objectives : []).find(
        (o) => o.id === planPage.learning_objective_id
      ) : void 0;
      const contentParsed = writerPageContentSchema.safeParse(draft.structured_content);
      if (!contentParsed.success) {
        res.status(422).json({
          error: "invalid_content",
          message: "Draft structured content is malformed and cannot be synced to Page Designer."
        });
        return;
      }
      const marginIn = getGutterMarginIn(book.target_page_count);
      const elements = convertWriterContentToPageElements(
        contentParsed.data,
        book.trim_size,
        Math.max(0.5, marginIn)
      );
      const { data: rpcResult, error: rpcError } = await client.rpc("accept_writer_draft_to_page", {
        p_book_id: idParsed.data,
        p_draft_id: draft.id,
        p_page_number: planPage?.page_number ?? 1,
        p_section_title: section?.title ?? "",
        p_page_title: contentParsed.data.heading || planPage?.title || "Untitled Page",
        p_page_type: planPage?.activity_type ?? "activity",
        p_difficulty_level: planPage?.difficulty ?? "beginner",
        p_learning_objective: linkedObj?.title ?? "",
        p_elements: elements
      });
      if (rpcError || !rpcResult) {
        res.status(500).json({
          error: "accept_failed",
          message: "Could not accept draft and sync to Page Designer."
        });
        return;
      }
      res.json(rpcResult);
    }
  );
  app.post(
    "/api/books/:id/writer/drafts/:draftId/restore",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const draftParsed = uuidParamSchema.safeParse(req.params.draftId);
      if (!idParsed.success || !draftParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book or draft ID." });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: target } = await client.from("writer_drafts").select("*").eq("id", draftParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!target) {
        res.status(404).json({ error: "not_found", message: "Draft version not found." });
        return;
      }
      const { data: latestRows } = await client.from("writer_drafts").select("version_number").eq("book_id", idParsed.data).eq("plan_page_id", target.plan_page_id).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
      const nextVer = Array.isArray(latestRows) && latestRows[0]?.version_number ? latestRows[0].version_number + 1 : 1;
      const { data: restored, error } = await client.from("writer_drafts").insert({
        book_id: idParsed.data,
        user_id: req.user.id,
        plan_page_id: target.plan_page_id,
        section_id: target.section_id,
        version_number: nextVer,
        parent_draft_id: target.id,
        plan_revision: target.plan_revision,
        action_type: "restore",
        status: "draft",
        is_current_accepted: false,
        provenance: target.provenance,
        tone: target.tone,
        instructions_used: `Restored from v${target.version_number}`,
        structured_content: target.structured_content,
        plain_text_summary: target.plain_text_summary,
        word_count: target.word_count,
        char_count: target.char_count,
        reading_metrics: target.reading_metrics,
        validation_report: target.validation_report
      }).select("*").single();
      if (error || !restored) {
        res.status(500).json({ error: "restore_failed", message: "Could not restore draft version." });
        return;
      }
      res.status(201).json({ draft: restored });
    }
  );
  app.get("/api/books/:id/writer/usage", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const [usage, { data: history }] = await Promise.all([
      fetchDailyUsage(client, req.user.id, idParsed.data),
      client.from("ai_generations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(50)
    ]);
    const limitStatus = evaluateUsageLimits(usage);
    res.json({
      usage: { ...usage, ...limitStatus.limits },
      provider: getTextProviderDescriptor(),
      history: history ?? []
    });
  });
  app.post("/api/books/:id/writer/validate", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const parsed = writerValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data: plan } = await client.from("book_plans").select("pages, objectives").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const planPage = parsed.data.plan_page_id ? (Array.isArray(plan?.pages) ? plan.pages : []).find(
      (p) => p.id === parsed.data.plan_page_id
    ) : void 0;
    const report = validateChildrenContent(parsed.data.structured_content, {
      targetAgeGroup: book.target_age_group,
      targetDensity: planPage?.density,
      requiresAnswerKey: planPage?.requires_answer_key,
      learningObjectiveTitle: planPage?.learning_objective_id ?? void 0,
      pagePurpose: planPage?.purpose,
      activityType: planPage?.activity_type,
      bookFormat: book.book_format,
      interiorType: book.interior_type,
      isAiGenerated: false
    });
    res.json({ report });
  });
  async function fetchDailyImageUsage(client, userId, bookId) {
    const startOfDay = getStartOfUtcDayIso();
    const [{ data: userRows }, { data: bookRows }] = await Promise.all([
      client.from("ai_generations").select("estimated_cost_usd, status, task_type, created_at").eq("user_id", userId).gte("created_at", startOfDay),
      client.from("ai_generations").select("estimated_cost_usd, status, task_type, created_at").eq("user_id", userId).eq("book_id", bookId).gte("created_at", startOfDay)
    ]);
    const uImg = (Array.isArray(userRows) ? userRows : []).filter(
      (r) => r.task_type === "image_generation"
    );
    const bImg = (Array.isArray(bookRows) ? bookRows : []).filter(
      (r) => r.task_type === "image_generation"
    );
    const userImageCostTodayUsd = uImg.reduce(
      (sum, r) => sum + (typeof r.estimated_cost_usd === "number" ? r.estimated_cost_usd : 0),
      0
    );
    return {
      userImagesToday: uImg.length,
      bookImagesToday: bImg.length,
      userImageCostTodayUsd: Math.round(userImageCostTodayUsd * 1e5) / 1e5
    };
  }
  async function attachSignedUrls(client, rows) {
    const bucket = getServerConfig().assetsBucket;
    if (!client.storage || typeof client.storage.from !== "function") return rows;
    return Promise.all(
      rows.map(async (row) => {
        const path3 = typeof row.storage_path === "string" ? row.storage_path : "";
        if (!path3) return { ...row, signed_url: null };
        try {
          const { data } = await client.storage.from(bucket).createSignedUrl(path3, 3600);
          return { ...row, signed_url: data?.signedUrl ?? null };
        } catch {
          return { ...row, signed_url: null };
        }
      })
    );
  }
  app.get("/api/books/:id/illustrations/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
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
      usage
    ] = await Promise.all([
      client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("writer_drafts").select("id, plan_page_id, version_number, status, is_current_accepted, structured_content, plain_text_summary").eq("book_id", idParsed.data).eq("user_id", req.user.id).eq("is_current_accepted", true),
      client.from("illustration_collections").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }),
      client.from("illustration_styles").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }),
      client.from("character_visual_references").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }),
      client.from("illustrations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }),
      fetchDailyImageUsage(client, req.user.id, idParsed.data)
    ]);
    const enrichedIllustrations = await attachSignedUrls(
      client,
      Array.isArray(illustrations) ? illustrations : []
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
        licensingNotice: publicCfg.providers.image.licensingNotice
      },
      usage: { ...usage, ...limitStatus.limits }
    });
  });
  app.get("/api/books/:id/illustrations/collections", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("illustration_collections").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ collections: data ?? [] });
  });
  app.post("/api/books/:id/illustrations/collections", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = illustrationCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("illustration_collections").insert({ ...parsed.data, book_id: idParsed.data, user_id: req.user.id }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "create_failed", message: "Could not create collection." });
      return;
    }
    res.status(201).json({ collection: data });
  });
  app.get("/api/books/:id/illustrations/styles", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("illustration_styles").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ styles: data ?? [] });
  });
  app.post("/api/books/:id/illustrations/styles", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = illustrationStyleInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("illustration_styles").insert({ ...parsed.data, book_id: idParsed.data, user_id: req.user.id }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "create_failed", message: "Could not save style profile." });
      return;
    }
    res.status(201).json({ style: data });
  });
  app.patch(
    "/api/books/:id/illustrations/styles/:styleId",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const styleParsed = uuidParamSchema.safeParse(req.params.styleId);
      if (!idParsed.success || !styleParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = illustrationStyleInputSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.from("illustration_styles").update(parsed.data).eq("id", styleParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
      if (error || !data) {
        res.status(404).json({ error: "not_found", message: "Style profile not found." });
        return;
      }
      res.json({ style: data });
    }
  );
  app.get("/api/books/:id/illustrations/character-references", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("character_visual_references").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ characterReferences: data ?? [] });
  });
  app.post(
    "/api/books/:id/illustrations/character-references",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = characterVisualRefInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!ownedBook) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: existingRefs } = await client.from("character_visual_references").select("id, version_number").eq("book_id", idParsed.data).eq("character_key", parsed.data.character_key).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
      const latest = Array.isArray(existingRefs) && existingRefs[0] ? existingRefs[0] : null;
      const nextVersion = latest ? latest.version_number + 1 : 1;
      const { data, error } = await client.from("character_visual_references").insert({
        ...parsed.data,
        book_id: idParsed.data,
        user_id: req.user.id,
        version_number: nextVersion,
        parent_ref_id: parsed.data.parent_ref_id ?? latest?.id ?? null,
        approval_status: "draft",
        is_current_approved: false,
        provenance: "human_created"
      }).select("*").single();
      if (error || !data) {
        res.status(500).json({ error: "create_failed", message: "Could not save character reference version." });
        return;
      }
      res.status(201).json({ characterReference: data });
    }
  );
  app.post(
    "/api/books/:id/illustrations/character-references/:refId/approve",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const refParsed = uuidParamSchema.safeParse(req.params.refId);
      if (!idParsed.success || !refParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("approve_character_reference", {
        p_book_id: idParsed.data,
        p_ref_id: refParsed.data
      });
      if (error || !data) {
        res.status(404).json({ error: "approve_failed", message: error?.message || "Character reference not found." });
        return;
      }
      res.json({ characterReference: data });
    }
  );
  app.get("/api/books/:id/illustrations", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("illustrations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    let list = Array.isArray(data) ? data : [];
    const { plan_page_id, character_key, asset_kind, approval_status, collection_id, q } = req.query;
    if (typeof plan_page_id === "string" && plan_page_id) {
      list = list.filter((r) => r.plan_page_id === plan_page_id);
    }
    if (typeof character_key === "string" && character_key) {
      list = list.filter((r) => r.character_key === character_key);
    }
    if (typeof asset_kind === "string" && asset_kind) {
      list = list.filter((r) => r.asset_kind === asset_kind);
    }
    if (typeof approval_status === "string" && approval_status) {
      list = list.filter((r) => r.approval_status === approval_status);
    }
    if (typeof collection_id === "string" && collection_id) {
      list = list.filter((r) => r.collection_id === collection_id);
    }
    if (typeof q === "string" && q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter(
        (r) => String(r.title ?? "").toLowerCase().includes(needle) || String(r.prompt ?? "").toLowerCase().includes(needle)
      );
    }
    const enriched = await attachSignedUrls(client, list);
    res.json({ illustrations: enriched });
  });
  app.post(
    "/api/books/:id/illustrations/upload",
    uploadJsonParser,
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
        return;
      }
      const parsed = illustrationUploadRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "validation_failed",
          message: "Invalid illustration upload payload.",
          issues: parsed.error.flatten().fieldErrors
        });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      if (parsed.data.collection_id) {
        const { data: col } = await client.from("illustration_collections").select("id").eq("id", parsed.data.collection_id).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!col) {
          res.status(404).json({ error: "collection_not_found", message: "Collection does not belong to this book." });
          return;
        }
      }
      let versionGroupId = crypto4.randomUUID();
      let nextVersion = 1;
      if (parsed.data.parent_illustration_id) {
        const { data: parent } = await client.from("illustrations").select("id, version_group_id, version_number").eq("id", parsed.data.parent_illustration_id).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!parent) {
          res.status(404).json({ error: "parent_not_found", message: "Parent illustration does not belong to this book." });
          return;
        }
        versionGroupId = String(parent.version_group_id || parent.id);
        const { data: groupRows } = await client.from("illustrations").select("version_number").eq("book_id", idParsed.data).eq("version_group_id", versionGroupId).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
        nextVersion = Array.isArray(groupRows) && groupRows[0]?.version_number ? groupRows[0].version_number + 1 : 2;
      }
      const cleanBase64 = parsed.data.base64_data.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
      const bytes = Buffer.from(cleanBase64, "base64");
      const liveCfg = getServerConfig();
      const inspected = inspectImageBytes(bytes, parsed.data.mime_type, liveCfg.aiImageMaxUploadBytes);
      if (!inspected.valid || !inspected.detectedMimeType || !inspected.widthPx || !inspected.heightPx) {
        res.status(400).json({
          error: "invalid_image_file",
          message: inspected.error ?? "Uploaded image failed binary integrity checks."
        });
        return;
      }
      const sha256Hash = computeSha256Hex(bytes);
      const { data: hashRows } = await client.from("illustrations").select("sha256_hash").eq("book_id", idParsed.data).eq("user_id", req.user.id);
      const existingHashes = (Array.isArray(hashRows) ? hashRows : []).map((r) => r.sha256_hash).filter((h) => Boolean(h));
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
        maxUploadBytes: liveCfg.aiImageMaxUploadBytes
      });
      const storagePath = buildSafeStorageObjectPath(
        req.user.id,
        idParsed.data,
        versionGroupId,
        nextVersion,
        inspected.detectedMimeType
      );
      if (client.storage && typeof client.storage.from === "function") {
        const { error: uploadErr } = await client.storage.from(liveCfg.assetsBucket).upload(storagePath, bytes, {
          contentType: inspected.detectedMimeType,
          upsert: false
        });
        if (uploadErr) {
          res.status(502).json({
            error: "storage_upload_failed",
            message: "Could not store illustration in private Supabase Storage."
          });
          return;
        }
      }
      const { data: created, error } = await client.from("illustrations").insert({
        book_id: idParsed.data,
        user_id: req.user.id,
        plan_page_id: parsed.data.plan_page_id ?? null,
        collection_id: parsed.data.collection_id ?? null,
        style_id: parsed.data.style_id ?? null,
        character_ref_id: parsed.data.character_ref_id ?? null,
        character_key: parsed.data.character_key ?? null,
        title: parsed.data.title,
        prompt: parsed.data.prompt,
        negative_prompt: parsed.data.negative_prompt,
        provider: "manual_upload",
        model_name: "human_upload",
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
        action_type: "upload",
        approval_status: "draft",
        is_current_approved: false,
        provenance: "human_created",
        validation_report: validationReport,
        sha256_hash: sha256Hash,
        tags: parsed.data.tags
      }).select("*").single();
      if (error || !created) {
        res.status(500).json({ error: "illustration_save_failed", message: "Could not record uploaded illustration." });
        return;
      }
      const [enriched] = await attachSignedUrls(client, [created]);
      res.status(201).json({ illustration: enriched, validationReport });
    }
  );
  app.post(
    "/api/books/:id/illustrations/generate",
    imageGenerationLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
        return;
      }
      const parsed = illustrationGenerateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "validation_failed",
          message: "Invalid illustration generation request.",
          issues: parsed.error.flatten().fieldErrors
        });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      if (parsed.data.plan_page_id) {
        const { data: plan } = await client.from("book_plans").select("pages").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        const planPages = Array.isArray(plan?.pages) ? plan.pages : [];
        if (!planPages.some((p) => p.id === parsed.data.plan_page_id)) {
          res.status(404).json({
            error: "plan_page_not_found",
            message: "The requested page does not belong to this book\u2019s plan."
          });
          return;
        }
      }
      const usage = await fetchDailyImageUsage(client, req.user.id, idParsed.data);
      const limitCheck = evaluateImageUsageLimits(usage);
      if (!limitCheck.allowed) {
        res.status(429).json({
          error: limitCheck.error,
          message: limitCheck.message,
          usage: { ...usage, ...limitCheck.limits }
        });
        return;
      }
      const adapter = getImageProvider();
      if (!adapter.isConfigured()) {
        res.status(503).json({
          error: "provider_not_configured",
          message: "No AI image provider is configured on the server (set AI_IMAGE_PROVIDER=gemini and a paid GEMINI_API_KEY / AI_IMAGE_API_KEY). Manual image upload works without any paid API."
        });
        return;
      }
      let styleRow = null;
      if (parsed.data.style_id) {
        const { data: st } = await client.from("illustration_styles").select("*").eq("id", parsed.data.style_id).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!st) {
          res.status(404).json({ error: "style_not_found", message: "Style profile does not belong to this book." });
          return;
        }
        styleRow = st;
      }
      let charRefRow = null;
      if (parsed.data.character_ref_id) {
        const { data: cr } = await client.from("character_visual_references").select("*").eq("id", parsed.data.character_ref_id).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!cr) {
          res.status(404).json({ error: "character_ref_not_found", message: "Character reference does not belong to this book." });
          return;
        }
        charRefRow = cr;
      }
      let versionGroupId = crypto4.randomUUID();
      let nextVersion = 1;
      let referenceImage = null;
      const liveCfg = getServerConfig();
      if (parsed.data.parent_illustration_id) {
        const { data: parent } = await client.from("illustrations").select("*").eq("id", parsed.data.parent_illustration_id).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!parent) {
          res.status(404).json({ error: "parent_not_found", message: "Parent illustration does not belong to this book." });
          return;
        }
        versionGroupId = String(parent.version_group_id || parent.id);
        const { data: groupRows } = await client.from("illustrations").select("version_number").eq("book_id", idParsed.data).eq("version_group_id", versionGroupId).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(1);
        nextVersion = Array.isArray(groupRows) && groupRows[0]?.version_number ? groupRows[0].version_number + 1 : 2;
        if (parsed.data.action !== "generate" && parsed.data.action !== "regenerate" && parsed.data.action !== "alternative" && typeof parent.storage_path === "string" && client.storage && typeof client.storage.from === "function") {
          try {
            const { data: blob } = await client.storage.from(liveCfg.assetsBucket).download(parent.storage_path);
            if (blob && typeof blob.arrayBuffer === "function") {
              const buf = Buffer.from(await blob.arrayBuffer());
              const check = inspectImageBytes(buf, void 0, liveCfg.aiImageMaxUploadBytes);
              if (check.valid && check.detectedMimeType) {
                referenceImage = {
                  base64Data: buf.toString("base64"),
                  mimeType: check.detectedMimeType
                };
              }
            }
          } catch {
          }
        }
      }
      const { data: hashRows } = await client.from("illustrations").select("sha256_hash").eq("book_id", idParsed.data).eq("user_id", req.user.id);
      const existingHashes = (Array.isArray(hashRows) ? hashRows : []).map((r) => r.sha256_hash).filter((h) => Boolean(h));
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
          style: styleRow,
          characterRef: charRefRow,
          referenceImage,
          existingHashesInBook: existingHashes
        });
        const storagePath = buildSafeStorageObjectPath(
          req.user.id,
          idParsed.data,
          versionGroupId,
          nextVersion,
          result.mimeType
        );
        if (client.storage && typeof client.storage.from === "function") {
          const { error: uploadErr } = await client.storage.from(liveCfg.assetsBucket).upload(storagePath, result.bytes, {
            contentType: result.mimeType,
            upsert: false
          });
          if (uploadErr) {
            res.status(502).json({
              error: "storage_upload_failed",
              message: "Generated illustration could not be stored in private Supabase Storage."
            });
            return;
          }
        }
        const { data: genRow } = await client.from("ai_generations").insert({
          user_id: req.user.id,
          book_id: idParsed.data,
          task_type: "image_generation",
          action_type: parsed.data.action,
          plan_page_id: parsed.data.plan_page_id ?? null,
          provider: result.provider,
          model_name: result.model,
          prompt_summary: `${parsed.data.title} (${parsed.data.action}, ${parsed.data.aspect_ratio}, ${parsed.data.image_size})`,
          estimated_cost_usd: result.estimatedCostUsd,
          duration_ms: result.durationMs,
          safety_status: result.validationReport.status,
          status: "completed",
          output_metadata: {
            width_px: result.widthPx,
            height_px: result.heightPx,
            mime_type: result.mimeType,
            attempts: result.attempts
          }
        }).select("*").single();
        const { data: created, error: saveErr } = await client.from("illustrations").insert({
          book_id: idParsed.data,
          user_id: req.user.id,
          plan_page_id: parsed.data.plan_page_id ?? null,
          collection_id: parsed.data.collection_id ?? null,
          style_id: parsed.data.style_id ?? null,
          style_snapshot: styleRow ? { ...styleRow } : {},
          character_ref_id: parsed.data.character_ref_id ?? null,
          character_key: parsed.data.character_key ?? charRefRow?.character_key ?? null,
          title: parsed.data.title,
          prompt: result.composedPrompt,
          negative_prompt: result.composedNegativePrompt,
          prompt_spec: parsed.data.prompt_spec,
          style_preset: String(styleRow?.name ?? ""),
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
          approval_status: "draft",
          is_current_approved: false,
          provenance: "ai_generated",
          validation_report: result.validationReport,
          sha256_hash: result.sha256Hash,
          generation_id: genRow?.id ?? null,
          tags: parsed.data.tags
        }).select("*").single();
        if (saveErr || !created) {
          res.status(500).json({ error: "illustration_save_failed", message: "Generated image metadata could not be saved." });
          return;
        }
        const [enriched] = await attachSignedUrls(client, [created]);
        res.status(201).json({
          illustration: enriched,
          generation: genRow ?? null,
          validationReport: result.validationReport
        });
      } catch (err) {
        const provErr = err instanceof ImageProviderError ? err : new ImageProviderError(
          "provider_unavailable",
          "The AI image provider encountered an unexpected error.",
          502
        );
        await client.from("ai_generations").insert({
          user_id: req.user.id,
          book_id: idParsed.data,
          task_type: "image_generation",
          action_type: parsed.data.action,
          plan_page_id: parsed.data.plan_page_id ?? null,
          provider: adapter.name,
          model_name: adapter.model,
          prompt_summary: `Failed: ${parsed.data.title} (${parsed.data.action})`,
          safety_status: "pending",
          status: "failed",
          error_code: provErr.code,
          error_message: provErr.message
        });
        res.status(provErr.statusCode).json({ error: provErr.code, message: provErr.message });
      }
    }
  );
  app.post(
    "/api/books/:id/illustrations/:illustrationId/status",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = illustrationStatusActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
        return;
      }
      const { data: ill } = await client.from("illustrations").select("*").eq("id", illParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!ill) {
        res.status(404).json({ error: "not_found", message: "Illustration not found or access denied." });
        return;
      }
      if (parsed.data.action === "reject" || parsed.data.action === "in_review") {
        const nextStatus = parsed.data.action === "reject" ? "rejected" : "in_review";
        const { data: updated, error } = await client.from("illustrations").update({ approval_status: nextStatus, is_current_approved: false }).eq("id", ill.id).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
        if (error || !updated) {
          res.status(500).json({ error: "update_failed" });
          return;
        }
        res.json({ illustration: updated });
        return;
      }
      if ((ill.validation_report?.errorCount ?? 0) > 0) {
        res.status(422).json({
          error: "image_qc_failed",
          message: "This illustration has unresolved technical QC errors and cannot be approved.",
          validationReport: ill.validation_report
        });
        return;
      }
      const targetPlanPageId = parsed.data.plan_page_id ?? ill.plan_page_id ?? null;
      const placementMode = parsed.data.placement_mode ?? ill.placement_mode ?? "half_page";
      let pageNumber = 1;
      let pageTitle = ill.title;
      if (targetPlanPageId) {
        const { data: plan } = await client.from("book_plans").select("pages").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        const planPage = (Array.isArray(plan?.pages) ? plan.pages : []).find(
          (p) => p.id === targetPlanPageId
        );
        if (!planPage) {
          res.status(404).json({
            error: "plan_page_not_found",
            message: "The requested page does not belong to this book\u2019s plan."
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
        bleedConfig: book.bleed_config === "bleed" ? "bleed" : "no_bleed",
        marginIn,
        placementMode,
        widthPx: typeof ill.width_px === "number" ? ill.width_px : null,
        heightPx: typeof ill.height_px === "number" ? ill.height_px : null
      });
      const { data: rpcResult, error: rpcError } = await client.rpc("accept_illustration_to_page", {
        p_book_id: idParsed.data,
        p_illustration_id: ill.id,
        p_plan_page_id: targetPlanPageId,
        p_page_number: pageNumber,
        p_page_title: pageTitle,
        p_placement_mode: placementMode,
        p_element: targetPlanPageId ? element : null
      });
      if (rpcError || !rpcResult) {
        res.status(500).json({ error: "approve_failed", message: rpcError?.message || "Could not approve illustration." });
        return;
      }
      res.json(rpcResult);
    }
  );
  app.post(
    "/api/books/:id/illustrations/:illustrationId/signed-url",
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: ill } = await client.from("illustrations").select("id, storage_path").eq("id", illParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!ill) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const { data, error } = await client.storage.from(getServerConfig().assetsBucket).createSignedUrl(ill.storage_path, 3600);
      if (error || !data?.signedUrl) {
        res.status(502).json({ error: "signed_url_failed", message: "Could not generate signed URL." });
        return;
      }
      res.json({ signedUrl: data.signedUrl, expiresInSeconds: 3600 });
    }
  );
  app.delete(
    "/api/books/:id/illustrations/:illustrationId",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const illParsed = uuidParamSchema.safeParse(req.params.illustrationId);
      if (!idParsed.success || !illParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: ill } = await client.from("illustrations").select("id, storage_path, approval_status, is_current_approved").eq("id", illParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!ill) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      if (ill.approval_status === "approved" || ill.is_current_approved) {
        res.status(409).json({
          error: "cannot_delete_approved",
          message: "Approved illustrations cannot be deleted directly. Reject or supersede with a new version first."
        });
        return;
      }
      const { error } = await client.from("illustrations").delete().eq("id", ill.id).eq("book_id", idParsed.data).eq("user_id", req.user.id);
      if (error) {
        res.status(500).json({ error: "delete_failed" });
        return;
      }
      if (client.storage && typeof client.storage.from === "function" && ill.storage_path) {
        await client.storage.from(getServerConfig().assetsBucket).remove([ill.storage_path]).catch(() => void 0);
      }
      res.json({ ok: true });
    }
  );
  app.get("/api/books/:id/illustrations/usage", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: ownedBook } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!ownedBook) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const [usage, { data: history }] = await Promise.all([
      fetchDailyImageUsage(client, req.user.id, idParsed.data),
      client.from("ai_generations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(50)
    ]);
    const imageHistory = (Array.isArray(history) ? history : []).filter(
      (r) => r.task_type === "image_generation"
    );
    const limitStatus = evaluateImageUsageLimits(usage);
    res.json({
      usage: { ...usage, ...limitStatus.limits },
      provider: getImageProviderDescriptor(),
      history: imageHistory
    });
  });
  function extractKdpSpec(book) {
    return {
      book_format: book.book_format ?? "paperback",
      interior_type: book.interior_type ?? "black_and_white",
      paper_type: book.paper_type ?? "white",
      ink_type: book.ink_type ?? "black",
      trim_size: book.trim_size ?? "8.5x11",
      target_page_count: Number(book.target_page_count ?? 80),
      bleed_config: book.bleed_config === "bleed" ? "bleed" : "no_bleed"
    };
  }
  async function renumberRemainingPages(client, bookId, userId) {
    const { data: rows } = await client.from("book_pages").select("id, page_number").eq("book_id", bookId).eq("user_id", userId).order("page_number", { ascending: true });
    if (!Array.isArray(rows) || rows.length === 0) return;
    for (let i = 0; i < rows.length; i += 1) {
      await client.from("book_pages").update({ page_number: 1e5 + i + 1 }).eq("id", rows[i].id).eq("book_id", bookId).eq("user_id", userId);
    }
    for (let i = 0; i < rows.length; i += 1) {
      await client.from("book_pages").update({ page_number: i + 1 }).eq("id", rows[i].id).eq("book_id", bookId).eq("user_id", userId);
    }
  }
  app.get("/api/books/:id/designer/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id", message: "Invalid book ID." });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const [{ data: pages }, { data: allElements }, { data: illustrations }, { data: templates }] = await Promise.all([
      client.from("book_pages").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("page_number", { ascending: true }),
      client.from("page_elements").select("id, page_id, element_type, z_index, x, y, width, height, rotation, content, style, locked, visible, group_id, name, illustration_id, provenance").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("z_index", { ascending: true }),
      client.from("illustrations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }),
      client.from("templates").select("*").order("created_at", { ascending: false })
    ]);
    const enrichedIllustrations = await attachSignedUrls(
      client,
      Array.isArray(illustrations) ? illustrations : []
    );
    const elementsByPage = {};
    for (const el of Array.isArray(allElements) ? allElements : []) {
      const pid = el.page_id;
      if (!elementsByPage[pid]) elementsByPage[pid] = [];
      elementsByPage[pid].push(el);
    }
    res.json({
      book,
      pages: pages ?? [],
      elementsByPage,
      illustrations: enrichedIllustrations,
      templates: templates ?? [],
      geometry: getPageGeometryPt(extractKdpSpec(book), 1)
    });
  });
  app.get("/api/books/:id/pages", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const { data, error } = await client.from("book_pages").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("page_number", { ascending: true });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ pages: data ?? [] });
  });
  app.post("/api/books/:id/pages", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = pageCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found or access denied." });
      return;
    }
    const illIds = Array.from(
      new Set(
        parsed.data.elements.map((e) => e.illustration_id).filter((v) => typeof v === "string" && v.length > 0)
      )
    );
    if (illIds.length > 0) {
      for (const illId of illIds) {
        const { data: ownedIll } = await client.from("illustrations").select("id").eq("id", illId).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!ownedIll) {
          res.status(404).json({
            error: "illustration_not_found",
            message: "Referenced illustration does not belong to this book."
          });
          return;
        }
      }
    }
    const { data: lastPages } = await client.from("book_pages").select("page_number").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("page_number", { ascending: false }).limit(1);
    const nextNum = Array.isArray(lastPages) && lastPages[0] ? Number(lastPages[0].page_number) + 1 : 1;
    const geom = getPageGeometryPt(extractKdpSpec(book), nextNum, parsed.data.bleed_enabled);
    const { data: page, error: pageErr } = await client.from("book_pages").insert({
      book_id: idParsed.data,
      user_id: req.user.id,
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
      bleed_enabled: parsed.data.bleed_enabled ?? book.bleed_config === "bleed",
      revision_number: 1,
      approval_status: "draft",
      provenance: "human_created"
    }).select("*").single();
    if (pageErr || !page) {
      res.status(500).json({ error: "create_failed", message: "Could not create page." });
      return;
    }
    const insertedElements = [];
    for (let i = 0; i < parsed.data.elements.length; i += 1) {
      const el = parsed.data.elements[i];
      const { data: savedEl } = await client.from("page_elements").insert({
        id: el.id ?? crypto4.randomUUID(),
        page_id: page.id,
        book_id: idParsed.data,
        user_id: req.user.id,
        element_type: el.element_type,
        name: el.name ?? "",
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
        provenance: el.provenance ?? "human_created"
      }).select("*").single();
      if (savedEl) insertedElements.push(savedEl);
    }
    res.status(201).json({ page, elements: insertedElements });
  });
  app.post("/api/books/:id/pages/reorder", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = pageReorderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const uniqueIds = new Set(parsed.data.page_ids);
    if (uniqueIds.size !== parsed.data.page_ids.length) {
      res.status(400).json({ error: "duplicate_page_ids", message: "Page reorder list contains duplicates." });
      return;
    }
    const { data, error } = await client.rpc("reorder_book_pages", {
      p_book_id: idParsed.data,
      p_page_ids: parsed.data.page_ids
    });
    if (error || !data) {
      res.status(400).json({ error: "reorder_failed", message: error?.message || "Could not reorder pages." });
      return;
    }
    res.json(data);
  });
  app.post("/api/books/:id/pages/bulk", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = pageBulkActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (parsed.data.action === "set_status") {
      if (!parsed.data.approval_status) {
        res.status(400).json({ error: "missing_status", message: "approval_status is required." });
        return;
      }
      for (const pid of parsed.data.page_ids) {
        await client.from("book_pages").update({ approval_status: parsed.data.approval_status }).eq("id", pid).eq("book_id", idParsed.data).eq("user_id", req.user.id);
      }
      res.json({ ok: true, count: parsed.data.page_ids.length });
      return;
    }
    if (parsed.data.action === "duplicate") {
      const created = [];
      for (const pid of parsed.data.page_ids) {
        const { data } = await client.rpc("duplicate_book_page", {
          p_book_id: idParsed.data,
          p_page_id: pid
        });
        if (data) created.push(data);
      }
      res.json({ ok: true, duplicated: created });
      return;
    }
    for (const pid of parsed.data.page_ids) {
      await client.from("book_pages").delete().eq("id", pid).eq("book_id", idParsed.data).eq("user_id", req.user.id);
    }
    await renumberRemainingPages(client, idParsed.data, req.user.id);
    res.json({ ok: true, deletedCount: parsed.data.page_ids.length });
  });
  app.get("/api/books/:id/pages/:pageId", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
    if (!idParsed.success || !pageParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const [{ data: book }, { data: page }, { data: elements }] = await Promise.all([
      client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("book_pages").select("*").eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("page_elements").select("*").eq("page_id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).order("z_index", { ascending: true })
    ]);
    if (!book || !page) {
      res.status(404).json({ error: "not_found", message: "Page not found or access denied." });
      return;
    }
    const validationReport = validatePageLayout({
      spec: extractKdpSpec(book),
      pageNumber: Number(page.page_number ?? 1),
      bleedOverride: page.bleed_enabled,
      storedWidthPt: typeof page.page_width_pt === "number" ? page.page_width_pt : null,
      storedHeightPt: typeof page.page_height_pt === "number" ? page.page_height_pt : null,
      elements: Array.isArray(elements) ? elements : []
    });
    res.json({ page, elements: elements ?? [], validationReport });
  });
  app.put(
    "/api/books/:id/pages/:pageId/layout",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = pageSaveLayoutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "validation_failed",
          message: "Page layout payload failed validation.",
          issues: parsed.error.flatten().fieldErrors
        });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const [{ data: book }, { data: existingPage }] = await Promise.all([
        client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
        client.from("book_pages").select("*").eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle()
      ]);
      if (!book || !existingPage) {
        res.status(404).json({ error: "not_found", message: "Page not found or access denied." });
        return;
      }
      const illIds = Array.from(
        new Set(
          parsed.data.elements.map((e) => e.illustration_id).filter((v) => typeof v === "string" && v.length > 0)
        )
      );
      for (const illId of illIds) {
        const { data: ownedIll } = await client.from("illustrations").select("id").eq("id", illId).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        if (!ownedIll) {
          res.status(404).json({
            error: "illustration_not_found",
            message: "Cannot reference an illustration from another book or user."
          });
          return;
        }
      }
      const normalizedEls = parsed.data.elements.map((el, idx) => ({
        ...el,
        id: el.id ?? crypto4.randomUUID(),
        z_index: Number.isInteger(el.z_index) ? el.z_index : idx
      }));
      const geom = getPageGeometryPt(
        extractKdpSpec(book),
        Number(existingPage.page_number ?? 1),
        parsed.data.page_patch.bleed_enabled ?? existingPage.bleed_enabled
      );
      const validationReport = validatePageLayout({
        spec: extractKdpSpec(book),
        pageNumber: Number(existingPage.page_number ?? 1),
        bleedOverride: parsed.data.page_patch.bleed_enabled ?? existingPage.bleed_enabled,
        storedWidthPt: parsed.data.page_patch.page_width_pt ?? geom.trimWidthPt,
        storedHeightPt: parsed.data.page_patch.page_height_pt ?? geom.trimHeightPt,
        elements: normalizedEls
      });
      const patchToSave = {
        ...parsed.data.page_patch,
        page_width_pt: parsed.data.page_patch.page_width_pt ?? geom.trimWidthPt,
        page_height_pt: parsed.data.page_patch.page_height_pt ?? geom.trimHeightPt,
        validation_report: validationReport
      };
      const { data: saved, error: rpcErr } = await client.rpc("save_page_layout", {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_expected_revision: parsed.data.expected_revision ?? null,
        p_page_patch: patchToSave,
        p_elements: normalizedEls
      });
      if (rpcErr) {
        const msg = rpcErr.message || "";
        if (rpcErr.code === "40001" || /revision conflict/i.test(msg)) {
          const [{ data: latestPage }, { data: latestEls }] = await Promise.all([
            client.from("book_pages").select("*").eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
            client.from("page_elements").select("*").eq("page_id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).order("z_index", { ascending: true })
          ]);
          res.status(409).json({
            error: "revision_conflict",
            message: "This page was modified in another tab or session. Reload the latest version or choose to keep your edits as a new version.",
            currentPage: latestPage ?? null,
            currentElements: latestEls ?? []
          });
          return;
        }
        res.status(500).json({ error: "save_failed", message: msg || "Could not save page layout." });
        return;
      }
      res.json({
        ...saved,
        validationReport
      });
    }
  );
  app.post(
    "/api/books/:id/pages/:pageId/duplicate",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("duplicate_book_page", {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data
      });
      if (error || !data) {
        res.status(404).json({ error: "duplicate_failed", message: error?.message || "Page not found." });
        return;
      }
      res.status(201).json(data);
    }
  );
  app.delete(
    "/api/books/:id/pages/:pageId",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: existing } = await client.from("book_pages").select("id").eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!existing) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const { error } = await client.from("book_pages").delete().eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id);
      if (error) {
        res.status(500).json({ error: "delete_failed" });
        return;
      }
      await renumberRemainingPages(client, idParsed.data, req.user.id);
      res.json({ ok: true });
    }
  );
  app.post(
    "/api/books/:id/pages/:pageId/validate",
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const [{ data: book }, { data: page }, { data: elements }] = await Promise.all([
        client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
        client.from("book_pages").select("*").eq("id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
        client.from("page_elements").select("*").eq("page_id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id)
      ]);
      if (!book || !page) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const report = validatePageLayout({
        spec: extractKdpSpec(book),
        pageNumber: Number(page.page_number ?? 1),
        bleedOverride: page.bleed_enabled,
        storedWidthPt: typeof page.page_width_pt === "number" ? page.page_width_pt : null,
        storedHeightPt: typeof page.page_height_pt === "number" ? page.page_height_pt : null,
        elements: Array.isArray(elements) ? elements : []
      });
      res.json({ validationReport: report });
    }
  );
  app.get("/api/books/:id/pages/:pageId/versions", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
    if (!idParsed.success || !pageParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("page_versions").select("*").eq("page_id", pageParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ versions: data ?? [] });
  });
  app.post(
    "/api/books/:id/pages/:pageId/versions",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      if (!idParsed.success || !pageParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = pageVersionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("create_page_version", {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_label: parsed.data.label,
        p_summary: parsed.data.summary,
        p_version_kind: parsed.data.version_kind
      });
      if (error || !data) {
        res.status(404).json({ error: "version_create_failed", message: error?.message || "Page not found." });
        return;
      }
      res.status(201).json({ version: data });
    }
  );
  app.post(
    "/api/books/:id/pages/:pageId/versions/:versionId/restore",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const pageParsed = uuidParamSchema.safeParse(req.params.pageId);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !pageParsed.success || !verParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("restore_page_version", {
        p_book_id: idParsed.data,
        p_page_id: pageParsed.data,
        p_version_id: verParsed.data
      });
      if (error || !data) {
        res.status(404).json({ error: "restore_failed", message: error?.message || "Version not found." });
        return;
      }
      res.json(data);
    }
  );
  app.get("/api/templates", auth, async (req, res) => {
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("templates").select("*").order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ templates: data ?? [] });
  });
  app.post("/api/templates", writeLimiter, auth, async (req, res) => {
    const parsed = customTemplateCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("templates").insert({
      user_id: req.user.id,
      name: parsed.data.name,
      description: parsed.data.description,
      category: parsed.data.category,
      page_type: parsed.data.page_type,
      trim_size: parsed.data.trim_size,
      layout_schema: parsed.data.layout_schema,
      is_system: false
    }).select("*").single();
    if (error || !data) {
      res.status(500).json({ error: "create_failed", message: "Could not save template." });
      return;
    }
    res.status(201).json({ template: data });
  });
  app.delete("/api/templates/:templateId", writeLimiter, auth, async (req, res) => {
    const tplParsed = uuidParamSchema.safeParse(req.params.templateId);
    if (!tplParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { error } = await client.from("templates").delete().eq("id", tplParsed.data).eq("user_id", req.user.id).eq("is_system", false);
    if (error) {
      res.status(500).json({ error: "delete_failed" });
      return;
    }
    res.json({ ok: true });
  });
  const localPdfRequestSchema = z9.object({
    export_type: z9.enum(["interior_pdf", "cover_pdf"]),
    include_proof_guides: z9.boolean().optional().default(false),
    page_count_override: z9.number().int().min(24).max(828).nullable().optional(),
    reading_direction: readingDirectionEnum.optional().default("ltr"),
    creation_date: z9.string().datetime().optional(),
    book: z9.object({
      title: z9.string().trim().min(1).max(200),
      subtitle: z9.string().max(300).optional(),
      description: z9.string().max(2e3).optional(),
      author_name: z9.string().max(160).optional(),
      publisher_name: z9.string().max(160).optional(),
      keywords: z9.array(z9.string().max(80)).max(20).optional(),
      book_format: z9.enum(["paperback", "hardcover", "ebook"]),
      interior_type: z9.enum(["black_and_white", "standard_color", "premium_color"]),
      paper_type: z9.enum(["white", "cream"]),
      ink_type: z9.enum(["black", "color"]),
      trim_size: z9.string().min(1).max(40),
      target_page_count: z9.number().int().min(24).max(828),
      bleed_config: z9.enum(["no_bleed", "bleed"])
    }),
    pages: z9.array(
      z9.object({
        id: z9.string().min(1).max(120),
        page_number: z9.number().int().min(1).max(828),
        title: z9.string().max(200).optional(),
        bleed_enabled: z9.boolean().nullable().optional(),
        background_spec: z9.record(z9.string(), z9.unknown()).nullable().optional()
      })
    ).max(828).optional().default([]),
    elementsByPage: z9.record(z9.string(), z9.array(z9.record(z9.string(), z9.unknown()))).optional().default({}),
    cover: z9.object({
      background_spec: coverBackgroundSchema.optional(),
      elements: z9.array(coverElementSchema).max(120).optional(),
      include_barcode_zone: z9.boolean().optional()
    }).optional(),
    images: z9.array(
      z9.object({
        id: z9.string().min(1).max(120),
        mimeType: z9.string().min(1).max(80),
        base64: z9.string().min(1).max(15e6),
        widthPx: z9.number().int().positive().nullable().optional(),
        heightPx: z9.number().int().positive().nullable().optional(),
        title: z9.string().max(160).optional()
      })
    ).max(40).optional().default([])
  }).strict();
  function slugifyExportFileName(title, exportType, versionNumber) {
    const clean = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
    const kind = exportType === "cover_pdf" ? "cover" : "interior";
    return `${clean || "myboo-book"}-${kind}-v${versionNumber}.pdf`;
  }
  function bookToKdpSpec(book) {
    return {
      book_format: book.book_format || "paperback",
      interior_type: book.interior_type || "black_and_white",
      paper_type: book.paper_type || "white",
      ink_type: book.ink_type || "black",
      trim_size: typeof book.trim_size === "string" ? book.trim_size : "8.5x11",
      target_page_count: Number(book.target_page_count) || 80,
      bleed_config: book.bleed_config || "no_bleed"
    };
  }
  function bookToPdfInput(book) {
    return {
      title: typeof book.title === "string" ? book.title : "Untitled Book",
      subtitle: typeof book.subtitle === "string" ? book.subtitle : "",
      author_name: typeof book.author_name === "string" ? book.author_name : "",
      publisher_name: typeof book.publisher_name === "string" ? book.publisher_name : "",
      keywords: Array.isArray(book.keywords) ? book.keywords : [],
      ...bookToKdpSpec(book)
    };
  }
  async function loadSignedIllustrationRows(client, bookId) {
    const { data: illustrations } = await client.from("illustrations").select("*").eq("book_id", bookId).order("created_at", { ascending: false });
    const rows = Array.isArray(illustrations) ? illustrations : [];
    const results = [];
    for (const row of rows) {
      let signedUrl = null;
      if (typeof row.storage_path === "string" && row.storage_path) {
        const { data: signed } = await client.storage.from(cfg.assetsBucket).createSignedUrl(row.storage_path, 3600);
        signedUrl = signed?.signedUrl ?? null;
      }
      results.push({ ...row, signed_url: signedUrl });
    }
    return results;
  }
  async function downloadImagesById(client, bookId, neededIds) {
    const map = /* @__PURE__ */ new Map();
    if (neededIds.size === 0) return map;
    const { data: rows } = await client.from("illustrations").select("id, storage_path, mime_type, width_px, height_px, title").eq("book_id", bookId).in("id", Array.from(neededIds));
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row?.storage_path) continue;
      const { data: blob, error } = await client.storage.from(cfg.assetsBucket).download(row.storage_path);
      if (error || !blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      map.set(row.id, {
        id: row.id,
        mimeType: typeof row.mime_type === "string" ? row.mime_type : "application/octet-stream",
        bytes,
        widthPx: typeof row.width_px === "number" ? row.width_px : null,
        heightPx: typeof row.height_px === "number" ? row.height_px : null,
        title: typeof row.title === "string" ? row.title : void 0
      });
    }
    return map;
  }
  app.get("/api/books/:id/cover", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error: bookError } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (bookError || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const [{ data: cover }, { count: pageCount }, illustrations] = await Promise.all([
      client.from("book_covers").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("book_pages").select("id", { count: "exact", head: true }).eq("book_id", idParsed.data).eq("user_id", req.user.id),
      loadSignedIllustrationRows(client, idParsed.data)
    ]);
    const spec = bookToKdpSpec(book);
    const pageCountOverride = cover && typeof cover.page_count_override === "number" ? cover.page_count_override : null;
    const geometry = computeCoverWrapGeometry(spec, pageCountOverride);
    const defaultElements = createDefaultCoverElements(
      {
        title: book.title,
        subtitle: book.subtitle ?? "",
        description: book.description ?? "",
        author_name: book.author_name ?? "",
        publisher_name: book.publisher_name ?? ""
      },
      geometry
    );
    const elementsForReport = cover?.elements ?? defaultElements;
    const validationReport = validateCoverDesign({
      spec,
      elements: elementsForReport,
      includeBarcodeZone: cover ? Boolean(cover.include_barcode_zone) : true,
      pageCountOverride
    });
    res.json({
      cover: cover ?? null,
      geometry,
      validationReport,
      illustrations,
      defaultElements,
      actualPageCount: pageCount ?? 0
    });
  });
  app.put("/api/books/:id/cover", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = coverSaveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error: bookError } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (bookError || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const elementsToSave = parsed.data.elements ?? [];
    const referencedIllustrationIds = Array.from(
      new Set(
        elementsToSave.map((el) => el.illustration_id).filter((id) => typeof id === "string" && id.length > 0)
      )
    );
    if (referencedIllustrationIds.length > 0) {
      const { data: validIlls, error: illErr } = await client.from("illustrations").select("id").eq("book_id", idParsed.data).eq("user_id", req.user.id).in("id", referencedIllustrationIds);
      const validIds = new Set((validIlls ?? []).map((r) => r.id));
      if (illErr || referencedIllustrationIds.some((id) => !validIds.has(id))) {
        res.status(404).json({
          error: "illustration_not_found",
          message: "One or more referenced illustrations do not belong to this book."
        });
        return;
      }
    }
    const spec = bookToKdpSpec(book);
    const { data: existingCover } = await client.from("book_covers").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const effectiveElements = parsed.data.elements ?? existingCover?.elements ?? createDefaultCoverElements(
      {
        title: book.title,
        subtitle: book.subtitle ?? "",
        description: book.description ?? "",
        author_name: book.author_name ?? "",
        publisher_name: book.publisher_name ?? ""
      },
      computeCoverWrapGeometry(spec, parsed.data.page_count_override ?? existingCover?.page_count_override ?? null)
    );
    const effectiveBarcode = parsed.data.include_barcode_zone ?? (existingCover ? Boolean(existingCover.include_barcode_zone) : true);
    const effectivePageOverride = parsed.data.page_count_override !== void 0 ? parsed.data.page_count_override : existingCover?.page_count_override ?? null;
    const validationReport = validateCoverDesign({
      spec,
      elements: effectiveElements,
      includeBarcodeZone: effectiveBarcode,
      pageCountOverride: effectivePageOverride
    });
    const rpcPayload = {
      validation_report: validationReport
    };
    if (parsed.data.title !== void 0) rpcPayload.title = parsed.data.title;
    if (parsed.data.finish !== void 0) rpcPayload.finish = parsed.data.finish;
    if (parsed.data.background_spec !== void 0) rpcPayload.background_spec = parsed.data.background_spec;
    if (parsed.data.elements !== void 0) rpcPayload.elements = parsed.data.elements;
    if (parsed.data.page_count_override !== void 0) {
      rpcPayload.page_count_override = parsed.data.page_count_override;
    }
    if (parsed.data.include_barcode_zone !== void 0) {
      rpcPayload.include_barcode_zone = parsed.data.include_barcode_zone;
    }
    const { data: saved, error: saveError } = await client.rpc("save_book_cover", {
      p_book_id: idParsed.data,
      p_expected_revision: parsed.data.expected_revision ?? null,
      p_payload: rpcPayload
    });
    if (saveError) {
      const code = String(saveError.code ?? "");
      const msg = String(saveError.message ?? "");
      if (code === "40001" || /revision conflict/i.test(msg)) {
        const { data: latest } = await client.from("book_covers").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        res.status(409).json({
          error: "revision_conflict",
          message: "This cover was updated in another session. Review the latest version before saving.",
          currentCover: latest ?? null
        });
        return;
      }
      if (code === "P0002") {
        res.status(404).json({ error: "not_found", message: "Book not found." });
        return;
      }
      res.status(500).json({ error: "save_failed", message: "Could not save cover." });
      return;
    }
    res.json({
      cover: saved,
      validationReport,
      geometry: computeCoverWrapGeometry(spec, effectivePageOverride)
    });
  });
  app.get("/api/books/:id/cover/versions", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.from("cover_versions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    res.json({ versions: data ?? [] });
  });
  app.post("/api/books/:id/cover/versions", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = coverVersionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data, error } = await client.rpc("create_cover_version", {
      p_book_id: idParsed.data,
      p_label: parsed.data.label,
      p_summary: parsed.data.summary ?? "",
      p_version_kind: parsed.data.version_kind ?? "manual"
    });
    if (error || !data) {
      res.status(404).json({ error: "create_failed", message: error?.message || "Cover not found." });
      return;
    }
    res.status(201).json({ version: data });
  });
  app.post(
    "/api/books/:id/cover/versions/:versionId/restore",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !verParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data, error } = await client.rpc("restore_cover_version", {
        p_book_id: idParsed.data,
        p_version_id: verParsed.data
      });
      if (error || !data) {
        res.status(404).json({ error: "restore_failed", message: error?.message || "Cover version not found." });
        return;
      }
      res.json(data);
    }
  );
  app.get("/api/books/:id/production/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const state = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!state) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const { data: exportRows } = await client.from("exports").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    const exportsHistory = (Array.isArray(exportRows) ? exportRows : []).map((row) => ({
      ...row,
      is_outdated: isExportOutdated(
        row,
        state.sourceFingerprint,
        state.latestSourceChangeAt
      ),
      signed_url: null
    }));
    const effPageCount = typeof state.config.page_count_override === "number" && state.config.page_count_override >= 24 ? state.config.page_count_override : Number(state.book.target_page_count ?? Math.max(24, state.pages.length || 24));
    const coverGeom = computeCoverWrapGeometry(
      productionConfigToKdpSpec(state.config, effPageCount),
      state.config.page_count_override
    );
    res.json({
      book: {
        id: state.book.id,
        title: state.book.title,
        subtitle: state.book.subtitle ?? "",
        author_name: state.book.author_name ?? "",
        language: state.book.language ?? "",
        target_page_count: state.book.target_page_count,
        trim_size: state.book.trim_size,
        book_format: state.book.book_format,
        bleed_config: state.book.bleed_config,
        updated_at: state.book.updated_at ?? null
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
        latestExport: exportsHistory.find((e) => e.export_type === "interior_pdf") ?? null
      },
      coverSummary: {
        hasSavedCover: Boolean(state.cover),
        revisionNumber: typeof state.cover?.revision_number === "number" ? state.cover.revision_number : null,
        updatedAt: typeof state.cover?.updated_at === "string" ? state.cover.updated_at : null,
        latestExport: exportsHistory.find((e) => e.export_type === "cover_pdf") ?? null
      },
      exports: exportsHistory,
      disclaimer: "Amazon KDP Print Previewer remains the mandatory final external validation step before publishing. Hardcover wraparound dimensions are calculated estimates."
    });
  });
  app.put("/api/books/:id/production/config", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = productionConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id, target_page_count").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const cfgInput = parsed.data;
    const effPages = typeof cfgInput.page_count_override === "number" && cfgInput.page_count_override >= 24 ? cfgInput.page_count_override : Number(book.target_page_count ?? 24);
    const kdpEval = evaluateKdpSpecs(productionConfigToKdpSpec(cfgInput, effPages));
    if (cfgInput.target_platform === "amazon_kdp" && !kdpEval.isEligible) {
      res.status(422).json({
        error: "unsupported_production_config",
        message: "Selected production configuration is not supported under Amazon KDP print rules.",
        kdpEvaluation: kdpEval
      });
      return;
    }
    const { data: saved, error: upsertErr } = await client.from("production_configs").upsert(
      {
        book_id: idParsed.data,
        user_id: req.user.id,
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
        include_proof_guides_default: cfgInput.include_proof_guides_default
      },
      { onConflict: "book_id" }
    ).select("*").single();
    if (upsertErr || !saved) {
      res.status(500).json({
        error: "config_save_failed",
        message: upsertErr?.message || "Could not save production configuration. Ensure migration 0009 is applied."
      });
      return;
    }
    const refreshed = await loadBookProductionState(client, idParsed.data, req.user.id, cfgInput);
    res.json({
      config: cfgInput,
      saved,
      kdpEvaluation: kdpEval,
      sourceFingerprint: refreshed?.sourceFingerprint ?? null,
      gate: refreshed?.gate ?? null
    });
  });
  app.post("/api/books/:id/production/approve", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = productionApprovalRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Explicit human review and KDP Previewer acknowledgments are required.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const state = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!state) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    if (!state.gate.canApprove || !state.latestQcReport) {
      const code = !state.gate.kdpValid ? "unsupported_production_config" : !state.latestQcReport ? "qc_report_required" : (state.latestQcReport.error_count ?? 0) > 0 || state.latestQcReport.readiness_status === "blocked" ? "qc_blocking_errors" : "qc_report_stale";
      res.status(409).json({
        error: code,
        message: state.gate.blockingReasons[0] ?? "Book is not ready for production approval.",
        gate: state.gate
      });
      return;
    }
    if (parsed.data.qc_report_id && parsed.data.qc_report_id !== state.latestQcReport.id) {
      res.status(409).json({
        error: "qc_report_stale",
        message: "A newer Quality Control report exists. Review the latest report before approving."
      });
      return;
    }
    const { data: approval, error: insertErr } = await client.from("production_approvals").insert({
      book_id: idParsed.data,
      user_id: req.user.id,
      qc_report_id: state.latestQcReport.id,
      source_fingerprint: state.sourceFingerprint,
      production_config_snapshot: state.config,
      source_refs: state.sourceRefs,
      ruleset_version: KDP_RULESET_METADATA.version,
      approval_note: parsed.data.approval_note ?? "",
      approved_by_label: req.user.email ?? req.user.id
    }).select("*").single();
    if (insertErr || !approval) {
      res.status(500).json({
        error: "approval_failed",
        message: insertErr?.message || "Could not record production approval. Ensure migration 0009 is applied."
      });
      return;
    }
    await client.from("project_activities").insert({
      book_id: idParsed.data,
      user_id: req.user.id,
      action: "Production approved for final export",
      summary: `Approved against QC report #${state.latestQcReport.run_number ?? "?"} (${KDP_RULESET_METADATA.version})`,
      metadata: {
        approval_id: approval.id,
        qc_report_id: state.latestQcReport.id,
        source_fingerprint: state.sourceFingerprint
      }
    });
    const refreshed = await loadBookProductionState(client, idParsed.data, req.user.id);
    res.status(201).json({
      approval,
      gate: refreshed?.gate ?? null,
      sourceFingerprint: state.sourceFingerprint
    });
  });
  app.get("/api/books/:id/exports", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const state = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!state) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const { data: rows, error } = await client.from("exports").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false });
    if (error) {
      res.status(500).json({ error: "query_failed" });
      return;
    }
    const exportsWithUrls = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      let signedUrl = null;
      if (row.status === "completed" && typeof row.storage_path === "string" && row.storage_path) {
        const { data: signed } = await client.storage.from(cfg.exportsBucket).createSignedUrl(row.storage_path, 3600);
        signedUrl = signed?.signedUrl ?? null;
      }
      exportsWithUrls.push({
        ...row,
        signed_url: signedUrl,
        is_outdated: isExportOutdated(
          row,
          state.sourceFingerprint,
          state.latestSourceChangeAt
        )
      });
    }
    res.json({ exports: exportsWithUrls, sourceFingerprint: state.sourceFingerprint });
  });
  app.get("/api/books/:id/exports/:exportId/download", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const expParsed = uuidParamSchema.safeParse(req.params.exportId);
    if (!idParsed.success || !expParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: row, error } = await client.from("exports").select("*").eq("id", expParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (error || !row) {
      res.status(404).json({ error: "not_found", message: "Export record not found." });
      return;
    }
    if (row.status !== "completed" || !row.storage_path) {
      res.status(409).json({
        error: "export_not_downloadable",
        message: row.error_message || `Export is in status "${row.status}" and has no downloadable PDF.`
      });
      return;
    }
    const expectedPrefix = `${req.user.id}/${idParsed.data}/`;
    if (typeof row.storage_path !== "string" || !row.storage_path.startsWith(expectedPrefix)) {
      res.status(403).json({ error: "forbidden_storage_path", message: "Export path failed ownership check." });
      return;
    }
    const { data: signed, error: signErr } = await client.storage.from(cfg.exportsBucket).createSignedUrl(row.storage_path, 900);
    if (signErr || !signed?.signedUrl) {
      res.status(502).json({
        error: "signed_url_failed",
        message: "Could not generate authorized download link for this PDF."
      });
      return;
    }
    res.json({
      exportId: row.id,
      fileName: row.file_name || `${row.export_type}-v${row.version_number}.pdf`,
      signedUrl: signed.signedUrl,
      expiresInSeconds: 900,
      checksumSha256: row.checksum_sha256 ?? null
    });
  });
  app.post("/api/books/:id/exports", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = productionExportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const state = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!state) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const {
      export_type,
      mode,
      include_proof_guides,
      page_count_override,
      reading_direction
    } = parsed.data;
    const isFinal = mode === "final";
    const hasReadingDirOverride = reading_direction !== void 0 && reading_direction !== state.config.reading_direction;
    const hasPageOverride = page_count_override !== void 0 && (page_count_override ?? null) !== (state.config.page_count_override ?? null);
    if (isFinal && (hasReadingDirOverride || hasPageOverride)) {
      const fields = [];
      if (hasReadingDirOverride) fields.push("reading_direction");
      if (hasPageOverride) fields.push("page_count_override");
      res.status(422).json({
        error: "unapproved_export_override",
        message: `Final exports cannot override ${fields.join(" or ")}. Save the updated production configuration, re-run Quality Control if needed, and re-approve before exporting a final PDF.`,
        overriddenFields: fields
      });
      return;
    }
    let exportState = state;
    if (!isFinal && (hasReadingDirOverride || hasPageOverride)) {
      const proofConfig = {
        ...state.config,
        ...reading_direction !== void 0 ? { reading_direction } : {},
        ...page_count_override !== void 0 ? { page_count_override: page_count_override ?? null } : {}
      };
      const recomputed = await loadBookProductionState(client, idParsed.data, req.user.id, proofConfig);
      if (!recomputed) {
        res.status(404).json({ error: "not_found", message: "Book not found." });
        return;
      }
      exportState = recomputed;
    }
    const effectiveConfig = exportState.config;
    const effectiveReadingDirection = effectiveConfig.reading_direction;
    if (isFinal) {
      if (include_proof_guides) {
        res.status(422).json({
          error: "proof_guides_in_final",
          message: "Turn off proof guide overlays before generating a final print-ready export."
        });
        return;
      }
      if (!exportState.gate.canExportFinal) {
        const errorCode = exportState.gate.state === "config_invalid" ? "unsupported_production_config" : exportState.gate.state === "qc_missing" ? "qc_report_required" : exportState.gate.state === "qc_blocked" ? "qc_blocking_errors" : exportState.gate.state === "qc_stale" ? "qc_report_stale" : exportState.gate.state === "approval_stale" ? "approval_stale" : "production_approval_required";
        res.status(409).json({
          error: errorCode,
          message: exportState.gate.blockingReasons[0] ?? "Final export is blocked until Quality Control passes and human approval is recorded.",
          gate: exportState.gate
        });
        return;
      }
    }
    const book = exportState.book;
    const bookSpecForPdf = {
      ...bookToPdfInput(book),
      book_format: effectiveConfig.book_format,
      interior_type: effectiveConfig.interior_type,
      paper_type: effectiveConfig.paper_type,
      ink_type: effectiveConfig.ink_type,
      trim_size: effectiveConfig.trim_size,
      bleed_config: effectiveConfig.bleed_config,
      target_page_count: typeof effectiveConfig.page_count_override === "number" && effectiveConfig.page_count_override >= 24 ? effectiveConfig.page_count_override : Number(book.target_page_count ?? 24)
    };
    const createdFromRevision = export_type === "cover_pdf" && typeof exportState.cover?.revision_number === "number" ? exportState.cover.revision_number : null;
    const rpcStart = await client.rpc("start_production_export", {
      p_book_id: idParsed.data,
      p_export_type: export_type,
      p_trim_size: effectiveConfig.trim_size,
      p_production_config: effectiveConfig,
      p_source_fingerprint: exportState.sourceFingerprint,
      p_source_refs: exportState.sourceRefs,
      p_qc_report_id: exportState.latestQcReport?.id ?? null,
      p_approval_id: isFinal ? exportState.latestApproval?.id ?? null : null,
      p_is_final: isFinal,
      p_ruleset_version: KDP_RULESET_METADATA.version,
      p_created_from_revision: createdFromRevision
    });
    const reservedRaw = rpcStart.data;
    if (rpcStart.error || !reservedRaw || typeof reservedRaw.id !== "string" || !reservedRaw.id || typeof reservedRaw.version_number !== "number" || !Number.isInteger(reservedRaw.version_number) || reservedRaw.version_number < 1) {
      const code = String(rpcStart.error?.code ?? "");
      const status = code === "42501" ? 401 : code === "P0002" ? 404 : code === "22023" ? 400 : 503;
      res.status(status).json({
        error: "export_reservation_failed",
        message: rpcStart.error?.message || "Atomic export reservation failed (start_production_export RPC returned no valid reservation). Ensure migration 0009 is applied. No PDF was generated or uploaded."
      });
      return;
    }
    const reservedId = reservedRaw.id;
    const nextVersion = reservedRaw.version_number;
    const expectedStoragePrefix = `${req.user.id}/${idParsed.data}/`;
    const storagePath = typeof reservedRaw.storage_path === "string" && reservedRaw.storage_path.startsWith(expectedStoragePrefix) ? reservedRaw.storage_path : `${req.user.id}/${idParsed.data}/exports/${export_type}-v${nextVersion}.pdf`;
    const fileName = slugifyExportFileName(
      String(book.title ?? "myboo-book"),
      export_type,
      nextVersion
    );
    const recordFailure = async (stage, message, extra) => {
      const payload = {
        file_name: fileName,
        status: "failed",
        failed_stage: stage,
        error_message: message,
        ...extra?.preflightReport ? { preflight_report: extra.preflightReport } : {},
        ...extra?.validationReport ? { validation_report: extra.validationReport } : {}
      };
      await client.from("exports").update(payload).eq("id", reservedId).eq("user_id", req.user.id);
    };
    try {
      let result;
      if (export_type === "interior_pdf") {
        const elementsByPage = {};
        const neededIds = /* @__PURE__ */ new Set();
        for (const el of state.elements) {
          const pid = String(el.page_id ?? "");
          if (!elementsByPage[pid]) elementsByPage[pid] = [];
          elementsByPage[pid].push(el);
          if (typeof el.illustration_id === "string" && el.illustration_id) {
            neededIds.add(el.illustration_id);
          }
        }
        const imagesById = await downloadImagesById(client, idParsed.data, neededIds);
        result = await generateInteriorPdf({
          book: bookSpecForPdf,
          pages: state.pages,
          elementsByPage,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: effectiveReadingDirection,
          creationDate: state.deterministicDate
        });
      } else {
        const effOverride = effectiveConfig.page_count_override ?? state.cover?.page_count_override ?? null;
        const specForCover = productionConfigToKdpSpec(effectiveConfig, bookSpecForPdf.target_page_count);
        const geom = computeCoverWrapGeometry(specForCover, effOverride);
        const bgSpec = state.cover?.background_spec ?? {
          front: "#FAF7F1",
          spine: "#1F1D1A",
          back: "#FAF7F1"
        };
        const coverElements = Array.isArray(state.cover?.elements) && state.cover.elements.length > 0 ? state.cover.elements : createDefaultCoverElements(
          {
            title: String(book.title ?? ""),
            subtitle: String(book.subtitle ?? ""),
            description: String(book.description ?? ""),
            author_name: String(book.author_name ?? ""),
            publisher_name: String(book.publisher_name ?? "")
          },
          geom
        );
        const neededIds = /* @__PURE__ */ new Set();
        for (const el of coverElements) {
          if (typeof el.illustration_id === "string" && el.illustration_id) {
            neededIds.add(el.illustration_id);
          }
        }
        const imagesById = await downloadImagesById(client, idParsed.data, neededIds);
        result = await generateCoverPdf({
          book: bookSpecForPdf,
          backgroundSpec: bgSpec,
          elements: coverElements,
          includeBarcodeZone: state.cover ? Boolean(state.cover.include_barcode_zone) : effectiveConfig.include_barcode_zone,
          pageCountOverride: effOverride,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: effectiveReadingDirection,
          creationDate: state.deterministicDate
        });
      }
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
        isFinalExport: isFinal
      });
      const validationReport = {
        warnings: result.warnings,
        width_in: result.widthIn,
        height_in: result.heightIn,
        embedded_image_count: result.embeddedImageCount,
        skipped_image_count: result.skippedImageCount,
        include_proof_guides,
        reading_direction: effectiveReadingDirection,
        mode: isFinal ? "final" : "proof"
      };
      if (isFinal && preflight.status === "blocked") {
        const blockMsg = preflight.errors[0]?.message ?? "Generated PDF failed preflight validation and cannot be marked final.";
        await recordFailure("preflight", blockMsg, {
          preflightReport: preflight,
          validationReport
        });
        res.status(422).json({
          error: "preflight_blocked",
          message: blockMsg,
          preflight
        });
        return;
      }
      const { error: uploadError } = await client.storage.from(cfg.exportsBucket).upload(storagePath, result.pdfBytes, {
        contentType: "application/pdf",
        upsert: false
      });
      if (uploadError) {
        const msg = "Generated PDF could not be uploaded to private export storage.";
        await recordFailure("storage_upload", msg, {
          preflightReport: preflight,
          validationReport
        });
        res.status(502).json({ error: "storage_upload_failed", message: msg, preflight });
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
        approval_id: isFinal ? exportState.latestApproval?.id ?? null : null,
        preflight_report: preflight,
        validation_report: validationReport,
        is_final: isFinal,
        status: "completed",
        failed_stage: null,
        error_message: null,
        completed_at: (/* @__PURE__ */ new Date()).toISOString()
      };
      const saveRes = await client.from("exports").update(finalFields).eq("id", reservedId).eq("user_id", req.user.id).select("*").single();
      if (saveRes.error || !saveRes.data) {
        res.status(500).json({ error: "record_failed", message: "PDF uploaded but export record could not be saved." });
        return;
      }
      const inserted = saveRes.data;
      const { data: signed } = await client.storage.from(cfg.exportsBucket).createSignedUrl(storagePath, 3600);
      await client.from("project_activities").insert({
        book_id: idParsed.data,
        user_id: req.user.id,
        action: `${isFinal ? "Final" : "Proof"} ${export_type === "cover_pdf" ? "Cover" : "Interior"} PDF exported`,
        summary: `Generated ${fileName} (${result.pageCount} page${result.pageCount === 1 ? "" : "s"}, ${Math.round(result.fileSizeBytes / 1024)} KB, preflight: ${preflight.status})`,
        metadata: {
          export_id: inserted.id,
          version_number: nextVersion,
          sha256: result.sha256,
          mode: isFinal ? "final" : "proof",
          preflight_status: preflight.status,
          source_fingerprint: exportState.sourceFingerprint
        }
      });
      res.status(201).json({
        exportRecord: { ...inserted, signed_url: signed?.signedUrl ?? null, is_outdated: false },
        signedUrl: signed?.signedUrl ?? null,
        warnings: result.warnings,
        preflight
      });
    } catch (err) {
      if (err instanceof PdfUnsupportedTextError) {
        await recordFailure("text_rendering", err.message);
        res.status(422).json({
          error: "unsupported_glyphs",
          message: err.message,
          glyphs: err.glyphs
        });
        return;
      }
      const msg = err instanceof Error ? err.message : "PDF generation failed.";
      await recordFailure("generation", msg);
      res.status(500).json({ error: "pdf_generation_failed", message: msg });
    }
  });
  app.delete("/api/books/:id/exports/:exportId", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    const expParsed = uuidParamSchema.safeParse(req.params.exportId);
    if (!idParsed.success || !expParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: existing } = await client.from("exports").select("id, storage_path").eq("id", expParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!existing) {
      res.status(404).json({ error: "not_found", message: "Export not found." });
      return;
    }
    if (existing.storage_path) {
      await client.storage.from(cfg.exportsBucket).remove([existing.storage_path]);
    }
    const { error } = await client.from("exports").delete().eq("id", expParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id);
    if (error) {
      res.status(500).json({ error: "delete_failed" });
      return;
    }
    res.json({ ok: true });
  });
  app.post("/api/exports/local-pdf", uploadJsonParser, writeLimiter, async (req, res) => {
    const isSupabaseActive = deps.supabaseConfigured !== void 0 ? deps.supabaseConfigured : buildPublicStatus(cfg).supabase.configured;
    if (isSupabaseActive) {
      res.status(403).json({
        error: "local_export_disabled",
        message: "Unauthenticated local PDF export is disabled when Supabase is configured. Use POST /api/books/:id/exports."
      });
      return;
    }
    const parsed = localPdfRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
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
      images
    } = parsed.data;
    const deterministicCreationDate = creation_date ? new Date(creation_date) : /* @__PURE__ */ new Date("2026-01-01T00:00:00.000Z");
    const imagesById = /* @__PURE__ */ new Map();
    for (const img of images) {
      try {
        const bytes = new Uint8Array(Buffer.from(img.base64, "base64"));
        imagesById.set(img.id, {
          id: img.id,
          mimeType: img.mimeType,
          bytes,
          widthPx: img.widthPx ?? null,
          heightPx: img.heightPx ?? null,
          title: img.title
        });
      } catch {
      }
    }
    try {
      let result;
      if (export_type === "interior_pdf") {
        result = await generateInteriorPdf({
          book,
          pages,
          elementsByPage,
          imagesById,
          includeProofGuides: include_proof_guides,
          readingDirection: reading_direction,
          creationDate: deterministicCreationDate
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
            bleed_config: book.bleed_config
          },
          page_count_override ?? null
        );
        const bgSpec = cover?.background_spec ?? {
          front: "#FAF7F1",
          spine: "#1F1D1A",
          back: "#FAF7F1"
        };
        const coverElements = cover?.elements && cover.elements.length > 0 ? cover.elements : createDefaultCoverElements(
          {
            title: book.title,
            subtitle: book.subtitle ?? "",
            description: book.description ?? "",
            author_name: book.author_name ?? "",
            publisher_name: book.publisher_name ?? ""
          },
          geom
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
          creationDate: deterministicCreationDate
        });
      }
      const localConfig = {
        ...buildDefaultProductionConfigFromBook(book),
        reading_direction,
        page_count_override: page_count_override ?? null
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
        isFinalExport: false
      });
      const fileName = slugifyExportFileName(book.title, export_type, 1);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("X-MyBoo-Export-Sha256", result.sha256);
      res.setHeader("X-MyBoo-Export-Page-Count", String(result.pageCount));
      res.setHeader("X-MyBoo-Export-Width-In", String(result.widthIn));
      res.setHeader("X-MyBoo-Export-Height-In", String(result.heightIn));
      res.setHeader("X-MyBoo-Export-Ruleset", result.rulesetVersion);
      res.setHeader("X-MyBoo-Export-Filename", fileName);
      res.setHeader(
        "X-MyBoo-Export-Warnings",
        encodeURIComponent(JSON.stringify(result.warnings.slice(0, 20)))
      );
      res.setHeader(
        "X-MyBoo-Export-Preflight",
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
            humanReview: preflight.humanReview.slice(0, 6)
          })
        )
      );
      res.setHeader(
        "Access-Control-Expose-Headers",
        "X-MyBoo-Export-Sha256, X-MyBoo-Export-Page-Count, X-MyBoo-Export-Width-In, X-MyBoo-Export-Height-In, X-MyBoo-Export-Ruleset, X-MyBoo-Export-Filename, X-MyBoo-Export-Warnings, X-MyBoo-Export-Preflight"
      );
      res.status(200).send(Buffer.from(result.pdfBytes));
    } catch (err) {
      if (err instanceof PdfUnsupportedTextError) {
        res.status(422).json({
          error: "unsupported_glyphs",
          message: err.message,
          glyphs: err.glyphs
        });
        return;
      }
      res.status(500).json({
        error: "pdf_generation_failed",
        message: err instanceof Error ? err.message : "PDF generation failed."
      });
    }
  });
  const fingerprintParamSchema = z9.string().trim().min(3).max(240);
  function parseProfileRow(row) {
    if (!row) return { ...BUILT_IN_QC_PROFILES.kdp_print_strict };
    const candidate = {
      ...resolveQcProfile(row.profile_id),
      ...row.config ?? {},
      ...row.profile_id ? { profile_id: row.profile_id } : {},
      ...row.profile_name ? { profile_name: row.profile_name } : {}
    };
    const parsed = qcProfileConfigSchema.safeParse(candidate);
    return parsed.success ? parsed.data : resolveQcProfile(row.profile_id);
  }
  app.get("/api/books/:id/qc/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error: bookErr } = await client.from("books").select("id, title").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (bookErr || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const [{ data: profileRow }, { data: reports }, { data: states }, { data: suggestions }] = await Promise.all([
      client.from("qc_profiles").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("validation_reports").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(30),
      client.from("qc_finding_states").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("qc_suggestions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(60)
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
        configured: advisor.isConfigured()
      }
    });
  });
  app.put("/api/books/:id/qc/profile", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = qcProfileConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const { data: saved, error } = await client.from("qc_profiles").upsert(
      {
        book_id: idParsed.data,
        user_id: req.user.id,
        profile_id: parsed.data.profile_id,
        profile_name: parsed.data.profile_name,
        config: parsed.data
      },
      { onConflict: "book_id" }
    ).select("*").single();
    if (error || !saved) {
      res.status(500).json({ error: "save_failed", message: "Could not save QC profile." });
      return;
    }
    res.json({ profile: parseProfileRow(saved) });
  });
  app.post("/api/books/:id/qc/run", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const bodyParsed = qcRunRequestSchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      res.status(400).json({ error: "validation_failed", issues: bodyParsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book, error: bookErr } = await client.from("books").select("*").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (bookErr || !book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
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
      { data: coverRow }
    ] = await Promise.all([
      client.from("qc_profiles").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("qc_finding_states").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("research_records").select("id, title, source_type, source_url, verification_status, summary").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("book_plans").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("book_continuity").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("character_visual_references").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("writer_drafts").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("illustrations").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id),
      client.from("book_pages").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("page_number", { ascending: true }),
      client.from("page_elements").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("z_index", { ascending: true }),
      client.from("book_covers").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle()
    ]);
    let activeProfile = bodyParsed.data.profile_id ? resolveQcProfile(bodyParsed.data.profile_id) : parseProfileRow(profileRow);
    if (bodyParsed.data.profile_override) {
      const merged = qcProfileConfigSchema.safeParse({
        ...activeProfile,
        ...bodyParsed.data.profile_override
      });
      if (merged.success) activeProfile = merged.data;
    }
    const elementsByPage = /* @__PURE__ */ new Map();
    for (const el of Array.isArray(elementRows) ? elementRows : []) {
      const pid = String(el.page_id ?? "");
      if (!elementsByPage.has(pid)) elementsByPage.set(pid, []);
      elementsByPage.get(pid).push(el);
    }
    const pages = (Array.isArray(pageRows) ? pageRows : []).map((p) => ({
      id: String(p.id),
      page_number: Number(p.page_number ?? 1),
      title: String(p.title ?? "Untitled Page"),
      page_type: p.page_type ?? null,
      approval_status: p.approval_status ?? null,
      bleed_enabled: typeof p.bleed_enabled === "boolean" ? p.bleed_enabled : null,
      page_width_pt: typeof p.page_width_pt === "number" ? p.page_width_pt : null,
      page_height_pt: typeof p.page_height_pt === "number" ? p.page_height_pt : null,
      elements: elementsByPage.get(String(p.id)) ?? []
    }));
    const characters = Array.isArray(continuityRow?.characters) ? continuityRow.characters : [];
    const cover = coverRow ? {
      id: String(coverRow.id),
      title: coverRow.title ?? null,
      finish: coverRow.finish ?? null,
      elements: Array.isArray(coverRow.elements) ? coverRow.elements : [],
      include_barcode_zone: Boolean(coverRow.include_barcode_zone),
      page_count_override: typeof coverRow.page_count_override === "number" ? coverRow.page_count_override : null
    } : null;
    const report = evaluateBookQuality({
      book: {
        id: String(book.id),
        title: String(book.title ?? ""),
        subtitle: book.subtitle ?? null,
        author_name: book.author_name ?? null,
        description: book.description ?? null,
        book_format: book.book_format ?? "paperback",
        interior_type: book.interior_type ?? "black_and_white",
        paper_type: book.paper_type ?? "white",
        ink_type: book.ink_type ?? "black",
        trim_size: book.trim_size ?? "8.5x11",
        target_page_count: Number(book.target_page_count ?? 80),
        bleed_config: book.bleed_config ?? "no_bleed",
        target_age_group: book.target_age_group ?? null,
        language: book.language ?? "English",
        status: book.status ?? null
      },
      research: Array.isArray(researchRows) ? researchRows : [],
      plan: planRow ?? null,
      characters,
      visualRefs: Array.isArray(visualRefRows) ? visualRefRows : [],
      drafts: Array.isArray(draftRows) ? draftRows : [],
      illustrations: Array.isArray(illustrationRows) ? illustrationRows : [],
      pages,
      cover,
      profile: activeProfile,
      findingStates: Array.isArray(findingStates) ? findingStates : [],
      unsupportedGlyphsChecker: (samples) => {
        const hitMap = /* @__PURE__ */ new Map();
        for (const s of samples) {
          const misses = findUnsupportedGlyphs(s.text, "sans", {
            pageNumber: s.pageNumber,
            elementId: s.elementId
          });
          for (const m of misses) {
            const prev = hitMap.get(m.codePoint);
            if (prev) prev.count += m.count;
            else hitMap.set(m.codePoint, { ...m });
          }
        }
        return [...hitMap.values()];
      }
    });
    const { data: persisted, error: rpcErr } = await client.rpc("record_validation_report", {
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
        source_snapshot_meta: report.sourceSnapshotMeta
      }
    });
    if (rpcErr || !persisted) {
      res.status(500).json({
        error: "qc_persist_failed",
        message: "Quality check ran but immutable report history could not be saved."
      });
      return;
    }
    res.status(201).json({ report, historyEntry: persisted });
  });
  app.patch(
    "/api/books/:id/qc/findings/:fingerprint",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const fpParsed = fingerprintParamSchema.safeParse(decodeURIComponent(req.params.fingerprint ?? ""));
      if (!idParsed.success || !fpParsed.success) {
        res.status(400).json({ error: "invalid_params" });
        return;
      }
      const parsed = qcFindingActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found." });
        return;
      }
      const { data: saved, error } = await client.from("qc_finding_states").upsert(
        {
          book_id: idParsed.data,
          user_id: req.user.id,
          fingerprint: fpParsed.data,
          status: parsed.data.status,
          dismiss_reason: parsed.data.status === "dismissed" ? parsed.data.reason : "",
          resolution_note: parsed.data.resolution_note ?? "",
          finding_title: parsed.data.finding_title ?? "",
          module: parsed.data.module ?? null,
          severity: parsed.data.severity ?? null,
          reviewed_at: parsed.data.status === "open" ? null : (/* @__PURE__ */ new Date()).toISOString()
        },
        { onConflict: "book_id,fingerprint" }
      ).select("*").single();
      if (error || !saved) {
        res.status(500).json({ error: "save_failed", message: "Could not update finding status." });
        return;
      }
      res.json({ findingState: saved });
    }
  );
  app.post(
    "/api/books/:id/qc/findings/:fingerprint/suggest",
    aiGenerationLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const fpParsed = fingerprintParamSchema.safeParse(decodeURIComponent(req.params.fingerprint ?? ""));
      if (!idParsed.success || !fpParsed.success) {
        res.status(400).json({ error: "invalid_params" });
        return;
      }
      const parsed = qcSuggestRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("id, title, target_age_group, language").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found", message: "Book not found." });
        return;
      }
      const advisor = getQcAdvisor();
      if (!advisor.isConfigured()) {
        res.status(503).json({
          error: "provider_not_configured",
          message: "No server-side AI provider key (GEMINI_API_KEY) is configured for QC suggestions."
        });
        return;
      }
      try {
        const result = await advisor.suggestImprovement({
          bookTitle: String(book.title ?? ""),
          targetAgeGroup: String(book.target_age_group ?? "4\u20138"),
          language: String(book.language ?? "English"),
          module: parsed.data.module,
          severity: parsed.data.severity,
          findingTitle: parsed.data.finding_title,
          findingMessage: parsed.data.finding_message,
          contextExcerpt: parsed.data.context_excerpt
        });
        const { data: inserted, error: insertErr } = await client.from("qc_suggestions").insert({
          book_id: idParsed.data,
          user_id: req.user.id,
          finding_fingerprint: fpParsed.data,
          finding_title: parsed.data.finding_title,
          module: parsed.data.module,
          severity: parsed.data.severity,
          status: "pending",
          proposal: result.proposal,
          provider: result.provider,
          model: result.model,
          decision_note: ""
        }).select("*").single();
        if (insertErr || !inserted) {
          res.status(500).json({ error: "save_failed", message: "Suggestion generated but could not be saved." });
          return;
        }
        res.status(201).json({ suggestion: inserted });
      } catch (err) {
        if (err instanceof WriterProviderError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          error: "suggestion_failed",
          message: err instanceof Error ? err.message : "Could not generate improvement suggestion."
        });
      }
    }
  );
  app.post(
    "/api/books/:id/qc/suggestions/:suggestionId/review",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sugParsed = uuidParamSchema.safeParse(req.params.suggestionId);
      if (!idParsed.success || !sugParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = qcSuggestionReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const { data: updated, error } = await client.from("qc_suggestions").update({
        status: parsed.data.decision,
        decision_note: parsed.data.note ?? "",
        reviewed_at: nowIso,
        ...parsed.data.decision === "applied" ? { applied_at: nowIso } : {}
      }).eq("id", sugParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").maybeSingle();
      if (error) {
        res.status(500).json({ error: "update_failed", message: "Could not update suggestion decision." });
        return;
      }
      if (!updated) {
        res.status(404).json({ error: "not_found", message: "Suggestion not found." });
        return;
      }
      res.json({ suggestion: updated });
    }
  );
  const marketplaceCodeParamSchema = z9.string().trim().min(2).max(60).regex(/^[a-z0-9._-]+$/i, "Invalid marketplace code");
  function buildPublishingSnapshot(meta, book) {
    const rawKeywords = Array.isArray(meta?.keywords) ? meta.keywords : [];
    const keywords = rawKeywords.map((k) => {
      if (typeof k === "string") {
        return {
          term: k,
          relevance: "medium",
          intent: "",
          sourceType: "user_research",
          sourceNote: "",
          researchedDate: ""
        };
      }
      if (k && typeof k === "object" && typeof k.term === "string") {
        const obj = k;
        return {
          term: String(obj.term),
          relevance: obj.relevance === "high" || obj.relevance === "low" ? obj.relevance : "medium",
          intent: String(obj.intent ?? ""),
          sourceType: obj.sourceType === "sourced" || obj.sourceType === "ai_suggestion" ? obj.sourceType : "user_research",
          sourceNote: String(obj.sourceNote ?? ""),
          researchedDate: String(obj.researchedDate ?? "")
        };
      }
      return null;
    }).filter((k) => k !== null);
    const rawCategories = Array.isArray(meta?.categories_detail) ? meta.categories_detail : [];
    const categoriesDetail = rawCategories.filter((c) => Boolean(c && typeof c === "object" && c.path)).map((c) => ({
      code: String(c.code ?? ""),
      path: String(c.path),
      marketplace: String(c.marketplace ?? meta?.primary_marketplace ?? "amazon.com"),
      sourceType: c.sourceType === "sourced" || c.sourceType === "ai_suggestion" ? c.sourceType : "user_research",
      note: String(c.note ?? "")
    }));
    const fallbackCategories = categoriesDetail.length === 0 && Array.isArray(meta?.kdp_categories) ? meta.kdp_categories.filter((s) => typeof s === "string" && s.trim().length > 0).map((p) => ({
      code: "",
      path: p,
      marketplace: String(meta?.primary_marketplace ?? "amazon.com"),
      sourceType: "user_research",
      note: ""
    })) : categoriesDetail;
    const publishingProfile = meta?.publishing_profile === "amazon_kdp_hardcover" || meta?.publishing_profile === "generic_print" ? meta.publishing_profile : book.book_format === "hardcover" ? "amazon_kdp_hardcover" : "amazon_kdp_paperback";
    const isbnSource = meta?.isbn_source === "user_owned" || meta?.isbn_source === "platform_assigned" || meta?.isbn_source === "not_required" ? meta.isbn_source : "pending";
    return {
      publishing_profile: publishingProfile,
      title: String(meta?.title || book.title || ""),
      subtitle: String(meta?.subtitle ?? book.subtitle ?? ""),
      author_name: String(meta?.author_name || book.author_name || ""),
      contributors: Array.isArray(meta?.contributors) ? meta.contributors : [],
      publisher_imprint: String(meta?.publisher_imprint || book.publisher_name || ""),
      description: String(meta?.description ?? book.description ?? ""),
      reading_age_min: typeof meta?.reading_age_min === "number" ? meta.reading_age_min : null,
      reading_age_max: typeof meta?.reading_age_max === "number" ? meta.reading_age_max : null,
      grade_range: String(meta?.grade_range ?? ""),
      language: String(meta?.language || book.language || "en"),
      edition_number: typeof meta?.edition_number === "number" && meta.edition_number >= 1 ? meta.edition_number : 1,
      series_name: String(meta?.series_name ?? ""),
      series_volume: String(meta?.series_volume ?? ""),
      planned_publication_date: typeof meta?.planned_publication_date === "string" ? meta.planned_publication_date : null,
      isbn: String(meta?.isbn || book.isbn || ""),
      isbn_source: isbnSource,
      isbn_format: String(meta?.isbn_format ?? ""),
      isbn_assigned_date: typeof meta?.isbn_assigned_date === "string" ? meta.isbn_assigned_date : null,
      keywords,
      categories_detail: fallbackCategories,
      subjects: Array.isArray(meta?.subjects) ? meta.subjects : [],
      primary_marketplace: String(meta?.primary_marketplace || "amazon.com"),
      pricing_notes: String(meta?.pricing_notes ?? ""),
      ai_disclosure_status: String(meta?.ai_disclosure_status || "unknown"),
      ai_disclosure_notes: String(meta?.ai_disclosure_notes ?? ""),
      external_book_url: String(meta?.external_book_url ?? ""),
      external_identifier: String(meta?.external_identifier ?? ""),
      publishing_status: String(meta?.publishing_status || "draft"),
      published_at: typeof meta?.published_at === "string" ? meta.published_at : null,
      revision_number: typeof meta?.revision_number === "number" && meta.revision_number >= 1 ? meta.revision_number : 1,
      checklist: normalizeChecklist(meta?.checklist),
      updated_at: typeof meta?.updated_at === "string" ? meta.updated_at : null
    };
  }
  async function appendMetadataVersion(client, bookId, userId, snapshot, changeSummary, sourceKind) {
    const { data: latest } = await client.from("publishing_metadata_versions").select("version_number").eq("book_id", bookId).eq("user_id", userId).order("version_number", { ascending: false }).limit(1);
    const nextVersion = Array.isArray(latest) && latest[0] && typeof latest[0].version_number === "number" ? latest[0].version_number + 1 : 1;
    const { data: inserted } = await client.from("publishing_metadata_versions").insert({
      book_id: bookId,
      user_id: userId,
      version_number: nextVersion,
      change_summary: changeSummary.slice(0, 240),
      snapshot,
      description_text: String(snapshot.description ?? ""),
      source_kind: sourceKind
    }).select("*").single();
    return inserted ?? null;
  }
  app.get("/api/books/:id/publishing/overview", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const prodState = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!prodState) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const [
      { data: metaRow },
      { data: marketplaces },
      { data: statusHistory },
      { data: versions },
      { data: aiSuggestions },
      { data: rawExports }
    ] = await Promise.all([
      client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("publishing_marketplaces").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("marketplace_code", { ascending: true }),
      client.from("publishing_status_history").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(50),
      client.from("publishing_metadata_versions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(30),
      client.from("publishing_ai_suggestions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(20),
      client.from("exports").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(40)
    ]);
    const metadata = buildPublishingSnapshot(
      metaRow ?? null,
      prodState.book
    );
    const exportsWithOutdated = (rawExports ?? []).map((exp) => ({
      ...exp,
      is_outdated: isExportOutdated(exp, prodState.sourceFingerprint, prodState.latestSourceChangeAt)
    }));
    const descriptionAnalysis = analyzeDescriptionQuality(
      metadata.description,
      metadata.reading_age_min,
      metadata.reading_age_max
    );
    const keywordAnalysis = analyzeKeywords(metadata.keywords, metadata.title, metadata.subtitle);
    const isbnValidation = validateIsbn(metadata.isbn);
    const readiness = evaluatePublishingReadiness({
      publishingProfile: metadata.publishing_profile,
      bookFormat: String(prodState.config.book_format ?? prodState.book.book_format ?? "paperback"),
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
      kdpErrorSummary: prodState.kdpEvaluation.errors.length > 0 ? prodState.kdpEvaluation.errors[0].message : null,
      approvalGateState: prodState.gate.state,
      currentSourceFingerprint: prodState.sourceFingerprint,
      exports: exportsWithOutdated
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
        target_page_count: prodState.book.target_page_count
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
        exports: exportsWithOutdated
      },
      marketplaces: marketplaces ?? [],
      statusHistory: statusHistory ?? [],
      versions: versions ?? [],
      aiSuggestions: aiSuggestions ?? [],
      aiConfigured: advisor.isConfigured(),
      ruleset: KDP_LISTING_RULESET,
      profiles: PUBLISHING_PROFILES,
      supportedMarketplaces: AMAZON_MARKETPLACES,
      manualSubmissionDisclaimer: "MyBoo does not connect directly to Amazon KDP upload or publishing APIs. Always download your final PDFs, upload manually in kdp.amazon.com, and validate every page in KDP Print Previewer."
    });
  });
  app.put("/api/books/:id/publishing/metadata", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = PublishingMetadataUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_failed",
        message: "Invalid publishing metadata payload.",
        issues: parsed.error.flatten().fieldErrors
      });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id, user_id, title, subtitle, author_name, publisher_name, description, language, isbn, book_format").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    let normalizedIsbn;
    let isbnFormat;
    if (parsed.data.isbn !== void 0) {
      const check = validateIsbn(parsed.data.isbn);
      if (!check.valid) {
        res.status(422).json({ error: "invalid_isbn", message: check.error ?? "Invalid ISBN checksum." });
        return;
      }
      normalizedIsbn = check.normalized;
      isbnFormat = check.format ?? "";
    }
    if (parsed.data.reading_age_min !== void 0 && parsed.data.reading_age_min !== null && parsed.data.reading_age_max !== void 0 && parsed.data.reading_age_max !== null && parsed.data.reading_age_min > parsed.data.reading_age_max) {
      res.status(422).json({
        error: "invalid_age_range",
        message: "Minimum reading age cannot exceed maximum reading age."
      });
      return;
    }
    const { data: existing } = await client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const current = buildPublishingSnapshot(
      existing ?? null,
      book
    );
    const nextProfile = parsed.data.publishing_profile ?? current.publishing_profile;
    const profileObj = PUBLISHING_PROFILES.find((p) => p.id === nextProfile);
    if (profileObj && profileObj.platform === "amazon_kdp" && book.book_format && book.book_format !== profileObj.format) {
      res.status(422).json({
        error: "profile_format_conflict",
        message: `Publishing profile "${profileObj.label}" conflicts with book format "${book.book_format}". Update the book format or choose a matching profile.`
      });
      return;
    }
    const { change_summary, ...fields } = parsed.data;
    const categoriesDetail = fields.categories_detail ?? current.categories_detail;
    const nextRow = {
      book_id: idParsed.data,
      user_id: req.user.id,
      publishing_profile: nextProfile,
      title: fields.title ?? current.title,
      subtitle: fields.subtitle ?? current.subtitle,
      author_name: fields.author_name ?? current.author_name,
      contributors: fields.contributors ?? current.contributors,
      publisher_imprint: fields.publisher_imprint ?? current.publisher_imprint,
      description: fields.description ?? current.description,
      reading_age_min: fields.reading_age_min !== void 0 ? fields.reading_age_min : current.reading_age_min,
      reading_age_max: fields.reading_age_max !== void 0 ? fields.reading_age_max : current.reading_age_max,
      grade_range: fields.grade_range ?? current.grade_range,
      language: fields.language ?? current.language,
      edition_number: fields.edition_number ?? current.edition_number,
      series_name: fields.series_name ?? current.series_name,
      series_volume: fields.series_volume ?? current.series_volume,
      planned_publication_date: fields.planned_publication_date === "" ? null : fields.planned_publication_date !== void 0 ? fields.planned_publication_date : current.planned_publication_date,
      isbn: normalizedIsbn !== void 0 ? normalizedIsbn : current.isbn,
      isbn_source: fields.isbn_source ?? current.isbn_source,
      isbn_format: isbnFormat !== void 0 ? isbnFormat : current.isbn_format,
      isbn_assigned_date: fields.isbn_assigned_date === "" ? null : fields.isbn_assigned_date !== void 0 ? fields.isbn_assigned_date : current.isbn_assigned_date,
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
      revision_number: current.revision_number + 1
    };
    const { book_id: _bId, user_id: _uId, ...mutableFields } = nextRow;
    let saved = null;
    let saveErr = null;
    if (existing) {
      const upd = await client.from("publishing_metadata").update(mutableFields).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
      saved = upd.data ?? null;
      saveErr = upd.error;
    } else {
      const ins = await client.from("publishing_metadata").insert(nextRow).select("*").single();
      if (ins.error?.code === "23505") {
        const upd = await client.from("publishing_metadata").update(mutableFields).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
        saved = upd.data ?? null;
        saveErr = upd.error;
      } else {
        saved = ins.data ?? null;
        saveErr = ins.error;
      }
    }
    if (saveErr || !saved) {
      res.status(500).json({ error: "save_failed", message: "Could not save publishing metadata." });
      return;
    }
    const version = await appendMetadataVersion(
      client,
      idParsed.data,
      req.user.id,
      nextRow,
      change_summary || "Saved publishing metadata draft",
      "manual"
    );
    const metadata = buildPublishingSnapshot(saved, book);
    res.json({
      metadata,
      version,
      descriptionAnalysis: analyzeDescriptionQuality(
        metadata.description,
        metadata.reading_age_min,
        metadata.reading_age_max
      ),
      keywordAnalysis: analyzeKeywords(metadata.keywords, metadata.title, metadata.subtitle),
      isbnValidation: validateIsbn(metadata.isbn)
    });
  });
  app.get("/api/books/:id/publishing/versions", auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const { data: versions, error } = await client.from("publishing_metadata_versions").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("version_number", { ascending: false }).limit(50);
    if (error) {
      res.status(500).json({ error: "fetch_failed" });
      return;
    }
    res.json({ versions: versions ?? [] });
  });
  app.post(
    "/api/books/:id/publishing/versions/:versionId/restore",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const verParsed = uuidParamSchema.safeParse(req.params.versionId);
      if (!idParsed.success || !verParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: targetVer } = await client.from("publishing_metadata_versions").select("*").eq("id", verParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!targetVer) {
        res.status(404).json({ error: "not_found", message: "Metadata version not found." });
        return;
      }
      const snap = targetVer.snapshot ?? {};
      const { data: existing } = await client.from("publishing_metadata").select("revision_number, publishing_status, checklist").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const nextRev = existing && typeof existing.revision_number === "number" ? existing.revision_number + 1 : 1;
      const restoredRow = {
        book_id: idParsed.data,
        user_id: req.user.id,
        publishing_profile: snap.publishing_profile ?? "amazon_kdp_paperback",
        title: snap.title ?? "",
        subtitle: snap.subtitle ?? "",
        author_name: snap.author_name ?? "",
        contributors: snap.contributors ?? [],
        publisher_imprint: snap.publisher_imprint ?? "",
        description: snap.description ?? targetVer.description_text ?? "",
        reading_age_min: snap.reading_age_min ?? null,
        reading_age_max: snap.reading_age_max ?? null,
        grade_range: snap.grade_range ?? "",
        language: snap.language ?? "en",
        edition_number: snap.edition_number ?? 1,
        series_name: snap.series_name ?? "",
        series_volume: snap.series_volume ?? "",
        planned_publication_date: snap.planned_publication_date ?? null,
        isbn: snap.isbn ?? "",
        isbn_source: snap.isbn_source ?? "pending",
        isbn_format: snap.isbn_format ?? "",
        isbn_assigned_date: snap.isbn_assigned_date ?? null,
        keywords: snap.keywords ?? [],
        categories_detail: snap.categories_detail ?? [],
        kdp_categories: Array.isArray(snap.categories_detail) ? snap.categories_detail.map((c) => c.path ?? "").filter(Boolean) : [],
        subjects: snap.subjects ?? [],
        primary_marketplace: snap.primary_marketplace ?? "amazon.com",
        pricing_notes: snap.pricing_notes ?? "",
        ai_disclosure_status: snap.ai_disclosure_status ?? "unknown",
        ai_disclosure_notes: snap.ai_disclosure_notes ?? "",
        external_book_url: snap.external_book_url ?? "",
        external_identifier: snap.external_identifier ?? "",
        checklist: existing?.checklist ?? normalizeChecklist([]),
        revision_number: nextRev
      };
      const { book_id: _bId, user_id: _uId, ...mutableRestoreFields } = restoredRow;
      let saved = null;
      let saveErr = null;
      if (existing) {
        const upd = await client.from("publishing_metadata").update(mutableRestoreFields).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
        saved = upd.data ?? null;
        saveErr = upd.error;
      } else {
        const ins = await client.from("publishing_metadata").insert(restoredRow).select("*").single();
        if (ins.error?.code === "23505") {
          const upd = await client.from("publishing_metadata").update(mutableRestoreFields).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
          saved = upd.data ?? null;
          saveErr = upd.error;
        } else {
          saved = ins.data ?? null;
          saveErr = ins.error;
        }
      }
      if (saveErr || !saved) {
        res.status(500).json({ error: "restore_failed", message: "Could not restore metadata version." });
        return;
      }
      const newVer = await appendMetadataVersion(
        client,
        idParsed.data,
        req.user.id,
        restoredRow,
        `Restored from version v${targetVer.version_number}`,
        "restore"
      );
      res.json({ metadata: saved, version: newVer });
    }
  );
  app.put("/api/books/:id/publishing/checklist", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = ChecklistUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    if (!book) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const { data: existing } = await client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
    const currentChecklist = normalizeChecklist(existing?.checklist);
    const updatesById = new Map(parsed.data.items.map((i) => [i.id, i]));
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const nextChecklist = currentChecklist.map((item) => {
      const upd = updatesById.get(item.id);
      if (!upd) return item;
      return {
        ...item,
        state: upd.state,
        note: upd.note,
        completed_at: upd.state === "completed" ? item.completed_at ?? nowIso : null
      };
    });
    let saved = null;
    let error = null;
    if (existing) {
      const upd = await client.from("publishing_metadata").update({ checklist: nextChecklist }).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("checklist").single();
      saved = upd.data ?? null;
      error = upd.error;
    } else {
      const ins = await client.from("publishing_metadata").insert({
        book_id: idParsed.data,
        user_id: req.user.id,
        checklist: nextChecklist
      }).select("checklist").single();
      if (ins.error?.code === "23505") {
        const upd = await client.from("publishing_metadata").update({ checklist: nextChecklist }).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("checklist").single();
        saved = upd.data ?? null;
        error = upd.error;
      } else {
        saved = ins.data ?? null;
        error = ins.error;
      }
    }
    if (error || !saved) {
      res.status(500).json({ error: "save_failed", message: "Could not update publishing checklist." });
      return;
    }
    res.json({ checklist: saved.checklist });
  });
  app.put(
    "/api/books/:id/publishing/marketplaces/:marketplaceCode",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const codeParsed = marketplaceCodeParamSchema.safeParse(req.params.marketplaceCode);
      if (!idParsed.success || !codeParsed.success) {
        res.status(400).json({ error: "invalid_params" });
        return;
      }
      const parsed = MarketplaceUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("id").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const { data: saved, error } = await client.from("publishing_marketplaces").upsert(
        {
          book_id: idParsed.data,
          user_id: req.user.id,
          marketplace_code: codeParsed.data.toLowerCase(),
          ...parsed.data
        },
        { onConflict: "book_id,marketplace_code" }
      ).select("*").single();
      if (error || !saved) {
        res.status(500).json({ error: "save_failed", message: "Could not save marketplace entry." });
        return;
      }
      res.json({ marketplace: saved });
    }
  );
  app.delete(
    "/api/books/:id/publishing/marketplaces/:marketplaceCode",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const codeParsed = marketplaceCodeParamSchema.safeParse(req.params.marketplaceCode);
      if (!idParsed.success || !codeParsed.success) {
        res.status(400).json({ error: "invalid_params" });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { error } = await client.from("publishing_marketplaces").delete().eq("book_id", idParsed.data).eq("user_id", req.user.id).eq("marketplace_code", codeParsed.data.toLowerCase());
      if (error) {
        res.status(500).json({ error: "delete_failed" });
        return;
      }
      res.json({ deleted: true });
    }
  );
  app.post("/api/books/:id/publishing/status", writeLimiter, auth, async (req, res) => {
    const idParsed = uuidParamSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const parsed = PublishingStatusTransitionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const client = getClient(req.accessToken);
    if (!client) {
      res.status(503).json({ error: "supabase_not_configured" });
      return;
    }
    const prodState = await loadBookProductionState(client, idParsed.data, req.user.id);
    if (!prodState) {
      res.status(404).json({ error: "not_found", message: "Book not found." });
      return;
    }
    const [{ data: metaRow }, { data: rawExports }] = await Promise.all([
      client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle(),
      client.from("exports").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(40)
    ]);
    const metadata = buildPublishingSnapshot(
      metaRow ?? null,
      prodState.book
    );
    const exportsWithOutdated = (rawExports ?? []).map((exp) => ({
      ...exp,
      is_outdated: isExportOutdated(exp, prodState.sourceFingerprint, prodState.latestSourceChangeAt)
    }));
    const readiness = evaluatePublishingReadiness({
      publishingProfile: metadata.publishing_profile,
      bookFormat: String(prodState.config.book_format ?? prodState.book.book_format ?? "paperback"),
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
      kdpErrorSummary: prodState.kdpEvaluation.errors.length > 0 ? prodState.kdpEvaluation.errors[0].message : null,
      approvalGateState: prodState.gate.state,
      currentSourceFingerprint: prodState.sourceFingerprint,
      exports: exportsWithOutdated
    });
    if (parsed.data.to_status === "ready_for_upload" && readiness.blockingCount > 0) {
      const failingLabels = readiness.checks.filter((c) => c.status === "fail").map((c) => c.label);
      res.status(409).json({
        error: "readiness_blocked",
        message: `Resolve blocking readiness checks before marking Ready for Upload: ${failingLabels.join(", ")}.`,
        blockingChecks: readiness.checks.filter((c) => c.status === "fail")
      });
      return;
    }
    const { data: rpcRow, error: rpcErr } = await client.rpc("record_publishing_status_change", {
      p_book_id: idParsed.data,
      p_to_status: parsed.data.to_status,
      p_note: parsed.data.note,
      p_isbn_snapshot: metadata.isbn,
      p_marketplace_code: parsed.data.marketplace_code || metadata.primary_marketplace,
      p_edition_number: metadata.edition_number,
      p_interior_export_id: parsed.data.interior_export_id ?? readiness.latestValidInteriorExportId,
      p_cover_export_id: parsed.data.cover_export_id ?? readiness.latestValidCoverExportId,
      p_external_book_url: parsed.data.external_book_url || metadata.external_book_url,
      p_external_identifier: parsed.data.external_identifier || metadata.external_identifier
    });
    if (rpcErr || !rpcRow) {
      const code = rpcErr?.code;
      const status = code === "22023" ? 409 : code === "42501" ? 403 : code === "P0002" ? 404 : 503;
      const errorKey = code === "22023" ? "readiness_blocked" : code === "42501" ? "forbidden" : code === "P0002" ? "not_found" : "status_update_failed";
      res.status(status).json({
        error: errorKey,
        message: rpcErr?.message ?? "Could not record publishing status transition. Ensure migrations 0010 and 0011 are applied."
      });
      return;
    }
    res.status(201).json({ historyEntry: rpcRow, publishingStatus: parsed.data.to_status });
  });
  app.post(
    "/api/books/:id/publishing/ai-assist",
    aiGenerationLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      if (!idParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = AiPublishingAssistSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: book } = await client.from("books").select("id, title, subtitle, author_name, description, language").eq("id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!book) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const advisor = getPublishingAdvisor();
      if (!advisor.isConfigured()) {
        res.status(503).json({
          error: "provider_not_configured",
          message: "No server-side AI provider key (GEMINI_API_KEY) is configured for publishing assistance."
        });
        return;
      }
      const { data: metaRow } = await client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      const metadata = buildPublishingSnapshot(
        metaRow ?? null,
        book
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
          focusNote: parsed.data.focus_note
        });
        const { data: inserted, error: insertErr } = await client.from("publishing_ai_suggestions").insert({
          book_id: idParsed.data,
          user_id: req.user.id,
          task_type: parsed.data.task_type,
          status: "pending",
          provider: result.provider,
          model: result.model,
          proposal: result.proposal,
          review_note: ""
        }).select("*").single();
        if (insertErr || !inserted) {
          res.status(500).json({ error: "save_failed", message: "Suggestion generated but could not be saved." });
          return;
        }
        res.status(201).json({ suggestion: inserted });
      } catch (err) {
        if (err instanceof WriterProviderError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          error: "publishing_ai_failed",
          message: err instanceof Error ? err.message : "Publishing AI assistance failed."
        });
      }
    }
  );
  app.post(
    "/api/books/:id/publishing/ai-suggestions/:suggestionId/review",
    writeLimiter,
    auth,
    async (req, res) => {
      const idParsed = uuidParamSchema.safeParse(req.params.id);
      const sugParsed = uuidParamSchema.safeParse(req.params.suggestionId);
      if (!idParsed.success || !sugParsed.success) {
        res.status(400).json({ error: "invalid_id" });
        return;
      }
      const parsed = AiSuggestionReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "validation_failed", issues: parsed.error.flatten().fieldErrors });
        return;
      }
      const client = getClient(req.accessToken);
      if (!client) {
        res.status(503).json({ error: "supabase_not_configured" });
        return;
      }
      const { data: suggestion } = await client.from("publishing_ai_suggestions").select("*").eq("id", sugParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
      if (!suggestion) {
        res.status(404).json({ error: "not_found", message: "AI suggestion not found." });
        return;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const { data: updated, error: updateErr } = await client.from("publishing_ai_suggestions").update({
        status: parsed.data.decision,
        review_note: parsed.data.review_note,
        reviewed_at: nowIso
      }).eq("id", sugParsed.data).eq("book_id", idParsed.data).eq("user_id", req.user.id).select("*").single();
      if (updateErr || !updated) {
        res.status(500).json({ error: "update_failed" });
        return;
      }
      let appliedDescription = false;
      const proposal = suggestion.proposal ?? {};
      if (parsed.data.decision === "approved" && parsed.data.apply_to_description === true && typeof proposal.suggestedDescription === "string" && proposal.suggestedDescription.trim().length > 0) {
        const { data: metaExisting } = await client.from("publishing_metadata").select("*").eq("book_id", idParsed.data).eq("user_id", req.user.id).maybeSingle();
        const nextRev = metaExisting && typeof metaExisting.revision_number === "number" ? metaExisting.revision_number + 1 : 1;
        const mutableDescPayload = {
          description: proposal.suggestedDescription.trim(),
          revision_number: nextRev
        };
        const safePayload = {
          book_id: idParsed.data,
          user_id: req.user.id,
          ...mutableDescPayload
        };
        let descErr = null;
        if (metaExisting) {
          const upd = await client.from("publishing_metadata").update(mutableDescPayload).eq("book_id", idParsed.data).eq("user_id", req.user.id);
          descErr = upd.error;
        } else {
          const ins = await client.from("publishing_metadata").insert(safePayload);
          if (ins.error?.code === "23505") {
            const upd = await client.from("publishing_metadata").update(mutableDescPayload).eq("book_id", idParsed.data).eq("user_id", req.user.id);
            descErr = upd.error;
          } else {
            descErr = ins.error;
          }
        }
        if (descErr) {
          res.status(500).json({ error: "apply_failed", message: "Suggestion approved, but description could not be updated." });
          return;
        }
        await appendMetadataVersion(
          client,
          idParsed.data,
          req.user.id,
          { ...metaExisting ?? {}, ...safePayload },
          "Applied human-approved AI description suggestion",
          "ai_approved"
        );
        appliedDescription = true;
      }
      res.json({ suggestion: updated, appliedDescription });
    }
  );
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found", message: "API endpoint not found." });
  });
  return app;
}

// server.ts
var __filename = fileURLToPath2(import.meta.url);
var __dirname = path2.dirname(__filename);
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
    const distDir = path2.resolve(__dirname, "dist");
    if (fs2.existsSync(distDir)) {
      app.use(express2.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path2.join(distDir, "index.html"));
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
