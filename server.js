// server.ts
import express2 from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// server/app.ts
import crypto2 from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z as z5 } from "zod";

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
  let z6 = 0;
  elements.push({
    element_type: "heading",
    z_index: z6++,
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
      z_index: z6++,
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
      z_index: z6++,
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

// server/app.ts
var planPageIdParamSchema = z5.string().trim().min(1).max(120);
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
    if (req.method === "POST" && /^\/api\/books\/[^/]+\/illustrations\/upload$/.test(req.path)) {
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
        const path2 = typeof row.storage_path === "string" ? row.storage_path : "";
        if (!path2) return { ...row, signed_url: null };
        try {
          const { data } = await client.storage.from(bucket).createSignedUrl(path2, 3600);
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
      let versionGroupId = crypto2.randomUUID();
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
      let versionGroupId = crypto2.randomUUID();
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
        id: el.id ?? crypto2.randomUUID(),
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
        id: el.id ?? crypto2.randomUUID(),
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
