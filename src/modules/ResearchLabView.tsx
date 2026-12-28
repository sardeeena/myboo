import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ExternalLink,
  Trash2,
  Pencil,
  Download,
  FolderPlus,
  Sparkles,
  BookOpen,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import { formatRelativeDate } from '../lib/formatters.ts';
import {
  createResearchCollection,
  createResearchRecord,
  deleteResearchRecord,
  listResearchCollections,
  listResearchRecords,
  requestResearchAssistance,
  updateResearchRecord,
} from '../lib/researchRepository.ts';
import {
  RESEARCH_CATEGORIES,
  RESEARCH_PROVENANCE_LABELS,
  type ConfidenceLevel,
  type ResearchCategory,
  type ResearchCollectionRecord,
  type ResearchProvenance,
  type ResearchRecord,
} from '../types/phase3.ts';

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getCategoryLabel(cat: ResearchCategory): string {
  return RESEARCH_CATEGORIES.find((c) => c.value === cat)?.label ?? cat;
}

interface RecordFormState {
  topic: string;
  record_type: ResearchCategory;
  source_kind: ResearchProvenance;
  collection_id: string;
  source_title: string;
  source_url: string;
  source_author: string;
  retrieved_at: string;
  confidence: ConfidenceLevel;
  notes: string;
  // Structured fields for competitor / concept comparison records
  comp_format: string;
  comp_pages: string;
  comp_age_range: string;
  comp_price_note: string;
  comp_strengths: string;
  comp_gaps: string;
}

const EMPTY_FORM: RecordFormState = {
  topic: '',
  record_type: 'niche',
  source_kind: 'user_provided',
  collection_id: '',
  source_title: '',
  source_url: '',
  source_author: '',
  retrieved_at: '',
  confidence: 'unverified',
  notes: '',
  comp_format: '',
  comp_pages: '',
  comp_age_range: '',
  comp_price_note: '',
  comp_strengths: '',
  comp_gaps: '',
};

function recordToForm(r: ResearchRecord): RecordFormState {
  const c = r.content ?? {};
  return {
    topic: r.topic,
    record_type: r.record_type,
    source_kind: r.source_kind,
    collection_id: r.collection_id ?? '',
    source_title: r.source_title,
    source_url: r.source_url ?? '',
    source_author: r.source_author,
    retrieved_at: r.retrieved_at ? r.retrieved_at.slice(0, 10) : '',
    confidence: r.confidence,
    notes: r.notes,
    comp_format: typeof c.format === 'string' ? c.format : '',
    comp_pages: typeof c.page_count === 'string' ? c.page_count : '',
    comp_age_range: typeof c.age_range === 'string' ? c.age_range : '',
    comp_price_note: typeof c.price_note === 'string' ? c.price_note : '',
    comp_strengths: typeof c.strengths === 'string' ? c.strengths : '',
    comp_gaps: typeof c.gaps === 'string' ? c.gaps : '',
  };
}

