import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  History,
  Image as ImageIcon,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { computeReadingMetrics } from '../../shared/writerSchemas.ts';
import { useStudio } from '../context/StudioContext.tsx';
import { formatRelativeDate } from '../lib/formatters.ts';
import {
  generatePageDraft,
  generateSectionDrafts,
  listPageDrafts,
  loadWriterOverview,
  loadWriterUsage,
  restoreDraftVersion,
  saveContinuityBible,
  saveManualDraft,
  updateDraftStatus,
  validateDraftContent,
} from '../lib/writerRepository.ts';
import type { BookPlanRecord, PlannedPage } from '../types/phase3.ts';
import {
  CONTENT_BLOCK_TYPES,
  DRAFT_STATUS_LABELS,
  PROVENANCE_LABELS,
  WRITER_ACTIONS,
  WRITER_TONES,
  createEmptyContinuity,
  createEmptyPageContent,
  type AiGenerationLogEntry,
  type BookContinuity,
  type ContentValidationReport,
  type ContinuityCharacter,
  type ContinuityEntry,
  type SectionBatchResultItem,
  type WriterAction,
  type WriterContentBlock,
  type WriterContentBlockType,
  type WriterDraftRecord,
  type WriterDraftSummary,
  type WriterGateStatus,
  type WriterPageContent,
  type WriterProviderInfo,
  type WriterTone,
  type WriterUsageSummary,
} from '../types/phase4.ts';

type WriterTab = 'pages' | 'sections' | 'continuity' | 'usage';

function localId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function cloneContent(content: WriterPageContent): WriterPageContent {
  return {
    heading: content.heading,
    blocks: content.blocks.map((b) => ({ ...b, items: [...(b.items ?? [])] })),
    answer_key: content.answer_key ?? '',
    illustration_cue: content.illustration_cue ?? '',
    reading_level_note: content.reading_level_note ?? '',
    continuity_notes: content.continuity_notes ?? '',
  };
}

function normalizeContinuity(input: BookContinuity | null): BookContinuity {
  if (!input) return createEmptyContinuity();
  return {
    characters: (input.characters ?? []).map((c) => ({ ...c })),
    locations: (input.locations ?? []).map((e) => ({ ...e })),
    vocabulary: (input.vocabulary ?? []).map((e) => ({ ...e })),
    terminology: (input.terminology ?? []).map((e) => ({ ...e })),
    narrative_events: (input.narrative_events ?? []).map((e) => ({ ...e })),
    learning_concepts: (input.learning_concepts ?? []).map((e) => ({ ...e })),
    style_notes: input.style_notes ?? '',
  };
}

