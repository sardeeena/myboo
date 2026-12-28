import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Save,
  RotateCcw,
  History,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Archive,
  ArchiveRestore,
  Copy,
  Camera,
} from 'lucide-react';
import { evaluateKdpSpecs, KDP_TRIM_CATALOG } from '../../shared/kdpSpecs.ts';
import { parseVersionSnapshot } from '../../shared/snapshotSchema.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CoverDimensionPreview } from '../components/CoverDimensionPreview.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import {
  createBookVersion,
  listBookActivities,
  listBookVersions,
  restoreBookVersion,
} from '../lib/bookRepository.ts';
import {
  formatRelativeDate,
  getStatusLabel,
  getStatusTextClass,
  suggestProgressForStatus,
} from '../lib/formatters.ts';
import {
  AGE_GROUPS,
  BOOK_CATEGORIES,
  LANGUAGES,
  MARKETPLACES,
  PROJECT_STATUSES,
  type BleedConfig,
  type BookCategory,
  type BookDraftInput,
  type BookFormat,
  type BookRecord,
  type InteriorType,
  type PaperType,
  type ProjectActivityRecord,
  type ProjectStatus,
  type ProjectVersionRecord,
} from '../types/studio.ts';

type WorkspaceTab = 'overview' | 'specifications' | 'versions' | 'activity';

interface EditableFormState {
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
  bleed_config: BleedConfig;
  target_marketplace: string;
  keywordsText: string;
  author_name: string;
  publisher_name: string;
  isbn: string;
  status: ProjectStatus;
  progress_percent: number;
}

function bookToFormState(book: BookRecord): EditableFormState {
  return {
    title: book.title,
    subtitle: book.subtitle,
    description: book.description,
    target_age_group: book.target_age_group,
    language: book.language,
    category: book.category,
    book_format: book.book_format,
    interior_type: book.interior_type,
    trim_size: book.trim_size,
    target_page_count: book.target_page_count,
    paper_type: book.paper_type,
    bleed_config: book.bleed_config,
    target_marketplace: book.target_marketplace,
    keywordsText: book.keywords.join(', '),
    author_name: book.author_name,
    publisher_name: book.publisher_name,
    isbn: book.isbn ?? '',
    status: book.status,
    progress_percent: book.progress_percent,
  };
}

