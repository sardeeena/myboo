import { KDP_TRIM_CATALOG } from '../../shared/kdpSpecs.ts';

export type NavModuleId =
  | 'dashboard'
  | 'books'
  | 'book_workspace'
  | 'research'
  | 'planner'
  | 'writer'
  | 'illustrations'
  | 'designer'
  | 'cover'
  | 'qc'
  | 'pdf'
  | 'publishing'
  | 'assets'
  | 'settings';

export type ProjectStatus =
  | 'idea'
  | 'research'
  | 'planning'
  | 'drafting'
  | 'illustrating'
  | 'designing'
  | 'validating'
  | 'ready_to_export'
  | 'completed'
  | 'archived';

export type BookCategory =
  | 'workbook'
  | 'tracing_handwriting'
  | 'activity_book'
  | 'coloring_book'
  | 'storybook'
  | 'alphabet_numbers'
  | 'preschool_learning'
  | 'other';

export type BookFormat = 'paperback' | 'hardcover' | 'ebook';
export type InteriorType = 'black_and_white' | 'standard_color' | 'premium_color';
export type PaperType = 'white' | 'cream';
export type InkType = 'black' | 'color';
export type BleedConfig = 'no_bleed' | 'bleed';
export type VersionKind = 'manual' | 'auto_recovery' | 'restored';

