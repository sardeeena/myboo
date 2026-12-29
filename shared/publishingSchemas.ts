import { z } from 'zod';

// =============================================================================
// Versioned Platform Ruleset Metadata (guidance only — never guaranteed approval)
// =============================================================================

export const KDP_LISTING_RULESET = {
  version: '2026.1-kdp-listing-guidance',
  effectiveNote:
    'Guidance based on published Amazon KDP paperback/hardcover listing documentation. Verify live limits directly inside Amazon KDP before submission.',
  maxKeywords: 7,
  maxKeywordLength: 50,
  maxDescriptionLength: 4000,
  maxCategories: 3,
  maxTitleLength: 200,
  maxSubtitleLength: 200,
} as const;

export const PUBLISHING_PROFILES = [
  {
    id: 'amazon_kdp_paperback',
    label: 'Amazon KDP Paperback',
    platform: 'amazon_kdp',
    format: 'paperback',
    note: 'Manual upload to Amazon KDP. KDP Print Previewer review is mandatory.',
  },
  {
    id: 'amazon_kdp_hardcover',
    label: 'Amazon KDP Hardcover',
    platform: 'amazon_kdp',
    format: 'hardcover',
    note: 'Manual upload to Amazon KDP where supported (case laminate specs vary; check live KDP template).',
  },
  {
    id: 'generic_print',
    label: 'Generic Print Distribution',
    platform: 'generic_print',
    format: 'paperback',
    note: 'Print-ready PDF handoff for independent printers or other manual distributors.',
  },
] as const;

export const AMAZON_MARKETPLACES = [
  { code: 'amazon.com', label: 'Amazon.com (US)', currency: 'USD' },
  { code: 'amazon.co.uk', label: 'Amazon.co.uk (UK)', currency: 'GBP' },
  { code: 'amazon.de', label: 'Amazon.de (DE)', currency: 'EUR' },
  { code: 'amazon.fr', label: 'Amazon.fr (FR)', currency: 'EUR' },
  { code: 'amazon.es', label: 'Amazon.es (ES)', currency: 'EUR' },
  { code: 'amazon.it', label: 'Amazon.it (IT)', currency: 'EUR' },
  { code: 'amazon.ca', label: 'Amazon.ca (CA)', currency: 'CAD' },
  { code: 'amazon.com.au', label: 'Amazon.com.au (AU)', currency: 'AUD' },
  { code: 'amazon.co.jp', label: 'Amazon.co.jp (JP)', currency: 'JPY' },
  { code: 'amazon.ae', label: 'Amazon.ae (UAE)', currency: 'AED' },
  { code: 'amazon.sa', label: 'Amazon.sa (KSA)', currency: 'SAR' },
  { code: 'other_print', label: 'Other Print Platform', currency: 'USD' },
] as const;

export const PUBLISHING_STATUSES = [
  'draft',
  'preparing',
  'ready_for_upload',
  'uploaded_externally',
  'in_review',
  'published',
  'rejected',
  'unpublished',
] as const;

export type PublishingStatus = (typeof PUBLISHING_STATUSES)[number];
export type PublishingProfileId = 'amazon_kdp_paperback' | 'amazon_kdp_hardcover' | 'generic_print';
export type IsbnSource = 'user_owned' | 'platform_assigned' | 'pending' | 'not_required';
export type ProvenanceKind = 'user_research' | 'sourced' | 'ai_suggestion';
export type ChecklistItemState = 'not_started' | 'in_progress' | 'completed' | 'needs_attention';
export type AiPublishingTaskType =
  | 'description_improve'
  | 'keyword_ideas'
  | 'category_suggestions'
  | 'metadata_review'
  | 'consistency_check'
  | 'age_review'
  | 'checklist_help';

// =============================================================================
// Real ISBN-10 and ISBN-13 Checksum Validator (NEVER generates fake ISBNs)
// =============================================================================