function parseKeywords(raw: string): string[] {
  return raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

function formEqualsBook(form: EditableFormState, book: BookRecord): boolean {
  const base = bookToFormState(book);
  return JSON.stringify(form) === JSON.stringify(base);
}

export function BookWorkspaceView() {
  const {
    activeBook,
    accessToken,
    setActiveNav,
    editBook,
    duplicateBook,
    toggleArchiveBook,
    showNotice,
    setHasUnsavedChanges,
    applyRestoredBook,
  } = useStudio();

  const [tab, setTab] = useState<WorkspaceTab>('overview');
  const [form, setForm] = useState<EditableFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  // Version History state
  const [versions, setVersions] = useState<ProjectVersionRecord[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [snapshotSummary, setSnapshotSummary] = useState('');
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [versionToRestore, setVersionToRestore] = useState<ProjectVersionRecord | null>(null);

  // Activity History state
  const [activities, setActivities] = useState<ProjectActivityRecord[]>([]);
  const [activitiesLoading, setActivitiesLoading] = useState(false);

  // Hydrate form when activeBook ID changes
  useEffect(() => {
    if (!activeBook) {
      setForm(null);
      setHasUnsavedChanges(false);
      return;
    }
    setForm(bookToFormState(activeBook));
    setSaveError(null);
    setLastSavedAt(activeBook.updated_at);
  }, [activeBook?.id, setHasUnsavedChanges]);

  // Also sync when restored or archived externally while clean
  const isDirty = useMemo(() => {
    if (!activeBook || !form) return false;
    return !formEqualsBook(form, activeBook);
  }, [activeBook, form]);

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
    return () => setHasUnsavedChanges(false);
  }, [isDirty, setHasUnsavedChanges]);

  // Browser tab close/reload guard when unsaved changes exist
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const loadVersions = useCallback(async () => {
    if (!activeBook) return;
    setVersionsLoading(true);
    try {
      const list = await listBookVersions(accessToken, activeBook.id);
      setVersions(list);
      setSelectedVersionId((curr) =>
        curr && list.some((v) => v.id === curr) ? curr : (list[0]?.id ?? null),
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to load snapshots.');
    } finally {
      setVersionsLoading(false);
    }
  }, [activeBook, accessToken, showNotice]);

  const loadActivities = useCallback(async () => {
    if (!activeBook) return;
    setActivitiesLoading(true);
    try {
      const list = await listBookActivities(accessToken, activeBook.id);
      setActivities(list);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to load activity history.');
    } finally {
      setActivitiesLoading(false);
    }
  }, [activeBook, accessToken, showNotice]);

  useEffect(() => {
    if (!activeBook) return;
    if (tab === 'versions') void loadVersions();
    if (tab === 'activity') void loadActivities();
  }, [activeBook?.id, tab, loadVersions, loadActivities]);

  const kdpGeometry = useMemo(() => {
    if (!form) return null;
    return evaluateKdpSpecs({
      book_format: form.book_format,
      interior_type: form.interior_type,
      paper_type: form.paper_type,
      ink_type: form.interior_type === 'black_and_white' ? 'black' : 'color',
      trim_size: form.trim_size,
      target_page_count: form.target_page_count,
      bleed_config: form.bleed_config,
    });
  }, [form]);

  if (!activeBook || !form || !kdpGeometry) {
    return (
      <div className="bg-paper border border-border-hairline rounded-md p-10 text-center max-w-xl mx-auto">
        <h1 className="font-display text-2xl font-semibold text-ink">No book selected</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Select a book from your library to open its dedicated workspace.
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

  const updateField = <K extends keyof EditableFormState>(key: K, value: EditableFormState[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSaveError(null);
  };

  const handleSave = async () => {
    if (!form.title.trim()) {
      setSaveError('Title cannot be empty.');
      return;
    }

    setSaving(true);
    setSaveError(null);
    const patch: Partial<BookDraftInput> = {
      title: form.title.trim(),
      subtitle: form.subtitle.trim(),
      description: form.description.trim(),
      target_age_group: form.target_age_group,
      language: form.language,
      category: form.category,
      book_format: form.book_format,
      interior_type: form.interior_type,
      trim_size: form.trim_size,
      target_page_count: Math.floor(Number(form.target_page_count) || 80),
      paper_type: form.interior_type === 'black_and_white' ? form.paper_type : 'white',
      ink_type: form.interior_type === 'black_and_white' ? 'black' : 'color',
      bleed_config: form.bleed_config,
      target_marketplace: form.target_marketplace,
      keywords: parseKeywords(form.keywordsText),
      author_name: form.author_name.trim(),
      publisher_name: form.publisher_name.trim() || 'MyBoo Publishing',
      isbn: form.isbn.trim() || null,
      status: form.status,
      progress_percent: Math.max(0, Math.min(100, Number(form.progress_percent) || 0)),
      is_archived: form.status === 'archived',
    };

    const updated = await editBook(activeBook.id, patch);
    setSaving(false);

    if (updated) {
      setForm(bookToFormState(updated));
      setLastSavedAt(updated.updated_at);
      if (tab === 'activity') void loadActivities();
    } else {
      setSaveError('Changes could not be saved. Verify your fields and connection.');
    }
  };

  const handleRevert = () => {
    setForm(bookToFormState(activeBook));
    setSaveError(null);
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshotLabel.trim()) return;
    setCreatingSnapshot(true);
    try {
      const created = await createBookVersion(
        accessToken,
        activeBook,
        snapshotLabel.trim(),
        snapshotSummary.trim(),
      );
      setVersions((prev) => [created, ...prev]);
      setSelectedVersionId(created.id);
      setSnapshotLabel('');
      setSnapshotSummary('');
      showNotice('success', `Saved snapshot v${created.version_number} ("${created.version_label}").`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to save snapshot.');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleConfirmRestoreVersion = async () => {
    if (!versionToRestore) return;
    const target = versionToRestore;
    setVersionToRestore(null);
    try {
      const result = await restoreBookVersion(accessToken, activeBook, target);
      applyRestoredBook(result.book);
      setForm(bookToFormState(result.book));
      setLastSavedAt(result.book.updated_at);
      await loadVersions();
      showNotice(
        'success',
        `Restored v${target.version_number}. Recovery snapshot saved as v${result.recoveryVersion.version_number}.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not restore snapshot.');
    }
  };

  const selectedVersion = versions.find((v) => v.id === selectedVersionId) ?? null;

  const parsedSelectedSnapshot = useMemo(() => {
    if (!selectedVersion) return null;
    try {
      return {
        parsed: parseVersionSnapshot(selectedVersion.snapshot),
        error: null as string | null,
      };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? err.message : 'Snapshot payload could not be parsed.',
      };
    }
  }, [selectedVersion]);

  const diffRows = useMemo(() => {
    if (!parsedSelectedSnapshot?.parsed) return [];
    const s = parsedSelectedSnapshot.parsed.bookFields as Partial<BookRecord>;
    const fields: { key: keyof BookRecord; label: string }[] = [
      { key: 'title', label: 'Title' },
      { key: 'subtitle', label: 'Subtitle' },
      { key: 'category', label: 'Category' },
      { key: 'book_format', label: 'Format' },
      { key: 'interior_type', label: 'Interior' },
      { key: 'paper_type', label: 'Paper' },
      { key: 'trim_size', label: 'Trim size' },
      { key: 'target_page_count', label: 'Page count' },
      { key: 'bleed_config', label: 'Bleed' },
      { key: 'status', label: 'Status' },
      { key: 'progress_percent', label: 'Progress %' },
      { key: 'author_name', label: 'Author' },
      { key: 'isbn', label: 'ISBN' },
    ];

    return fields.map((f) => {
      const snapVal = String(s[f.key] ?? '—');
      const liveVal = String(activeBook[f.key] ?? '—');
      return {
        label: f.label,
        snapVal,
        liveVal,
        changed: snapVal !== liveVal,
      };
    });
  }, [parsedSelectedSnapshot, activeBook]);

  const tabs: { id: WorkspaceTab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'specifications', label: 'Specifications' },
    { id: 'versions', label: 'Version History' },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <div className="space-y-6">
      {/* Workspace Header */}
      <div className="pb-5 border-b border-border-hairline space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveNav('books')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to My Books</span>
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-mono text-ink-muted mr-1">
              {saving
                ? 'Saving…'
                : isDirty
                  ? 'Unsaved changes'
                  : lastSavedAt
                    ? `Saved ${formatRelativeDate(lastSavedAt)}`
                    : 'Saved'}
            </span>

            {isDirty && (
              <button
                type="button"
                onClick={handleRevert}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink-secondary border border-border-hairline rounded hover:bg-cream transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Discard</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || !isDirty}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving…' : 'Save changes'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">
              <span className={getStatusTextClass(activeBook.status)}>
                {getStatusLabel(activeBook.status)}
              </span>
              {activeBook.is_archived && activeBook.previous_status && (
                <span> (previous: {getStatusLabel(activeBook.previous_status)})</span>
              )}
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">{activeBook.trim_size}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">{activeBook.target_page_count} pages</span>
              <span aria-hidden="true"> · </span>
              <span>{activeBook.language}</span>
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-ink tracking-tight truncate">
              {activeBook.title}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void duplicateBook(activeBook)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await toggleArchiveBook(activeBook);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
            >
              {activeBook.is_archived ? (
                <>
                  <ArchiveRestore className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Restore</span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Archive</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Workspace sub-navigation tabs */}
        <div className="flex items-center gap-6 pt-2" role="tablist" aria-label="Book workspace sections">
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

      {saveError && (
        <div
          className="px-4 py-3 text-sm text-status-err bg-status-err-bg border border-status-err/20 rounded"
          role="alert"
        >
          {saveError}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <section className="lg:col-span-2 bg-paper border border-border-hairline rounded-md p-6 space-y-5">
            <h2 className="font-display text-xl font-semibold text-ink">Book Information</h2>

            <div className="space-y-4">
              <div>
                <label htmlFor="ws-title" className="block text-xs font-medium text-ink mb-1.5">
                  Title
                </label>
                <input
                  id="ws-title"
                  type="text"
                  value={form.title}
                  onChange={(e) => updateField('title', e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>

              <div>
                <label htmlFor="ws-subtitle" className="block text-xs font-medium text-ink mb-1.5">
                  Subtitle
                </label>
                <input
                  id="ws-subtitle"
                  type="text"
                  value={form.subtitle}
                  onChange={(e) => updateField('subtitle', e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>

              <div>
                <label htmlFor="ws-description" className="block text-xs font-medium text-ink mb-1.5">
                  Description / editorial brief
                </label>
                <textarea
                  id="ws-description"
                  rows={4}
                  value={form.description}
                  onChange={(e) => updateField('description', e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="ws-category" className="block text-xs font-medium text-ink mb-1.5">
                    Category
                  </label>
                  <select
                    id="ws-category"
                    value={form.category}
                    onChange={(e) => updateField('category', e.target.value as BookCategory)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {BOOK_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ws-age" className="block text-xs font-medium text-ink mb-1.5">
                    Target age group
                  </label>
                  <select
                    id="ws-age"
                    value={form.target_age_group}
                    onChange={(e) => updateField('target_age_group', e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {AGE_GROUPS.map((age) => (
                      <option key={age} value={age}>
                        {age}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ws-lang" className="block text-xs font-medium text-ink mb-1.5">
                    Language
                  </label>
                  <select
                    id="ws-lang"
                    value={form.language}
                    onChange={(e) => updateField('language', e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ws-author" className="block text-xs font-medium text-ink mb-1.5">
                    Author name
                  </label>
                  <input
                    id="ws-author"
                    type="text"
                    value={form.author_name}
                    onChange={(e) => updateField('author_name', e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="ws-publisher" className="block text-xs font-medium text-ink mb-1.5">
                    Publisher / imprint
                  </label>
                  <input
                    id="ws-publisher"
                    type="text"
                    value={form.publisher_name}
                    onChange={(e) => updateField('publisher_name', e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ws-isbn" className="block text-xs font-medium text-ink mb-1.5">
                    ISBN (optional, 10 or 13 digits)
                  </label>
                  <input
                    id="ws-isbn"
                    type="text"
                    value={form.isbn}
                    onChange={(e) => updateField('isbn', e.target.value)}
                    placeholder="978-0-000000-00-0"
                    className="w-full px-3.5 py-2 text-sm font-mono bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="ws-market" className="block text-xs font-medium text-ink mb-1.5">
                    Target marketplace
                  </label>
                  <select
                    id="ws-market"
                    value={form.target_marketplace}
                    onChange={(e) => updateField('target_marketplace', e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {MARKETPLACES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ws-keywords" className="block text-xs font-medium text-ink mb-1.5">
                  Keywords (comma-separated, duplicates removed on save)
                </label>
                <input
                  id="ws-keywords"
                  type="text"
                  value={form.keywordsText}
                  onChange={(e) => updateField('keywordsText', e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
            </div>
          </section>

          <aside className="space-y-6">
            <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
              <h2 className="font-semibold text-sm text-ink">Workflow Status</h2>

              <div>
                <label htmlFor="ws-status" className="block text-xs font-medium text-ink-muted mb-1.5">
                  Stage
                </label>
                <select
                  id="ws-status"
                  value={form.status}
                  disabled={activeBook.is_archived}
                  onChange={(e) => {
                    const next = e.target.value as ProjectStatus;
                    updateField('status', next);
                    updateField('progress_percent', suggestProgressForStatus(next));
                  }}
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink disabled:bg-cream"
                >
                  {PROJECT_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                {activeBook.is_archived && (
                  <p className="text-xs text-ink-muted mt-1.5">
                    Use Restore above to return this book to{' '}
                    <span className="font-medium">
                      {getStatusLabel(activeBook.previous_status ?? 'planning')}
                    </span>
                    .
                  </p>
                )}
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-ink-muted">Progress</span>
                  <span className="font-mono tabular-nums text-ink">{form.progress_percent}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={form.progress_percent}
                  onChange={(e) => updateField('progress_percent', Number(e.target.value))}
                  className="w-full accent-amber-accent"
                />
              </div>
            </section>

            <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-sm text-ink">KDP Readiness</h2>
                <button
                  type="button"
                  onClick={() => setTab('specifications')}
                  className="text-xs font-medium text-amber-accent hover:text-amber-accent-hover cursor-pointer"
                >
                  Configure
                </button>
              </div>
              <p className="text-xs text-ink-secondary">
                {kdpGeometry.isEligible ? (
                  <span className="text-status-ok font-medium">
                    All core specification checks passed
                  </span>
                ) : (
                  <span className="text-status-err font-medium">
                    {kdpGeometry.errorCount} specification issue{kdpGeometry.errorCount === 1 ? '' : 's'} to resolve
                  </span>
                )}
              </p>
              {kdpGeometry.isPrint && (
                <dl className="grid grid-cols-2 gap-3 pt-3 border-t border-border-hairline text-xs">
                  <div>
                    <dt className="text-ink-muted">Spine width</dt>
                    <dd className="font-mono tabular-nums text-ink mt-0.5">
                      {kdpGeometry.spineWidthIn.toFixed(3)}"
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Gutter margin</dt>
                    <dd className="font-mono tabular-nums text-ink mt-0.5">
                      {kdpGeometry.insideMarginIn.toFixed(3)}"
                    </dd>
                  </div>
                </dl>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* TAB 2: SPECIFICATIONS */}
      {tab === 'specifications' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
              <h2 className="font-display text-xl font-semibold text-ink">
                Print &amp; Format Specifications
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="spec-format" className="block text-xs font-medium text-ink mb-1.5">
                    Format
                  </label>
                  <select
                    id="spec-format"
                    value={form.book_format}
                    onChange={(e) => updateField('book_format', e.target.value as BookFormat)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="paperback">Paperback</option>
                    <option value="hardcover">Hardcover (Case Laminate)</option>
                    <option value="ebook">eBook</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="spec-interior" className="block text-xs font-medium text-ink mb-1.5">
                    Interior &amp; ink type
                  </label>
                  <select
                    id="spec-interior"
                    value={form.interior_type}
                    onChange={(e) => {
                      const next = e.target.value as InteriorType;
                      updateField('interior_type', next);
                      if (next !== 'black_and_white') {
                        updateField('paper_type', 'white');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="black_and_white">Black &amp; White</option>
                    <option value="standard_color">Standard Color (White only)</option>
                    <option value="premium_color">Premium Color (White only)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="spec-trim" className="block text-xs font-medium text-ink mb-1.5">
                    Trim size
                  </label>
                  <select
                    id="spec-trim"
                    value={form.trim_size}
                    onChange={(e) => updateField('trim_size', e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    {KDP_TRIM_CATALOG.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="spec-pages" className="block text-xs font-medium text-ink mb-1.5">
                    Target page count
                  </label>
                  <input
                    id="spec-pages"
                    type="number"
                    min={1}
                    max={828}
                    value={form.target_page_count}
                    onChange={(e) => updateField('target_page_count', Number(e.target.value))}
                    className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                  />
                  {kdpGeometry.pageBounds && (
                    <p className="text-xs text-ink-muted mt-1 font-mono tabular-nums">
                      Allowed: {kdpGeometry.pageBounds.min}–{kdpGeometry.pageBounds.max} pages
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="spec-paper" className="block text-xs font-medium text-ink mb-1.5">
                    Paper stock
                  </label>
                  <select
                    id="spec-paper"
                    value={form.paper_type}
                    onChange={(e) => updateField('paper_type', e.target.value as PaperType)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="white">White paper</option>
                    <option value="cream">Cream paper (B&amp;W only)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="spec-bleed" className="block text-xs font-medium text-ink mb-1.5">
                    Interior bleed
                  </label>
                  <select
                    id="spec-bleed"
                    value={form.bleed_config}
                    onChange={(e) => updateField('bleed_config', e.target.value as BleedConfig)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  >
                    <option value="no_bleed">No bleed</option>
                    <option value="bleed">Bleed (+0.125" W / +0.25" H)</option>
                  </select>
                </div>
              </div>

              {/* Calculated interior & margin geometry */}
              {kdpGeometry.isPrint && (
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-border-hairline text-xs">
                  <div>
                    <dt className="text-ink-muted">Interior PDF size</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.interiorPdfWidthIn.toFixed(3)}" × {kdpGeometry.interiorPdfHeightIn.toFixed(3)}"
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Min inside (gutter)</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.insideMarginIn.toFixed(3)}"
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Min outside / T / B</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.outsideMarginIn.toFixed(3)}"
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Spine thickness</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.spineWidthIn.toFixed(3)}" ({kdpGeometry.spineWidthMm.toFixed(2)} mm)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Full cover PDF</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.coverFullWidthIn.toFixed(3)}" × {kdpGeometry.coverFullHeightIn.toFixed(3)}"
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Min image DPI</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-ink font-medium">
                      {kdpGeometry.minRecommendedDpi} DPI
                    </dd>
                  </div>
                </dl>
              )}
            </section>

            {/* Live KDP Validation Checklist */}
            <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-ink">
                  KDP Specification Checks
                </h2>
                <span className="text-xs font-mono tabular-nums text-ink-muted">
                  {kdpGeometry.passedCount} pass · {kdpGeometry.warningCount} warn · {kdpGeometry.errorCount} err
                </span>
              </div>

              <ul className="divide-y divide-border-hairline border-t border-border-hairline">
                {kdpGeometry.checks.map((chk) => (
                  <li key={chk.id} className="py-3 flex items-start gap-3">
                    {chk.severity === 'pass' ? (
                      <CheckCircle2 className="w-4 h-4 text-status-ok shrink-0 mt-0.5" aria-hidden="true" />
                    ) : chk.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-status-warn shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4 text-status-err shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">
                        {chk.label}
                        {chk.kind && chk.severity !== 'pass' && (
                          <span className="ml-2 text-[11px] font-mono font-normal text-ink-muted">
                            {chk.kind.replace(/_/g, ' ')}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-ink-secondary leading-relaxed mt-0.5">
                        {chk.message}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="pt-3 border-t border-border-hairline space-y-2 text-xs text-ink-muted leading-relaxed">
                <p>
                  Ruleset <span className="font-mono text-ink">{kdpGeometry.rulesetVersion}</span>
                  {' · '}Verified <span className="font-mono text-ink">{kdpGeometry.verifiedDate}</span>
                </p>
                <p className="flex flex-wrap gap-x-3 gap-y-1">
                  {kdpGeometry.sourceUrls.map((url, idx) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-amber-accent hover:text-amber-accent-hover underline underline-offset-2"
                    >
                      KDP Reference {idx + 1}
                    </a>
                  ))}
                </p>
                <p>
                  Specs are derived from official Amazon KDP documentation. Passing these checks does
                  not guarantee Amazon approval.
                </p>
              </div>
            </section>
          </div>

          {/* Live Cover & Spine Preview */}
          <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
            <h2 className="font-display text-xl font-semibold text-ink">
              Live Cover Dimensions &amp; Spine-Width Preview
            </h2>
            <CoverDimensionPreview geometry={kdpGeometry} title={form.title || activeBook.title} />
          </section>
        </div>
      )}

      {/* TAB 3: VERSION HISTORY */}
      {tab === 'versions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 space-y-6">
            <form
              onSubmit={handleCreateSnapshot}
              className="bg-paper border border-border-hairline rounded-md p-5 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-amber-accent" aria-hidden="true" />
                <h2 className="font-semibold text-sm text-ink">Create project snapshot</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  placeholder="Label (e.g. Locked 90pp workbook spec)"
                  className="px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
                <input
                  type="text"
                  value={snapshotSummary}
                  onChange={(e) => setSnapshotSummary(e.target.value)}
                  placeholder="Optional notes"
                  className="px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-ink-muted">
                  Captures the last saved book metadata and print specifications.
                </p>
                <button
                  type="submit"
                  disabled={creatingSnapshot || !snapshotLabel.trim()}
                  className="px-4 py-1.5 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {creatingSnapshot ? 'Saving…' : 'Save snapshot'}
                </button>
              </div>
            </form>

            {versionsLoading ? (
              <div className="bg-paper border border-border-hairline rounded-md p-6 text-sm text-ink-muted">
                Loading snapshots…
              </div>
            ) : versions.length === 0 ? (
              <div className="bg-paper border border-border-hairline rounded-md p-8 text-center">
                <History className="w-7 h-7 text-amber-accent mx-auto mb-2" aria-hidden="true" />
                <p className="font-display text-lg font-semibold text-ink">No snapshots yet</p>
                <p className="text-sm text-ink-secondary mt-1">
                  Save your first snapshot before making major specification or editorial changes.
                </p>
              </div>
            ) : (
              <div className="bg-paper border border-border-hairline rounded-md divide-y divide-border-hairline">
                {versions.map((ver) => {
                  const selected = selectedVersion?.id === ver.id;
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => setSelectedVersionId(ver.id)}
                      className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                        selected ? 'bg-amber-soft/70' : 'hover:bg-ivory'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-semibold text-sm text-ink">
                          <span className="font-mono tabular-nums text-amber-accent mr-2">
                            v{ver.version_number}
                          </span>
                          {ver.version_label}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-ink-muted whitespace-nowrap">
                          {formatRelativeDate(ver.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-muted mt-1">
                        {ver.version_kind === 'auto_recovery'
                          ? 'Automatic recovery snapshot'
                          : ver.version_kind === 'restored'
                            ? 'Restored checkpoint'
                            : 'Manual snapshot'}
                        {ver.summary ? ` · ${ver.summary}` : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Snapshot Inspector */}
          <aside className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
            <h2 className="font-semibold text-sm text-ink">Snapshot comparison</h2>
            {!selectedVersion ? (
              <p className="text-xs text-ink-muted">
                Select a snapshot to inspect its values compared to the live book.
              </p>
            ) : (
              <>
                <p className="text-xs text-ink-secondary">
                  Comparing <span className="font-mono font-medium">v{selectedVersion.version_number}</span>{' '}
                  {parsedSelectedSnapshot?.parsed && (
                    <span className="font-mono text-ink-muted">
                      (schema v{parsedSelectedSnapshot.parsed.schemaVersion})
                    </span>
                  )}{' '}
                  against current saved state.
                </p>
                {parsedSelectedSnapshot?.error ? (
                  <p className="text-xs text-status-err bg-status-err-bg border border-status-err/20 rounded p-3">
                    {parsedSelectedSnapshot.error}
                  </p>
                ) : (
                  <div className="divide-y divide-border-hairline border-t border-border-hairline text-xs max-h-[380px] overflow-y-auto">
                    {diffRows.map((row) => (
                      <div key={row.label} className="py-2 flex items-start justify-between gap-3">
                        <span className="text-ink-muted shrink-0">{row.label}</span>
                        <div className="text-right min-w-0">
                          <p className={`break-words ${row.changed ? 'font-semibold text-amber-accent' : 'text-ink-secondary'}`}>
                            {row.snapVal}
                          </p>
                          {row.changed && (
                            <p className="text-[11px] text-ink-muted break-words">
                              now: {row.liveVal}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  disabled={Boolean(parsedSelectedSnapshot?.error)}
                  onClick={() => setVersionToRestore(selectedVersion)}
                  className="w-full px-4 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                >
                  Restore snapshot v{selectedVersion.version_number}
                </button>
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Restoring automatically creates a pre-restore recovery snapshot of the current
                  state first.
                </p>
              </>
            )}
          </aside>
        </div>
      )}

      {/* TAB 4: ACTIVITY */}
      {tab === 'activity' && (
        <section className="bg-paper border border-border-hairline rounded-md">
          <div className="px-6 py-4 border-b border-border-hairline">
            <h2 className="font-display text-xl font-semibold text-ink">Project Activity History</h2>
          </div>
          {activitiesLoading ? (
            <div className="p-6 text-sm text-ink-muted">Loading activity log…</div>
          ) : activities.length === 0 ? (
            <div className="p-8 text-sm text-ink-muted">
              No recorded activity entries for this book yet.
            </div>
          ) : (
            <ul className="divide-y divide-border-hairline">
              {activities.map((item) => (
                <li key={item.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-ink">{item.action}</p>
                    {item.summary && (
                      <p className="text-xs text-ink-secondary mt-0.5">{item.summary}</p>
                    )}
                  </div>
                  <span className="text-xs font-mono tabular-nums text-ink-muted whitespace-nowrap">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(versionToRestore)}
        title={`Restore snapshot v${versionToRestore?.version_number ?? ''}?`}
        description="Your current saved book state will first be preserved automatically as a recovery snapshot before applying this older version."
        confirmLabel="Restore snapshot"
        onCancel={() => setVersionToRestore(null)}
        onConfirm={() => void handleConfirmRestoreVersion()}
      />
    </div>
  );
}
