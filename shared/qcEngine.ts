import { evaluateKdpSpecs, KDP_CONSTANTS, KDP_RULESET_METADATA, type KdpSpecInput } from './kdpSpecs.ts';
import { validateChildrenContent } from './contentSafety.ts';
import { validateIllustrationAsset } from './illustrationQc.ts';
import {
  extractElementPlainText,
  validatePageLayout,
  type DesignerElement,
} from './pageDesignerSchemas.ts';
import {
  computeCoverWrapGeometry,
  validateCoverDesign,
  type CoverElement,
} from './coverSchemas.ts';
import {
  BUILT_IN_QC_PROFILES,
  type QcCategorySummary,
  type QcFinding,
  type QcFindingStateRecord,
  type QcModule,
  type QcProfileConfig,
  type QcReportResult,
  type QcSeverity,
} from './qcSchemas.ts';
import type { IllustrationPlacementMode } from './illustrationSchemas.ts';
import type { WriterPageContent } from './writerSchemas.ts';

/**
 * Unified Phase 7 Quality Control Engine.
 * Composes the existing authoritative validators directly (zero duplicate rule sets):
 *  - evaluateKdpSpecs (shared/kdpSpecs.ts)
 *  - validateChildrenContent (shared/contentSafety.ts)
 *  - validateIllustrationAsset (shared/illustrationQc.ts)
 *  - validatePageLayout (shared/pageDesignerSchemas.ts)
 *  - validateCoverDesign + computeCoverWrapGeometry (shared/coverSchemas.ts)
 *  - optional unsupportedGlyphsChecker (server/pdfUnicode.ts)
 */

export interface QcBookInput {
  id: string;
  title: string;
  subtitle?: string | null;
  author_name?: string | null;
  description?: string | null;
  book_format: KdpSpecInput['book_format'];
  interior_type: KdpSpecInput['interior_type'];
  paper_type: KdpSpecInput['paper_type'];
  ink_type: KdpSpecInput['ink_type'];
  trim_size: string;
  target_page_count: number;
  bleed_config: KdpSpecInput['bleed_config'];
  target_age_group?: string | null;
  language?: string | null;
  status?: string | null;
}

export interface QcResearchInput {
  id: string;
  title: string;
  source_type?: string | null;
  source_url?: string | null;
  verification_status?: string | null;
  summary?: string | null;
}

export interface QcPlanSectionPageInput {
  page_number?: number;
  title?: string;
  purpose?: string;
  activity_type?: string;
  requires_answer_key?: boolean;
  learning_objective?: string;
}

export interface QcPlanInput {
  id?: string;
  status?: string | null;
  approval_status?: string | null;
  sections?: Array<{
    title?: string;
    learning_objectives?: string[];
    pages?: QcPlanSectionPageInput[];
  }>;
  learning_objectives?: Array<string | { title?: string }>;
  target_page_count?: number | null;
}

export interface QcCharacterInput {
  id?: string;
  name: string;
  role?: string;
  description?: string;
  traits?: string;
  important_facts?: string;
}

export interface QcVisualRefInput {
  id: string;
  character_name?: string | null;
  status?: string | null;
  approval_status?: string | null;
}

export interface QcWriterDraftInput {
  id: string;
  page_number?: number | null;
  page_id?: string | null;
  title?: string | null;
  status?: string | null;
  content?: WriterPageContent | null;
  is_ai_generated?: boolean;
  requires_answer_key?: boolean;
  learning_objective_title?: string | null;
  page_purpose?: string | null;
  activity_type?: string | null;
}

export interface QcIllustrationInput {
  id: string;
  title?: string | null;
  mime_type?: string | null;
  width_px?: number | null;
  height_px?: number | null;
  file_size_bytes?: number | null;
  sha256_hash?: string | null;
  placement_mode?: IllustrationPlacementMode | null;
  status?: string | null;
  approval_status?: string | null;
  is_ai_generated?: boolean;
  has_character_ref?: boolean;
  has_style_profile?: boolean;
  page_id?: string | null;
  page_number?: number | null;
}

export interface QcPageInput {
  id: string;
  page_number: number;
  title: string;
  page_type?: string | null;
  approval_status?: string | null;
  bleed_enabled?: boolean | null;
  page_width_pt?: number | null;
  page_height_pt?: number | null;
  elements: DesignerElement[];
}

export interface QcCoverInput {
  id?: string;
  title?: string | null;
  finish?: string | null;
  elements: CoverElement[];
  include_barcode_zone?: boolean;
  page_count_override?: number | null;
}

export interface UnsupportedGlyphHit {
  char: string;
  codePoint: string;
  count: number;
  pageNumber?: number;
  elementId?: string;
}

export interface QcEvaluationInput {
  book: QcBookInput;
  research?: QcResearchInput[];
  plan?: QcPlanInput | null;
  characters?: QcCharacterInput[];
  visualRefs?: QcVisualRefInput[];
  drafts?: QcWriterDraftInput[];
  illustrations?: QcIllustrationInput[];
  pages?: QcPageInput[];
  cover?: QcCoverInput | null;
  profile?: QcProfileConfig;
  findingStates?: QcFindingStateRecord[];
  unsupportedGlyphsChecker?: (
    samples: Array<{ text: string; pageNumber?: number; elementId?: string }>,
  ) => UnsupportedGlyphHit[];
  nowIso?: string;
}

const MODULE_LABELS: Record<QcModule, string> = {
  kdp_specs: 'KDP Print Specs',
  research: 'Research Lab',
  plan: 'Book Planner',
  content: 'Content & Safety',
  continuity: 'Character Continuity',
  illustrations: 'Illustrations & DPI',
  layout: 'Page Layout & Margins',
  cover: 'Cover Studio',
  typography_fonts: 'Unicode & Fonts',
};