export interface IsbnValidationResult {
  empty: boolean;
  valid: boolean;
  format: 'ISBN-10' | 'ISBN-13' | null;
  normalized: string;
  error: string | null;
}

export function validateIsbn(raw: string | null | undefined): IsbnValidationResult {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { empty: true, valid: true, format: null, normalized: '', error: null };
  }
  const normalized = trimmed.replace(/[\s-]+/g, '').toUpperCase();

  if (/^\d{9}[\dX]$/.test(normalized)) {
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      const ch = normalized[i];
      const digit = ch === 'X' ? 10 : Number(ch);
      sum += digit * (10 - i);
    }
    if (sum % 11 === 0) {
      return { empty: false, valid: true, format: 'ISBN-10', normalized, error: null };
    }
    return {
      empty: false,
      valid: false,
      format: 'ISBN-10',
      normalized,
      error: 'ISBN-10 checksum digit is invalid.',
    };
  }

  if (/^\d{13}$/.test(normalized)) {
    if (!normalized.startsWith('978') && !normalized.startsWith('979')) {
      return {
        empty: false,
        valid: false,
        format: 'ISBN-13',
        normalized,
        error: 'ISBN-13 must begin with prefix 978 or 979.',
      };
    }
    let sum = 0;
    for (let i = 0; i < 12; i += 1) {
      const digit = Number(normalized[i]);
      sum += i % 2 === 0 ? digit : digit * 3;
    }
    const expectedCheck = (10 - (sum % 10)) % 10;
    const actualCheck = Number(normalized[12]);
    if (expectedCheck === actualCheck) {
      return { empty: false, valid: true, format: 'ISBN-13', normalized, error: null };
    }
    return {
      empty: false,
      valid: false,
      format: 'ISBN-13',
      normalized,
      error: `ISBN-13 checksum is invalid (expected final digit ${expectedCheck}).`,
    };
  }

  return {
    empty: false,
    valid: false,
    format: null,
    normalized,
    error: 'ISBN must be a valid 10-digit (ISBN-10) or 13-digit (ISBN-13) identifier.',
  };
}

// =============================================================================
// Guided 15-Step Manual KDP Publishing Checklist
// =============================================================================

export interface PublishingChecklistItem {
  id: string;
  order: number;
  label: string;
  guidance: string;
  externalStep: boolean;
  state: ChecklistItemState;
  note: string;
  completed_at: string | null;
}