function downloadFile(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ResearchLabView() {
  const { activeBook, accessToken, backendMode, setActiveNav, showNotice } = useStudio();

  const [records, setRecords] = useState<ResearchRecord[]>([]);
  const [collections, setCollections] = useState<ResearchCollectionRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<ResearchCategory | 'all'>('all');
  const [filterProvenance, setFilterProvenance] = useState<ResearchProvenance | 'all'>('all');
  const [filterCollection, setFilterCollection] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'list' | 'compare'>('list');

  // Record editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ResearchRecord | null>(null);
  const [form, setForm] = useState<RecordFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);

  // Collection creator
  const [showNewCollection, setShowNewCollection] = useState(false);
  const [colName, setColName] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [savingCol, setSavingCol] = useState(false);

  // Delete confirmation
  const [recordToDelete, setRecordToDelete] = useState<ResearchRecord | null>(null);

  // AI assistance status
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [requestingAi, setRequestingAi] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const [recs, cols] = await Promise.all([
        listResearchRecords(accessToken, activeBook.id),
        listResearchCollections(accessToken, activeBook.id),
      ]);
      setRecords(recs);
      setCollections(cols);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to load research records.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, accessToken, showNotice]);

  useEffect(() => {
    void loadData();
    setAiMessage(null);
  }, [loadData]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (filterCategory !== 'all' && r.record_type !== filterCategory) return false;
      if (filterProvenance !== 'all' && r.source_kind !== filterProvenance) return false;
      if (filterCollection === 'none' && r.collection_id) return false;
      if (filterCollection !== 'all' && filterCollection !== 'none' && r.collection_id !== filterCollection) {
        return false;
      }
      if (!q) return true;
      return (
        r.topic.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        r.source_title.toLowerCase().includes(q) ||
        r.source_author.toLowerCase().includes(q)
      );
    });
  }, [records, search, filterCategory, filterProvenance, filterCollection]);

  const comparisonRecords = useMemo(
    () =>
      filteredRecords.filter(
        (r) => r.record_type === 'competitor' || r.record_type === 'concept_comparison',
      ),
    [filteredRecords],
  );

  const summary = useMemo(() => {
    const sourced = records.filter((r) => r.source_kind === 'sourced_fact').length;
    const userProvided = records.filter((r) => r.source_kind === 'user_provided').length;
    const aiCount = records.filter(
      (r) => r.source_kind === 'ai_estimate' || r.source_kind === 'ai_suggestion',
    ).length;
    return { total: records.length, sourced, userProvided, aiCount };
  }, [records]);

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border-hairline rounded-md p-10 text-center max-w-xl mx-auto">
        <BookOpen className="w-7 h-7 text-amber-accent mx-auto mb-3" aria-hidden="true" />
        <h1 className="font-display text-2xl font-semibold text-ink">Select a book to research</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Research notes, competitor comparisons, and citations are scoped directly to each book
          project.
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

  const openNewRecord = () => {
    setEditingRecord(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEditRecord = (rec: ResearchRecord) => {
    setEditingRecord(rec);
    setForm(recordToForm(rec));
    setFormError(null);
    setEditorOpen(true);
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.topic.trim()) {
      setFormError('Topic / title is required.');
      return;
    }
    if (
      form.source_kind === 'sourced_fact' &&
      !form.source_title.trim() &&
      !form.source_url.trim()
    ) {
      setFormError('Sourced facts require a source title or citation URL.');
      return;
    }
    if (form.source_url.trim() && !safeExternalUrl(form.source_url.trim())) {
      setFormError('Source URL must start with http:// or https://.');
      return;
    }

    const content: Record<string, unknown> =
      form.record_type === 'competitor' || form.record_type === 'concept_comparison'
        ? {
            format: form.comp_format.trim(),
            page_count: form.comp_pages.trim(),
            age_range: form.comp_age_range.trim(),
            price_note: form.comp_price_note.trim(),
            strengths: form.comp_strengths.trim(),
            gaps: form.comp_gaps.trim(),
          }
        : {};

    const payload = {
      book_id: activeBook.id,
      collection_id: form.collection_id || null,
      topic: form.topic.trim(),
      record_type: form.record_type,
      source_kind: form.source_kind,
      source_title: form.source_title.trim(),
      source_url: form.source_url.trim() || null,
      source_author: form.source_author.trim(),
      retrieved_at: form.retrieved_at ? new Date(form.retrieved_at).toISOString() : null,
      confidence: form.confidence,
      notes: form.notes.trim(),
      content,
    };

    setSavingRecord(true);
    try {
      if (editingRecord) {
        const updated = await updateResearchRecord(
          accessToken,
          activeBook.id,
          editingRecord.id,
          payload,
        );
        setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        showNotice('success', `Updated research record "${updated.topic}".`);
      } else {
        const created = await createResearchRecord(accessToken, activeBook.id, payload);
        setRecords((prev) => [created, ...prev]);
        showNotice('success', `Added research record "${created.topic}".`);
      }
      setEditorOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save research record.');
    } finally {
      setSavingRecord(false);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colName.trim()) return;
    setSavingCol(true);
    try {
      const created = await createResearchCollection(accessToken, activeBook.id, {
        name: colName.trim(),
        description: colDesc.trim(),
      });
      setCollections((prev) => [created, ...prev]);
      setColName('');
      setColDesc('');
      setShowNewCollection(false);
      showNotice('success', `Created collection "${created.name}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to create collection.');
    } finally {
      setSavingCol(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!recordToDelete) return;
    const target = recordToDelete;
    setRecordToDelete(null);
    try {
      await deleteResearchRecord(accessToken, activeBook.id, target.id);
      setRecords((prev) => prev.filter((r) => r.id !== target.id));
      showNotice('info', `Deleted "${target.topic}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to delete research record.');
    }
  };

  const handleRequestAiAssist = async () => {
    setRequestingAi(true);
    setAiMessage(null);
    try {
      await requestResearchAssistance(accessToken, activeBook.id);
    } catch (err) {
      setAiMessage(
        err instanceof Error
          ? err.message
          : 'AI research assistance is not configured in this environment.',
      );
    } finally {
      setRequestingAi(false);
    }
  };

  const handleExport = (format: 'md' | 'json') => {
    const slug = activeBook.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'book';
    if (format === 'json') {
      const payload = {
        book_id: activeBook.id,
        book_title: activeBook.title,
        exported_at: new Date().toISOString(),
        storage_mode: backendMode,
        provenance_notice:
          'All records preserve explicit provenance (sourced_fact, user_provided, ai_estimate, ai_suggestion). No marketplace metrics are scraped or fabricated.',
        collections,
        records: filteredRecords,
      };
      downloadFile(
        `research-${slug}.json`,
        'application/json',
        JSON.stringify(payload, null, 2),
      );
      showNotice('success', 'Downloaded research report as JSON.');
      return;
    }

    const lines: string[] = [
      `# Research Report — ${activeBook.title}`,
      '',
      `Exported: ${new Date().toISOString()}`,
      `Records included: ${filteredRecords.length}`,
      '',
      '> Provenance notice: Sourced facts require citations. User notes and AI estimates are explicitly labeled and are not verified marketplace sales figures.',
      '',
    ];

    for (const r of filteredRecords) {
      lines.push(`## ${r.topic}`);
      lines.push(`- **Category:** ${getCategoryLabel(r.record_type)}`);
      lines.push(`- **Provenance:** ${RESEARCH_PROVENANCE_LABELS[r.source_kind].label}`);
      lines.push(`- **Confidence:** ${r.confidence}`);
      if (r.source_title) lines.push(`- **Source:** ${r.source_title}`);
      if (r.source_author) lines.push(`- **Author:** ${r.source_author}`);
      if (r.source_url) lines.push(`- **URL:** ${r.source_url}`);
      if (r.retrieved_at) lines.push(`- **Retrieved:** ${r.retrieved_at.slice(0, 10)}`);
      if (r.notes) lines.push('', r.notes);
      lines.push('');
    }
    downloadFile(`research-${slug}.md`, 'text/markdown;charset=utf-8', lines.join('\n'));
    showNotice('success', 'Downloaded research report as Markdown.');
  };

  const isComparisonType =
    form.record_type === 'competitor' || form.record_type === 'concept_comparison';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-border-hairline flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-ink-muted">
            Research Lab · <span className="text-ink font-medium">{activeBook.title}</span>
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-ink tracking-tight">
            Research &amp; Positioning
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl">
            Organize niche, audience, keyword, competitor, and gap notes with explicit source
            provenance. No fabricated rankings, search volumes, or sales claims.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleRequestAiAssist()}
            disabled={requestingAi}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-accent" aria-hidden="true" />
            <span>{requestingAi ? 'Checking…' : 'AI Assist'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('md')}
            disabled={filteredRecords.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export MD</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            disabled={filteredRecords.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>JSON</span>
          </button>
          <button
            type="button"
            onClick={openNewRecord}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add record</span>
          </button>
        </div>
      </div>

      {aiMessage && (
        <div className="px-4 py-3 text-xs text-status-warn bg-status-warn-bg border border-amber-rule rounded flex items-start justify-between gap-3">
          <span>{aiMessage}</span>
          <button
            type="button"
            onClick={() => setAiMessage(null)}
            aria-label="Dismiss message"
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Provenance Summary Strip */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-b border-border-hairline">
        <div>
          <dt className="text-xs text-ink-muted">Total records</dt>
          <dd className="mt-1 font-mono tabular-nums text-2xl font-semibold text-ink">
            {summary.total}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Sourced facts</dt>
          <dd className="mt-1 font-mono tabular-nums text-2xl font-semibold text-status-ok">
            {summary.sourced}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">User provided</dt>
          <dd className="mt-1 font-mono tabular-nums text-2xl font-semibold text-ink-secondary">
            {summary.userProvided}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">AI estimates / suggestions</dt>
          <dd className="mt-1 font-mono tabular-nums text-2xl font-semibold text-status-warn">
            {summary.aiCount}
          </dd>
        </div>
      </dl>

      {/* Filters & Collection bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search
              className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search topics, notes, sources…"
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as ResearchCategory | 'all')}
            className="px-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
          >
            <option value="all">All categories</option>
            {RESEARCH_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by provenance"
            value={filterProvenance}
            onChange={(e) => setFilterProvenance(e.target.value as ResearchProvenance | 'all')}
            className="px-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
          >
            <option value="all">All provenance</option>
            {(Object.keys(RESEARCH_PROVENANCE_LABELS) as ResearchProvenance[]).map((k) => (
              <option key={k} value={k}>
                {RESEARCH_PROVENANCE_LABELS[k].label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by collection"
            value={filterCollection}
            onChange={(e) => setFilterCollection(e.target.value)}
            className="px-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
          >
            <option value="all">All collections</option>
            <option value="none">Unassigned</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowNewCollection((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New collection</span>
          </button>
        </div>

        <div className="flex items-center gap-4 border-b border-border-hairline lg:border-b-0">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`pb-1 text-xs font-medium border-b-2 cursor-pointer ${
              viewMode === 'list'
                ? 'border-amber-accent text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Records ({filteredRecords.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('compare')}
            className={`pb-1 text-xs font-medium border-b-2 cursor-pointer ${
              viewMode === 'compare'
                ? 'border-amber-accent text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Comparison table ({comparisonRecords.length})
          </button>
        </div>
      </div>

      {/* Inline Collection Creator */}
      {showNewCollection && (
        <form
          onSubmit={handleCreateCollection}
          className="bg-cream/60 border border-border-hairline rounded-md p-4 flex flex-col sm:flex-row gap-3 items-start sm:items-end"
        >
          <div className="flex-1 w-full">
            <label htmlFor="new-col-name" className="block text-xs font-medium text-ink mb-1">
              Collection name
            </label>
            <input
              id="new-col-name"
              type="text"
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="e.g. Preschool tracing competitors"
              className="w-full px-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
            />
          </div>
          <div className="flex-1 w-full">
            <label htmlFor="new-col-desc" className="block text-xs font-medium text-ink mb-1">
              Description (optional)
            </label>
            <input
              id="new-col-desc"
              type="text"
              value={colDesc}
              onChange={(e) => setColDesc(e.target.value)}
              placeholder="Notes on scope"
              className="w-full px-3 py-1.5 text-sm bg-paper border border-border-strong rounded text-ink"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingCol || !colName.trim()}
              className="px-3.5 py-1.5 text-xs font-medium bg-ink text-paper rounded disabled:opacity-50 cursor-pointer"
            >
              {savingCol ? 'Saving…' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => setShowNewCollection(false)}
              className="px-3 py-1.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Records List or Comparison Table */}
      {loading ? (
        <div className="bg-paper border border-border-hairline rounded-md p-6 text-sm text-ink-muted">
          Loading research records…
        </div>
      ) : viewMode === 'compare' ? (
        comparisonRecords.length === 0 ? (
          <div className="bg-paper border border-border-hairline rounded-md p-8 text-center">
            <p className="font-display text-lg font-semibold text-ink">
              No competitor or concept comparisons yet
            </p>
            <p className="text-sm text-ink-secondary mt-1">
              Add a record with category <span className="font-medium">Competitor Listing</span> or{' '}
              <span className="font-medium">Concept Comparison</span> to build a side-by-side
              table from your own sourced observations.
            </p>
          </div>
        ) : (
          <div className="bg-paper border border-border-hairline rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline text-ink-muted">
                  <th className="py-3 px-4 font-medium">Title / Concept</th>
                  <th className="py-3 px-4 font-medium">Provenance</th>
                  <th className="py-3 px-4 font-medium">Format</th>
                  <th className="py-3 px-4 font-medium">Pages</th>
                  <th className="py-3 px-4 font-medium">Ages</th>
                  <th className="py-3 px-4 font-medium">Price note</th>
                  <th className="py-3 px-4 font-medium">Strengths</th>
                  <th className="py-3 px-4 font-medium">Content gaps</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {comparisonRecords.map((r) => {
                  const c = r.content ?? {};
                  const href = safeExternalUrl(r.source_url);
                  return (
                    <tr key={r.id} className="align-top hover:bg-ivory/60">
                      <td className="py-3 px-4 font-medium text-ink min-w-[180px]">
                        <button
                          type="button"
                          onClick={() => openEditRecord(r)}
                          className="text-left hover:text-amber-accent cursor-pointer"
                        >
                          {r.topic}
                        </button>
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-normal text-amber-accent underline underline-offset-2"
                          >
                            Source <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </td>
                      <td className={`py-3 px-4 whitespace-nowrap ${RESEARCH_PROVENANCE_LABELS[r.source_kind].toneClass}`}>
                        {RESEARCH_PROVENANCE_LABELS[r.source_kind].label}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">{String(c.format || '—')}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-ink-secondary">
                        {String(c.page_count || '—')}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">{String(c.age_range || '—')}</td>
                      <td className="py-3 px-4 text-ink-secondary">{String(c.price_note || '—')}</td>
                      <td className="py-3 px-4 text-ink-secondary min-w-[160px]">
                        {String(c.strengths || '—')}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary min-w-[160px]">
                        {String(c.gaps || '—')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : filteredRecords.length === 0 ? (
        <div className="bg-paper border border-border-hairline rounded-md p-10 text-center">
          <p className="font-display text-xl font-semibold text-ink">
            {records.length === 0 ? 'Start your research log' : 'No matching records'}
          </p>
          <p className="mt-1.5 text-sm text-ink-secondary max-w-md mx-auto">
            {records.length === 0
              ? 'Capture niche findings, reader age insights, keyword observations, and competitor gaps with explicit provenance before planning your book.'
              : 'Try clearing your search or adjusting the category and provenance filters.'}
          </p>
          {records.length === 0 && (
            <button
              type="button"
              onClick={openNewRecord}
              className="mt-5 px-4 py-2 text-xs font-medium bg-ink text-paper rounded cursor-pointer"
            >
              Add first research record
            </button>
          )}
        </div>
      ) : (
        <div className="bg-paper border border-border-hairline rounded-md divide-y divide-border-hairline">
          {filteredRecords.map((r) => {
            const href = safeExternalUrl(r.source_url);
            const colNameLabel = collections.find((c) => c.id === r.collection_id)?.name;
            const prov = RESEARCH_PROVENANCE_LABELS[r.source_kind];
            return (
              <article key={r.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <p className="text-xs text-ink-muted">
                    <span className="font-medium text-ink-secondary">
                      {getCategoryLabel(r.record_type)}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className={`font-medium ${prov.toneClass}`}>{prov.label}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="capitalize">{r.confidence} confidence</span>
                    {colNameLabel && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>{colNameLabel}</span>
                      </>
                    )}
                  </p>
                  <h2 className="font-display text-lg font-semibold text-ink">{r.topic}</h2>
                  {r.notes && (
                    <p className="text-sm text-ink-secondary leading-relaxed whitespace-pre-line">
                      {r.notes}
                    </p>
                  )}
                  {(r.source_title || r.source_author || href || r.retrieved_at) && (
                    <p className="text-xs text-ink-muted pt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                      {r.source_title && <span>Source: {r.source_title}</span>}
                      {r.source_author && <span>By: {r.source_author}</span>}
                      {r.retrieved_at && (
                        <span className="font-mono tabular-nums">
                          Retrieved {r.retrieved_at.slice(0, 10)}
                        </span>
                      )}
                      {href && (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-amber-accent hover:text-amber-accent-hover underline underline-offset-2"
                        >
                          Citation link <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono tabular-nums text-ink-muted mr-1">
                    {formatRelativeDate(r.updated_at)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditRecord(r)}
                    aria-label={`Edit ${r.topic}`}
                    className="p-1.5 text-ink-muted hover:text-ink border border-border-hairline rounded cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecordToDelete(r)}
                    aria-label={`Delete ${r.topic}`}
                    className="p-1.5 text-ink-muted hover:text-status-err border border-border-hairline rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Research Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="research-modal-title"
        >
          <div className="bg-paper border border-border-strong rounded-md w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border-hairline pb-3">
              <h2 id="research-modal-title" className="font-display text-xl font-semibold text-ink">
                {editingRecord ? 'Edit research record' : 'New research record'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close modal"
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="px-3.5 py-2.5 text-xs text-status-err bg-status-err-bg border border-status-err/20 rounded" role="alert">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveRecord} className="space-y-4">
              <div>
                <label htmlFor="res-topic" className="block text-xs font-medium text-ink mb-1">
                  Topic / title *
                </label>
                <input
                  id="res-topic"
                  type="text"
                  required
                  value={form.topic}
                  onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
                  placeholder="e.g. Fine-motor grip progression for ages 3–5"
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="res-category" className="block text-xs font-medium text-ink mb-1">
                    Category
                  </label>
                  <select
                    id="res-category"
                    value={form.record_type}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, record_type: e.target.value as ResearchCategory }))
                    }
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {RESEARCH_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="res-provenance" className="block text-xs font-medium text-ink mb-1">
                    Provenance
                  </label>
                  <select
                    id="res-provenance"
                    value={form.source_kind}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, source_kind: e.target.value as ResearchProvenance }))
                    }
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {(Object.keys(RESEARCH_PROVENANCE_LABELS) as ResearchProvenance[]).map((k) => (
                      <option key={k} value={k}>
                        {RESEARCH_PROVENANCE_LABELS[k].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="res-confidence" className="block text-xs font-medium text-ink mb-1">
                    Confidence
                  </label>
                  <select
                    id="res-confidence"
                    value={form.confidence}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, confidence: e.target.value as ConfidenceLevel }))
                    }
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                    <option value="unverified">Unverified</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-collection" className="block text-xs font-medium text-ink mb-1">
                    Collection (optional)
                  </label>
                  <select
                    id="res-collection"
                    value={form.collection_id}
                    onChange={(e) => setForm((f) => ({ ...f, collection_id: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="">None</option>
                    {collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="res-retrieved" className="block text-xs font-medium text-ink mb-1">
                    Date retrieved
                  </label>
                  <input
                    id="res-retrieved"
                    type="date"
                    value={form.retrieved_at}
                    onChange={(e) => setForm((f) => ({ ...f, retrieved_at: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-src-title" className="block text-xs font-medium text-ink mb-1">
                    Source title {form.source_kind === 'sourced_fact' && '*'}
                  </label>
                  <input
                    id="res-src-title"
                    type="text"
                    value={form.source_title}
                    onChange={(e) => setForm((f) => ({ ...f, source_title: e.target.value }))}
                    placeholder="Book, study, or listing title"
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="res-src-author" className="block text-xs font-medium text-ink mb-1">
                    Source author / publisher
                  </label>
                  <input
                    id="res-src-author"
                    type="text"
                    value={form.source_author}
                    onChange={(e) => setForm((f) => ({ ...f, source_author: e.target.value }))}
                    placeholder="e.g. CDC Milestone Checklist"
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="res-src-url" className="block text-xs font-medium text-ink mb-1">
                  Citation URL (http/https)
                </label>
                <input
                  id="res-src-url"
                  type="url"
                  value={form.source_url}
                  onChange={(e) => setForm((f) => ({ ...f, source_url: e.target.value }))}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-sm font-mono bg-paper border border-border-strong rounded text-ink"
                />
              </div>

              {isComparisonType && (
                <div className="pt-3 border-t border-border-hairline space-y-3">
                  <p className="text-xs font-semibold text-ink">
                    Structured comparison fields (user-entered / sourced observations)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <input
                      type="text"
                      value={form.comp_format}
                      onChange={(e) => setForm((f) => ({ ...f, comp_format: e.target.value }))}
                      placeholder="Format (e.g. Paperback)"
                      className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                    <input
                      type="text"
                      value={form.comp_pages}
                      onChange={(e) => setForm((f) => ({ ...f, comp_pages: e.target.value }))}
                      placeholder="Pages (e.g. 96)"
                      className="px-2.5 py-1.5 text-xs font-mono bg-paper border border-border-strong rounded text-ink"
                    />
                    <input
                      type="text"
                      value={form.comp_age_range}
                      onChange={(e) => setForm((f) => ({ ...f, comp_age_range: e.target.value }))}
                      placeholder="Ages (e.g. 3-5)"
                      className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                    <input
                      type="text"
                      value={form.comp_price_note}
                      onChange={(e) => setForm((f) => ({ ...f, comp_price_note: e.target.value }))}
                      placeholder="Observed price note"
                      className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={form.comp_strengths}
                      onChange={(e) => setForm((f) => ({ ...f, comp_strengths: e.target.value }))}
                      placeholder="Observed strengths"
                      className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                    <input
                      type="text"
                      value={form.comp_gaps}
                      onChange={(e) => setForm((f) => ({ ...f, comp_gaps: e.target.value }))}
                      placeholder="Observed gaps / opportunities"
                      className="px-2.5 py-1.5 text-xs bg-paper border border-border-strong rounded text-ink"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="res-notes" className="block text-xs font-medium text-ink mb-1">
                  Notes &amp; analysis
                </label>
                <textarea
                  id="res-notes"
                  rows={4}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Summarize findings clearly and separate observation from hypothesis."
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border-hairline">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-ink-secondary border border-border-hairline rounded hover:bg-cream cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRecord}
                  className="px-4 py-2 text-xs font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover disabled:opacity-50 cursor-pointer"
                >
                  {savingRecord ? 'Saving…' : editingRecord ? 'Save changes' : 'Add record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(recordToDelete)}
        title={`Delete "${recordToDelete?.topic ?? ''}"?`}
        description="This removes the research record permanently from this book project."
        confirmLabel="Delete record"
        destructive
        onCancel={() => setRecordToDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
