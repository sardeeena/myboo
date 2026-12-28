import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Save,
  Plus,
  Trash2,
  Copy,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  BookOpen,
  RotateCcw,
} from 'lucide-react';
import { evaluateKdpSpecs } from '../../shared/kdpSpecs.ts';
import { useStudio } from '../context/StudioContext.tsx';
import { formatRelativeDate } from '../lib/formatters.ts';
import {
  createDefaultBookPlanConcept,
  hasSignificantLocalPlanChanges,
  loadBookPlan,
  renumberPlannedPages,
  saveBookPlan,
  transitionPlanApproval,
} from '../lib/planRepository.ts';
import {
  ACTIVITY_TYPES,
  DIFFICULTY_LEVELS,
  PLAN_APPROVAL_LABELS,
  SECTION_KINDS,
  type ActivityType,
  type BookPlanApprovalEntry,
  type BookPlanConcept,
  type BookPlanRecord,
  type BookSection,
  type ContentDensity,
  type DifficultyLevel,
  type LearningObjective,
  type PageApprovalStatus,
  type PlannedPage,
  type SectionKind,
} from '../types/phase3.ts';

type PlannerTab = 'concept' | 'objectives' | 'sections' | 'summary' | 'pages';

function localId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

interface DraftState {
  concept: BookPlanConcept;
  objectives: LearningObjective[];
  sections: BookSection[];
  pages: PlannedPage[];
  notes: string;
}

function planToDraft(plan: BookPlanRecord | null): DraftState {
  if (!plan) {
    return {
      concept: createDefaultBookPlanConcept(),
      objectives: [],
      sections: [],
      pages: [],
      notes: '',
    };
  }
  return {
    concept: { ...plan.concept },
    objectives: plan.objectives.map((o) => ({ ...o })),
    sections: plan.sections.map((s) => ({ ...s })),
    pages: plan.pages.map((p) => ({ ...p })),
    notes: plan.notes,
  };
}