export const DEFAULT_KDP_CHECKLIST_TEMPLATE: ReadonlyArray<Omit<PublishingChecklistItem, 'state' | 'note' | 'completed_at'>> = [
  { id: 'confirm_rights', order: 1, label: 'Confirm book rights and originality', guidance: 'Verify you hold all rights to text, illustrations, fonts, and translations.', externalStep: false },
  { id: 'confirm_ai_disclosure', order: 2, label: 'Confirm AI-content disclosure', guidance: 'Prepare accurate disclosure of any AI-generated or AI-assisted text/images as required by Amazon KDP.', externalStep: false },
  { id: 'review_metadata', order: 3, label: 'Review title, subtitle, author, and metadata', guidance: 'Check spelling, series info, contributors, edition number, and language match your interior and cover.', externalStep: false },
  { id: 'review_description', order: 4, label: 'Review description', guidance: 'Proofread formatting, readability, age framing, and avoid unsupported claims or promotional clutter.', externalStep: false },
  { id: 'review_keywords_categories', order: 5, label: 'Review keywords and categories', guidance: 'Confirm keywords stay within current KDP limits, avoid repetition, and categories fit your reading age.', externalStep: false },
  { id: 'verify_isbn', order: 6, label: 'Verify ISBN status', guidance: 'Confirm user-owned ISBN checksum or plan to assign a KDP ISBN manually in your KDP dashboard.', externalStep: false },
  { id: 'verify_interior_pdf', order: 7, label: 'Verify final interior PDF export', guidance: 'Confirm the latest completed interior PDF matches current book content and approved fingerprint.', externalStep: false },
  { id: 'verify_cover_pdf', order: 8, label: 'Verify final cover PDF export', guidance: 'Confirm the latest completed wraparound cover PDF matches current trim size, page count, and approval.', externalStep: false },
  { id: 'review_kdp_settings', order: 9, label: 'Review trim size, bleed, paper, and ink settings', guidance: 'Match exact print settings inside Amazon KDP to your approved MyBoo production configuration.', externalStep: false },
  { id: 'upload_interior_kdp', order: 10, label: 'Upload interior manually to Amazon KDP', guidance: 'External manual step: upload the downloaded final interior PDF directly in kdp.amazon.com.', externalStep: true },
  { id: 'upload_cover_kdp', order: 11, label: 'Upload cover manually to Amazon KDP', guidance: 'External manual step: upload the downloaded final cover PDF directly in kdp.amazon.com.', externalStep: true },
  { id: 'inspect_kdp_previewer', order: 12, label: 'Inspect every page in KDP Print Previewer', guidance: 'External mandatory validation: inspect bleed, margins, gutter, spine text, barcode zone, and image quality.', externalStep: true },
  { id: 'set_pricing_territories', order: 13, label: 'Set pricing and territories', guidance: 'External manual step: configure royalties, primary marketplace, and distribution territories inside KDP.', externalStep: true },
  { id: 'submit_kdp_review', order: 14, label: 'Submit for KDP review', guidance: 'External manual step: click Publish in KDP only after passing Print Previewer with zero errors.', externalStep: true },
  { id: 'record_live_status', order: 15, label: 'Record published status and external link', guidance: 'After KDP marks the book live, update your MyBoo status, listing URL, and external ASIN/ID.', externalStep: false },
];

export function normalizeChecklist(raw: unknown): PublishingChecklistItem[] {
  const existingMap = new Map<string, Partial<PublishingChecklistItem>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
        existingMap.set((item as { id: string }).id, item as Partial<PublishingChecklistItem>);
      }
    }
  }
  return DEFAULT_KDP_CHECKLIST_TEMPLATE.map((tpl) => {
    const prev = existingMap.get(tpl.id);
    const state: ChecklistItemState =
      prev?.state === 'in_progress' || prev?.state === 'completed' || prev?.state === 'needs_attention'
        ? prev.state
        : 'not_started';
    return {
      ...tpl,
      state,
      note: typeof prev?.note === 'string' ? prev.note.slice(0, 1000) : '',
      completed_at: state === 'completed' && typeof prev?.completed_at === 'string' ? prev.completed_at : null,
    };
  });
}

// =============================================================================
// Zod Schemas
// =============================================================================

export const ContributorSchema = z.object({
  name: z.string().trim().min(1).max(160),
  role: z.enum(['author', 'illustrator', 'translator', 'editor', 'narrator', 'contributor']),
});

export const KeywordItemSchema = z.object({
  term: z.string().trim().min(1).max(120),
  relevance: z.enum(['high', 'medium', 'low']).default('medium'),
  intent: z.string().trim().max(160).default(''),
  sourceType: z.enum(['user_research', 'sourced', 'ai_suggestion']).default('user_research'),
  sourceNote: z.string().trim().max(240).default(''),
  researchedDate: z.string().trim().max(40).default(''),
});

export const CategoryDetailSchema = z.object({
  code: z.string().trim().max(60).default(''),
  path: z.string().trim().min(1).max(260),
  marketplace: z.string().trim().max(40).default('amazon.com'),
  sourceType: z.enum(['user_research', 'sourced', 'ai_suggestion']).default('user_research'),
  note: z.string().trim().max(240).default(''),
});

const safeUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must start with https:// or http://' },
  );