function makeFingerprint(module: QcModule, ruleId: string, scope = 'book'): string {
  return `${module}:${ruleId}:${scope}`.replace(/\s+/g, '_').slice(0, 220);
}

function normalizeTextForContent(draft: QcWriterDraftInput): WriterPageContent | null {
  const c = draft.content;
  if (!c || typeof c !== 'object') return null;
  const heading = typeof c.heading === 'string' ? c.heading : draft.title ?? '';
  const blocks = Array.isArray(c.blocks) ? c.blocks : [];
  return {
    heading,
    blocks,
    answer_key: typeof c.answer_key === 'string' ? c.answer_key : '',
    illustration_cue: typeof c.illustration_cue === 'string' ? c.illustration_cue : '',
    reading_level_note: typeof c.reading_level_note === 'string' ? c.reading_level_note : '',
    continuity_notes: typeof c.continuity_notes === 'string' ? c.continuity_notes : '',
  };
}

function parseMaxAge(group?: string | null): number {
  const nums = (group ?? '').match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return 8;
  return Math.max(...nums);
}

function hasHighNonLatinCharacters(text: string): boolean {
  // Flags characters outside basic Latin / Latin-1 / common punctuation when no fontKit checker is attached
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0590-\u05FF\u0400-\u04FF\u0370-\u03FF\u0900-\u097F]/.test(
    text,
  );
}

