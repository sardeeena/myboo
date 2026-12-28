// server.ts
import express2 from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// server/app.ts
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z as z3 } from "zod";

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
function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function parseOptionalRate(raw) {
  if (!raw || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function resolveSafeTextModel(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed)) {
    return "gemini-helium";
  }
  return trimmed;
}
function getServerConfig() {
  const portRaw = Number(process.env.PORT ?? 3e3);
  const maxCostRaw = Number(process.env.AI_MAX_DAILY_COST_USD ?? 5);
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
    aiTextProvider: (process.env.AI_TEXT_PROVIDER || "gemini").toLowerCase(),
    aiTextModel: resolveSafeTextModel(process.env.AI_TEXT_MODEL),
    aiImageProvider: (process.env.AI_IMAGE_PROVIDER || "unconfigured").toLowerCase(),
    aiImageApiKey: process.env.AI_IMAGE_API_KEY || "",
    aiMaxGenerationsPerUserDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_USER_DAY, 120),
    aiMaxGenerationsPerBookDay: parsePositiveInt(process.env.AI_MAX_GENERATIONS_PER_BOOK_DAY, 50),
    aiMaxDailyCostUsd: Number.isFinite(maxCostRaw) && maxCostRaw >= 0 ? maxCostRaw : 5,
    aiInputCostPer1kUsd: parseOptionalRate(process.env.AI_INPUT_COST_PER_1K_USD),
    aiOutputCostPer1kUsd: parseOptionalRate(process.env.AI_OUTPUT_COST_PER_1K_USD),
    aiRequestTimeoutMs: parsePositiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 45e3)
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
  const pricingConfigured = cfg.aiInputCostPer1kUsd !== null && cfg.aiOutputCostPer1kUsd !== null;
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

// shared/writerSchemas.ts
import { z as z2 } from "zod";

// shared/kdpSpecs.ts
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
function findTrimDefinition(trimSize) {
  return KDP_TRIM_CATALOG.find((t) => t.value === trimSize) ?? null;
}
function getGutterMarginIn(pageCount) {
  if (pageCount <= 150) return 0.375;
  if (pageCount <= 300) return 0.5;
  if (pageCount <= 500) return 0.625;
  if (pageCount <= 700) return 0.75;
  return 0.875;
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
  let z4 = 0;
  elements.push({
    element_type: "heading",
    z_index: z4++,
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
      z_index: z4++,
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
      z_index: z4++,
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

// server/app.ts
var planPageIdParamSchema = z3.string().trim().min(1).max(120);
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