export const PublishingMetadataUpdateSchema = z
  .object({
    publishing_profile: z
      .enum(['amazon_kdp_paperback', 'amazon_kdp_hardcover', 'generic_print'])
      .optional(),
    title: z.string().trim().max(250).optional(),
    subtitle: z.string().trim().max(250).optional(),
    author_name: z.string().trim().max(160).optional(),
    contributors: z.array(ContributorSchema).max(20).optional(),
    publisher_imprint: z.string().trim().max(160).optional(),
    description: z.string().max(6000).optional(),
    reading_age_min: z.number().int().min(0).max(18).nullable().optional(),
    reading_age_max: z.number().int().min(0).max(18).nullable().optional(),
    grade_range: z.string().trim().max(60).optional(),
    language: z.string().trim().min(2).max(20).optional(),
    edition_number: z.number().int().min(1).max(999).optional(),
    series_name: z.string().trim().max(180).optional(),
    series_volume: z.string().trim().max(40).optional(),
    planned_publication_date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
      .or(z.literal(''))
      .nullable()
      .optional(),
    isbn: z.string().trim().max(40).optional(),
    isbn_source: z.enum(['user_owned', 'platform_assigned', 'pending', 'not_required']).optional(),
    isbn_assigned_date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
      .or(z.literal(''))
      .nullable()
      .optional(),
    keywords: z.array(KeywordItemSchema).max(20).optional(),
    categories_detail: z.array(CategoryDetailSchema).max(10).optional(),
    subjects: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    primary_marketplace: z.string().trim().min(1).max(60).optional(),
    pricing_notes: z.string().max(2000).optional(),
    ai_disclosure_status: z.enum(['unknown', 'no_ai', 'ai_assisted', 'ai_generated']).optional(),
    ai_disclosure_notes: z.string().max(2000).optional(),
    external_book_url: safeUrlSchema.optional(),
    external_identifier: z.string().trim().max(120).optional(),
    change_summary: z.string().trim().max(240).optional(),
  })
  .strict();

export const ChecklistUpdateSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        state: z.enum(['not_started', 'in_progress', 'completed', 'needs_attention']),
        note: z.string().max(1000).default(''),
      }),
    )
    .max(30),
});

export const MarketplaceUpsertSchema = z.object({
  marketplace_label: z.string().trim().min(1).max(120),
  platform_type: z.enum(['amazon_kdp', 'generic_print']).default('amazon_kdp'),
  status: z
    .enum(['planned', 'preparing', 'submitted_externally', 'live', 'paused', 'rejected'])
    .default('planned'),
  currency: z.string().trim().min(3).max(8).default('USD'),
  list_price_note: z.string().trim().max(160).default(''),
  distribution_notes: z.string().max(1000).default(''),
  external_listing_url: safeUrlSchema.default(''),
  external_asin_or_id: z.string().trim().max(120).default(''),
  marketplace_notes: z.string().max(1500).default(''),
});

export const PublishingStatusTransitionSchema = z.object({
  to_status: z.enum(PUBLISHING_STATUSES),
  note: z.string().trim().max(1000).default(''),
  marketplace_code: z.string().trim().max(60).default(''),
  interior_export_id: z.string().uuid().nullable().optional(),
  cover_export_id: z.string().uuid().nullable().optional(),
  external_book_url: safeUrlSchema.default(''),
  external_identifier: z.string().trim().max(120).default(''),
});

export const AiPublishingAssistSchema = z.object({
  task_type: z.enum([
    'description_improve',
    'keyword_ideas',
    'category_suggestions',
    'metadata_review',
    'consistency_check',
    'age_review',
    'checklist_help',
  ]),
  focus_note: z.string().trim().max(500).default(''),
});

export const AiSuggestionReviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  review_note: z.string().trim().max(500).default(''),
  apply_to_description: z.boolean().optional(),
});

// =============================================================================
// Pure Analyzers: Description Quality, Keyword Health, and Publishing Readiness
// =============================================================================

export type KeywordItem = z.infer<typeof KeywordItemSchema>;
export type CategoryDetail = z.infer<typeof CategoryDetailSchema>;
export type Contributor = z.infer<typeof ContributorSchema>;