export function AIWriterView() {
  const { activeBook, accessToken, setActiveNav, showNotice, setHasUnsavedChanges } = useStudio();

  const [tab, setTab] = useState<WriterTab>('pages');
  const [loading, setLoading] = useState(false);

  const [plan, setPlan] = useState<BookPlanRecord | null>(null);
  const [gate, setGate] = useState<WriterGateStatus | null>(null);
  const [draftSummaries, setDraftSummaries] = useState<WriterDraftSummary[]>([]);
  const [provider, setProvider] = useState<WriterProviderInfo | null>(null);
  const [usage, setUsage] = useState<WriterUsageSummary | null>(null);
  const [usageHistory, setUsageHistory] = useState<AiGenerationLogEntry[]>([]);

  // Active page state
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [pageDrafts, setPageDrafts] = useState<WriterDraftRecord[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState<WriterPageContent>(() =>
    createEmptyPageContent('Untitled Page'),
  );
  const [savedBaselineJson, setSavedBaselineJson] = useState<string>('');
  const [validationReport, setValidationReport] = useState<ContentValidationReport | null>(null);

  // Generation controls
  const [selectedAction, setSelectedAction] = useState<WriterAction>('generate');
  const [tone, setTone] = useState<WriterTone>('warm_encouraging');
  const [customInstructions, setCustomInstructions] = useState('');
  const [vocabularyLimit, setVocabularyLimit] = useState('');
  const [generating, setGenerating] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [validating, setValidating] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Section batch generation
  const [sectionTone, setSectionTone] = useState<WriterTone>('warm_encouraging');
  const [sectionInstructions, setSectionInstructions] = useState('');
  const [sectionMaxPages, setSectionMaxPages] = useState(3);
  const [sectionSkipAccepted, setSectionSkipAccepted] = useState(true);
  const [runningSectionId, setRunningSectionId] = useState<string | null>(null);
  const [sectionResults, setSectionResults] = useState<Record<string, SectionBatchResultItem[]>>({});

  // Continuity bible
  const [continuityDraft, setContinuityDraft] = useState<BookContinuity>(createEmptyContinuity);
  const [continuityBaselineJson, setContinuityBaselineJson] = useState<string>(() =>
    JSON.stringify(createEmptyContinuity()),
  );
  const [savingContinuity, setSavingContinuity] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const res = await loadWriterOverview(accessToken, activeBook);
      setPlan(res.plan);
      setGate(res.gate);
      setDraftSummaries(res.drafts ?? []);
      setProvider(res.provider);
      setUsage(res.usage);

      const normCont = normalizeContinuity(res.continuity);
      setContinuityDraft(normCont);
      setContinuityBaselineJson(JSON.stringify(normCont));

      const pages = res.plan?.pages ?? [];
      setSelectedPageId((prev) => {
        if (prev && pages.some((p) => p.id === prev)) return prev;
        return pages[0]?.id ?? '';
      });
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to load AI Writer workspace.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, accessToken, showNotice]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const selectedPage: PlannedPage | undefined = useMemo(
    () => plan?.pages.find((p) => p.id === selectedPageId),
    [plan, selectedPageId],
  );

  const loadActivePageDrafts = useCallback(
    async (pageId: string, pageTitle: string) => {
      if (!activeBook || !pageId) return;
      try {
        const list = await listPageDrafts(accessToken, activeBook.id, pageId);
        setPageDrafts(list);
        const preferred = list.find((d) => d.is_current_accepted) ?? list[0] ?? null;
        if (preferred) {
          setActiveDraftId(preferred.id);
          const cloned = cloneContent(preferred.structured_content);
          setEditorContent(cloned);
          setSavedBaselineJson(JSON.stringify(cloned));
          setTone(preferred.tone);
          setValidationReport(preferred.validation_report ?? null);
        } else {
          setActiveDraftId(null);
          const empty = createEmptyPageContent(pageTitle);
          setEditorContent(empty);
          setSavedBaselineJson(JSON.stringify(empty));
          setValidationReport(null);
        }
      } catch (err) {
        showNotice('error', err instanceof Error ? err.message : 'Could not load page drafts.');
      }
    },
    [activeBook, accessToken, showNotice],
  );

  useEffect(() => {
    if (selectedPage) {
      void loadActivePageDrafts(selectedPage.id, selectedPage.title);
    }
  }, [selectedPage, loadActivePageDrafts]);

  const refreshUsage = useCallback(async () => {
    if (!activeBook) return;
    try {
      const res = await loadWriterUsage(accessToken, activeBook.id);
      setUsage(res.usage);
      setProvider(res.provider);
      setUsageHistory(res.history ?? []);
    } catch {
      // Usage fetch failure shouldn't block manual writing
    }
  }, [activeBook, accessToken]);

  useEffect(() => {
    if (tab === 'usage') {
      void refreshUsage();
    }
  }, [tab, refreshUsage]);

  const isEditorDirty = useMemo(
    () => Boolean(savedBaselineJson) && JSON.stringify(editorContent) !== savedBaselineJson,
    [editorContent, savedBaselineJson],
  );

  const isContinuityDirty = useMemo(
    () => JSON.stringify(continuityDraft) !== continuityBaselineJson,
    [continuityDraft, continuityBaselineJson],
  );

  const hasAnyDirty = isEditorDirty || isContinuityDirty;

  useEffect(() => {
    setHasUnsavedChanges(hasAnyDirty);
    return () => setHasUnsavedChanges(false);
  }, [hasAnyDirty, setHasUnsavedChanges]);

  useEffect(() => {
    if (!hasAnyDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasAnyDirty]);

  const liveMetrics = useMemo(() => computeReadingMetrics(editorContent), [editorContent]);

  const activeDraft = useMemo(
    () => pageDrafts.find((d) => d.id === activeDraftId) ?? null,
    [pageDrafts, activeDraftId],
  );

  // Latest summary map per plan_page_id
  const pageStatusMap = useMemo(() => {
    const map = new Map<string, WriterDraftSummary>();
    for (const s of draftSummaries) {
      const existing = map.get(s.plan_page_id);
      if (!existing) {
        map.set(s.plan_page_id, s);
      } else if (s.is_current_accepted && !existing.is_current_accepted) {
        map.set(s.plan_page_id, s);
      } else if (
        !existing.is_current_accepted &&
        s.version_number > existing.version_number
      ) {
        map.set(s.plan_page_id, s);
      }
    }
    return map;
  }, [draftSummaries]);

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border-hairline rounded-md p-10 text-center max-w-xl mx-auto">
        <BookOpen className="w-7 h-7 text-amber-accent mx-auto mb-3" aria-hidden="true" />
        <h1 className="font-display text-2xl font-semibold text-ink">Select a book to write</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Open or create a book title to draft, edit, validate, and approve page content.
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

  const pages = plan?.pages ?? [];
  const sections = plan?.sections ?? [];
  const objectives = plan?.objectives ?? [];
  const selectedPageIndex = pages.findIndex((p) => p.id === selectedPageId);
  const linkedObjective = selectedPage?.learning_objective_id
    ? objectives.find((o) => o.id === selectedPage.learning_objective_id)
    : undefined;

  const canGenerateAi = Boolean(gate?.allowed && accessToken && provider?.configured);

  const upsertDraftSummary = (draft: WriterDraftRecord) => {
    setDraftSummaries((prev) => {
      const next = prev.filter((s) => s.id !== draft.id);
      if (draft.is_current_accepted) {
        for (let i = 0; i < next.length; i++) {
          if (next[i].plan_page_id === draft.plan_page_id && next[i].is_current_accepted) {
            next[i] = { ...next[i], is_current_accepted: false, status: 'superseded' };
          }
        }
      }
      next.unshift({
        id: draft.id,
        plan_page_id: draft.plan_page_id,
        section_id: draft.section_id,
        version_number: draft.version_number,
        status: draft.status,
        is_current_accepted: draft.is_current_accepted,
        provenance: draft.provenance,
        word_count: draft.word_count,
        char_count: draft.char_count,
        validation_report: draft.validation_report,
        created_at: draft.created_at,
      });
      return next;
    });
  };

  const handleSaveManualDraft = async () => {
    if (!selectedPage) return;
    setSavingDraft(true);
    try {
      const saved = await saveManualDraft(accessToken, activeBook, selectedPage.id, {
        structured_content: editorContent,
        tone,
        instructions_used: customInstructions,
        parent_draft_id: activeDraft?.id ?? null,
        section_id: selectedPage.section_id ?? null,
      });
      setPageDrafts((prev) => [saved, ...prev]);
      setActiveDraftId(saved.id);
      const cloned = cloneContent(saved.structured_content);
      setEditorContent(cloned);
      setSavedBaselineJson(JSON.stringify(cloned));
      setValidationReport(saved.validation_report);
      upsertDraftSummary(saved);
      showNotice(
        'success',
        `Saved draft v${saved.version_number} (${PROVENANCE_LABELS[saved.provenance]}). Previous versions are preserved.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save manual draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleGenerate = async (actionOverride?: WriterAction) => {
    if (!selectedPage) return;
    const actionToRun = actionOverride ?? selectedAction;
    setSelectedAction(actionToRun);
    setGenerating(true);
    try {
      const res = await generatePageDraft(accessToken, activeBook.id, selectedPage.id, {
        action: actionToRun,
        tone,
        custom_instructions: customInstructions,
        vocabulary_limit: vocabularyLimit,
        source_draft_id: activeDraft?.id ?? null,
        section_id: selectedPage.section_id || null,
      });
      setPageDrafts((prev) => [res.draft, ...prev]);
      setActiveDraftId(res.draft.id);
      const cloned = cloneContent(res.draft.structured_content);
      setEditorContent(cloned);
      setSavedBaselineJson(JSON.stringify(cloned));
      setValidationReport(res.validationReport);
      upsertDraftSummary(res.draft);
      void refreshUsage();
      showNotice(
        res.validationReport.errorCount > 0 ? 'warning' : 'success',
        res.validationReport.errorCount > 0
          ? `Draft v${res.draft.version_number} created with ${res.validationReport.errorCount} safety error(s). Review before accepting.`
          : `Created draft v${res.draft.version_number} via server AI adapter. Human editorial review required.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'AI generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleRunValidation = async () => {
    setValidating(true);
    try {
      const report = await validateDraftContent(
        accessToken,
        activeBook,
        editorContent,
        selectedPage?.id,
      );
      setValidationReport(report);
      showNotice(
        report.errorCount > 0 ? 'error' : report.warningCount > 0 ? 'warning' : 'success',
        `Check complete: ${report.errorCount} error(s), ${report.warningCount} warning(s).`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setValidating(false);
    }
  };

  const handleDraftStatus = async (action: 'accept' | 'reject' | 'in_review') => {
    if (!activeDraft || !selectedPage) return;
    if (isEditorDirty) {
      showNotice('warning', 'Save your manual edits as a new draft version before changing status.');
      return;
    }
    setUpdatingStatus(true);
    try {
      await updateDraftStatus(accessToken, activeBook.id, activeDraft.id, action);
      await loadActivePageDrafts(selectedPage.id, selectedPage.title);
      await loadOverview();
      showNotice(
        'success',
        action === 'accept'
          ? `Accepted draft v${activeDraft.version_number}${accessToken ? ' and synced structured elements to Page Designer.' : ' locally.'}`
          : action === 'reject'
            ? `Marked draft v${activeDraft.version_number} as rejected.`
            : `Marked draft v${activeDraft.version_number} as in review.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update draft status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleRestoreVersion = async (draftId: string) => {
    if (!selectedPage) return;
    try {
      const restored = await restoreDraftVersion(accessToken, activeBook.id, draftId);
      setPageDrafts((prev) => [restored, ...prev]);
      setActiveDraftId(restored.id);
      const cloned = cloneContent(restored.structured_content);
      setEditorContent(cloned);
      setSavedBaselineJson(JSON.stringify(cloned));
      setValidationReport(restored.validation_report);
      upsertDraftSummary(restored);
      showNotice('success', `Restored content into new draft v${restored.version_number}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not restore draft version.');
    }
  };

  const handleInspectVersion = (draft: WriterDraftRecord) => {
    setActiveDraftId(draft.id);
    const cloned = cloneContent(draft.structured_content);
    setEditorContent(cloned);
    setSavedBaselineJson(JSON.stringify(cloned));
    setTone(draft.tone);
    setValidationReport(draft.validation_report);
  };

  const handleGenerateSection = async (sectionId: string) => {
    setRunningSectionId(sectionId);
    try {
      const res = await generateSectionDrafts(accessToken, activeBook.id, sectionId, {
        tone: sectionTone,
        custom_instructions: sectionInstructions,
        max_pages: sectionMaxPages,
        skip_accepted: sectionSkipAccepted,
      });
      setSectionResults((prev) => ({ ...prev, [sectionId]: res.results }));
      await loadOverview();
      if (selectedPage) {
        await loadActivePageDrafts(selectedPage.id, selectedPage.title);
      }
      const okCount = res.results.filter((r) => r.ok).length;
      showNotice(
        okCount === res.results.length ? 'success' : 'warning',
        `Section batch finished: ${okCount}/${res.processed} page(s) drafted.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Section generation failed.');
    } finally {
      setRunningSectionId(null);
    }
  };

  const handleSaveContinuity = async () => {
    setSavingContinuity(true);
    try {
      const saved = await saveContinuityBible(accessToken, activeBook.id, continuityDraft);
      const norm = normalizeContinuity(saved);
      setContinuityDraft(norm);
      setContinuityBaselineJson(JSON.stringify(norm));
      showNotice('success', 'Continuity Bible saved. Future AI generations will reference it.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save Continuity Bible.');
    } finally {
      setSavingContinuity(false);
    }
  };

  // Block editor mutations
  const addBlock = (type: WriterContentBlockType = 'body') => {
    const newBlock: WriterContentBlock = {
      id: localId('blk'),
      type,
      label: CONTENT_BLOCK_TYPES.find((t) => t.value === type)?.label ?? '',
      text: '',
      items: [],
    };
    setEditorContent((prev) => ({ ...prev, blocks: [...prev.blocks, newBlock] }));
  };

  const updateBlock = (id: string, patch: Partial<WriterContentBlock>) => {
    setEditorContent((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    }));
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= editorContent.blocks.length) return;
    setEditorContent((prev) => {
      const copy = [...prev.blocks];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return { ...prev, blocks: copy };
    });
  };

  const deleteBlock = (id: string) => {
    if (editorContent.blocks.length <= 1) return;
    setEditorContent((prev) => ({
      ...prev,
      blocks: prev.blocks.filter((b) => b.id !== id),
    }));
  };

  // Continuity Bible list helpers
  const addCharacter = () => {
    const ch: ContinuityCharacter = {
      id: localId('chr'),
      name: '',
      role: '',
      description: '',
      traits: '',
      important_facts: '',
    };
    setContinuityDraft((prev) => ({ ...prev, characters: [...prev.characters, ch] }));
  };

  const addEntry = (
    field: 'locations' | 'vocabulary' | 'terminology' | 'narrative_events' | 'learning_concepts',
  ) => {
    const entry: ContinuityEntry = { id: localId('ent'), term: '', definition: '' };
    setContinuityDraft((prev) => ({ ...prev, [field]: [...prev[field], entry] }));
  };

  const activeErrorCount = validationReport?.errorCount ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-border-hairline pb-5">
        <div className="space-y-1">
          <p className="text-xs font-mono uppercase tracking-wider text-ink-muted">
            Phase 4 · Editorial Drafting · Ages {activeBook.target_age_group}
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">
            AI Writer
          </h1>
          <p className="text-sm text-ink-secondary">
            {activeBook.title} — write, refine, validate, and approve structured page copy tied to
            your Book Planner outline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveNav('planner')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Book Planner</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('illustrations')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Illustration Lab</span>
          </button>
          {hasAnyDirty && (
            <span className="text-xs font-medium text-amber-accent px-2 py-1">
              Unsaved changes
            </span>
          )}
        </div>
      </header>

      {/* Server-enforced Approval Gate Banner */}
      {gate && !gate.allowed && (
        <section
          role="alert"
          className="bg-status-warn-bg border border-amber-rule rounded-md p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <Lock className="w-4 h-4 text-status-warn shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-status-warn">
                AI generation is locked until your Book Planner outline is approved
              </p>
              <p className="text-xs text-ink-secondary leading-relaxed">
                {gate.reason} Manual drafting and editing remain available if pages are outlined.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('planner')}
            className="px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded shrink-0 hover:opacity-90 cursor-pointer"
          >
            Review &amp; Approve Plan
          </button>
        </section>
      )}

      {/* Provider transparency banner when server key or auth session missing */}
      {(!accessToken || (provider && !provider.configured)) && (
        <section className="bg-cream border border-border-hairline rounded-md px-4 py-3 flex items-start gap-2.5 text-xs text-ink-secondary">
          <AlertTriangle className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">
            {!accessToken
              ? 'Local workspace mode: AI generation is disabled because server-side requests require a signed-in Supabase session and GEMINI_API_KEY. You can write manually, maintain your Continuity Bible, run children’s safety checks, save immutable versions, and accept pages.'
              : 'Server AI text provider key (GEMINI_API_KEY) is not configured. Manual writing, validation, versioning, and Page Designer acceptance remain fully functional.'}
          </p>
        </section>
      )}

      {/* Navigation Tabs */}
      <nav aria-label="AI Writer sections" className="flex items-center gap-6 border-b border-border-hairline overflow-x-auto">
        {(
          [
            { id: 'pages', label: 'Write Pages' },
            { id: 'sections', label: `Sections (${sections.length})` },
            { id: 'continuity', label: 'Continuity Bible' },
            { id: 'usage', label: 'Usage & Limits' },
          ] as { id: WriterTab; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`pb-2.5 text-sm font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
              tab === item.id
                ? 'border-amber-accent text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {loading && !plan ? (
        <div className="py-12 text-center text-sm text-ink-muted">Loading workspace…</div>
      ) : pages.length === 0 && (tab === 'pages' || tab === 'sections') ? (
        <div className="bg-paper border border-border-hairline rounded-md p-10 text-center max-w-xl mx-auto">
          <Sparkles className="w-6 h-6 text-amber-accent mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-xl font-semibold text-ink">No planned pages yet</h2>
          <p className="mt-2 text-sm text-ink-secondary">
            Build your section structure and page-by-page outline in Book Planner, then approve it
            to start drafting here.
          </p>
          <button
            type="button"
            onClick={() => setActiveNav('planner')}
            className="mt-5 px-4 py-2 text-sm font-medium bg-ink text-paper rounded cursor-pointer"
          >
            Open Book Planner
          </button>
        </div>
      ) : (
        <>
          {/* ============================================================== */}
          {/* TAB 1: WRITE PAGES                                             */}
          {/* ============================================================== */}
          {tab === 'pages' && selectedPage && (
            <div className="grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)_310px] gap-5 items-start">
              {/* LEFT: Page Navigator */}
              <aside className="bg-paper border border-border-hairline rounded-md overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-border-hairline flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">
                    Pages ({pages.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={selectedPageIndex <= 0}
                      onClick={() => {
                        const prev = pages[selectedPageIndex - 1];
                        if (prev) setSelectedPageId(prev.id);
                      }}
                      aria-label="Previous page"
                      className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={selectedPageIndex < 0 || selectedPageIndex >= pages.length - 1}
                      onClick={() => {
                        const next = pages[selectedPageIndex + 1];
                        if (next) setSelectedPageId(next.id);
                      }}
                      aria-label="Next page"
                      className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <ul className="divide-y divide-border-hairline max-h-[640px] overflow-y-auto">
                  {pages.map((p) => {
                    const summary = pageStatusMap.get(p.id);
                    const isSelected = p.id === selectedPage.id;
                    const statusLabel = summary
                      ? DRAFT_STATUS_LABELS[summary.status]?.label ?? summary.status
                      : 'Needs content';
                    const statusTone = summary
                      ? DRAFT_STATUS_LABELS[summary.status]?.toneClass ?? 'text-ink-muted'
                      : 'text-ink-muted';

                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedPageId(p.id)}
                          className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                            isSelected ? 'bg-cream' : 'hover:bg-cream/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                              P.{p.page_number}
                            </span>
                            <span className={`text-[11px] font-medium ${statusTone}`}>
                              {statusLabel}
                            </span>
                          </div>
                          <p className="text-xs font-medium text-ink truncate mt-0.5">
                            {p.title || 'Untitled page'}
                          </p>
                          <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-ink-muted">
                            <span className="truncate capitalize">
                              {p.activity_type.replace(/_/g, ' ')}
                            </span>
                            {summary && (
                              <span className="font-mono tabular-nums shrink-0">
                                {summary.word_count}w
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </aside>

              {/* CENTER: Editorial Workspace & Structured Block Editor */}
              <div className="space-y-4 min-w-0">
                {/* Page Metadata Strip */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-mono tabular-nums text-ink-muted">
                        Page {selectedPage.page_number}
                        {sections.find((s) => s.id === selectedPage.section_id)
                          ? ` · ${sections.find((s) => s.id === selectedPage.section_id)!.title}`
                          : ''}
                        {activeDraft ? ` · Draft v${activeDraft.version_number}` : ' · New draft'}
                      </p>
                      <h2 className="font-display text-xl font-semibold text-ink">
                        {selectedPage.title || 'Untitled Page'}
                      </h2>
                      <p className="text-xs text-ink-secondary">
                        {selectedPage.purpose || selectedPage.content_brief || 'No brief specified in Book Planner.'}
                      </p>
                    </div>
                    <div className="text-right text-[11px] text-ink-muted space-y-0.5 shrink-0">
                      {activeDraft && (
                        <p className="font-medium text-ink-secondary">
                          {PROVENANCE_LABELS[activeDraft.provenance]}
                        </p>
                      )}
                      <p className="capitalize">
                        {selectedPage.difficulty} · {selectedPage.density} density
                        {selectedPage.requires_answer_key ? ' · Answer key' : ''}
                      </p>
                    </div>
                  </div>
                  {linkedObjective && (
                    <p className="text-xs text-ink-secondary border-t border-border-hairline pt-2">
                      <span className="font-medium text-ink">Learning objective:</span>{' '}
                      {linkedObjective.title}
                    </p>
                  )}
                </section>

                {/* AI & Manual Action Toolbar */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-ink-muted">Voice &amp; Tone</span>
                      <select
                        value={tone}
                        onChange={(e) => setTone(e.target.value as WriterTone)}
                        className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                      >
                        {WRITER_TONES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-ink-muted">
                        Vocabulary limit (optional)
                      </span>
                      <input
                        type="text"
                        value={vocabularyLimit}
                        onChange={(e) => setVocabularyLimit(e.target.value)}
                        placeholder="e.g., max 2-syllable words, sight words only"
                        className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Editorial instructions for this page (optional)
                    </span>
                    <textarea
                      rows={2}
                      value={customInstructions}
                      onChange={(e) => setCustomInstructions(e.target.value)}
                      placeholder="Specify pacing, examples, rhyme style, or things to avoid…"
                      className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="AI writing action"
                        value={selectedAction}
                        onChange={(e) => setSelectedAction(e.target.value as WriterAction)}
                        className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                      >
                        {WRITER_ACTIONS.map((a) => (
                          <option key={a.value} value={a.value}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={generating || !canGenerateAi}
                        onClick={() => void handleGenerate()}
                        title={
                          !gate?.allowed
                            ? 'Approve your plan in Book Planner first'
                            : !accessToken
                              ? 'Sign in with Supabase to use server AI generation'
                              : !provider?.configured
                                ? 'GEMINI_API_KEY not configured on server'
                                : undefined
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-40 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {generating
                            ? 'Generating…'
                            : WRITER_ACTIONS.find((a) => a.value === selectedAction)?.label ?? 'Generate'}
                        </span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={() => void handleSaveManualDraft()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-45 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{savingDraft ? 'Saving…' : 'Save New Draft Version'}</span>
                    </button>
                  </div>

                  {/* Quick refinement row */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border-hairline pt-2.5 text-[11px]">
                    <span className="text-ink-muted font-medium">Refine:</span>
                    {(
                      ['expand', 'shorten', 'simplify', 'engage', 'improve_instructions', 'add_examples', 'alternative'] as WriterAction[]
                    ).map((act) => (
                      <button
                        key={act}
                        type="button"
                        disabled={generating || !canGenerateAi}
                        onClick={() => void handleGenerate(act)}
                        className="text-ink-secondary hover:text-amber-accent disabled:opacity-40 underline-offset-2 hover:underline cursor-pointer"
                      >
                        {WRITER_ACTIONS.find((a) => a.value === act)?.label}
                      </button>
                    ))}
                  </div>
                </section>

                {/* Structured Content Block Editor */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-ink">Structured Page Content</h3>
                    <button
                      type="button"
                      onClick={() => addBlock('body')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-accent hover:opacity-80 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add block</span>
                    </button>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">Page heading</span>
                    <input
                      type="text"
                      value={editorContent.heading}
                      onChange={(e) =>
                        setEditorContent((prev) => ({ ...prev, heading: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm font-display font-medium bg-paper border border-border-strong rounded text-ink"
                    />
                  </label>

                  <div className="space-y-3">
                    {editorContent.blocks.map((block, idx) => (
                      <div
                        key={block.id}
                        className="border border-border-hairline rounded bg-cream/40 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Block ${idx + 1} type`}
                              value={block.type}
                              onChange={(e) =>
                                updateBlock(block.id, {
                                  type: e.target.value as WriterContentBlockType,
                                })
                              }
                              className="px-2 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                            >
                              {CONTENT_BLOCK_TYPES.map((bt) => (
                                <option key={bt.value} value={bt.value}>
                                  {bt.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={block.label ?? ''}
                              onChange={(e) => updateBlock(block.id, { label: e.target.value })}
                              placeholder="Optional label"
                              className="px-2 py-1 text-xs bg-paper border border-border-hairline rounded text-ink-secondary w-40"
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveBlock(idx, -1)}
                              aria-label="Move block up"
                              className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === editorContent.blocks.length - 1}
                              onClick={() => moveBlock(idx, 1)}
                              aria-label="Move block down"
                              className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={editorContent.blocks.length <= 1}
                              onClick={() => deleteBlock(block.id)}
                              aria-label="Remove block"
                              className="p-1 text-ink-muted hover:text-status-err disabled:opacity-30 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={3}
                          value={block.text}
                          onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                          placeholder="Write child-facing copy for this block…"
                          className="w-full px-2.5 py-2 text-sm bg-paper border border-border-hairline rounded text-ink leading-relaxed"
                        />
                        {(block.type === 'activity' ||
                          block.type === 'question' ||
                          block.type === 'vocabulary' ||
                          (block.items && block.items.length > 0)) && (
                          <label className="block space-y-1">
                            <span className="text-[11px] text-ink-muted">
                              List items (one per line)
                            </span>
                            <textarea
                              rows={2}
                              value={(block.items ?? []).join('\n')}
                              onChange={(e) =>
                                updateBlock(block.id, {
                                  items: e.target.value
                                    .split('\n')
                                    .map((line) => line.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="One prompt, word, or item per line…"
                              className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                            />
                          </label>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Answer Key & Illustration Cue */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border-hairline">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-ink-muted">
                        Answer key {selectedPage.requires_answer_key ? '(recommended)' : '(optional)'}
                      </span>
                      <textarea
                        rows={2}
                        value={editorContent.answer_key ?? ''}
                        onChange={(e) =>
                          setEditorContent((prev) => ({ ...prev, answer_key: e.target.value }))
                        }
                        placeholder="Solutions or caregiver guidance…"
                        className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                        <span>Illustration cue (handoff to Phase 5)</span>
                        <button
                          type="button"
                          onClick={() => setActiveNav('illustrations')}
                          className="text-amber-deep hover:underline cursor-pointer"
                        >
                          Open Illustration Lab
                        </button>
                      </span>
                      <textarea
                        rows={2}
                        value={editorContent.illustration_cue ?? ''}
                        onChange={(e) =>
                          setEditorContent((prev) => ({
                            ...prev,
                            illustration_cue: e.target.value,
                          }))
                        }
                        placeholder="Standalone illustration note — never a full flat page screenshot…"
                        className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                      />
                    </label>
                  </div>

                  {/* Live Readability Metrics Strip */}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-3 border-t border-border-hairline text-xs font-mono tabular-nums text-ink-secondary">
                    <span>{liveMetrics.wordCount} words</span>
                    <span>{liveMetrics.charCount} chars</span>
                    <span>FK grade {liveMetrics.fleschKincaidGrade}</span>
                    <span>Est. {liveMetrics.estimatedAgeBand}</span>
                    <span>{Math.round(liveMetrics.polysyllableRatio * 100)}% 3+ syl.</span>
                  </div>
                </section>
              </div>

              {/* RIGHT: Safety, Acceptance & Version History */}
              <aside className="space-y-4">
                {/* Editorial Decision */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-ink">Editorial Approval</h3>
                    {activeDraft && (
                      <span
                        className={`text-[11px] font-medium ${DRAFT_STATUS_LABELS[activeDraft.status]?.toneClass ?? 'text-ink-muted'}`}
                      >
                        {DRAFT_STATUS_LABELS[activeDraft.status]?.label ?? activeDraft.status}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    Accepting syncs this draft’s blocks into deterministic vector elements compatible
                    with Page Designer and KDP gutter margins.
                  </p>

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={
                        !activeDraft ||
                        isEditorDirty ||
                        updatingStatus ||
                        activeErrorCount > 0
                      }
                      onClick={() => void handleDraftStatus('accept')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Accept Draft for Page</span>
                    </button>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!activeDraft || isEditorDirty || updatingStatus}
                        onClick={() => void handleDraftStatus('in_review')}
                        className="px-2.5 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-40 cursor-pointer"
                      >
                        In review
                      </button>
                      <button
                        type="button"
                        disabled={!activeDraft || isEditorDirty || updatingStatus}
                        onClick={() => void handleDraftStatus('reject')}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-status-err border border-status-err/30 rounded hover:bg-status-err-bg disabled:opacity-40 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                </section>

                {/* Content Safety & Quality */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {activeErrorCount > 0 ? (
                        <ShieldAlert className="w-4 h-4 text-status-err" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-amber-accent" aria-hidden="true" />
                      )}
                      <h3 className="text-xs font-semibold text-ink">Safety &amp; Quality</h3>
                    </div>
                    <button
                      type="button"
                      disabled={validating}
                      onClick={() => void handleRunValidation()}
                      className="text-[11px] font-medium text-amber-accent hover:underline cursor-pointer"
                    >
                      {validating ? 'Checking…' : 'Run check'}
                    </button>
                  </div>

                  {!validationReport ? (
                    <p className="text-xs text-ink-muted">
                      Save a draft or run a check to inspect reading level, safety flags, answer
                      keys, and repetition warnings.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-mono tabular-nums text-ink-secondary">
                        {validationReport.errorCount} error · {validationReport.warningCount}{' '}
                        warning · {validationReport.passedCount} pass
                      </p>
                      <ul className="space-y-2 max-h-60 overflow-y-auto">
                        {validationReport.findings.map((f) => (
                          <li
                            key={f.id}
                            className={`text-[11px] p-2 rounded border ${
                              f.severity === 'error'
                                ? 'bg-status-err-bg border-status-err/30 text-status-err'
                                : f.severity === 'warning'
                                  ? 'bg-status-warn-bg border-amber-rule text-ink-secondary'
                                  : 'bg-status-ok-bg border-status-ok/30 text-status-ok'
                            }`}
                          >
                            <p className="font-semibold">{f.label}</p>
                            <p className="mt-0.5 leading-snug">{f.message}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                {/* Immutable Version History */}
                <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                  <div className="flex items-center gap-1.5">
                    <History className="w-4 h-4 text-ink-muted" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-ink">
                      Version History ({pageDrafts.length})
                    </h3>
                  </div>

                  {pageDrafts.length === 0 ? (
                    <p className="text-xs text-ink-muted">No versions saved for this page yet.</p>
                  ) : (
                    <ul className="divide-y divide-border-hairline max-h-72 overflow-y-auto">
                      {pageDrafts.map((d) => {
                        const isViewing = d.id === activeDraftId;
                        const statusMeta = DRAFT_STATUS_LABELS[d.status];
                        return (
                          <li
                            key={d.id}
                            className={`py-2.5 space-y-1 ${isViewing ? 'bg-cream/60 -mx-2 px-2 rounded' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono tabular-nums font-semibold text-ink">
                                v{d.version_number}
                                {d.is_current_accepted ? ' · Accepted' : ''}
                              </span>
                              <span className={`text-[11px] ${statusMeta?.toneClass ?? 'text-ink-muted'}`}>
                                {d.action_type.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <p className="text-[11px] text-ink-muted">
                              {PROVENANCE_LABELS[d.provenance]} · {d.word_count}w ·{' '}
                              {formatRelativeDate(d.created_at)}
                            </p>
                            <div className="flex items-center gap-3 pt-0.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() => handleInspectVersion(d)}
                                className="text-ink-secondary hover:text-ink underline-offset-2 hover:underline cursor-pointer"
                              >
                                {isViewing ? 'Viewing' : 'Inspect'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRestoreVersion(d.id)}
                                className="inline-flex items-center gap-1 text-amber-accent hover:underline cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                <span>Restore copy</span>
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </aside>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 2: SECTION BATCH DRAFTING                                  */}
          {/* ============================================================== */}
          {tab === 'sections' && (
            <div className="space-y-5">
              <section className="bg-paper border border-border-hairline rounded-md p-4 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Controlled Section Drafting</h2>
                <p className="text-xs text-ink-secondary">
                  Generate sequential drafts for up to 5 pages per batch inside an approved section.
                  Each page independently enforces the Book Planner approval gate, Continuity Bible,
                  safety checks, and daily usage limits.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">Tone</span>
                    <select
                      value={sectionTone}
                      onChange={(e) => setSectionTone(e.target.value as WriterTone)}
                      className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    >
                      {WRITER_TONES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Max pages per run (1–5)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={sectionMaxPages}
                      onChange={(e) =>
                        setSectionMaxPages(Math.min(5, Math.max(1, Number(e.target.value) || 1)))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-paper border border-border-strong rounded text-ink"
                    />
                  </label>
                  <label className="flex items-center gap-2 pt-5 text-xs text-ink-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sectionSkipAccepted}
                      onChange={(e) => setSectionSkipAccepted(e.target.checked)}
                      className="accent-amber-accent"
                    />
                    <span>Skip already accepted pages</span>
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-ink-muted">
                    Shared section instructions (optional)
                  </span>
                  <input
                    type="text"
                    value={sectionInstructions}
                    onChange={(e) => setSectionInstructions(e.target.value)}
                    placeholder="Consistent prompt instructions for pages in this run…"
                    className="w-full px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                  />
                </label>
              </section>

              {sections.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No sections defined yet in Book Planner.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {sections.map((section) => {
                    const secPages = pages.filter((p) => p.section_id === section.id);
                    const acceptedCount = secPages.filter(
                      (p) => pageStatusMap.get(p.id)?.is_current_accepted,
                    ).length;
                    const draftedCount = secPages.filter((p) => pageStatusMap.has(p.id)).length;
                    const batchResults = sectionResults[section.id];

                    return (
                      <article
                        key={section.id}
                        className="bg-paper border border-border-hairline rounded-md p-5 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">
                              {section.kind.replace(/_/g, ' ')}
                            </p>
                            <h3 className="font-display text-lg font-semibold text-ink">
                              {section.title}
                            </h3>
                          </div>
                          <span className="text-xs font-mono tabular-nums text-ink-secondary shrink-0">
                            {acceptedCount}/{secPages.length} accepted
                          </span>
                        </div>
                        {section.summary && (
                          <p className="text-xs text-ink-secondary">{section.summary}</p>
                        )}
                        <p className="text-[11px] font-mono tabular-nums text-ink-muted">
                          {draftedCount} drafted · {secPages.length} outlined
                        </p>
                        <button
                          type="button"
                          disabled={
                            !canGenerateAi ||
                            runningSectionId !== null ||
                            secPages.length === 0
                          }
                          onClick={() => void handleGenerateSection(section.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-40 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {runningSectionId === section.id
                              ? 'Generating batch…'
                              : 'Generate Section Drafts'}
                          </span>
                        </button>

                        {batchResults && batchResults.length > 0 && (
                          <ul className="border-t border-border-hairline pt-2.5 space-y-1 text-[11px]">
                            {batchResults.map((r) => {
                              const pg = secPages.find((p) => p.id === r.planPageId);
                              return (
                                <li
                                  key={r.planPageId}
                                  className={r.ok ? 'text-status-ok' : 'text-status-err'}
                                >
                                  Page {pg?.page_number ?? '?'}: {r.ok ? 'Draft created' : r.error}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 3: CONTINUITY BIBLE                                        */}
          {/* ============================================================== */}
          {tab === 'continuity' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-ink">Continuity Bible</h2>
                  <p className="text-xs text-ink-secondary">
                    Shared characters, locations, vocabulary, terminology, events, and style rules
                    automatically injected into AI writing prompts.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingContinuity}
                  onClick={() => void handleSaveContinuity()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-45 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{savingContinuity ? 'Saving…' : 'Save Continuity Bible'}</span>
                </button>
              </div>

              {/* Characters */}
              <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-ink">Characters</h3>
                  <button
                    type="button"
                    onClick={addCharacter}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-accent hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add character</span>
                  </button>
                </div>
                {continuityDraft.characters.length === 0 ? (
                  <p className="text-xs text-ink-muted">No recurring characters defined.</p>
                ) : (
                  <div className="space-y-3">
                    {continuityDraft.characters.map((ch, idx) => (
                      <div
                        key={ch.id}
                        className="border border-border-hairline rounded p-3 bg-cream/30 space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={ch.name}
                            onChange={(e) =>
                              setContinuityDraft((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c, i) =>
                                  i === idx ? { ...c, name: e.target.value } : c,
                                ),
                              }))
                            }
                            placeholder="Character name"
                            className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={ch.role ?? ''}
                              onChange={(e) =>
                                setContinuityDraft((prev) => ({
                                  ...prev,
                                  characters: prev.characters.map((c, i) =>
                                    i === idx ? { ...c, role: e.target.value } : c,
                                  ),
                                }))
                              }
                              placeholder="Role (e.g., curious fox guide)"
                              className="flex-1 px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                            />
                            <button
                              type="button"
                              aria-label="Remove character"
                              onClick={() =>
                                setContinuityDraft((prev) => ({
                                  ...prev,
                                  characters: prev.characters.filter((_, i) => i !== idx),
                                }))
                              }
                              className="p-1.5 text-ink-muted hover:text-status-err cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={ch.traits ?? ''}
                            onChange={(e) =>
                              setContinuityDraft((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c, i) =>
                                  i === idx ? { ...c, traits: e.target.value } : c,
                                ),
                              }))
                            }
                            placeholder="Key traits (e.g., patient, funny)"
                            className="px-2.5 py-1.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                          />
                          <input
                            type="text"
                            value={ch.important_facts ?? ''}
                            onChange={(e) =>
                              setContinuityDraft((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c, i) =>
                                  i === idx ? { ...c, important_facts: e.target.value } : c,
                                ),
                              }))
                            }
                            placeholder="Canonical facts to keep consistent"
                            className="px-2.5 py-1.5 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Generic continuity entry groups */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(
                  [
                    { field: 'locations', title: 'Locations & Settings', termPlaceholder: 'Place name' },
                    { field: 'vocabulary', title: 'Target Vocabulary', termPlaceholder: 'Word' },
                    { field: 'terminology', title: 'Consistent Terminology', termPlaceholder: 'Term' },
                    { field: 'learning_concepts', title: 'Learning Concepts', termPlaceholder: 'Concept' },
                    { field: 'narrative_events', title: 'Narrative Events', termPlaceholder: 'Event summary' },
                  ] as const
                ).map(({ field, title, termPlaceholder }) => (
                  <section
                    key={field}
                    className="bg-paper border border-border-hairline rounded-md p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-ink">{title}</h3>
                      <button
                        type="button"
                        onClick={() => addEntry(field)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-accent hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add</span>
                      </button>
                    </div>
                    {continuityDraft[field].length === 0 ? (
                      <p className="text-xs text-ink-muted">No entries yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {continuityDraft[field].map((entry, idx) => (
                          <div key={entry.id} className="flex items-start gap-2">
                            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={entry.term}
                                onChange={(e) =>
                                  setContinuityDraft((prev) => ({
                                    ...prev,
                                    [field]: prev[field].map((item, i) =>
                                      i === idx ? { ...item, term: e.target.value } : item,
                                    ),
                                  }))
                                }
                                placeholder={termPlaceholder}
                                className="px-2.5 py-1 text-xs bg-paper border border-border-strong rounded text-ink"
                              />
                              <input
                                type="text"
                                value={entry.definition ?? ''}
                                onChange={(e) =>
                                  setContinuityDraft((prev) => ({
                                    ...prev,
                                    [field]: prev[field].map((item, i) =>
                                      i === idx ? { ...item, definition: e.target.value } : item,
                                    ),
                                  }))
                                }
                                placeholder="Note / meaning"
                                className="px-2.5 py-1 text-xs bg-paper border border-border-hairline rounded text-ink-secondary"
                              />
                            </div>
                            <button
                              type="button"
                              aria-label="Remove entry"
                              onClick={() =>
                                setContinuityDraft((prev) => ({
                                  ...prev,
                                  [field]: prev[field].filter((_, i) => i !== idx),
                                }))
                              }
                              className="p-1 text-ink-muted hover:text-status-err cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>

              {/* Style notes */}
              <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-2">
                <h3 className="text-sm font-semibold text-ink">Global Style &amp; Voice Rules</h3>
                <textarea
                  rows={4}
                  value={continuityDraft.style_notes}
                  onChange={(e) =>
                    setContinuityDraft((prev) => ({ ...prev, style_notes: e.target.value }))
                  }
                  placeholder="e.g., Always address the reader as 'explorer'. Use American spelling. Avoid exclamation marks on consecutive lines."
                  className="w-full px-3 py-2 text-xs bg-paper border border-border-strong rounded text-ink leading-relaxed"
                />
              </section>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 4: USAGE & LIMITS                                          */}
          {/* ============================================================== */}
          {tab === 'usage' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <article className="bg-paper border border-border-hairline rounded-md p-5 space-y-1.5">
                  <p className="text-xs text-ink-muted">User generations today</p>
                  <p className="font-mono tabular-nums text-2xl font-semibold text-ink">
                    {usage?.userGenerationsToday ?? 0} / {usage?.maxGenerationsPerUserDay ?? 120}
                  </p>
                </article>
                <article className="bg-paper border border-border-hairline rounded-md p-5 space-y-1.5">
                  <p className="text-xs text-ink-muted">Book generations today</p>
                  <p className="font-mono tabular-nums text-2xl font-semibold text-ink">
                    {usage?.bookGenerationsToday ?? 0} / {usage?.maxGenerationsPerBookDay ?? 50}
                  </p>
                </article>
                <article className="bg-paper border border-border-hairline rounded-md p-5 space-y-1.5">
                  <p className="text-xs text-ink-muted">Estimated daily spend</p>
                  <p className="font-mono tabular-nums text-2xl font-semibold text-ink">
                    ${(usage?.userCostTodayUsd ?? 0).toFixed(4)} / $
                    {(usage?.maxDailyCostUsd ?? 5).toFixed(2)}
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    {provider?.pricingConfigured
                      ? 'Calculated using configured server token rates.'
                      : 'Token pricing rates are not configured on the server; API usage may incur provider charges.'}
                  </p>
                </article>
              </div>

              <section className="bg-paper border border-border-hairline rounded-md p-5 space-y-2">
                <h2 className="text-sm font-semibold text-ink">Server AI Provider Configuration</h2>
                <p className="text-xs text-ink-secondary">
                  Provider: <span className="font-mono text-ink">{provider?.provider ?? 'gemini'}</span>{' '}
                  · Model: <span className="font-mono text-ink">{provider?.model ?? 'server-configured'}</span>{' '}
                  · Configured:{' '}
                  <span className="font-medium text-ink">
                    {provider?.configured ? 'Yes (server key present)' : 'No'}
                  </span>
                </p>
                <p className="text-xs text-ink-muted leading-relaxed">
                  {provider?.costNotice ??
                    'AI provider credentials are managed exclusively on the server via environment variables and are never entered in or exposed to the browser.'}
                </p>
              </section>

              <section className="bg-paper border border-border-hairline rounded-md overflow-hidden">
                <div className="px-5 py-3.5 border-b border-border-hairline">
                  <h2 className="text-sm font-semibold text-ink">Generation Audit Ledger</h2>
                </div>
                {usageHistory.length === 0 ? (
                  <p className="p-5 text-xs text-ink-muted">
                    No AI generation requests recorded for this book yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-cream text-ink-muted border-b border-border-hairline">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">When</th>
                          <th className="py-2.5 px-4 font-medium">Action</th>
                          <th className="py-2.5 px-4 font-medium">Model</th>
                          <th className="py-2.5 px-4 font-medium">Tokens (in/out)</th>
                          <th className="py-2.5 px-4 font-medium">Status</th>
                          <th className="py-2.5 px-4 font-medium">Safety</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-hairline">
                        {usageHistory.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-ink-muted whitespace-nowrap">
                              {formatRelativeDate(row.created_at)}
                            </td>
                            <td className="py-2.5 px-4 text-ink">
                              <p>{row.prompt_summary || row.action_type}</p>
                              {row.error_message && (
                                <p className="text-[11px] text-status-err mt-0.5">
                                  {row.error_message}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-ink-secondary">
                              {row.model_name}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-ink-secondary">
                              {row.input_tokens ?? row.estimated_input_tokens ?? '—'} /{' '}
                              {row.output_tokens ?? row.estimated_output_tokens ?? '—'}
                            </td>
                            <td
                              className={`py-2.5 px-4 font-medium capitalize ${
                                row.status === 'completed'
                                  ? 'text-status-ok'
                                  : row.status === 'failed'
                                    ? 'text-status-err'
                                    : 'text-ink-secondary'
                              }`}
                            >
                              {row.status}
                            </td>
                            <td className="py-2.5 px-4 capitalize text-ink-secondary">
                              {row.safety_status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
