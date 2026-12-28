import type {
  DesignerElement,
  DesignerElementType,
  PageElementInput,
  PageGeometryPt,
  PageLayoutValidationReport,
} from '../../shared/pageDesignerSchemas.ts';
import type { IllustrationRecord } from './phase5.ts';
import type { BookCategory, BookRecord } from './studio.ts';

export type PageApprovalStatus = 'draft' | 'in_review' | 'approved' | 'rejected';

export interface BookPageRecord {
  id: string;
  book_id: string;
  user_id?: string;
  template_id?: string | null;
  plan_page_id?: string | null;
  page_number: number;
  section_title: string;
  title: string;
  page_type: string;
  difficulty_level: string;
  learning_objective: string;
  background_spec: {
    backgroundColor?: string;
    [key: string]: unknown;
  };
  approval_status: PageApprovalStatus;
  provenance: 'human_created' | 'human_edited' | 'ai_assisted' | 'ai_generated';
  notes: string;
  revision_number: number;
  page_width_pt?: number | null;
  page_height_pt?: number | null;
  bleed_enabled?: boolean | null;
  validation_report?: PageLayoutValidationReport | null;
  created_at: string;
  updated_at: string;
}

export interface PageVersionRecord {
  id: string;
  page_id: string;
  book_id: string;
  user_id?: string;
  version_number: number;
  version_kind: 'manual' | 'auto_checkpoint' | 'auto_recovery' | 'restored';
  label: string;
  summary: string;
  page_revision: number;
  element_count: number;
  snapshot: {
    page: BookPageRecord;
    elements: DesignerElement[];
  };
  created_at: string;
}

export interface CustomTemplateRecord {
  id: string;
  user_id?: string | null;
  name: string;
  description?: string;
  category: BookCategory;
  page_type?: string;
  trim_size: string;
  layout_schema: {
    background_spec?: Record<string, unknown>;
    elements?: PageElementInput[];
  };
  is_system: boolean;
  created_at: string;
  updated_at?: string;
}

export interface DesignerOverviewResponse {
  book: BookRecord;
  pages: BookPageRecord[];
  elementsByPage: Record<string, DesignerElement[]>;
  illustrations: IllustrationRecord[];
  templates: CustomTemplateRecord[];
  geometry: PageGeometryPt;
}

export interface RevisionConflictPayload {
  error: 'revision_conflict';
  message: string;
  currentPage: BookPageRecord | null;
  currentElements: DesignerElement[];
}

export class PageRevisionConflictError extends Error {
  readonly currentPage: BookPageRecord | null;
  readonly currentElements: DesignerElement[];

  constructor(payload: RevisionConflictPayload) {
    super(payload.message);
    this.name = 'PageRevisionConflictError';
    this.currentPage = payload.currentPage;
    this.currentElements = payload.currentElements;
  }
}

export const ELEMENT_TYPE_LABELS: Record<DesignerElementType, string> = {
  text: 'Text Block',
  heading: 'Heading',
  instruction: 'Instruction',
  caption: 'Caption / Label',
  page_number: 'Page Number',
  image: 'Illustration',
  background: 'Background Layer',
  shape: 'Shape',
  number_label: 'Number Badge',
  writing_lines: 'Writing Lines',
  tracing_letters: 'Tracing Letters',
  worksheet_grid: 'Worksheet Grid',
  answer_area: 'Answer Box',
  matching_activity: 'Matching Activity',
  qa_block: 'Q&A Block',
  vocabulary_list: 'Vocabulary List',
};

export const PAGE_TYPES = [
  { value: 'front_matter', label: 'Front Matter' },
  { value: 'storybook', label: 'Storybook' },
  { value: 'workbook', label: 'Workbook' },
  { value: 'activity', label: 'Activity' },
  { value: 'tracing', label: 'Tracing' },
  { value: 'coloring', label: 'Coloring' },
  { value: 'educational', label: 'Educational' },
  { value: 'quiz', label: 'Q&A / Quiz' },
  { value: 'custom', label: 'Custom' },
] as const;

export const PAGE_STATUS_LABELS: Record<PageApprovalStatus, string> = {
  draft: 'Draft',
  in_review: 'In Review',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const DESIGNER_FONT_FAMILIES = [
  'Plus Jakarta Sans',
  'Fraunces',
  'IBM Plex Mono',
  'Georgia',
  'Arial',
  'Comic Sans MS',
  'Trebuchet MS',
] as const;