export interface DescriptionAnalysis {
  charCount: number;
  maxChars: number;
  wordCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  paragraphCount: number;
  readabilityLabel: 'Clear & concise' | 'Balanced' | 'Dense — consider shorter sentences' | 'Empty';
  issues: Array<{ severity: 'error' | 'warning' | 'info'; message: string }>;
}

export function analyzeDescriptionQuality(
  description: string,
  readingAgeMin?: number | null,
  readingAgeMax?: number | null,
): DescriptionAnalysis {
  const trimmed = (description ?? '').trim();
  if (!trimmed) {
    return {
      charCount: 0,
      maxChars: KDP_LISTING_RULESET.maxDescriptionLength,
      wordCount: 0,
      sentenceCount: 0,
      avgWordsPerSentence: 0,
      paragraphCount: 0,
      readabilityLabel: 'Empty',
      issues: [{ severity: 'warning', message: 'Book description is empty.' }],
    };
  }

  const charCount = trimmed.length;
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const sentences = trimmed.split(/[.!?؟]+/).map((s) => s.trim()).filter(Boolean);
  const sentenceCount = Math.max(sentences.length, 1);
  const avgWordsPerSentence = Number((wordCount / sentenceCount).toFixed(1));
  const paragraphCount = trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).length;

  const issues: DescriptionAnalysis['issues'] = [];
  if (charCount > KDP_LISTING_RULESET.maxDescriptionLength) {
    issues.push({
      severity: 'error',
      message: `Description exceeds the ${KDP_LISTING_RULESET.maxDescriptionLength}-character KDP guidance limit (${charCount} chars).`,
    });
  } else if (wordCount < 40) {
    issues.push({
      severity: 'warning',
      message: 'Description is quite short (under 40 words). Consider summarizing the story, age fit, and learning value.',
    });
  }

  if (/<script|javascript:|on\w+\s*=/i.test(trimmed)) {
    issues.push({
      severity: 'error',
      message: 'Remove unsafe HTML or script markup from the description.',
    });
  }

  if (/\b(free|bestseller|#1|best seller|discount|limited time|buy now|guaranteed)\b/i.test(trimmed)) {
    issues.push({
      severity: 'warning',
      message: 'Contains promotional or unverifiable ranking language that KDP guidelines often flag.',
    });
  }

  if (paragraphCount === 1 && wordCount > 90) {
    issues.push({
      severity: 'info',
      message: 'Break long descriptions into short paragraphs for easier parent scanning.',
    });
  }

  if (readingAgeMin !== null && readingAgeMin !== undefined && readingAgeMax !== null && readingAgeMax !== undefined) {
    const mentionsAge = new RegExp(`ages?\\s*${readingAgeMin}|${readingAgeMin}\\s*[-–to]+\\s*${readingAgeMax}`, 'i').test(trimmed);
    if (!mentionsAge) {
      issues.push({
        severity: 'info',
        message: `Consider mentioning the target reading age (${readingAgeMin}–${readingAgeMax}) clearly for parents.`,
      });
    }
  }

  const readabilityLabel: DescriptionAnalysis['readabilityLabel'] =
    avgWordsPerSentence <= 15
      ? 'Clear & concise'
      : avgWordsPerSentence <= 22
        ? 'Balanced'
        : 'Dense — consider shorter sentences';

  return {
    charCount,
    maxChars: KDP_LISTING_RULESET.maxDescriptionLength,
    wordCount,
    sentenceCount,
    avgWordsPerSentence,
    paragraphCount,
    readabilityLabel,
    issues,
  };
}

export interface KeywordAnalysis {
  totalCount: number;
  maxCount: number;
  overLimitCount: number;
  duplicates: string[];
  repeatedWords: Array<{ word: string; count: number }>;
  provenanceCounts: { user_research: number; sourced: number; ai_suggestion: number };
  issues: Array<{ severity: 'error' | 'warning' | 'info'; message: string }>;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'into', 'about', 'books', 'book',
]);