export interface BookRecord {
  id: string;
  project_id?: string;
  user_id?: string;
  title: string;
  subtitle: string;
  description: string;
  target_age_group: string;
  language: string;
  category: BookCategory;
  book_format: BookFormat;
  interior_type: InteriorType;
  trim_size: string;
  target_page_count: number;
  paper_type: PaperType;
  ink_type: InkType;
  bleed_config: BleedConfig;
  target_marketplace: string;
  keywords: string[];
  author_name: string;
  publisher_name: string;
  isbn?: string | null;
  status: ProjectStatus;
  previous_status?: Exclude<ProjectStatus, 'archived'> | null;
  progress_percent: number;
  is_archived: boolean;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export type BookDraftInput = Omit<
  BookRecord,
  'id' | 'project_id' | 'user_id' | 'created_at' | 'updated_at'
>;

export interface ProjectVersionRecord {
  id: string;
  book_id: string;
  user_id?: string;
  version_number: number;
  version_kind: VersionKind;
  version_label: string;
  summary: string;
  snapshot: Partial<BookRecord>;
  created_by_label?: string;
  created_at: string;
}

export interface ProjectActivityRecord {
  id: string;
  book_id: string;
  user_id?: string;
  action: string;
  summary: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface ActivityEntry {
  id: string;
  bookId?: string;
  action: string;
  bookTitle: string;
  detail: string;
  timestamp: string;
}

export interface StudioDefaults {
  authorName: string;
  publisherName: string;
  language: string;
  marketplace: string;
  trimSize: string;
}

export interface ServerConfigStatus {
  mode: 'supabase' | 'local_dev';
  supabase: {
    configured: boolean;
    hasUrl: boolean;
    hasAnonKey: boolean;
    publicUrl: string | null;
    publicAnonKey: string | null;
    assetsBucket: string;
    exportsBucket: string;
    authModel?: 'user_jwt_rls';
  };
  providers: {
    text: {
      provider: string;
      model: string;
      configured: boolean;
      costNotice: string;
      pricingConfigured?: boolean;
      limits?: {
        maxGenerationsPerUserDay: number;
        maxGenerationsPerBookDay: number;
        maxDailyCostUsd: number;
        requestTimeoutMs: number;
      };
    };
    image: {
      provider: string;
      model?: string;
      configured: boolean;
      costNotice: string;
      pricingConfigured?: boolean;
      licensingNotice?: string;
      capabilities?: {
        generate: boolean;
        editFromReference: boolean;
        aspectRatios: string[];
        sizes: string[];
        supportsNegativeInstructions: boolean;
        supportsTransparentBackground: boolean;
        supportsStyleProfile: boolean;
        supportsSeed: boolean;
      };
      limits?: {
        maxImagesPerUserDay: number;
        maxImagesPerBookDay: number;
        maxDailyImageCostUsd: number;
        maxUploadBytes: number;
        timeoutMs: number;
        maxRetries: number;
      };
    };
  };
  environment: string;
}

export interface NavModuleMeta {
  id: NavModuleId;
  label: string;
  group: 'studio' | 'workflow' | 'production' | 'system';
  phase: number;
  status: 'active' | 'planned';
  summary: string;
  tables: string[];
  capabilities: string[];
}

export const NAV_MODULES: NavModuleMeta[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    group: 'studio',
    phase: 1,
    status: 'active',
    summary: 'Overview of active book titles, progress, recent activity, and quick actions.',
    tables: ['projects', 'books'],
    capabilities: [],
  },
  {
    id: 'books',
    label: 'My Books',
    group: 'studio',
    phase: 1,
    status: 'active',
    summary: 'Create, inspect, edit, duplicate, archive, and manage KDP specifications per title.',
    tables: ['projects', 'books', 'project_versions'],
    capabilities: [],
  },
  {
    id: 'research',
    label: 'Research Lab',
    group: 'workflow',
    phase: 3,
    status: 'active',
    summary:
      'Structured niche, age-group, topic, keyword, competitor, and concept comparison notes separating sourced facts, user notes, and AI estimates.',
    tables: ['research_records', 'research_collections'],
    capabilities: [
      'Niche, audience, and age-group worksheets',
      'Keyword and topic bank with explicit source provenance',
      'Concept and competitor comparison records linked directly to books',
      'No scraped marketplace figures or fabricated sales claims',
    ],
  },
  {
    id: 'planner',
    label: 'Book Planner',
    group: 'workflow',
    phase: 3,
    status: 'active',
    summary:
      'Define learning objectives, section architecture, page-by-page outlines, activity types, and difficulty progression before writing.',
    tables: ['book_plans', 'book_plan_approvals', 'books'],
    capabilities: [
      'Learning objectives and educational level mapping',
      'Section and chapter breakdown with page allocations',
      'Activity type cadence and difficulty progression controls',
      'Explicit human approval gate prior to content generation',
    ],
  },
  {
    id: 'writer',
    label: 'AI Writer',
    group: 'workflow',
    phase: 4,
    status: 'active',
    summary:
      'Dedicated drafting space for age-appropriate stories, instructions, exercises, and answer keys using a swappable AI provider adapter.',
    tables: ['ai_generations', 'writer_drafts', 'book_continuity', 'book_pages', 'page_elements'],
    capabilities: [
      'Server-enforced Book Planner approval gate prior to AI generation',
      'Versioned non-destructive drafts with human edit provenance tracking',
      'Continuity Bible for characters, locations, vocabulary, and style notes',
      'Children’s content safety validation and direct sync to Page Designer elements',
    ],
  },
  {
    id: 'illustrations',
    label: 'Illustration Lab',
    group: 'workflow',
    phase: 5,
    status: 'active',
    summary:
      'Generate, upload, review, version, and organize standalone character sheets and illustrations — never full flat book pages.',
    tables: [
      'illustrations',
      'illustration_collections',
      'illustration_styles',
      'character_visual_references',
      'ai_generations',
    ],
    capabilities: [
      'Versioned character visual references linked to the Continuity Bible',
      'Configurable paid server-side image provider adapter with explicit cost notices',
      'Secure manual PNG/JPEG/WebP upload with signature, dimension, and DPI checks',
      'Non-destructive versioning, side-by-side compare, and safe delete protections',
    ],
  },
  {
    id: 'designer',
    label: 'Page Designer',
    group: 'production',
    phase: 6,
    status: 'active',
    summary:
      'Deterministic structured page editor supporting 16 editable element types, KDP bleed/gutter guides, reusable templates, placed Illustration Lab assets, and immutable page versions.',
    tables: ['book_pages', 'page_elements', 'page_versions', 'templates'],
    capabilities: [
      'Real trim-size canvas (72 pt/in) with zoom, pan, rulers, grid, snapping, and gutter shading',
      '16 independently editable structured elements with overflow warnings (never flattened)',
      'Illustration Lab asset picker preserving provenance and version refs via private signed URLs',
      '11 built-in templates, custom reusable layouts, undo/redo, autosave, and optimistic concurrency',
    ],
  },
  {
    id: 'cover',
    label: 'Cover Studio',
    group: 'production',
    phase: 7,
    status: 'active',
    summary:
      'Wraparound front, spine, and back cover editor using exact KDP cover dimensions, spine-width formulas, bleed/fold/barcode overlays, and immutable cover versions.',
    tables: ['book_covers', 'cover_versions', 'books', 'illustrations'],
    capabilities: [
      'Formula-driven spine width & min-page spine-text eligibility (never guessed)',
      'Full wraparound canvas with bleed/wrap, hinge, safe margin, and barcode zones',
      'Editable front, spine, and back layers with Illustration Lab artwork picker',
      'Optimistic concurrency (revision_number), auto-recovery restore, and PDF export',
    ],
  },
  {
    id: 'qc',
    label: 'Quality Control',
    group: 'production',
    phase: 7,
    status: 'active',
    summary:
      'Integrated pre-flight and editorial audit combining KDP specs, child safety, reading level, character consistency, illustration DPI, layout margins, cover checks, and Unicode font coverage.',
    tables: ['validation_reports', 'qc_profiles', 'qc_finding_states', 'qc_suggestions'],
    capabilities: [
      'Book-wide readiness dashboard (Ready / Warnings / Blocked) with blocking reasons',
      'Reuses authoritative KDP, content safety, illustration QC, layout, cover, and font checks',
      'Review, dismiss (with reason), resolve, reopen, and immutable report history',
      'AI-assisted improvement suggestions requiring explicit human approval',
    ],
  },
  {
    id: 'pdf',
    label: 'PDF Production',
    group: 'production',
    phase: 8,
    status: 'active',
    summary:
      'Server-side pure-TypeScript vector PDF export engine (pdf-lib + fontkit + BiDi) producing print-ready international Interior and Wraparound Cover PDFs stored privately with SHA-256 checksums.',
    tables: ['exports', 'book_covers', 'book_pages', 'page_elements'],
    capabilities: [
      'Full Unicode vector text with Arabic shaping, BiDi ordering, and explicit unsupported-glyph blocking',
      'Accurate MediaBox, TrimBox, BleedBox, and alternating odd/even gutter margins',
      'Optional proof guides, pre-flight warnings, and SHA-256 export checksums',
      'Versioned exports in private book-exports bucket with local dev binary fallback',
    ],
  },
  {
    id: 'publishing',
    label: 'Publishing Manager',
    group: 'production',
    phase: 9,
    status: 'active',
    summary:
      'Honest manual KDP launch preparation workspace tracking metadata, descriptions, keyword provenance, ISBN checksums, multi-marketplace notes, 15-step checklist, Phase 8 export readiness, and auditable status history.',
    tables: ['publishing_metadata', 'publishing_metadata_versions', 'publishing_marketplaces', 'publishing_status_history', 'publishing_ai_suggestions'],
    capabilities: [
      'Real ISBN-10 / ISBN-13 checksum validation and edition management',
      'Description readability editor, version history, and human-approved AI proposals',
      'Keyword & category provenance tracking with limit and repetition alerts',
      '15-step manual KDP checklist linked to Phase 8 approved interior & cover PDFs',
    ],
  },
  {
    id: 'assets',
    label: 'Asset Library',
    group: 'production',
    phase: 5,
    status: 'planned',
    summary:
      'Centralized repository for private book illustrations, character references, templates, and provenance metadata across all titles.',
    tables: ['illustrations', 'characters', 'templates'],
    capabilities: [
      'Filter by book, page, approval status, and provenance type',
      'Private signed-URL access enforced by Supabase Storage RLS',
      'File size, dimensions, and MIME-type inspection',
      'Safe deletion checks preventing broken page references',
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    group: 'system',
    phase: 1,
    status: 'active',
    summary: 'Supabase backend status, authentication, AI provider readiness, publishing defaults, and local data tools.',
    tables: ['profiles'],
    capabilities: [],
  },
];

export const KDP_TRIM_SIZES = KDP_TRIM_CATALOG;

export const BOOK_CATEGORIES: { value: BookCategory; label: string }[] = [
  { value: 'workbook', label: 'Educational Workbook' },
  { value: 'tracing_handwriting', label: 'Handwriting & Tracing' },
  { value: 'activity_book', label: 'Activity Book' },
  { value: 'coloring_book', label: 'Coloring Book' },
  { value: 'storybook', label: 'Children’s Storybook' },
  { value: 'alphabet_numbers', label: 'Alphabet & Numbers' },
  { value: 'preschool_learning', label: 'Preschool Learning' },
  { value: 'other', label: 'Other Educational' },
];

export const PROJECT_STATUSES: { value: ProjectStatus; label: string }[] = [
  { value: 'idea', label: 'Idea' },
  { value: 'research', label: 'Research' },
  { value: 'planning', label: 'Planning' },
  { value: 'drafting', label: 'Drafting' },
  { value: 'illustrating', label: 'Illustrating' },
  { value: 'designing', label: 'Designing' },
  { value: 'validating', label: 'Validating' },
  { value: 'ready_to_export', label: 'Ready to Export' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

export const AGE_GROUPS = [
  '2-4 years',
  '3-5 years',
  '4-6 years',
  '5-7 years',
  '6-8 years',
  '8-10 years',
  '8-12 years',
];

export const MARKETPLACES = [
  'Amazon.com',
  'Amazon.co.uk',
  'Amazon.de',
  'Amazon.fr',
  'Amazon.ca',
  'Amazon.com.au',
];

export const LANGUAGES = ['English', 'French', 'Spanish', 'German', 'Italian', 'Portuguese'];
