export type ResearchCategory =
  | 'niche'
  | 'audience'
  | 'topic'
  | 'keyword'
  | 'competitor'
  | 'concept_comparison'
  | 'differentiation'
  | 'content_gap';

export type ResearchProvenance =
  | 'sourced_fact'
  | 'user_provided'
  | 'ai_estimate'
  | 'ai_suggestion';

export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'unverified';

export interface ResearchCollectionRecord {
  id: string;
  book_id: string | null;
  user_id?: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface ResearchRecord {
  id: string;
  book_id: string | null;
  collection_id: string | null;
  user_id?: string;
  topic: string;
  record_type: ResearchCategory;
  source_kind: ResearchProvenance;
  source_title: string;
  source_url: string | null;
  source_author: string;
  retrieved_at: string | null;
  confidence: ConfidenceLevel;
  notes: string;
  content: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export const RESEARCH_CATEGORIES: { value: ResearchCategory; label: string }[] = [
  { value: 'niche', label: 'Niche Research' },
  { value: 'audience', label: 'Audience & Age Group' },
  { value: 'topic', label: 'Educational Topic' },
  { value: 'keyword', label: 'Keyword Research' },
  { value: 'competitor', label: 'Competitor Listing' },
  { value: 'concept_comparison', label: 'Concept Comparison' },
  { value: 'differentiation', label: 'Differentiation' },
  { value: 'content_gap', label: 'Content Gap Analysis' },
];

export const RESEARCH_PROVENANCE_LABELS: Record<
  ResearchProvenance,
  { label: string; toneClass: string }
> = {
  sourced_fact: { label: 'Sourced fact', toneClass: 'text-status-ok' },
  user_provided: { label: 'User provided', toneClass: 'text-ink-secondary' },
  ai_estimate: { label: 'AI estimate (unverified)', toneClass: 'text-status-warn' },
  ai_suggestion: { label: 'AI suggestion', toneClass: 'text-amber-accent' },
};

// =============================================================================
// BOOK PLANNER & APPROVAL GATE
// =============================================================================

export type PlanApprovalStatus =
  | 'draft'
  | 'review_required'
  | 'approved'
  | 'changes_requiring_reapproval';

export type SectionKind =
  | 'front_matter'
  | 'introduction'
  | 'chapter'
  | 'unit'
  | 'section'
  | 'activity_block'
  | 'review'
  | 'answer_key'
  | 'back_matter';

export type ActivityType =
  | 'tracing'
  | 'handwriting'
  | 'matching'
  | 'counting'
  | 'coloring'
  | 'observation'
  | 'puzzles'
  | 'word_recognition'
  | 'drawing'
  | 'reading_comprehension'
  | 'review_exercise'
  | 'story_spread'
  | 'title_intro'
  | 'answer_key';

export type DifficultyLevel =
  | 'introductory'
  | 'beginner'
  | 'developing'
  | 'confident'
  | 'challenge';

export type ContentDensity = 'light' | 'balanced' | 'dense';
export type PageApprovalStatus = 'draft' | 'in_review' | 'approved' | 'rejected';

export interface BookPlanConcept {
  educational_purpose: string;
  core_learning_promise: string;
  audience_notes: string;
  differentiation: string;
  reading_level: string;
  front_matter_pages: number;
  back_matter_pages: number;
  answer_key_pages: number;
}

export interface LearningObjective {
  id: string;
  kind: 'main' | 'supporting';
  title: string;
  skills: string;
  outcome: string;
  difficulty: DifficultyLevel;
  age_appropriate_note: string;
}

export interface BookSection {
  id: string;
  order_index: number;
  title: string;
  kind: SectionKind;
  allocated_pages: number;
  summary: string;
}

export interface PlannedPage {
  id: string;
  page_number: number;
  section_id: string;
  title: string;
  purpose: string;
  learning_objective_id?: string | null;
  activity_type: ActivityType;
  difficulty: DifficultyLevel;
  content_brief: string;
  illustration_requirements: string;
  requires_answer_key: boolean;
  density: ContentDensity;
  approval_status: PageApprovalStatus;
}

export interface BookPlanRecord {
  id: string;
  book_id: string;
  user_id?: string;
  concept: BookPlanConcept;
  objectives: LearningObjective[];
  sections: BookSection[];
  pages: PlannedPage[];
  notes: string;
  revision_number: number;
  approval_status: PlanApprovalStatus;
  approved_revision: number | null;
  approved_at: string | null;
  approved_by?: string | null;
  approval_note: string;
  created_at: string;
  updated_at: string;
}

export interface BookPlanApprovalEntry {
  id: string;
  plan_id: string;
  book_id: string;
  revision_number: number;
  action: 'request_review' | 'approve' | 'reopen' | 'invalidated_by_edit';
  note: string;
  created_at: string;
}

export const ACTIVITY_TYPES: { value: ActivityType; label: string }[] = [
  { value: 'title_intro', label: 'Title / Intro' },
  { value: 'tracing', label: 'Tracing' },
  { value: 'handwriting', label: 'Handwriting' },
  { value: 'matching', label: 'Matching' },
  { value: 'counting', label: 'Counting' },
  { value: 'coloring', label: 'Coloring' },
  { value: 'observation', label: 'Observation' },
  { value: 'puzzles', label: 'Puzzles' },
  { value: 'word_recognition', label: 'Word Recognition' },
  { value: 'drawing', label: 'Drawing' },
  { value: 'reading_comprehension', label: 'Reading Comprehension' },
  { value: 'review_exercise', label: 'Review Exercise' },
  { value: 'story_spread', label: 'Story Spread' },
  { value: 'answer_key', label: 'Answer Key' },
];

export const SECTION_KINDS: { value: SectionKind; label: string }[] = [
  { value: 'front_matter', label: 'Front Matter' },
  { value: 'introduction', label: 'Introduction' },
  { value: 'chapter', label: 'Chapter' },
  { value: 'unit', label: 'Unit' },
  { value: 'section', label: 'Section' },
  { value: 'activity_block', label: 'Activity Block' },
  { value: 'review', label: 'Review Pages' },
  { value: 'answer_key', label: 'Answer Key' },
  { value: 'back_matter', label: 'Back Matter' },
];

export const DIFFICULTY_LEVELS: { value: DifficultyLevel; label: string }[] = [
  { value: 'introductory', label: 'Introductory' },
  { value: 'beginner', label: 'Beginner' },
  { value: 'developing', label: 'Developing' },
  { value: 'confident', label: 'Confident' },
  { value: 'challenge', label: 'Challenge' },
];

export const PLAN_APPROVAL_LABELS: Record<PlanApprovalStatus, { label: string; toneClass: string }> = {
  draft: { label: 'Draft plan', toneClass: 'text-ink-secondary' },
  review_required: { label: 'Review required', toneClass: 'text-status-warn' },
  approved: { label: 'Approved for AI Writer', toneClass: 'text-status-ok' },
  changes_requiring_reapproval: {
    label: 'Changes requiring re-approval',
    toneClass: 'text-status-err',
  },
};