export function analyzeKeywords(
  keywords: KeywordItem[],
  title = '',
  subtitle = '',
): KeywordAnalysis {
  const issues: KeywordAnalysis['issues'] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const wordCounts = new Map<string, number>();
  const provenanceCounts = { user_research: 0, sourced: 0, ai_suggestion: 0 };
  let overLimitCount = 0;

  const titleWords = new Set(
    `${title} ${subtitle}`
      .toLowerCase()
      .split(/[^a-z0-9\u0600-\u06FF]+/i)
      .filter((w) => w.length >= 4 && !STOP_WORDS.has(w)),
  );
  const titleOverlap = new Set<string>();

  for (const kw of keywords) {
    provenanceCounts[kw.sourceType] = (provenanceCounts[kw.sourceType] ?? 0) + 1;
    const norm = kw.term.trim().toLowerCase().replace(/\s+/g, ' ');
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
      severity: 'error',
      message: `Exceeds the ${KDP_LISTING_RULESET.maxKeywords}-keyword guidance limit (${keywords.length} entered).`,
    });
  }
  if (overLimitCount > 0) {
    issues.push({
      severity: 'error',
      message: `${overLimitCount} keyword phrase(s) exceed ${KDP_LISTING_RULESET.maxKeywordLength} characters.`,
    });
  }
  if (duplicates.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Duplicate keyword entries found: ${Array.from(new Set(duplicates)).join(', ')}.`,
    });
  }

  const repeatedWords = Array.from(wordCounts.entries())
    .filter(([, count]) => count >= 3)
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count);

  if (repeatedWords.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Excessive word repetition across keywords: ${repeatedWords.map((r) => `"${r.word}" (×${r.count})`).join(', ')}.`,
    });
  }
  if (titleOverlap.size > 0) {
    issues.push({
      severity: 'info',
      message: `Words already in title/subtitle may be redundant in KDP keywords: ${Array.from(titleOverlap).slice(0, 6).join(', ')}.`,
    });
  }
  if (provenanceCounts.ai_suggestion > 0) {
    issues.push({
      severity: 'info',
      message: `${provenanceCounts.ai_suggestion} keyword(s) originated from AI suggestions. Verify manually before publishing.`,
    });
  }

  return {
    totalCount: keywords.length,
    maxCount: KDP_LISTING_RULESET.maxKeywords,
    overLimitCount,
    duplicates: Array.from(new Set(duplicates)),
    repeatedWords,
    provenanceCounts,
    issues,
  };
}

export interface ReadinessCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface PublishingReadinessResult {
  overallStatus: 'ready_for_manual_upload' | 'needs_attention' | 'blocked';
  blockingCount: number;
  warningCount: number;
  checks: ReadinessCheckItem[];
  latestValidInteriorExportId: string | null;
  latestValidCoverExportId: string | null;
}