export function BookPlannerView() {
  const { activeBook, accessToken, setActiveNav, showNotice, setHasUnsavedChanges } = useStudio();

  const [tab, setTab] = useState<PlannerTab>('concept');
  const [savedPlan, setSavedPlan] = useState<BookPlanRecord | null>(null);
  const [approvals, setApprovals] = useState<BookPlanApprovalEntry[]>([]);
  const [draft, setDraft] = useState<DraftState>(() => planToDraft(null));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Approval panel
  const [approvalNote, setApprovalNote] = useState('');
  const [transitioning, setTransitioning] = useState(false);

  // Bulk page selection
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [bulkDifficulty, setBulkDifficulty] = useState<DifficultyLevel>('beginner');
  const [bulkApproval, setBulkApproval] = useState<PageApprovalStatus>('draft');
  const [bulkSectionId, setBulkSectionId] = useState<string>('');

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const res = await loadBookPlan(accessToken, activeBook.id);
      setSavedPlan(res.plan);
      setApprovals(res.approvals);
      setDraft(planToDraft(res.plan));
      setSelectedPageIds([]);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to load book plan.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, accessToken, showNotice]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isDirty = useMemo(() => {
    const baseline = planToDraft(savedPlan);
    return JSON.stringify(draft) !== JSON.stringify(baseline);
  }, [draft, savedPlan]);

  const willInvalidateApproval = useMemo(() => {
    if (!savedPlan || savedPlan.approval_status !== 'approved') return false;
    return hasSignificantLocalPlanChanges(savedPlan, {
      objectives: draft.objectives,
      sections: draft.sections,
      pages: draft.pages,
    });
  }, [savedPlan, draft]);

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
    return () => setHasUnsavedChanges(false);
  }, [isDirty, setHasUnsavedChanges]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const kdpSpec = useMemo(() => {
    if (!activeBook) return null;
    return evaluateKdpSpecs({
      book_format: activeBook.book_format,
      interior_type: activeBook.interior_type,
      paper_type: activeBook.paper_type,
      ink_type: activeBook.ink_type,
      trim_size: activeBook.trim_size,
      target_page_count: activeBook.target_page_count,
      bleed_config: activeBook.bleed_config,
    });
  }, [activeBook]);

  // Analytics & consistency
  const planningStats = useMemo(() => {
    const allocatedSum = draft.sections.reduce((acc, s) => acc + (Number(s.allocated_pages) || 0), 0);
    const activityCounts = new Map<ActivityType, number>();
    const difficultyCounts = new Map<DifficultyLevel, number>();
    const missingSectionPages = draft.pages.filter(
      (p) => !p.section_id || !draft.sections.some((s) => s.id === p.section_id),
    ).length;
    const answerKeyNeeded = draft.pages.filter((p) => p.requires_answer_key).length;

    for (const p of draft.pages) {
      activityCounts.set(p.activity_type, (activityCounts.get(p.activity_type) ?? 0) + 1);
      difficultyCounts.set(p.difficulty, (difficultyCounts.get(p.difficulty) ?? 0) + 1);
    }

    const totalMatter =
      (Number(draft.concept.front_matter_pages) || 0) +
      (Number(draft.concept.back_matter_pages) || 0) +
      (Number(draft.concept.answer_key_pages) || 0);

    return {
      allocatedSum,
      outlinedCount: draft.pages.length,
      activityCounts,
      difficultyCounts,
      missingSectionPages,
      answerKeyNeeded,
      totalMatter,
    };
  }, [draft]);

  if (!activeBook || !kdpSpec) {
    return (
      <div className="bg-paper border border-border-hairline rounded-md p-10 text-center max-w-xl mx-auto">
        <BookOpen className="w-7 h-7 text-amber-accent mx-auto mb-3" aria-hidden="true" />
        <h1 className="font-display text-2xl font-semibold text-ink">Select a book to plan</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Open or create a book title before structuring learning objectives, sections, and page
          outlines.
        </p>
        <button
          type="button"
          onClick={() => setActiveNav('books')}
          className="mt-5 px-4 py-2 text-sm font-medium bg-ink text-paper rounded cursor-pointer"
        >
          Go to My Books
        </button>
      </div>
    );
  }

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveBookPlan(accessToken, activeBook.id, draft);
      setSavedPlan(res.plan);
      setDraft(planToDraft(res.plan));
      const refreshed = await loadBookPlan(accessToken, activeBook.id);
      setApprovals(refreshed.approvals);
      showNotice(
        res.invalidatedApproval ? 'warning' : 'success',
        res.invalidatedApproval
          ? `Plan saved (rev ${res.plan.revision_number}). Structural changes invalidated previous approval — please re-approve before AI writing.`
          : `Saved book plan (rev ${res.plan.revision_number}).`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save book plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleApprovalAction = async (action: 'request_review' | 'approve' | 'reopen') => {
    if (isDirty) {
      showNotice('warning', 'Save your latest edits before changing approval status.');
      return;
    }
    setTransitioning(true);
    try {
      const updated = await transitionPlanApproval(accessToken, activeBook.id, action, approvalNote);
      setSavedPlan(updated);
      setApprovalNote('');
      const refreshed = await loadBookPlan(accessToken, activeBook.id);
      setApprovals(refreshed.approvals);
      showNotice(
        'success',
        action === 'approve'
          ? `Approved plan revision ${updated.revision_number} for Phase 4 AI Writer.`
          : action === 'request_review'
            ? 'Plan marked as review required.'
            : 'Plan reopened as draft.',
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update approval status.');
    } finally {
      setTransitioning(false);
    }
  };

  // Objectives handlers
  const addObjective = () => {
    setDraft((d) => ({
      ...d,
      objectives: [
        ...d.objectives,
        {
          id: localId('obj'),
          kind: d.objectives.length === 0 ? 'main' : 'supporting',
          title: '',
          skills: '',
          outcome: '',
          difficulty: 'beginner',
          age_appropriate_note: '',
        },
      ],
    }));
  };

  const updateObjective = (id: string, patch: Partial<LearningObjective>) => {
    setDraft((d) => ({
      ...d,
      objectives: d.objectives.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    }));
  };

  const deleteObjective = (id: string) => {
    setDraft((d) => ({
      ...d,
      objectives: d.objectives.filter((o) => o.id !== id),
    }));
  };

  // Section handlers
  const addSection = () => {
    setDraft((d) => ({
      ...d,
      sections: [
        ...d.sections,
        {
          id: localId('sec'),
          order_index: d.sections.length,
          title: `Section ${d.sections.length + 1}`,
          kind: d.sections.length === 0 ? 'front_matter' : 'activity_block',
          allocated_pages: 4,
          summary: '',
        },
      ],
    }));
  };

  const updateSection = (id: string, patch: Partial<BookSection>) => {
    setDraft((d) => ({
      ...d,
      sections: d.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    setDraft((d) => {
      const target = index + delta;
      if (target < 0 || target >= d.sections.length) return d;
      const copy = [...d.sections];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return {
        ...d,
        sections: copy.map((s, i) => ({ ...s, order_index: i })),
      };
    });
  };

  const deleteSection = (id: string) => {
    setDraft((d) => ({
      ...d,
      sections: d.sections.filter((s) => s.id !== id).map((s, i) => ({ ...s, order_index: i })),
      pages: d.pages.map((p) => (p.section_id === id ? { ...p, section_id: '' } : p)),
    }));
  };

  // Page outline handlers
  const addPage = () => {
    const defaultSectionId = draft.sections[0]?.id ?? '';
    setDraft((d) => ({
      ...d,
      pages: renumberPlannedPages([
        ...d.pages,
        {
          id: localId('pg'),
          page_number: d.pages.length + 1,
          section_id: defaultSectionId,
          title: `Page ${d.pages.length + 1}`,
          purpose: '',
          learning_objective_id: null,
          activity_type: 'tracing',
          difficulty: 'beginner',
          content_brief: '',
          illustration_requirements: '',
          requires_answer_key: false,
          density: 'balanced',
          approval_status: 'draft',
        },
      ]),
    }));
  };

  const updatePage = (id: string, patch: Partial<PlannedPage>) => {
    setDraft((d) => ({
      ...d,
      pages: d.pages.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const duplicatePage = (page: PlannedPage) => {
    setDraft((d) => {
      const idx = d.pages.findIndex((p) => p.id === page.id);
      const copy: PlannedPage = {
        ...page,
        id: localId('pg'),
        title: `${page.title} (Copy)`,
        approval_status: 'draft',
      };
      const next = [...d.pages];
      next.splice(idx + 1, 0, copy);
      return { ...d, pages: renumberPlannedPages(next) };
    });
  };

  const movePage = (index: number, delta: -1 | 1) => {
    setDraft((d) => {
      const target = index + delta;
      if (target < 0 || target >= d.pages.length) return d;
      const copy = [...d.pages];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return { ...d, pages: renumberPlannedPages(copy) };
    });
  };

  const deletePage = (id: string) => {
    setDraft((d) => ({
      ...d,
      pages: renumberPlannedPages(d.pages.filter((p) => p.id !== id)),
    }));
    setSelectedPageIds((prev) => prev.filter((pid) => pid !== id));
  };

  const applyBulkUpdate = (patch: Partial<PlannedPage>) => {
    if (selectedPageIds.length === 0) return;
    setDraft((d) => ({
      ...d,
      pages: d.pages.map((p) => (selectedPageIds.includes(p.id) ? { ...p, ...patch } : p)),
    }));
    showNotice('info', `Updated ${selectedPageIds.length} selected page(s). Save plan to persist.`);
  };

  const toggleSelectPage = (id: string) => {
    setSelectedPageIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const approvalStatus = savedPlan?.approval_status ?? 'draft';
  const approvalMeta = PLAN_APPROVAL_LABELS[approvalStatus];

  const tabs: { id: PlannerTab; label: string }[] = [
    { id: 'concept', label: 'Concept' },
    { id: 'objectives', label: `Objectives (${draft.objectives.length})` },
    { id: 'sections', label: `Sections (${draft.sections.length})` },
    { id: 'summary', label: 'Activity Mix' },
    { id: 'pages', label: `Page Outline (${draft.pages.length})` },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-border-hairline space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">
              Book Planner · <span className="text-ink font-medium">{activeBook.title}</span>
              {' · '}
              <span className="font-mono tabular-nums">
                Target {activeBook.target_page_count} pp ({activeBook.trim_size})
              </span>
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-ink tracking-tight">
              Structure &amp; Page Blueprint
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-mono text-ink-muted mr-1">
              {saving
                ? 'Saving…'
                : isDirty
                  ? 'Unsaved changes'
                  : savedPlan
                    ? `Rev ${savedPlan.revision_number} · Saved ${formatRelativeDate(savedPlan.updated_at)}`
                    : 'Not saved yet'}
            </span>
            {isDirty && (
              <button
                type="button"
                onClick={() => setDraft(planToDraft(savedPlan))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink-secondary border border-border-hairline rounded hover:bg-cream cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Discard</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || (!isDirty && Boolean(savedPlan))}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving…' : 'Save plan'}</span>
            </button>
          </div>
        </div>

        {willInvalidateApproval && (
          <div className="px-4 py-2.5 text-xs text-status-warn bg-status-warn-bg border border-amber-rule rounded flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Saving structural edits to objectives, sections, or pages will automatically move this
              approved plan to <strong>Changes requiring re-approval</strong> until reviewed again.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-6 pt-1" role="tablist" aria-label="Book Planner sections">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-amber-accent text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main layout + Approval Gate Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 items-start">
        <div className="xl:col-span-3 space-y-5 min-w-0">
          {loading ? (
            <div className="bg-paper border border-border-hairline rounded-md p-6 text-sm text-ink-muted">
              Loading book plan…
            </div>
          ) : tab === 'concept' ? (
            <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
              <h2 className="font-display text-xl font-semibold text-ink">Book Concept &amp; Scope</h2>
              <div>
                <label htmlFor="pl-purpose" className="block text-xs font-medium text-ink mb-1">
                  Educational purpose
                </label>
                <textarea
                  id="pl-purpose"
                  rows={3}
                  value={draft.concept.educational_purpose}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      concept: { ...d.concept, educational_purpose: e.target.value },
                    }))
                  }
                  placeholder="What foundational skill or curiosity does this book build?"
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
              <div>
                <label htmlFor="pl-promise" className="block text-xs font-medium text-ink mb-1">
                  Core learning promise
                </label>
                <input
                  id="pl-promise"
                  type="text"
                  value={draft.concept.core_learning_promise}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      concept: { ...d.concept, core_learning_promise: e.target.value },
                    }))
                  }
                  placeholder="By the final page, children can..."
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pl-audience" className="block text-xs font-medium text-ink mb-1">
                    Audience &amp; parent/educator notes
                  </label>
                  <textarea
                    id="pl-audience"
                    rows={2}
                    value={draft.concept.audience_notes}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: { ...d.concept, audience_notes: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="pl-diff" className="block text-xs font-medium text-ink mb-1">
                    Differentiation angle
                  </label>
                  <textarea
                    id="pl-diff"
                    rows={2}
                    value={draft.concept.differentiation}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: { ...d.concept, differentiation: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-border-hairline">
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="pl-reading" className="block text-xs font-medium text-ink mb-1">
                    Reading level
                  </label>
                  <input
                    id="pl-reading"
                    type="text"
                    value={draft.concept.reading_level}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: { ...d.concept, reading_level: e.target.value },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="pl-front" className="block text-xs font-medium text-ink mb-1">
                    Front matter pp
                  </label>
                  <input
                    id="pl-front"
                    type="number"
                    min={0}
                    max={40}
                    value={draft.concept.front_matter_pages}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: {
                          ...d.concept,
                          front_matter_pages: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="pl-ans" className="block text-xs font-medium text-ink mb-1">
                    Answer key pp
                  </label>
                  <input
                    id="pl-ans"
                    type="number"
                    min={0}
                    max={100}
                    value={draft.concept.answer_key_pages}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: {
                          ...d.concept,
                          answer_key_pages: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="pl-back" className="block text-xs font-medium text-ink mb-1">
                    Back matter pp
                  </label>
                  <input
                    id="pl-back"
                    type="number"
                    min={0}
                    max={40}
                    value={draft.concept.back_matter_pages}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        concept: {
                          ...d.concept,
                          back_matter_pages: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="pl-notes" className="block text-xs font-medium text-ink mb-1">
                  Editorial notes
                </label>
                <textarea
                  id="pl-notes"
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
            </section>
          ) : tab === 'objectives' ? (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-semibold text-ink">Learning Objectives</h2>
                <button
                  type="button"
                  onClick={addObjective}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add objective</span>
                </button>
              </div>
              {draft.objectives.length === 0 ? (
                <div className="bg-paper border border-border-hairline rounded-md p-8 text-center text-sm text-ink-secondary">
                  No learning objectives defined yet. Add your main educational goal first.
                </div>
              ) : (
                <div className="space-y-3">
                  {draft.objectives.map((obj) => (
                    <div
                      key={obj.id}
                      className="bg-paper border border-border-hairline rounded-md p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="Objective kind"
                            value={obj.kind}
                            onChange={(e) =>
                              updateObjective(obj.id, {
                                kind: e.target.value as 'main' | 'supporting',
                              })
                            }
                            className="px-2.5 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                          >
                            <option value="main">Main objective</option>
                            <option value="supporting">Supporting</option>
                          </select>
                          <select
                            aria-label="Objective difficulty"
                            value={obj.difficulty}
                            onChange={(e) =>
                              updateObjective(obj.id, {
                                difficulty: e.target.value as DifficultyLevel,
                              })
                            }
                            className="px-2.5 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                          >
                            {DIFFICULTY_LEVELS.map((l) => (
                              <option key={l.value} value={l.value}>
                                {l.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteObjective(obj.id)}
                          aria-label="Remove objective"
                          className="p-1 text-ink-muted hover:text-status-err cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={obj.title}
                        onChange={(e) => updateObjective(obj.id, { title: e.target.value })}
                        placeholder="Objective title (e.g. Hold pencil and trace straight/curved strokes)"
                        className="w-full px-3 py-1.5 text-sm font-medium bg-paper border border-border-strong rounded text-ink"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="text"
                          value={obj.skills}
                          onChange={(e) => updateObjective(obj.id, { skills: e.target.value })}
                          placeholder="Target skills"
                          className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                        />
                        <input
                          type="text"
                          value={obj.outcome}
                          onChange={(e) => updateObjective(obj.id, { outcome: e.target.value })}
                          placeholder="Observable outcome"
                          className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                        />
                        <input
                          type="text"
                          value={obj.age_appropriate_note}
                          onChange={(e) =>
                            updateObjective(obj.id, { age_appropriate_note: e.target.value })
                          }
                          placeholder="Age-appropriateness note"
                          className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : tab === 'sections' ? (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-xl font-semibold text-ink">
                    Sections &amp; Page Allocation
                  </h2>
                  <p className="text-xs font-mono tabular-nums text-ink-muted mt-0.5">
                    Allocated: {planningStats.allocatedSum} / Target {activeBook.target_page_count} pp
                    {planningStats.allocatedSum !== activeBook.target_page_count && (
                      <span className="text-status-warn ml-2">
                        ({planningStats.allocatedSum - activeBook.target_page_count > 0 ? '+' : ''}
                        {planningStats.allocatedSum - activeBook.target_page_count} diff)
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addSection}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add section</span>
                </button>
              </div>
              {draft.sections.length === 0 ? (
                <div className="bg-paper border border-border-hairline rounded-md p-8 text-center text-sm text-ink-secondary">
                  No sections yet. Break your book into front matter, activity blocks, review pages,
                  and back matter.
                </div>
              ) : (
                <div className="bg-paper border border-border-hairline rounded-md divide-y divide-border-hairline">
                  {draft.sections.map((sec, idx) => (
                    <div key={sec.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono tabular-nums text-xs text-ink-muted w-6">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={sec.title}
                          onChange={(e) => updateSection(sec.id, { title: e.target.value })}
                          className="flex-1 min-w-[160px] px-2.5 py-1.5 text-sm font-medium bg-paper border border-border-strong rounded text-ink"
                        />
                        <select
                          aria-label="Section kind"
                          value={sec.kind}
                          onChange={(e) =>
                            updateSection(sec.id, { kind: e.target.value as SectionKind })
                          }
                          className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                        >
                          {SECTION_KINDS.map((k) => (
                            <option key={k.value} value={k.value}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          aria-label="Allocated pages"
                          min={0}
                          max={828}
                          value={sec.allocated_pages}
                          onChange={(e) =>
                            updateSection(sec.id, {
                              allocated_pages: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                        />
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveSection(idx, -1)}
                            aria-label="Move section up"
                            className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === draft.sections.length - 1}
                            onClick={() => moveSection(idx, 1)}
                            aria-label="Move section down"
                            className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSection(sec.id)}
                            aria-label="Delete section"
                            className="p-1 text-ink-muted hover:text-status-err cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={sec.summary}
                        onChange={(e) => updateSection(sec.id, { summary: e.target.value })}
                        placeholder="Brief scope of this section"
                        className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : tab === 'summary' ? (
            <div className="space-y-5">
              <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
                <h2 className="font-display text-xl font-semibold text-ink">
                  Page-Count &amp; KDP Consistency
                </h2>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <dt className="text-ink-muted">KDP target pages</dt>
                    <dd className="mt-1 font-mono tabular-nums text-xl font-semibold text-ink">
                      {activeBook.target_page_count}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Section allocations</dt>
                    <dd className="mt-1 font-mono tabular-nums text-xl font-semibold text-ink">
                      {planningStats.allocatedSum}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Outlined pages</dt>
                    <dd className="mt-1 font-mono tabular-nums text-xl font-semibold text-ink">
                      {planningStats.outlinedCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Front / Key / Back</dt>
                    <dd className="mt-1 font-mono tabular-nums text-xl font-semibold text-ink">
                      {planningStats.totalMatter}
                    </dd>
                  </div>
                </dl>
                <div className="pt-3 border-t border-border-hairline space-y-1.5 text-xs">
                  <p className={kdpSpec.isEligible ? 'text-status-ok' : 'text-status-err'}>
                    {kdpSpec.isEligible
                      ? `KDP specs valid (${kdpSpec.rulesetVersion})`
                      : `${kdpSpec.errorCount} KDP specification error(s) — check Book Workspace → Specifications`}
                  </p>
                  {planningStats.missingSectionPages > 0 && (
                    <p className="text-status-warn">
                      {planningStats.missingSectionPages} outlined page(s) are not assigned to a
                      section.
                    </p>
                  )}
                  {planningStats.answerKeyNeeded > 0 && draft.concept.answer_key_pages === 0 && (
                    <p className="text-status-warn">
                      {planningStats.answerKeyNeeded} page(s) require an answer key, but Answer key
                      pages is currently set to 0 in Concept.
                    </p>
                  )}
                </div>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-3">
                  <h3 className="font-semibold text-sm text-ink">Activity Type Mix</h3>
                  {planningStats.outlinedCount === 0 ? (
                    <p className="text-xs text-ink-muted">Add pages to see activity variety.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {ACTIVITY_TYPES.filter((a) => planningStats.activityCounts.has(a.value)).map(
                        (a) => {
                          const count = planningStats.activityCounts.get(a.value) ?? 0;
                          const pct = Math.round((count / planningStats.outlinedCount) * 100);
                          return (
                            <li key={a.value} className="space-y-1">
                              <div className="flex justify-between">
                                <span className="text-ink-secondary">{a.label}</span>
                                <span className="font-mono tabular-nums text-ink">
                                  {count} ({pct}%)
                                </span>
                              </div>
                              <div className="h-1.5 bg-cream rounded overflow-hidden">
                                <div
                                  className="h-full bg-amber-accent"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </li>
                          );
                        },
                      )}
                    </ul>
                  )}
                </section>

                <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-3">
                  <h3 className="font-semibold text-sm text-ink">Difficulty Progression</h3>
                  {planningStats.outlinedCount === 0 ? (
                    <p className="text-xs text-ink-muted">Add pages to see difficulty balance.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {DIFFICULTY_LEVELS.map((l) => {
                        const count = planningStats.difficultyCounts.get(l.value) ?? 0;
                        const pct = Math.round((count / planningStats.outlinedCount) * 100);
                        return (
                          <li key={l.value} className="space-y-1">
                            <div className="flex justify-between">
                              <span className="text-ink-secondary">{l.label}</span>
                              <span className="font-mono tabular-nums text-ink">
                                {count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 bg-cream rounded overflow-hidden">
                              <div
                                className="h-full bg-ink"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          ) : (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-ink">
                  Page-by-Page Outline
                </h2>
                <button
                  type="button"
                  onClick={addPage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add page</span>
                </button>
              </div>

              {selectedPageIds.length > 0 && (
                <div className="bg-amber-soft/70 border border-amber-rule rounded-md px-4 py-3 flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-medium text-ink">
                    {selectedPageIds.length} selected:
                  </span>
                  <select
                    aria-label="Bulk difficulty"
                    value={bulkDifficulty}
                    onChange={(e) => setBulkDifficulty(e.target.value as DifficultyLevel)}
                    className="px-2 py-1 bg-paper border border-border-strong rounded text-ink"
                  >
                    {DIFFICULTY_LEVELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => applyBulkUpdate({ difficulty: bulkDifficulty })}
                    className="px-2.5 py-1 bg-paper border border-border-strong rounded hover:bg-cream cursor-pointer"
                  >
                    Set difficulty
                  </button>
                  <select
                    aria-label="Bulk approval status"
                    value={bulkApproval}
                    onChange={(e) => setBulkApproval(e.target.value as PageApprovalStatus)}
                    className="px-2 py-1 bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="draft">Draft</option>
                    <option value="in_review">In review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => applyBulkUpdate({ approval_status: bulkApproval })}
                    className="px-2.5 py-1 bg-paper border border-border-strong rounded hover:bg-cream cursor-pointer"
                  >
                    Set status
                  </button>
                  {draft.sections.length > 0 && (
                    <>
                      <select
                        aria-label="Bulk section"
                        value={bulkSectionId}
                        onChange={(e) => setBulkSectionId(e.target.value)}
                        className="px-2 py-1 bg-paper border border-border-strong rounded text-ink"
                      >
                        <option value="">Choose section…</option>
                        {draft.sections.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkSectionId}
                        onClick={() => applyBulkUpdate({ section_id: bulkSectionId })}
                        className="px-2.5 py-1 bg-paper border border-border-strong rounded hover:bg-cream disabled:opacity-40 cursor-pointer"
                      >
                        Move
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedPageIds([])}
                    className="ml-auto text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              {draft.pages.length === 0 ? (
                <div className="bg-paper border border-border-hairline rounded-md p-8 text-center text-sm text-ink-secondary">
                  No pages outlined yet. Add at least one page before requesting approval for AI
                  Writer.
                </div>
              ) : (
                <div className="bg-paper border border-border-hairline rounded-md divide-y divide-border-hairline">
                  {draft.pages.map((p, idx) => (
                    <div key={p.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedPageIds.includes(p.id)}
                          onChange={() => toggleSelectPage(p.id)}
                          aria-label={`Select page ${p.page_number}`}
                          className="accent-amber-accent"
                        />
                        <span className="font-mono tabular-nums text-xs font-semibold text-amber-accent w-9">
                          p.{p.page_number}
                        </span>
                        <input
                          type="text"
                          value={p.title}
                          onChange={(e) => updatePage(p.id, { title: e.target.value })}
                          className="flex-1 min-w-[140px] px-2.5 py-1 text-sm font-medium bg-paper border border-border-strong rounded text-ink"
                        />
                        <select
                          aria-label={`Page ${p.page_number} section`}
                          value={p.section_id}
                          onChange={(e) => updatePage(p.id, { section_id: e.target.value })}
                          className="px-2 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                        >
                          <option value="">No section</option>
                          {draft.sections.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Page ${p.page_number} activity`}
                          value={p.activity_type}
                          onChange={(e) =>
                            updatePage(p.id, { activity_type: e.target.value as ActivityType })
                          }
                          className="px-2 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                        >
                          {ACTIVITY_TYPES.map((a) => (
                            <option key={a.value} value={a.value}>
                              {a.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Page ${p.page_number} difficulty`}
                          value={p.difficulty}
                          onChange={(e) =>
                            updatePage(p.id, { difficulty: e.target.value as DifficultyLevel })
                          }
                          className="px-2 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                        >
                          {DIFFICULTY_LEVELS.map((l) => (
                            <option key={l.value} value={l.value}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-0.5 ml-auto">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => movePage(idx, -1)}
                            aria-label="Move page up"
                            className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === draft.pages.length - 1}
                            onClick={() => movePage(idx, 1)}
                            aria-label="Move page down"
                            className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicatePage(p)}
                            aria-label="Duplicate page"
                            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deletePage(p.id)}
                            aria-label="Delete page"
                            className="p-1 text-ink-muted hover:text-status-err cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-6">
                        <input
                          type="text"
                          value={p.content_brief}
                          onChange={(e) => updatePage(p.id, { content_brief: e.target.value })}
                          placeholder="Content brief / instructions"
                          className="px-2.5 py-1 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                        />
                        <input
                          type="text"
                          value={p.illustration_requirements}
                          onChange={(e) =>
                            updatePage(p.id, { illustration_requirements: e.target.value })
                          }
                          placeholder="Illustration requirement (optional)"
                          className="px-2.5 py-1 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-4 pl-6 text-xs text-ink-muted">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={p.requires_answer_key}
                            onChange={(e) =>
                              updatePage(p.id, { requires_answer_key: e.target.checked })
                            }
                            className="accent-amber-accent"
                          />
                          <span>Requires answer key</span>
                        </label>
                        <select
                          aria-label={`Page ${p.page_number} density`}
                          value={p.density}
                          onChange={(e) =>
                            updatePage(p.id, { density: e.target.value as ContentDensity })
                          }
                          className="px-2 py-0.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                        >
                          <option value="light">Light density</option>
                          <option value="balanced">Balanced density</option>
                          <option value="dense">Dense density</option>
                        </select>
                        <select
                          aria-label={`Page ${p.page_number} approval`}
                          value={p.approval_status}
                          onChange={(e) =>
                            updatePage(p.id, {
                              approval_status: e.target.value as PageApprovalStatus,
                            })
                          }
                          className="px-2 py-0.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                        >
                          <option value="draft">Draft</option>
                          <option value="in_review">In review</option>
                          <option value="approved">Approved</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Approval Gate Sidebar */}
        <aside className="space-y-4">
          <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-accent" aria-hidden="true" />
              <h2 className="font-semibold text-sm text-ink">AI Writer Approval Gate</h2>
            </div>

            <div className="space-y-1">
              <p className={`text-sm font-semibold flex items-center gap-1.5 ${approvalMeta.toneClass}`}>
                {approvalStatus === 'approved' && (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{approvalMeta.label}</span>
              </p>
              <p className="text-xs font-mono tabular-nums text-ink-muted">
                Current rev: {savedPlan?.revision_number ?? 0}
                {savedPlan?.approved_revision != null &&
                  ` · Approved rev: ${savedPlan.approved_revision}`}
              </p>
              {savedPlan?.approved_at && (
                <p className="text-[11px] text-ink-muted">
                  Approved {formatRelativeDate(savedPlan.approved_at)}
                </p>
              )}
            </div>

            <textarea
              rows={2}
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              placeholder="Optional review or approval note…"
              className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
            />

            <div className="space-y-2">
              {approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => setActiveNav('writer')}
                  className="w-full px-3 py-2 text-xs font-medium bg-amber-accent text-paper rounded hover:opacity-90 cursor-pointer"
                >
                  Open AI Writer
                </button>
              )}
              <button
                type="button"
                disabled={transitioning || !savedPlan || isDirty || savedPlan.pages.length === 0}
                onClick={() => void handleApprovalAction('approve')}
                className="w-full px-3 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                Approve plan for AI Writer
              </button>
              <button
                type="button"
                disabled={transitioning || !savedPlan || isDirty}
                onClick={() => void handleApprovalAction('request_review')}
                className="w-full px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-45 cursor-pointer"
              >
                Request review
              </button>
              {approvalStatus !== 'draft' && (
                <button
                  type="button"
                  disabled={transitioning || !savedPlan || isDirty}
                  onClick={() => void handleApprovalAction('reopen')}
                  className="w-full px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
                >
                  Reopen as draft
                </button>
              )}
            </div>

            <p className="text-[11px] text-ink-muted leading-relaxed">
              Server enforces this gate before Phase 4 drafting via{' '}
              <span className="font-mono">GET /api/books/:id/plan/approval-check</span>. Editing
              objectives, sections, or pages invalidates approval automatically.
            </p>
          </section>

          <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-3">
            <h3 className="font-semibold text-xs text-ink">Approval Audit Log</h3>
            {approvals.length === 0 ? (
              <p className="text-xs text-ink-muted">No approval events recorded yet.</p>
            ) : (
              <ul className="divide-y divide-border-hairline text-xs max-h-60 overflow-y-auto">
                {approvals.map((entry) => (
                  <li key={entry.id} className="py-2 space-y-0.5">
                    <p className="font-medium text-ink capitalize">
                      {entry.action.replace(/_/g, ' ')} ·{' '}
                      <span className="font-mono text-ink-muted">rev {entry.revision_number}</span>
                    </p>
                    {entry.note && <p className="text-ink-secondary">{entry.note}</p>}
                    <p className="text-[11px] font-mono tabular-nums text-ink-muted">
                      {formatRelativeDate(entry.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