export function evaluateBookQuality(input: QcEvaluationInput): QcReportResult {
  const profile: QcProfileConfig = input.profile ?? BUILT_IN_QC_PROFILES.kdp_print_strict;
  const research = input.research ?? [];
  const plan = input.plan ?? null;
  const characters = input.characters ?? [];
  const visualRefs = input.visualRefs ?? [];
  const drafts = input.drafts ?? [];
  const illustrations = input.illustrations ?? [];
  const pages = [...(input.pages ?? [])].sort((a, b) => a.page_number - b.page_number);
  const cover = input.cover ?? null;
  const stateMap = new Map((input.findingStates ?? []).map((s) => [s.fingerprint, s]));

  const findings: QcFinding[] = [];
  const passedByModule = new Map<QcModule, number>();
  const bumpPass = (m: QcModule, n = 1) => {
    passedByModule.set(m, (passedByModule.get(m) ?? 0) + n);
  };

  const pushFinding = (
    raw: Omit<QcFinding, 'workflowState' | 'dismissReason' | 'resolutionNote' | 'reviewedAt' | 'isBlocking'>,
  ) => {
    const saved = stateMap.get(raw.fingerprint);
    const workflowState = saved?.status ?? 'open';
    const isResolvedOrDismissed = workflowState === 'dismissed' || workflowState === 'resolved';
    const isBlocking =
      !isResolvedOrDismissed &&
      (raw.severity === 'error' || (profile.block_on_warnings && raw.severity === 'warning'));

    findings.push({
      ...raw,
      workflowState,
      dismissReason: saved?.dismiss_reason || null,
      resolutionNote: saved?.resolution_note || null,
      reviewedAt: saved?.reviewed_at || null,
      isBlocking,
    });
  };

  const specInput: KdpSpecInput = {
    book_format: input.book.book_format,
    interior_type: input.book.interior_type,
    paper_type: input.book.paper_type,
    ink_type: input.book.ink_type,
    trim_size: input.book.trim_size,
    target_page_count: input.book.target_page_count,
    bleed_config: input.book.bleed_config,
  };

  // ---------------------------------------------------------------------------
  // 1. KDP PRINT SPECIFICATIONS (Reuses shared/kdpSpecs.ts -> evaluateKdpSpecs)
  // ---------------------------------------------------------------------------
  const kdp = evaluateKdpSpecs(specInput);
  bumpPass('kdp_specs', kdp.passedCount);

  for (const err of kdp.errors) {
    pushFinding({
      fingerprint: makeFingerprint('kdp_specs', err.id),
      ruleId: `kdp_${err.id}`,
      module: 'kdp_specs',
      category: err.kind,
      severity: 'error',
      title: `KDP Spec: ${err.label}`,
      message: err.message,
      remediation: 'Update trim size, paper/ink type, format, or target page count in book specifications.',
      sourceValidator: 'shared/kdpSpecs.ts:evaluateKdpSpecs',
      link: { navTarget: 'pdf', label: 'Review Specs & Export' },
      requiresHumanReview: false,
    });
  }

  for (const warn of kdp.warnings) {
    pushFinding({
      fingerprint: makeFingerprint('kdp_specs', warn.id),
      ruleId: `kdp_${warn.id}`,
      module: 'kdp_specs',
      category: warn.kind,
      severity: 'warning',
      title: `KDP Advisory: ${warn.label}`,
      message: warn.message,
      remediation: 'Review this specification advisory against the official Amazon KDP guidelines before uploading.',
      sourceValidator: 'shared/kdpSpecs.ts:evaluateKdpSpecs',
      link: { navTarget: 'pdf', label: 'Open PDF Production' },
      requiresHumanReview: warn.id === 'hardcover_verify',
    });
  }

  // Book metadata completeness
  if (!input.book.author_name?.trim() || !input.book.description?.trim()) {
    pushFinding({
      fingerprint: makeFingerprint('kdp_specs', 'metadata_incomplete'),
      ruleId: 'metadata_incomplete',
      module: 'kdp_specs',
      category: 'metadata',
      severity: 'info',
      title: 'Book metadata is incomplete',
      message: `Missing ${[!input.book.author_name?.trim() && 'author name', !input.book.description?.trim() && 'book description'].filter(Boolean).join(' and ')}.`,
      remediation: 'Complete author name and description for accurate PDF metadata and Cover Studio defaults.',
      sourceValidator: 'shared/qcEngine.ts:metadata',
      link: { navTarget: 'cover', label: 'Open Cover Studio' },
      requiresHumanReview: false,
    });
  } else {
    bumpPass('kdp_specs');
  }

  // ---------------------------------------------------------------------------
  // 2. RESEARCH LAB PROVENANCE & CITATIONS
  // ---------------------------------------------------------------------------
  if (research.length === 0) {
    pushFinding({
      fingerprint: makeFingerprint('research', 'no_research_records'),
      ruleId: 'no_research_records',
      module: 'research',
      category: 'provenance',
      severity: profile.require_research_sources ? 'error' : 'info',
      title: 'No Research Lab records attached',
      message:
        'This book has no saved research records or market notes. Add verified sources if the book contains factual or educational claims.',
      remediation: 'Capture source-backed notes or citations inside Research Lab.',
      sourceValidator: 'shared/qcEngine.ts:research',
      link: { navTarget: 'research', label: 'Open Research Lab' },
      requiresHumanReview: false,
    });
  } else {
    const unverifiedCount = research.filter((r) => {
      const hasUrl = Boolean(r.source_url && r.source_url.trim());
      const st = (r.verification_status ?? '').toLowerCase();
      return !hasUrl || st === 'unverified' || st === 'estimate' || st === 'ai_estimate';
    }).length;

    if (unverifiedCount > 0) {
      pushFinding({
        fingerprint: makeFingerprint('research', 'unverified_sources'),
        ruleId: 'unverified_sources',
        module: 'research',
        category: 'citations',
        severity: profile.require_research_sources ? 'warning' : 'info',
        title: `${unverifiedCount} research record(s) lack verified citation URLs`,
        message: `${unverifiedCount} of ${research.length} Research Lab record(s) are marked unverified/estimated or lack a source URL.`,
        remediation: 'Verify primary citations in Research Lab before publishing educational or factual claims.',
        sourceValidator: 'shared/qcEngine.ts:research',
        link: { navTarget: 'research', label: 'Review Research Lab' },
        requiresHumanReview: true,
        metadata: { total: research.length, unverifiedCount },
      });
    } else {
      bumpPass('research');
    }
  }

  // ---------------------------------------------------------------------------
  // 3. BOOK PLANNER APPROVAL & PAGE COVERAGE
  // ---------------------------------------------------------------------------
  const planApproval = (plan?.approval_status ?? plan?.status ?? '').toLowerCase();
  const isPlanApproved = planApproval === 'approved';
  const plannedPages: QcPlanSectionPageInput[] = [];
  if (plan?.sections && Array.isArray(plan.sections)) {
    for (const s of plan.sections) {
      if (Array.isArray(s.pages)) {
        for (const p of s.pages) plannedPages.push(p);
      }
    }
  }

  if (!plan) {
    pushFinding({
      fingerprint: makeFingerprint('plan', 'missing_plan'),
      ruleId: 'missing_plan',
      module: 'plan',
      category: 'planning',
      severity: profile.require_approved_plan ? 'error' : 'warning',
      title: 'Book Plan has not been created',
      message: 'No structured Book Planner outline exists for this title.',
      remediation: 'Create and approve a structured book plan in Book Planner before final export.',
      sourceValidator: 'shared/qcEngine.ts:plan',
      link: { navTarget: 'planner', label: 'Open Book Planner' },
      requiresHumanReview: false,
    });
  } else if (!isPlanApproved) {
    pushFinding({
      fingerprint: makeFingerprint('plan', 'plan_not_approved'),
      ruleId: 'plan_not_approved',
      module: 'plan',
      category: 'approval_gate',
      severity: profile.require_approved_plan ? 'warning' : 'info',
      title: `Book Plan status is "${planApproval || 'draft'}"`,
      message: 'The Book Planner outline has not been approved yet (or was invalidated by edits).',
      remediation: 'Review the outline and approve it in Book Planner so AI Writer and QC reflect the latest plan.',
      sourceValidator: 'shared/qcEngine.ts:plan',
      link: { navTarget: 'planner', label: 'Approve Book Plan' },
      requiresHumanReview: false,
    });
  } else {
    bumpPass('plan');
  }

  if (plannedPages.length > 0 && pages.length > 0 && pages.length < plannedPages.length) {
    const missingCount = plannedPages.length - pages.length;
    pushFinding({
      fingerprint: makeFingerprint('plan', 'planned_vs_designed_gap'),
      ruleId: 'planned_vs_designed_gap',
      module: 'plan',
      category: 'coverage',
      severity: 'warning',
      title: `${missingCount} planned page(s) not yet created in Page Designer`,
      message: `Book Planner outlines ${plannedPages.length} page(s), while Page Designer currently contains ${pages.length}.`,
      remediation: 'Create the remaining planned pages or reconcile the target outline in Book Planner.',
      sourceValidator: 'shared/qcEngine.ts:plan',
      link: { navTarget: 'designer', label: 'Open Page Designer' },
      requiresHumanReview: false,
      metadata: { plannedCount: plannedPages.length, designedCount: pages.length },
    });
  } else if (plannedPages.length > 0 && pages.length >= plannedPages.length) {
    bumpPass('plan');
  }

  // Page count vs book target check
  if (input.book.book_format !== 'ebook' && pages.length > 0 && pages.length !== input.book.target_page_count) {
    pushFinding({
      fingerprint: makeFingerprint('kdp_specs', 'actual_vs_target_pages'),
      ruleId: 'actual_vs_target_pages',
      module: 'kdp_specs',
      category: 'page_count',
      severity: 'warning',
      title: `Designed pages (${pages.length}) differ from target (${input.book.target_page_count})`,
      message: `Cover spine width is currently derived from target page count (${input.book.target_page_count}), while Page Designer has ${pages.length} page(s).`,
      remediation: 'Synchronize your target page count with final designed pages before generating Cover & Interior PDFs.',
      sourceValidator: 'shared/qcEngine.ts:page_count',
      link: { navTarget: 'cover', label: 'Verify Spine Width' },
      requiresHumanReview: false,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. CONTENT & EDUCATIONAL QUALITY (Reuses shared/contentSafety.ts)
  // ---------------------------------------------------------------------------
  if (drafts.length === 0 && pages.length === 0) {
    pushFinding({
      fingerprint: makeFingerprint('content', 'no_content'),
      ruleId: 'no_content',
      module: 'content',
      category: 'completeness',
      severity: 'error',
      title: 'Book contains no written drafts or designed pages',
      message: 'There is no manuscript or page content to validate or export.',
      remediation: 'Draft pages in AI Writer or create layouts inside Page Designer.',
      sourceValidator: 'shared/qcEngine.ts:content',
      link: { navTarget: 'writer', label: 'Open AI Writer' },
      requiresHumanReview: false,
    });
  }

  const allDraftTexts = drafts
    .map((d) => {
      const nc = normalizeTextForContent(d);
      if (!nc) return '';
      return `${nc.heading} ${nc.blocks.map((b) => `${b.text ?? ''} ${(b.items ?? []).join(' ')}`).join(' ')}`.trim();
    })
    .filter(Boolean);

  drafts.forEach((draft, idx) => {
    const content = normalizeTextForContent(draft);
    if (!content) return;
    const scope = draft.id || `p${draft.page_number ?? idx + 1}`;
    const pageNum = draft.page_number ?? undefined;

    if (profile.warn_on_unapproved_drafts && draft.status && draft.status !== 'approved' && draft.status !== 'accepted') {
      pushFinding({
        fingerprint: makeFingerprint('content', 'unapproved_draft', scope),
        ruleId: 'unapproved_draft',
        module: 'content',
        category: 'approval',
        severity: 'warning',
        title: `Draft not yet approved: ${draft.title || `Page ${pageNum ?? idx + 1}`}`,
        message: `Writer draft status is "${draft.status}". Accept and review it before final print production.`,
        remediation: 'Review and approve this draft in AI Writer.',
        sourceValidator: 'shared/qcEngine.ts:content',
        link: {
          navTarget: 'writer',
          label: pageNum ? `Open Writer (p.${pageNum})` : 'Open AI Writer',
          draftId: draft.id,
          pageNumber: pageNum ?? null,
          pageId: draft.page_id ?? null,
        },
        requiresHumanReview: true,
      });
    }

    if (profile.check_age_appropriateness) {
      const safety = validateChildrenContent(content, {
        targetAgeGroup: input.book.target_age_group || '4–8',
        requiresAnswerKey: Boolean(draft.requires_answer_key),
        learningObjectiveTitle: draft.learning_objective_title ?? undefined,
        pagePurpose: draft.page_purpose ?? undefined,
        activityType: draft.activity_type ?? undefined,
        bookFormat: input.book.book_format,
        interiorType: input.book.interior_type,
        otherPagesText: allDraftTexts.filter((_, i) => i !== idx),
        isAiGenerated: Boolean(draft.is_ai_generated),
      });

      bumpPass('content', safety.passedCount);

      for (const sf of safety.findings) {
        if (sf.severity === 'pass') continue;
        // Map noisy boilerplate human-review warning to 'info' so editorial errors stand out clearly
        const mappedSeverity: QcSeverity =
          sf.severity === 'error'
            ? 'error'
            : sf.id === 'human_review_required'
              ? 'info'
              : 'warning';

        pushFinding({
          fingerprint: makeFingerprint('content', sf.id, scope),
          ruleId: `content_${sf.id}`,
          module: 'content',
          category: sf.category,
          severity: mappedSeverity,
          title: `${sf.label}${pageNum ? ` (p.${pageNum})` : ''}`,
          message: sf.message,
          remediation:
            sf.category === 'safety'
              ? 'Remove or rewrite flagged content immediately before continuing.'
              : 'Edit the wording or objective alignment in AI Writer.',
          sourceValidator: 'shared/contentSafety.ts:validateChildrenContent',
          link: {
            navTarget: 'writer',
            label: pageNum ? `Edit Draft (p.${pageNum})` : 'Open AI Writer',
            draftId: draft.id,
            pageNumber: pageNum ?? null,
            pageId: draft.page_id ?? null,
          },
          requiresHumanReview: sf.category === 'accuracy',
        });
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 5. CHARACTER & CONTINUITY CONSISTENCY
  // ---------------------------------------------------------------------------
  if (profile.check_character_consistency && characters.length > 0) {
    const approvedRefNames = new Set(
      visualRefs
        .filter((r) => {
          const st = (r.approval_status ?? r.status ?? '').toLowerCase();
          return st === 'approved' || st === 'accepted';
        })
        .map((r) => (r.character_name ?? '').trim().toLowerCase())
        .filter(Boolean),
    );

    const missingRefChars = characters.filter(
      (c) => c.name?.trim() && !approvedRefNames.has(c.name.trim().toLowerCase()),
    );

    if (missingRefChars.length > 0) {
      pushFinding({
        fingerprint: makeFingerprint('continuity', 'missing_character_refs'),
        ruleId: 'missing_character_refs',
        module: 'continuity',
        category: 'character_visual_consistency',
        severity: 'warning',
        title: `${missingRefChars.length} character(s) lack an approved visual reference`,
        message: `Characters without an approved reference image in Illustration Lab: ${missingRefChars.map((c) => c.name).slice(0, 6).join(', ')}.`,
        remediation: 'Generate or upload and approve a visual reference sheet for each recurring character.',
        sourceValidator: 'shared/qcEngine.ts:continuity',
        link: { navTarget: 'illustrations', label: 'Open Illustration Lab' },
        requiresHumanReview: true,
        metadata: { missingCharacters: missingRefChars.map((c) => c.name) },
      });
    } else {
      bumpPass('continuity');
    }
  } else if (characters.length === 0) {
    bumpPass('continuity');
  }

  // ---------------------------------------------------------------------------
  // 6. ILLUSTRATIONS & RESOLUTION (Reuses shared/illustrationQc.ts)
  // ---------------------------------------------------------------------------
  const usedIllustrationIds = new Set<string>();
  for (const p of pages) {
    for (const el of p.elements) {
      if (el.visible && el.element_type === 'image' && el.illustration_id) {
        usedIllustrationIds.add(el.illustration_id);
      }
    }
  }
  if (cover) {
    for (const el of cover.elements) {
      if (el.visible && el.element_type === 'image' && el.illustration_id) {
        usedIllustrationIds.add(el.illustration_id);
      }
    }
  }

  const hashCounts = new Map<string, number>();
  for (const ill of illustrations) {
    if (ill.sha256_hash) {
      hashCounts.set(ill.sha256_hash, (hashCounts.get(ill.sha256_hash) ?? 0) + 1);
    }
  }

  for (const ill of illustrations) {
    const scope = ill.id;
    const isUsed = usedIllustrationIds.has(ill.id);
    const label = ill.title || 'Untitled Illustration';
    const approval = (ill.approval_status ?? ill.status ?? '').toLowerCase();

    if (approval && approval !== 'approved' && approval !== 'accepted' && isUsed) {
      pushFinding({
        fingerprint: makeFingerprint('illustrations', 'used_unapproved_asset', scope),
        ruleId: 'used_unapproved_asset',
        module: 'illustrations',
        category: 'approval',
        severity: 'warning',
        title: `Placed illustration is not approved: ${label}`,
        message: `Asset "${label}" is placed in a page or cover while its status is "${approval}".`,
        remediation: 'Inspect and approve the artwork in Illustration Lab.',
        sourceValidator: 'shared/qcEngine.ts:illustrations',
        link: {
          navTarget: 'illustrations',
          label: 'Review Asset',
          illustrationId: ill.id,
          pageId: ill.page_id ?? null,
          pageNumber: ill.page_number ?? null,
        },
        requiresHumanReview: true,
      });
    }

    if (!profile.allow_webp_images && ill.mime_type === 'image/webp' && isUsed) {
      pushFinding({
        fingerprint: makeFingerprint('illustrations', 'webp_disallowed_by_profile', scope),
        ruleId: 'webp_disallowed_by_profile',
        module: 'illustrations',
        category: 'format',
        severity: 'warning',
        title: `WebP asset used under strict profile: ${label}`,
        message: `"${label}" is WebP; your active validation profile prefers lossless PNG or high-quality JPEG for print masters.`,
        remediation: 'Convert or replace this asset with PNG or JPEG before final PDF generation.',
        sourceValidator: 'shared/qcEngine.ts:illustrations',
        link: { navTarget: 'illustrations', label: 'Open Illustration Lab', illustrationId: ill.id },
        requiresHumanReview: false,
      });
    }

    if (profile.warn_on_unused_assets && approval === 'approved' && !isUsed) {
      pushFinding({
        fingerprint: makeFingerprint('illustrations', 'unused_approved_asset', scope),
        ruleId: 'unused_approved_asset',
        module: 'illustrations',
        category: 'usage',
        severity: 'info',
        title: `Approved illustration not yet placed: ${label}`,
        message: `"${label}" is approved in Illustration Lab but is not placed on any page or cover.`,
        remediation: 'Place it in Page Designer / Cover Studio or archive it if no longer needed.',
        sourceValidator: 'shared/qcEngine.ts:illustrations',
        link: { navTarget: 'illustrations', label: 'Open Illustration Lab', illustrationId: ill.id },
        requiresHumanReview: false,
      });
    }

    const otherHashes =
      ill.sha256_hash && (hashCounts.get(ill.sha256_hash) ?? 0) > 1 ? [ill.sha256_hash] : [];

    const imgReport = validateIllustrationAsset({
      mimeType: ill.mime_type || 'image/png',
      widthPx: ill.width_px ?? null,
      heightPx: ill.height_px ?? null,
      fileSizeBytes: ill.file_size_bytes ?? 1,
      sha256Hash: ill.sha256_hash ?? null,
      existingHashesInBook: otherHashes,
      placementMode: ill.placement_mode ?? 'half_page',
      trimSize: input.book.trim_size,
      interiorType: input.book.interior_type,
      hasCharacterRef: Boolean(ill.has_character_ref),
      hasStyleProfile: Boolean(ill.has_style_profile),
      isAiGenerated: Boolean(ill.is_ai_generated),
    });

    bumpPass('illustrations', imgReport.passedCount);

    // Override DPI severity against active profile thresholds when image is placed or checked
    for (const f of imgReport.findings) {
      if (f.severity === 'pass') continue;
      // Avoid flooding QC with repeated licensing/style disclaimers as warnings — mark human_review as 'info'
      let sev: QcSeverity =
        f.severity === 'error'
          ? 'error'
          : f.kind === 'human_review'
            ? 'info'
            : 'warning';

      if (f.category === 'resolution' && imgReport.estimatedPrintDpi !== null) {
        if (imgReport.estimatedPrintDpi < profile.critical_image_dpi && isUsed) {
          sev = 'error';
        } else if (imgReport.estimatedPrintDpi < profile.min_image_dpi) {
          sev = 'warning';
        } else {
          bumpPass('illustrations');
          continue;
        }
      }

      pushFinding({
        fingerprint: makeFingerprint('illustrations', f.id, scope),
        ruleId: `img_${f.id}`,
        module: 'illustrations',
        category: f.category,
        severity: sev,
        title: `${f.label}: ${label}`,
        message: f.message,
        remediation:
          f.category === 'resolution'
            ? `Upload or generate artwork at ≥${profile.min_image_dpi} DPI for its placement size.`
            : 'Review this asset inside Illustration Lab.',
        sourceValidator: 'shared/illustrationQc.ts:validateIllustrationAsset',
        link: {
          navTarget: 'illustrations',
          label: 'Inspect Asset',
          illustrationId: ill.id,
          pageId: ill.page_id ?? null,
          pageNumber: ill.page_number ?? null,
        },
        requiresHumanReview: f.kind === 'human_review',
        metadata: {
          estimatedPrintDpi: imgReport.estimatedPrintDpi,
          isUsed,
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. PAGE LAYOUT, OVERFLOW, MARGINS, READABILITY (Reuses shared/pageDesignerSchemas.ts)
  // ---------------------------------------------------------------------------
  const seenPageNumbers = new Set<number>();
  const duplicatePageNumbers = new Set<number>();
  for (const p of pages) {
    if (seenPageNumbers.has(p.page_number)) duplicatePageNumbers.add(p.page_number);
    seenPageNumbers.add(p.page_number);
  }
  if (duplicatePageNumbers.size > 0) {
    pushFinding({
      fingerprint: makeFingerprint('layout', 'duplicate_page_numbers'),
      ruleId: 'duplicate_page_numbers',
      module: 'layout',
      category: 'sequence',
      severity: 'error',
      title: 'Duplicate page numbers detected',
      message: `Duplicate page number(s): ${[...duplicatePageNumbers].sort((a, b) => a - b).join(', ')}.`,
      remediation: 'Reorder pages in Page Designer to restore a clean 1…N sequence.',
      sourceValidator: 'shared/qcEngine.ts:layout',
      link: { navTarget: 'designer', label: 'Fix Page Order' },
      requiresHumanReview: false,
    });
  }

  // Detect sequence gaps
  if (pages.length > 0) {
    const gaps: number[] = [];
    for (let i = 1; i <= pages[pages.length - 1].page_number; i += 1) {
      if (!seenPageNumbers.has(i)) gaps.push(i);
    }
    if (gaps.length > 0) {
      pushFinding({
        fingerprint: makeFingerprint('layout', 'page_number_gaps'),
        ruleId: 'page_number_gaps',
        module: 'layout',
        category: 'sequence',
        severity: 'warning',
        title: `Missing page number(s) in sequence`,
        message: `Gap(s) found at page number(s): ${gaps.slice(0, 10).join(', ')}${gaps.length > 10 ? '…' : ''}.`,
        remediation: 'Add missing pages or reorder pages sequentially in Page Designer.',
        sourceValidator: 'shared/qcEngine.ts:layout',
        link: { navTarget: 'designer', label: 'Open Page Designer' },
        requiresHumanReview: false,
      });
    } else if (duplicatePageNumbers.size === 0) {
      bumpPass('layout');
    }
  }

  const maxAge = parseMaxAge(input.book.target_age_group);
  const effectiveMinFont =
    maxAge <= 5 ? Math.max(profile.min_body_font_pt, 12) : profile.min_body_font_pt;
  const textSamplesForUnicode: Array<{ text: string; pageNumber?: number; elementId?: string }> = [];

  for (const page of pages) {
    const visibleElements = page.elements.filter((el) => el.visible);
    if (visibleElements.length === 0) {
      pushFinding({
        fingerprint: makeFingerprint('layout', 'empty_page', page.id),
        ruleId: 'empty_page',
        module: 'layout',
        category: 'completeness',
        severity: 'warning',
        title: `Page ${page.page_number} has no visible elements`,
        message: `"${page.title}" contains zero visible layout elements and will export as a blank sheet.`,
        remediation: 'Add content in Page Designer or verify this blank page is intentional.',
        sourceValidator: 'shared/qcEngine.ts:layout',
        link: {
          navTarget: 'designer',
          label: `Open Page ${page.page_number}`,
          pageId: page.id,
          pageNumber: page.page_number,
        },
        requiresHumanReview: false,
      });
    }

    if (profile.check_layout_margins) {
      const report = validatePageLayout({
        spec: specInput,
        pageNumber: page.page_number,
        bleedOverride: page.bleed_enabled,
        storedWidthPt: page.page_width_pt,
        storedHeightPt: page.page_height_pt,
        elements: page.elements,
      });

      bumpPass('layout', report.passedCount);

      for (const issue of report.issues) {
        if (issue.severity === 'pass') continue;
        // Skip duplicated book-level KDP spec errors already surfaced under kdp_specs
        if (issue.category === 'kdp_spec') continue;

        pushFinding({
          fingerprint: makeFingerprint('layout', issue.id, page.id),
          ruleId: `layout_${issue.category}`,
          module: 'layout',
          category: issue.category,
          severity: issue.severity === 'error' ? 'error' : 'warning',
          title: `p.${page.page_number}: ${issue.label}`,
          message: issue.message,
          remediation:
            issue.category === 'text_overflow'
              ? 'Resize the text box, reduce font size, or tighten the text copy.'
              : issue.category === 'image_resolution'
                ? 'Scale the image smaller or replace with a 300+ DPI image.'
                : 'Move the element inside the safe print margin and away from the binding gutter.',
          sourceValidator: 'shared/pageDesignerSchemas.ts:validatePageLayout',
          link: {
            navTarget: 'designer',
            label: `Fix on Page ${page.page_number}`,
            pageId: page.id,
            pageNumber: page.page_number,
            elementId: issue.elementId ?? null,
          },
          requiresHumanReview: false,
        });
      }
    }

    // Readability: tiny font check for children's books + collect text for Unicode font check
    for (const el of visibleElements) {
      const plainText = extractElementPlainText(el);
      if (plainText.trim()) {
        textSamplesForUnicode.push({
          text: plainText,
          pageNumber: page.page_number,
          elementId: el.id,
        });
      }
      if (
        (el.element_type === 'text' || el.element_type === 'instruction') &&
        plainText.trim().length >= 8
      ) {
        const fontSize = Number(el.style?.fontSize ?? 12);
        if (fontSize < effectiveMinFont) {
          pushFinding({
            fingerprint: makeFingerprint('layout', 'small_font_readability', `${page.id}:${el.id}`),
            ruleId: 'small_font_readability',
            module: 'layout',
            category: 'readability',
            severity: 'warning',
            title: `p.${page.page_number}: Small font (${fontSize} pt) in ${el.name || el.element_type}`,
            message: `Font size ${fontSize} pt is below the recommended minimum (${effectiveMinFont} pt) for ages ${input.book.target_age_group || '4–8'}.`,
            remediation: `Increase body text size to at least ${effectiveMinFont} pt for young readers.`,
            sourceValidator: 'shared/qcEngine.ts:readability',
            link: {
              navTarget: 'designer',
              label: `Edit on Page ${page.page_number}`,
              pageId: page.id,
              pageNumber: page.page_number,
              elementId: el.id,
            },
            requiresHumanReview: false,
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 8. COVER STUDIO (Reuses shared/coverSchemas.ts -> validateCoverDesign)
  // ---------------------------------------------------------------------------
  if (!cover && input.book.book_format !== 'ebook') {
    pushFinding({
      fingerprint: makeFingerprint('cover', 'missing_cover'),
      ruleId: 'missing_cover',
      module: 'cover',
      category: 'completeness',
      severity: profile.require_cover_design ? 'error' : 'warning',
      title: 'Wraparound cover has not been created',
      message: 'Print editions require a wraparound front/spine/back cover PDF matching the exact page count and trim size.',
      remediation: 'Open Cover Studio to design and save your wraparound cover.',
      sourceValidator: 'shared/qcEngine.ts:cover',
      link: { navTarget: 'cover', label: 'Open Cover Studio' },
      requiresHumanReview: false,
    });
  } else if (cover) {
    const geom = computeCoverWrapGeometry(specInput, cover.page_count_override);
    const coverReport = validateCoverDesign({
      spec: specInput,
      elements: cover.elements,
      includeBarcodeZone: cover.include_barcode_zone !== false,
      pageCountOverride: cover.page_count_override,
    });
    bumpPass('cover', coverReport.passedCount);

    for (const issue of coverReport.issues) {
      if (issue.severity === 'pass') continue;
      if (issue.category === 'kdp_spec' && issue.id.startsWith('kdp_')) continue;
      pushFinding({
        fingerprint: makeFingerprint('cover', issue.id),
        ruleId: `cover_${issue.category}`,
        module: 'cover',
        category: issue.category,
        severity: issue.severity === 'error' ? 'error' : 'warning',
        title: `Cover: ${issue.label}`,
        message: issue.message,
        remediation:
          issue.category === 'barcode_zone'
            ? 'Move text or imagery clear of the 2.0" × 1.2" back-cover barcode zone.'
            : issue.category === 'spine_text'
              ? `Hide spine text until the book reaches at least ${geom.spineTextMinPages} pages.`
              : 'Adjust the element inside Cover Studio.',
        sourceValidator: 'shared/coverSchemas.ts:validateCoverDesign',
        link: {
          navTarget: 'cover',
          label: 'Open Cover Studio',
          elementId: issue.elementId ?? null,
        },
        requiresHumanReview: issue.category === 'hardcover_template',
      });
    }

    // Collect cover text for Unicode glyph check
    for (const el of cover.elements) {
      if (!el.visible) continue;
      const t = String(el.content?.text ?? '').trim();
      if (t) {
        textSamplesForUnicode.push({ text: t, elementId: `cover:${el.id}` });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 9. INTERNATIONAL TEXT & UNICODE FONT COVERAGE
  // ---------------------------------------------------------------------------
  if (profile.check_international_fonts) {
    // Include book metadata in the font check too
    if (input.book.title) textSamplesForUnicode.push({ text: input.book.title });
    if (input.book.subtitle) textSamplesForUnicode.push({ text: input.book.subtitle });
    if (input.book.author_name) textSamplesForUnicode.push({ text: input.book.author_name });

    if (input.unsupportedGlyphsChecker) {
      const missingGlyphs = input.unsupportedGlyphsChecker(textSamplesForUnicode);
      if (missingGlyphs.length > 0) {
        const preview = missingGlyphs
          .slice(0, 8)
          .map((g) => `"${g.char}" (${g.codePoint})`)
          .join(', ');
        pushFinding({
          fingerprint: makeFingerprint('typography_fonts', 'unsupported_pdf_glyphs'),
          ruleId: 'unsupported_pdf_glyphs',
          module: 'typography_fonts',
          category: 'font_coverage',
          severity: 'error',
          title: `PDF export blocked: ${missingGlyphs.length} unsupported character(s)`,
          message: `The bundled PDF fonts cannot render ${preview}${missingGlyphs.length > 8 ? '…' : ''}. Export will be blocked so text is never silently dropped.`,
          remediation:
            'Remove unsupported characters (such as emojis or unbundled scripts) or embed a matching TrueType font before exporting.',
          sourceValidator: 'server/pdfUnicode.ts:findUnsupportedGlyphs',
          link: {
            navTarget: missingGlyphs[0]?.pageNumber ? 'designer' : 'pdf',
            label: missingGlyphs[0]?.pageNumber
              ? `Inspect Page ${missingGlyphs[0].pageNumber}`
              : 'Review Export',
            pageNumber: missingGlyphs[0]?.pageNumber ?? null,
            elementId: missingGlyphs[0]?.elementId ?? null,
          },
          requiresHumanReview: false,
          metadata: { glyphs: missingGlyphs },
        });
      } else {
        bumpPass('typography_fonts');
      }
    } else {
      const hasNonLatin = textSamplesForUnicode.some((s) => hasHighNonLatinCharacters(s.text));
      if (hasNonLatin) {
        pushFinding({
          fingerprint: makeFingerprint('typography_fonts', 'non_latin_script_info'),
          ruleId: 'non_latin_script_info',
          module: 'typography_fonts',
          category: 'font_coverage',
          severity: 'info',
          title: 'Non-Latin / BiDi script detected',
          message:
            'Server-side PDF generation will verify exact glyph coverage and apply Unicode shaping & BiDi reordering automatically during export.',
          remediation: 'Run server-side QC or preview the exported PDF to confirm visual shaping.',
          sourceValidator: 'shared/qcEngine.ts:fonts',
          link: { navTarget: 'pdf', label: 'Open PDF Production' },
          requiresHumanReview: true,
        });
      } else {
        bumpPass('typography_fonts');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 10. AGGREGATE COUNTS, CATEGORY SUMMARIES & READINESS STATUS
  // ---------------------------------------------------------------------------
  const activeFindings = findings.filter(
    (f) => f.workflowState !== 'dismissed' && f.workflowState !== 'resolved',
  );
  const dismissedCount = findings.filter((f) => f.workflowState === 'dismissed').length;
  const resolvedCount = findings.filter((f) => f.workflowState === 'resolved').length;
  const errorCount = activeFindings.filter((f) => f.severity === 'error').length;
  const warningCount = activeFindings.filter((f) => f.severity === 'warning').length;
  const infoCount = activeFindings.filter((f) => f.severity === 'info').length;
  const totalPassed = [...passedByModule.values()].reduce((a, b) => a + b, 0);

  const blockingFindings = findings.filter((f) => f.isBlocking);
  const blockingReasons = blockingFindings.slice(0, 8).map((f) => f.title);

  const readinessStatus =
    blockingFindings.length > 0
      ? 'blocked'
      : warningCount > 0
        ? 'ready_with_warnings'
        : 'ready';

  const summary =
    readinessStatus === 'blocked'
      ? `Blocked by ${blockingFindings.length} critical issue(s) requiring resolution before print export.`
      : readinessStatus === 'ready_with_warnings'
        ? `Ready with ${warningCount} warning(s) and ${infoCount} informational note(s) to review.`
        : `Ready for print export under "${profile.profile_name}". ${totalPassed} automated check(s) passed.`;

  const categorySummaries: QcCategorySummary[] = (Object.keys(MODULE_LABELS) as QcModule[]).map(
    (mod) => {
      const modFindings = activeFindings.filter((f) => f.module === mod);
      const errC = modFindings.filter((f) => f.severity === 'error').length;
      const warnC = modFindings.filter((f) => f.severity === 'warning').length;
      const infoC = modFindings.filter((f) => f.severity === 'info').length;
      return {
        module: mod,
        label: MODULE_LABELS[mod],
        errorCount: errC,
        warningCount: warnC,
        infoCount: infoC,
        passedChecks: passedByModule.get(mod) ?? 0,
        status: errC > 0 ? 'error' : warnC > 0 ? 'warning' : 'pass',
      };
    },
  );

  // Sort findings: errors first, then warnings, then info, with dismissed/resolved at bottom
  const sevRank: Record<QcSeverity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => {
    const aDone = a.workflowState === 'dismissed' || a.workflowState === 'resolved' ? 1 : 0;
    const bDone = b.workflowState === 'dismissed' || b.workflowState === 'resolved' ? 1 : 0;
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
      planStatus: plan ? (plan.approval_status ?? plan.status ?? 'draft') : null,
      characterCount: characters.length,
      visualRefCount: visualRefs.length,
      draftCount: drafts.length,
      illustrationCount: illustrations.length,
      pageCount: pages.length,
      elementCount: totalElements,
      hasCover: Boolean(cover),
    },
    disclaimer:
      `Automated checks use ${KDP_RULESET_METADATA.version} and target ${KDP_CONSTANTS.minDpi} DPI. ` +
      'They do NOT replace human editorial review, copyright verification, or the official Amazon KDP Print Previewer.',
    checkedAt: input.nowIso ?? new Date().toISOString(),
  };
}