export function evaluatePublishingReadiness(input: {
  publishingProfile: PublishingProfileId;
  bookFormat: string;
  title: string;
  authorName: string;
  description: string;
  language: string;
  readingAgeMin: number | null;
  readingAgeMax: number | null;
  isbn: string;
  isbnSource: IsbnSource;
  keywords: KeywordItem[];
  categoriesDetail: CategoryDetail[];
  aiDisclosureStatus: string;
  kdpValid: boolean;
  kdpErrorSummary: string | null;
  approvalGateState: string;
  currentSourceFingerprint: string;
  exports: Array<{
    id: string;
    export_type: string;
    status: string;
    is_final?: boolean;
    is_outdated?: boolean;
    source_fingerprint?: string | null;
    preflight_report?: { status?: string; errors?: Array<unknown> } | null;
    version_number?: number;
  }>;
}): PublishingReadinessResult {
  const checks: ReadinessCheckItem[] = [];

  // 1. Publishing profile vs book format consistency
  const profileObj = PUBLISHING_PROFILES.find((p) => p.id === input.publishingProfile);
  if (
    profileObj &&
    profileObj.platform === 'amazon_kdp' &&
    input.bookFormat !== profileObj.format
  ) {
    checks.push({
      id: 'profile_format',
      label: 'Publishing profile matches production format',
      status: 'fail',
      detail: `Profile "${profileObj.label}" expects format "${profileObj.format}", but book production format is "${input.bookFormat}".`,
    });
  } else {
    checks.push({
      id: 'profile_format',
      label: 'Publishing profile matches production format',
      status: 'pass',
      detail: `Aligned with ${profileObj?.label ?? input.publishingProfile}.`,
    });
  }

  // 2. KDP spec validation
  checks.push({
    id: 'kdp_config',
    label: 'Production print specifications valid',
    status: input.kdpValid ? 'pass' : 'fail',
    detail: input.kdpValid ? 'Trim, paper, ink, bleed, and page count pass KDP rules.' : input.kdpErrorSummary ?? 'Resolve KDP spec errors in PDF Production.',
  });

  // 3. Approval gate
  const approvalPass = input.approvalGateState === 'ready_for_final_export';
  checks.push({
    id: 'qc_and_approval',
    label: 'Fresh clean QC report & human production approval',
    status: approvalPass ? 'pass' : 'fail',
    detail: approvalPass
      ? 'Latest QC report has zero errors and matches the approved production fingerprint.'
      : `Current production gate state: ${input.approvalGateState.replace(/_/g, ' ')}. Re-run QC and approve in PDF Production.`,
  });

  // 4. Final Interior PDF check
  const matchingInterior = input.exports.find(
    (e) =>
      e.export_type === 'interior_pdf' &&
      e.status === 'completed' &&
      e.is_final === true &&
      !e.is_outdated &&
      e.source_fingerprint === input.currentSourceFingerprint &&
      (e.preflight_report?.status !== 'blocked' && (e.preflight_report?.errors?.length ?? 0) === 0),
  );
  checks.push({
    id: 'final_interior_pdf',
    label: 'Current final Interior PDF ready',
    status: matchingInterior ? 'pass' : 'fail',
    detail: matchingInterior
      ? `Interior PDF v${matchingInterior.version_number ?? '?'} matches current approved fingerprint with zero blocking preflight errors.`
      : 'Generate a fresh final Interior PDF in PDF Production after your latest edits and approval.',
  });

  // 5. Final Cover PDF check
  const matchingCover = input.exports.find(
    (e) =>
      e.export_type === 'cover_pdf' &&
      e.status === 'completed' &&
      e.is_final === true &&
      !e.is_outdated &&
      e.source_fingerprint === input.currentSourceFingerprint &&
      (e.preflight_report?.status !== 'blocked' && (e.preflight_report?.errors?.length ?? 0) === 0),
  );
  checks.push({
    id: 'final_cover_pdf',
    label: 'Current final Cover PDF ready',
    status: matchingCover ? 'pass' : 'fail',
    detail: matchingCover
      ? `Cover PDF v${matchingCover.version_number ?? '?'} matches current approved fingerprint with zero blocking preflight errors.`
      : 'Generate a fresh final Cover PDF in PDF Production after your latest edits and approval.',
  });

  // 6. Required core metadata
  const missingMeta: string[] = [];
  if (!input.title.trim()) missingMeta.push('title');
  if (!input.authorName.trim()) missingMeta.push('author');
  if (!input.language.trim()) missingMeta.push('language');
  checks.push({
    id: 'core_metadata',
    label: 'Core listing metadata complete',
    status: missingMeta.length === 0 ? 'pass' : 'fail',
    detail: missingMeta.length === 0 ? 'Title, author, and language are populated.' : `Missing required fields: ${missingMeta.join(', ')}.`,
  });

  // 7. Description
  const descAnalysis = analyzeDescriptionQuality(input.description, input.readingAgeMin, input.readingAgeMax);
  const descErrors = descAnalysis.issues.filter((i) => i.severity === 'error');
  checks.push({
    id: 'description',
    label: 'Book description quality',
    status: descErrors.length > 0 ? 'fail' : !input.description.trim() ? 'warn' : descAnalysis.issues.some((i) => i.severity === 'warning') ? 'warn' : 'pass',
    detail:
      descErrors.length > 0
        ? descErrors[0].message
        : !input.description.trim()
          ? 'Add a parent-friendly book description before uploading.'
          : `${descAnalysis.wordCount} words (${descAnalysis.charCount}/${descAnalysis.maxChars} chars) — ${descAnalysis.readabilityLabel}.`,
  });

  // 8. ISBN check
  const isbnCheck = validateIsbn(input.isbn);
  if (!isbnCheck.valid) {
    checks.push({
      id: 'isbn',
      label: 'ISBN checksum valid',
      status: 'fail',
      detail: isbnCheck.error ?? 'Invalid ISBN.',
    });
  } else if (input.isbnSource === 'user_owned' && isbnCheck.empty) {
    checks.push({
      id: 'isbn',
      label: 'ISBN checksum valid',
      status: 'fail',
      detail: 'User-owned ISBN source is selected, but no ISBN number has been entered.',
    });
  } else if (isbnCheck.empty && input.isbnSource === 'pending') {
    checks.push({
      id: 'isbn',
      label: 'ISBN status',
      status: 'warn',
      detail: 'ISBN is marked pending. Supply your own ISBN or assign a platform ISBN during manual upload.',
    });
  } else {
    checks.push({
      id: 'isbn',
      label: 'ISBN status',
      status: 'pass',
      detail: isbnCheck.empty
        ? `ISBN source: ${input.isbnSource.replace(/_/g, ' ')}.`
        : `${isbnCheck.format} checksum verified (${isbnCheck.normalized}).`,
    });
  }

  // 9. Keywords & Categories
  const kwAnalysis = analyzeKeywords(input.keywords, input.title, '');
  const kwError = kwAnalysis.issues.find((i) => i.severity === 'error');
  checks.push({
    id: 'keywords_categories',
    label: 'Keywords & categories within ruleset limits',
    status: kwError || input.categoriesDetail.length > KDP_LISTING_RULESET.maxCategories ? 'fail' : input.keywords.length === 0 || input.categoriesDetail.length === 0 ? 'warn' : kwAnalysis.issues.some((i) => i.severity === 'warning') ? 'warn' : 'pass',
    detail: kwError
      ? kwError.message
      : input.categoriesDetail.length > KDP_LISTING_RULESET.maxCategories
        ? `Categories exceed ${KDP_LISTING_RULESET.maxCategories}-category guidance limit.`
        : `${input.keywords.length}/${KDP_LISTING_RULESET.maxKeywords} keywords, ${input.categoriesDetail.length}/${KDP_LISTING_RULESET.maxCategories} categories.`,
  });

  // 10. AI Disclosure
  checks.push({
    id: 'ai_disclosure',
    label: 'AI-content disclosure declared',
    status: input.aiDisclosureStatus && input.aiDisclosureStatus !== 'unknown' ? 'pass' : 'warn',
    detail:
      input.aiDisclosureStatus && input.aiDisclosureStatus !== 'unknown'
        ? `Declared as "${input.aiDisclosureStatus.replace(/_/g, ' ')}". Verify exact wording in KDP.`
        : 'Select your AI-content disclosure status before submitting to Amazon KDP.',
  });

  const blockingCount = checks.filter((c) => c.status === 'fail').length;
  const warningCount = checks.filter((c) => c.status === 'warn').length;
  const overallStatus: PublishingReadinessResult['overallStatus'] =
    blockingCount > 0 ? 'blocked' : warningCount > 0 ? 'needs_attention' : 'ready_for_manual_upload';

  return {
    overallStatus,
    blockingCount,
    warningCount,
    checks,
    latestValidInteriorExportId: matchingInterior?.id ?? null,
    latestValidCoverExportId: matchingCover?.id ?? null,
  };
}
