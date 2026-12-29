import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Globe,
  Hash,
  History,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import {
  AMAZON_MARKETPLACES,
  PUBLISHING_STATUSES,
  analyzeDescriptionQuality,
  analyzeKeywords,
  validateIsbn,
} from '../../shared/publishingSchemas.ts';
import {
  deleteMarketplace,
  loadPublishingOverview,
  requestPublishingAiAssist,
  restorePublishingVersion,
  reviewPublishingAiSuggestion,
  savePublishingChecklist,
  savePublishingMetadata,
  transitionPublishingStatus,
  upsertMarketplace,
} from '../lib/publishingRepository.ts';
import type {
  AiPublishingTaskType,
  CategoryDetail,
  ChecklistItemState,
  Contributor,
  KeywordItem,
  PublishingMetadataRecord,
  PublishingOverviewResponse,
  PublishingStatus,
} from '../types/phase9.ts';

type TabId =
  | 'overview'
  | 'metadata'
  | 'description'
  | 'keywords'
  | 'isbn'
  | 'checklist'
  | 'marketplaces'
  | 'status';

const TABS: Array<{ id: TabId; label: string; icon: typeof BookOpen }> = [
  { id: 'overview', label: 'Readiness', icon: CheckCircle2 },
  { id: 'metadata', label: 'Metadata', icon: BookOpen },
  { id: 'description', label: 'Description & AI', icon: Sparkles },
  { id: 'keywords', label: 'Keywords & Categories', icon: Tag },
  { id: 'isbn', label: 'ISBN & Edition', icon: Hash },
  { id: 'checklist', label: 'KDP Checklist', icon: ClipboardCheck },
  { id: 'marketplaces', label: 'Marketplaces', icon: Globe },
  { id: 'status', label: 'Status & History', icon: History },
];

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  preparing: 'Preparing',
  ready_for_upload: 'Ready for Upload',
  uploaded_externally: 'Uploaded Externally',
  in_review: 'In Review',
  published: 'Published',
  rejected: 'Rejected',
  unpublished: 'Unpublished',
};

const PROVENANCE_BADGE: Record<string, { label: string; cls: string }> = {
  user_research: { label: 'User research', cls: 'bg-cream border-border-strong text-ink-secondary' },
  sourced: { label: 'Sourced', cls: 'bg-status-ok/10 border-status-ok/30 text-status-ok' },
  ai_suggestion: { label: 'AI suggestion', cls: 'bg-amber-accent/10 border-amber-accent/30 text-amber-accent' },
};

export function PublishingManagerView() {
  const { activeBook, backendMode, accessToken, setActiveNav, showNotice } = useStudio();
  const isCloud = backendMode === 'supabase_authenticated' && Boolean(accessToken);

  const [tab, setTab] = useState<TabId>('overview');
  const [overview, setOverview] = useState<PublishingOverviewResponse | null>(null);
  const [draft, setDraft] = useState<PublishingMetadataRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Keyword / category / contributor form inputs
  const [newKwTerm, setNewKwTerm] = useState('');
  const [newKwRelevance, setNewKwRelevance] = useState<'high' | 'medium' | 'low'>('medium');
  const [newKwIntent, setNewKwIntent] = useState('');
  const [newKwSource, setNewKwSource] = useState<'user_research' | 'sourced' | 'ai_suggestion'>('user_research');
  const [newKwSourceNote, setNewKwSourceNote] = useState('');

  const [newCatPath, setNewCatPath] = useState('');
  const [newCatCode, setNewCatCode] = useState('');
  const [newCatNote, setNewCatNote] = useState('');

  const [newContribName, setNewContribName] = useState('');
  const [newContribRole, setNewContribRole] = useState<Contributor['role']>('illustrator');

  // Marketplace form
  const [mpCode, setMpCode] = useState('amazon.com');
  const [mpLabel, setMpLabel] = useState('Amazon.com (US)');
  const [mpPlatform, setMpPlatform] = useState<'amazon_kdp' | 'generic_print'>('amazon_kdp');
  const [mpStatus, setMpStatus] = useState<'planned' | 'preparing' | 'submitted_externally' | 'live' | 'paused' | 'rejected'>('planned');
  const [mpCurrency, setMpCurrency] = useState('USD');
  const [mpPrice, setMpPrice] = useState('');
  const [mpDist, setMpDist] = useState('');
  const [mpUrl, setMpUrl] = useState('');
  const [mpAsin, setMpAsin] = useState('');
  const [mpNotes, setMpNotes] = useState('');

  // Status transition form
  const [nextStatus, setNextStatus] = useState<PublishingStatus>('preparing');
  const [statusNote, setStatusNote] = useState('');
  const [statusUrl, setStatusUrl] = useState('');
  const [statusExtId, setStatusExtId] = useState('');

  // AI assist
  const [aiTask, setAiTask] = useState<AiPublishingTaskType>('description_improve');
  const [aiFocus, setAiFocus] = useState('');
  const [aiRunning, setAiRunning] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await loadPublishingOverview(activeBook, isCloud, accessToken);
      setOverview(data);
      setDraft(data.metadata);
      setNextStatus(data.metadata.publishing_status);
      setStatusUrl(data.metadata.external_book_url || '');
      setStatusExtId(data.metadata.external_identifier || '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load publishing overview.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, isCloud, accessToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!activeBook) {
    return (
      <div className="mx-auto max-w-4xl py-16 text-center">
        <Send className="mx-auto mb-3 h-8 w-8 text-ink-muted" />
        <h2 className="font-display text-2xl text-ink">Publishing Manager</h2>
        <p className="mt-2 text-sm text-ink-secondary">
          Select or create a book project first to prepare metadata, ISBNs, KDP checklists, and launch readiness.
        </p>
      </div>
    );
  }

  const saveDraftFields = async (summary: string, override?: Partial<PublishingMetadataRecord>) => {
    if (!draft) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const merged = { ...draft, ...(override ?? {}) };
      await savePublishingMetadata(
        activeBook,
        {
          publishing_profile: merged.publishing_profile,
          title: merged.title,
          subtitle: merged.subtitle,
          author_name: merged.author_name,
          contributors: merged.contributors,
          publisher_imprint: merged.publisher_imprint,
          description: merged.description,
          reading_age_min: merged.reading_age_min,
          reading_age_max: merged.reading_age_max,
          grade_range: merged.grade_range,
          language: merged.language,
          edition_number: merged.edition_number,
          series_name: merged.series_name,
          series_volume: merged.series_volume,
          planned_publication_date: merged.planned_publication_date,
          isbn: merged.isbn,
          isbn_source: merged.isbn_source,
          isbn_assigned_date: merged.isbn_assigned_date,
          keywords: merged.keywords,
          categories_detail: merged.categories_detail,
          subjects: merged.subjects,
          primary_marketplace: merged.primary_marketplace,
          pricing_notes: merged.pricing_notes,
          ai_disclosure_status: merged.ai_disclosure_status,
          ai_disclosure_notes: merged.ai_disclosure_notes,
          external_book_url: merged.external_book_url,
          external_identifier: merged.external_identifier,
          change_summary: summary,
        },
        isCloud,
        accessToken,
      );
      showNotice('success', 'Publishing metadata saved.');
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save metadata.';
      setErrorMsg(msg);
      showNotice('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistItemChange = async (id: string, state: ChecklistItemState, note: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      checklist: draft.checklist.map((c) => (c.id === id ? { ...c, state, note } : c)),
    });
    try {
      await savePublishingChecklist(activeBook, [{ id, state, note }], isCloud, accessToken);
      await loadData();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Checklist save failed.');
    }
  };

  const handleAddMarketplace = async () => {
    setSaving(true);
    try {
      await upsertMarketplace(
        activeBook,
        mpCode,
        {
          marketplace_label: mpLabel || mpCode,
          platform_type: mpPlatform,
          status: mpStatus,
          currency: mpCurrency || 'USD',
          list_price_note: mpPrice,
          distribution_notes: mpDist,
          external_listing_url: mpUrl,
          external_asin_or_id: mpAsin,
          marketplace_notes: mpNotes,
        },
        isCloud,
        accessToken,
      );
      setMpPrice('');
      setMpDist('');
      setMpUrl('');
      setMpAsin('');
      setMpNotes('');
      showNotice('success', `Saved marketplace ${mpCode}.`);
      await loadData();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Marketplace save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleTransitionStatus = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await transitionPublishingStatus(
        activeBook,
        {
          to_status: nextStatus,
          note: statusNote,
          marketplace_code: draft?.primary_marketplace ?? 'amazon.com',
          external_book_url: statusUrl,
          external_identifier: statusExtId,
        },
        isCloud,
        accessToken,
      );
      setStatusNote('');
      showNotice('success', `Publication status updated to ${STATUS_LABEL[nextStatus] ?? nextStatus}.`);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not change publication status.';
      setErrorMsg(msg);
      showNotice('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleRunAiAssist = async () => {
    if (!isCloud || !accessToken) {
      showNotice('error', 'Sign in with cloud storage and configure GEMINI_API_KEY on the server to use AI assistance.');
      return;
    }
    setAiRunning(true);
    setErrorMsg(null);
    try {
      await requestPublishingAiAssist(activeBook.id, aiTask, aiFocus, accessToken);
      setAiFocus('');
      showNotice('success', 'AI proposal generated. Review carefully before approving.');
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI assistance unavailable.';
      setErrorMsg(msg);
      showNotice('error', msg);
    } finally {
      setAiRunning(false);
    }
  };

  const handleReviewAi = async (suggestionId: string, decision: 'approved' | 'rejected', applyDesc: boolean) => {
    if (!isCloud || !accessToken) return;
    try {
      await reviewPublishingAiSuggestion(activeBook.id, suggestionId, decision, '', applyDesc, accessToken);
      showNotice('success', decision === 'approved' ? (applyDesc ? 'Approved and applied to description.' : 'Suggestion approved.') : 'Suggestion rejected.');
      await loadData();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Review failed.');
    }
  };

  const liveDescAnalysis = draft
    ? analyzeDescriptionQuality(draft.description, draft.reading_age_min, draft.reading_age_max)
    : overview?.descriptionAnalysis;
  const liveKwAnalysis = draft
    ? analyzeKeywords(draft.keywords, draft.title, draft.subtitle)
    : overview?.keywordAnalysis;
  const liveIsbn = draft ? validateIsbn(draft.isbn) : overview?.isbnValidation;

  const completedChecklist = draft?.checklist.filter((c) => c.state === 'completed').length ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-hairline pb-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
            Phase 9 · Manual Launch Preparation
          </p>
          <h1 className="mt-1 font-display text-3xl text-ink">Publishing Manager</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            {activeBook.title} — Prepare listing metadata, verify Phase 8 print-ready exports, track ISBNs, and manage your manual Amazon KDP submission checklist.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-border-strong bg-paper px-3 py-1.5 text-xs font-medium text-ink hover:bg-cream disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void saveDraftFields('Manual save from Publishing Manager')}
            disabled={saving || !draft}
            className="inline-flex items-center gap-1.5 rounded bg-ink px-3.5 py-1.5 text-xs font-medium text-ivory hover:bg-ink/90 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Draft'}
          </button>
        </div>
      </div>

      {/* Honest KDP Manual Disclaimer */}
      <div className="flex items-start gap-2.5 rounded border border-border-strong bg-cream px-4 py-3 text-xs text-ink-secondary">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-accent" />
        <div>
          <strong className="text-ink">Manual publishing workflow only:</strong>{' '}
          {overview?.manualSubmissionDisclaimer ??
            'MyBoo does not connect directly to Amazon KDP upload or publishing APIs. Always validate downloaded PDFs in Amazon KDP Print Previewer before publishing.'}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded border border-status-err/40 bg-status-err/10 px-4 py-2.5 text-xs text-status-err">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-border-hairline pb-2">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === id
                ? 'bg-ink text-ivory'
                : 'border border-transparent bg-transparent text-ink-secondary hover:border-border-hairline hover:bg-cream'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
            {id === 'checklist' && draft ? (
              <span className="ml-1 font-mono text-[10px] opacity-80">
                {completedChecklist}/{draft.checklist.length}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {loading && !draft ? (
        <div className="rounded border border-border-hairline bg-paper p-8 text-center text-sm text-ink-muted">
          Loading publishing workspace...
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 1: OVERVIEW & READINESS                                       */}
      {/* ================================================================= */}
      {tab === 'overview' && overview && draft && (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="rounded border border-border-hairline bg-paper p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Readiness</p>
              <p className={`mt-1 text-base font-semibold ${
                overview.readiness.overallStatus === 'ready_for_manual_upload'
                  ? 'text-status-ok'
                  : overview.readiness.overallStatus === 'needs_attention'
                    ? 'text-status-warn'
                    : 'text-status-err'
              }`}>
                {overview.readiness.overallStatus.replace(/_/g, ' ')}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                {overview.readiness.blockingCount} blocking · {overview.readiness.warningCount} warnings
              </p>
            </div>
            <div className="rounded border border-border-hairline bg-paper p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Publication Status</p>
              <p className="mt-1 text-base font-semibold text-ink">
                {STATUS_LABEL[draft.publishing_status] ?? draft.publishing_status}
              </p>
              <p className="mt-1 text-xs text-ink-muted">Edition {draft.edition_number} · Rev {draft.revision_number}</p>
            </div>
            <div className="rounded border border-border-hairline bg-paper p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Checklist</p>
              <p className="mt-1 text-base font-semibold text-ink">
                {completedChecklist} / {draft.checklist.length} done
              </p>
              <p className="mt-1 text-xs text-ink-muted">Includes 5 external KDP steps</p>
            </div>
            <div className="rounded border border-border-hairline bg-paper p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Phase 8 Approval Gate</p>
              <p className="mt-1 text-sm font-semibold text-ink">
                {overview.production.approvalGateState.replace(/_/g, ' ')}
              </p>
              <button
                type="button"
                onClick={() => setActiveNav('pdf')}
                className="mt-1 text-xs font-medium text-amber-accent underline"
              >
                Open PDF Production →
              </button>
            </div>
          </div>

          <div className="rounded border border-border-hairline bg-paper p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg text-ink">Cover, Interior & Listing Readiness Checks</h2>
              <span className="font-mono text-[11px] text-ink-muted">
                Ruleset: {overview.ruleset.version}
              </span>
            </div>
            <div className="divide-y divide-border-hairline">
              {overview.readiness.checks.map((chk) => (
                <div key={chk.id} className="flex items-start gap-3 py-3">
                  {chk.status === 'pass' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-ok" />
                  ) : chk.status === 'warn' ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-err" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{chk.label}</p>
                    <p className="text-xs text-ink-secondary">{chk.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: STRUCTURED METADATA EDITOR                                 */}
      {/* ================================================================= */}
      {tab === 'metadata' && overview && draft && (
        <div className="space-y-5 rounded border border-border-hairline bg-paper p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-xs">
              <span className="font-medium text-ink">Publishing Profile</span>
              <select
                value={draft.publishing_profile}
                onChange={(e) => setDraft({ ...draft, publishing_profile: e.target.value as PublishingMetadataRecord['publishing_profile'] })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              >
                {overview.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Primary Marketplace</span>
              <select
                value={draft.primary_marketplace}
                onChange={(e) => setDraft({ ...draft, primary_marketplace: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              >
                {AMAZON_MARKETPLACES.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Book Title *</span>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Subtitle</span>
              <input
                type="text"
                value={draft.subtitle}
                onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Primary Author *</span>
              <input
                type="text"
                value={draft.author_name}
                onChange={(e) => setDraft({ ...draft, author_name: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Publisher / Imprint</span>
              <input
                type="text"
                value={draft.publisher_imprint}
                onChange={(e) => setDraft({ ...draft, publisher_imprint: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="font-medium text-ink">Min Reading Age</span>
                <input
                  type="number"
                  min={0}
                  max={18}
                  value={draft.reading_age_min ?? ''}
                  onChange={(e) => setDraft({ ...draft, reading_age_min: e.target.value === '' ? null : Number(e.target.value) })}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-ink">Max Reading Age</span>
                <input
                  type="number"
                  min={0}
                  max={18}
                  value={draft.reading_age_max ?? ''}
                  onChange={(e) => setDraft({ ...draft, reading_age_max: e.target.value === '' ? null : Number(e.target.value) })}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                />
              </label>
            </div>
            <label className="block text-xs">
              <span className="font-medium text-ink">Grade Range (optional)</span>
              <input
                type="text"
                placeholder="e.g. Pre-K – Grade 2"
                value={draft.grade_range}
                onChange={(e) => setDraft({ ...draft, grade_range: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Language *</span>
              <input
                type="text"
                value={draft.language}
                onChange={(e) => setDraft({ ...draft, language: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Planned Publication Date</span>
              <input
                type="date"
                value={draft.planned_publication_date ?? ''}
                onChange={(e) => setDraft({ ...draft, planned_publication_date: e.target.value || null })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Series Name</span>
              <input
                type="text"
                value={draft.series_name}
                onChange={(e) => setDraft({ ...draft, series_name: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Series Volume</span>
              <input
                type="text"
                value={draft.series_volume}
                onChange={(e) => setDraft({ ...draft, series_volume: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">AI-Content Disclosure</span>
              <select
                value={draft.ai_disclosure_status}
                onChange={(e) => setDraft({ ...draft, ai_disclosure_status: e.target.value as PublishingMetadataRecord['ai_disclosure_status'] })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              >
                <option value="unknown">Not yet declared</option>
                <option value="no_ai">No AI-generated content</option>
                <option value="ai_assisted">AI-assisted content (human edited)</option>
                <option value="ai_generated">AI-generated content</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Pricing Notes (manual)</span>
              <input
                type="text"
                placeholder="e.g. Target $9.99 USD list price"
                value={draft.pricing_notes}
                onChange={(e) => setDraft({ ...draft, pricing_notes: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
          </div>

          <label className="block text-xs">
            <span className="font-medium text-ink">AI Disclosure Notes</span>
            <textarea
              rows={2}
              value={draft.ai_disclosure_notes}
              onChange={(e) => setDraft({ ...draft, ai_disclosure_notes: e.target.value })}
              className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              placeholder="Document which text or illustrations were created with AI tools vs human authored."
            />
          </label>

          {/* Contributors */}
          <div className="border-t border-border-hairline pt-4">
            <p className="mb-2 text-xs font-medium text-ink">Contributors</p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Contributor name"
                value={newContribName}
                onChange={(e) => setNewContribName(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <select
                value={newContribRole}
                onChange={(e) => setNewContribRole(e.target.value as Contributor['role'])}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              >
                <option value="illustrator">Illustrator</option>
                <option value="author">Author</option>
                <option value="translator">Translator</option>
                <option value="editor">Editor</option>
                <option value="contributor">Contributor</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!newContribName.trim()) return;
                  setDraft({
                    ...draft,
                    contributors: [...draft.contributors, { name: newContribName.trim(), role: newContribRole }],
                  });
                  setNewContribName('');
                }}
                className="inline-flex items-center gap-1 rounded border border-border-strong bg-cream px-3 py-1.5 text-xs font-medium text-ink"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {draft.contributors.map((c, idx) => (
                <span key={`${c.name}-${idx}`} className="inline-flex items-center gap-1.5 rounded border border-border-hairline bg-cream px-2.5 py-1 text-xs text-ink">
                  {c.name} <span className="text-ink-muted">({c.role})</span>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, contributors: draft.contributors.filter((_, i) => i !== idx) })}
                    className="text-ink-muted hover:text-status-err"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: DESCRIPTION EDITOR, VERSION HISTORY & AI ADVISOR           */}
      {/* ================================================================= */}
      {tab === 'description' && overview && draft && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded border border-border-hairline bg-paper p-5">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-display text-lg text-ink">Book Description</h2>
                <span className="font-mono text-[11px] text-ink-muted">
                  {liveDescAnalysis?.charCount ?? 0} / {overview.ruleset.maxDescriptionLength} chars · {liveDescAnalysis?.wordCount ?? 0} words
                </span>
              </div>
              <textarea
                rows={10}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="Write a warm, clear description for parents, teachers, and young readers..."
                className="w-full rounded border border-border-strong bg-ivory p-3 text-sm leading-relaxed text-ink"
              />
              {liveDescAnalysis && (
                <div className="mt-3 space-y-1.5 text-xs">
                  <p className="text-ink-secondary">
                    Readability: <strong className="text-ink">{liveDescAnalysis.readabilityLabel}</strong>{' '}
                    (avg {liveDescAnalysis.avgWordsPerSentence} words/sentence across {liveDescAnalysis.paragraphCount} paragraph(s))
                  </p>
                  {liveDescAnalysis.issues.map((iss, idx) => (
                    <p
                      key={idx}
                      className={
                        iss.severity === 'error'
                          ? 'text-status-err'
                          : iss.severity === 'warning'
                            ? 'text-status-warn'
                            : 'text-ink-muted'
                      }
                    >
                      • {iss.message}
                    </p>
                  ))}
                </div>
              )}
              <div className="mt-4 border-t border-border-hairline pt-3">
                <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">Plain-Text Formatting Preview</p>
                <div className="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-border-hairline bg-cream p-3 text-sm text-ink-secondary">
                  {draft.description.trim() || 'Description preview will appear here.'}
                </div>
              </div>
            </div>

            {/* Version History */}
            <div className="rounded border border-border-hairline bg-paper p-5">
              <h3 className="font-display text-base text-ink">Metadata & Description History</h3>
              {overview.versions.length === 0 ? (
                <p className="mt-2 text-xs text-ink-muted">No saved versions yet. Click Save Draft to record version 1.</p>
              ) : (
                <div className="mt-3 divide-y divide-border-hairline">
                  {overview.versions.slice(0, 8).map((v) => (
                    <div key={v.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <div>
                        <span className="font-mono font-semibold text-ink">v{v.version_number}</span>{' '}
                        <span className="text-ink-secondary">{v.change_summary}</span>
                        <span className="ml-2 text-ink-muted">({v.source_kind})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void restorePublishingVersion(activeBook, v.id, isCloud, accessToken).then(() => {
                          showNotice('success', `Restored v${v.version_number}.`);
                          void loadData();
                        }).catch((e) => showNotice('error', e instanceof Error ? e.message : 'Restore failed'))}
                        className="inline-flex items-center gap-1 rounded border border-border-strong bg-ivory px-2.5 py-1 text-[11px] text-ink hover:bg-cream"
                      >
                        <RotateCcw className="h-3 w-3" /> Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* AI Publishing Advisor */}
          <div className="space-y-4">
            <div className="rounded border border-border-hairline bg-paper p-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-accent" />
                <h3 className="font-display text-base text-ink">AI Publishing Advisor</h3>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Optional server-side suggestions. Never fabricates search volumes, rankings, sales estimates, or ISBNs. Explicit human approval required before applying.
              </p>
              {!isCloud || !overview.aiConfigured ? (
                <div className="mt-3 rounded border border-border-strong bg-cream p-3 text-xs text-ink-secondary">
                  {!isCloud
                    ? 'Sign in with cloud storage to request server-side AI assistance.'
                    : 'No GEMINI_API_KEY configured on the server (returns HTTP 503).'}
                </div>
              ) : null}
              <label className="mt-3 block text-xs">
                <span className="font-medium text-ink">Task</span>
                <select
                  value={aiTask}
                  onChange={(e) => setAiTask(e.target.value as AiPublishingTaskType)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                >
                  <option value="description_improve">Improve Description</option>
                  <option value="keyword_ideas">Keyword Ideas</option>
                  <option value="category_suggestions">Category Suggestions</option>
                  <option value="metadata_review">Metadata Completeness Review</option>
                  <option value="consistency_check">Listing Consistency Check</option>
                  <option value="age_review">Age-Appropriateness Review</option>
                  <option value="checklist_help">Checklist Explanations</option>
                </select>
              </label>
              <label className="mt-2 block text-xs">
                <span className="font-medium text-ink">Focus Note</span>
                <textarea
                  rows={2}
                  value={aiFocus}
                  onChange={(e) => setAiFocus(e.target.value)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                  placeholder="Optional guidance for the editor..."
                />
              </label>
              <button
                type="button"
                disabled={aiRunning || !isCloud || !overview.aiConfigured}
                onClick={() => void handleRunAiAssist()}
                className="mt-3 w-full rounded bg-ink px-3 py-2 text-xs font-medium text-ivory hover:bg-ink/90 disabled:opacity-50"
              >
                {aiRunning ? 'Generating Proposal...' : 'Request AI Proposal'}
              </button>
            </div>

            {overview.aiSuggestions.map((sug) => (
              <div key={sug.id} className="rounded border border-border-strong bg-cream p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase text-ink-muted">{sug.task_type.replace(/_/g, ' ')}</span>
                  <span className={`font-semibold ${sug.status === 'approved' ? 'text-status-ok' : sug.status === 'rejected' ? 'text-status-err' : 'text-amber-accent'}`}>
                    {sug.status}
                  </span>
                </div>
                <p className="mt-1.5 font-medium text-ink">{sug.proposal.summary}</p>
                {sug.proposal.suggestedDescription && (
                  <p className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded border border-border-hairline bg-paper p-2 text-ink-secondary">
                    {sug.proposal.suggestedDescription}
                  </p>
                )}
                {sug.proposal.findings.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-ink-secondary">
                    {sug.proposal.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 italic text-ink-muted">{sug.proposal.caution}</p>
                {sug.status === 'pending' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {sug.proposal.suggestedDescription && (
                      <button
                        type="button"
                        onClick={() => void handleReviewAi(sug.id, 'approved', true)}
                        className="rounded bg-status-ok px-2.5 py-1 text-[11px] font-medium text-ivory"
                      >
                        Approve & Apply Description
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleReviewAi(sug.id, 'approved', false)}
                      className="rounded border border-border-strong bg-paper px-2.5 py-1 text-[11px] text-ink"
                    >
                      Approve Note Only
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReviewAi(sug.id, 'rejected', false)}
                      className="rounded border border-status-err/40 bg-status-err/10 px-2.5 py-1 text-[11px] text-status-err"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: KEYWORDS & CATEGORIES                                      */}
      {/* ================================================================= */}
      {tab === 'keywords' && overview && draft && (
        <div className="space-y-5">
          <div className="rounded border border-border-hairline bg-paper p-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg text-ink">Keyword Research & Provenance</h2>
              <span className="font-mono text-[11px] text-ink-muted">
                {draft.keywords.length} / {overview.ruleset.maxKeywords} keywords · max {overview.ruleset.maxKeywordLength} chars each
              </span>
            </div>
            <p className="mb-3 text-xs text-ink-muted">
              No fabricated search volumes or competition scores. Record your own research source and date transparently.
            </p>
            <div className="grid gap-2 md:grid-cols-5">
              <input
                type="text"
                placeholder="Keyword phrase"
                value={newKwTerm}
                onChange={(e) => setNewKwTerm(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink md:col-span-2"
              />
              <select
                value={newKwRelevance}
                onChange={(e) => setNewKwRelevance(e.target.value as KeywordItem['relevance'])}
                className="rounded border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
              >
                <option value="high">High relevance</option>
                <option value="medium">Medium relevance</option>
                <option value="low">Low relevance</option>
              </select>
              <select
                value={newKwSource}
                onChange={(e) => setNewKwSource(e.target.value as KeywordItem['sourceType'])}
                className="rounded border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
              >
                <option value="user_research">User research</option>
                <option value="sourced">Sourced externally</option>
                <option value="ai_suggestion">AI suggestion</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!newKwTerm.trim()) return;
                  const nextKw: KeywordItem = {
                    term: newKwTerm.trim(),
                    relevance: newKwRelevance,
                    intent: newKwIntent.trim(),
                    sourceType: newKwSource,
                    sourceNote: newKwSourceNote.trim(),
                    researchedDate: new Date().toISOString().slice(0, 10),
                  };
                  setDraft({ ...draft, keywords: [...draft.keywords, nextKw] });
                  setNewKwTerm('');
                  setNewKwIntent('');
                  setNewKwSourceNote('');
                }}
                className="inline-flex items-center justify-center gap-1 rounded bg-ink px-3 py-1.5 text-xs font-medium text-ivory"
              >
                <Plus className="h-3.5 w-3.5" /> Add Keyword
              </button>
            </div>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <input
                type="text"
                placeholder="Intended use (e.g. bedtime reading, bilingual kids)"
                value={newKwIntent}
                onChange={(e) => setNewKwIntent(e.target.value)}
                className="rounded border border-border-hairline bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <input
                type="text"
                placeholder="Source note / reference"
                value={newKwSourceNote}
                onChange={(e) => setNewKwSourceNote(e.target.value)}
                className="rounded border border-border-hairline bg-ivory px-3 py-1.5 text-xs text-ink"
              />
            </div>

            {liveKwAnalysis && liveKwAnalysis.issues.length > 0 && (
              <div className="mt-3 space-y-1 rounded border border-border-hairline bg-cream p-3 text-xs">
                {liveKwAnalysis.issues.map((iss, i) => (
                  <p key={i} className={iss.severity === 'error' ? 'text-status-err' : iss.severity === 'warning' ? 'text-status-warn' : 'text-ink-muted'}>
                    • {iss.message}
                  </p>
                ))}
              </div>
            )}

            <div className="mt-4 divide-y divide-border-hairline">
              {draft.keywords.map((kw, idx) => {
                const badge = PROVENANCE_BADGE[kw.sourceType] ?? PROVENANCE_BADGE.user_research;
                return (
                  <div key={`${kw.term}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{kw.term}</span>{' '}
                      <span className={`ml-1.5 inline-block rounded border px-1.5 py-0.5 text-[10px] ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="ml-2 font-mono text-[10px] text-ink-muted">
                        {kw.term.length}/{overview.ruleset.maxKeywordLength} chars · {kw.relevance}
                      </span>
                      {(kw.intent || kw.sourceNote || kw.researchedDate) && (
                        <p className="mt-0.5 text-[11px] text-ink-muted">
                          {[kw.intent, kw.sourceNote, kw.researchedDate].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, keywords: draft.keywords.filter((_, i) => i !== idx) })}
                      className="text-ink-muted hover:text-status-err"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded border border-border-hairline bg-paper p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-display text-lg text-ink">Category Mapping</h2>
              <span className="font-mono text-[11px] text-ink-muted">
                {draft.categories_detail.length} / {overview.ruleset.maxCategories} guidance slots
              </span>
            </div>
            <div className="grid gap-2 md:grid-cols-4">
              <input
                type="text"
                placeholder="Category path (e.g. Children's Books > Animals > Bees)"
                value={newCatPath}
                onChange={(e) => setNewCatPath(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink md:col-span-2"
              />
              <input
                type="text"
                placeholder="BISAC / code (optional)"
                value={newCatCode}
                onChange={(e) => setNewCatCode(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newCatPath.trim()) return;
                  const cat: CategoryDetail = {
                    code: newCatCode.trim(),
                    path: newCatPath.trim(),
                    marketplace: draft.primary_marketplace,
                    sourceType: 'user_research',
                    note: newCatNote.trim(),
                  };
                  setDraft({ ...draft, categories_detail: [...draft.categories_detail, cat] });
                  setNewCatPath('');
                  setNewCatCode('');
                  setNewCatNote('');
                }}
                className="inline-flex items-center justify-center gap-1 rounded bg-ink px-3 py-1.5 text-xs font-medium text-ivory"
              >
                <Plus className="h-3.5 w-3.5" /> Add Category
              </button>
            </div>
            <div className="mt-3 divide-y divide-border-hairline">
              {draft.categories_detail.map((cat, idx) => (
                <div key={`${cat.path}-${idx}`} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div>
                    <span className="font-medium text-ink">{cat.path}</span>
                    {cat.code ? <span className="ml-2 font-mono text-ink-muted">[{cat.code}]</span> : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, categories_detail: draft.categories_detail.filter((_, i) => i !== idx) })}
                    className="text-ink-muted hover:text-status-err"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 5: ISBN & EDITION                                             */}
      {/* ================================================================= */}
      {tab === 'isbn' && draft && (
        <div className="space-y-4 rounded border border-border-hairline bg-paper p-5">
          <div className="flex items-start gap-2 rounded border border-border-hairline bg-cream px-3 py-2 text-xs text-ink-secondary">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
            <span>
              MyBoo validates real <strong>ISBN-10</strong> and <strong>ISBN-13</strong> checksums and never generates fake ISBN numbers. Obtain your ISBN from your national agency or assign one inside Amazon KDP during manual upload.
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-xs">
              <span className="font-medium text-ink">ISBN Source</span>
              <select
                value={draft.isbn_source}
                onChange={(e) => setDraft({ ...draft, isbn_source: e.target.value as PublishingMetadataRecord['isbn_source'] })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              >
                <option value="pending">Pending decision</option>
                <option value="user_owned">User-owned (Bowker / agency)</option>
                <option value="platform_assigned">Platform-assigned (KDP free ISBN)</option>
                <option value="not_required">Not required (generic print)</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">ISBN-10 or ISBN-13</span>
              <input
                type="text"
                placeholder="e.g. 978-0-306-40615-7"
                value={draft.isbn}
                onChange={(e) => setDraft({ ...draft, isbn: e.target.value })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 font-mono text-sm text-ink"
              />
              {liveIsbn && !liveIsbn.empty && (
                <p className={`mt-1 text-xs ${liveIsbn.valid ? 'text-status-ok' : 'text-status-err'}`}>
                  {liveIsbn.valid ? `Valid ${liveIsbn.format} checksum (${liveIsbn.normalized})` : liveIsbn.error}
                </p>
              )}
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">Edition Number</span>
              <input
                type="number"
                min={1}
                max={999}
                value={draft.edition_number}
                onChange={(e) => setDraft({ ...draft, edition_number: Math.max(1, Number(e.target.value) || 1) })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-ink">ISBN Assigned Date</span>
              <input
                type="date"
                value={draft.isbn_assigned_date ?? ''}
                onChange={(e) => setDraft({ ...draft, isbn_assigned_date: e.target.value || null })}
                className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
              />
            </label>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 6: GUIDED 15-STEP KDP CHECKLIST                               */}
      {/* ================================================================= */}
      {tab === 'checklist' && draft && (
        <div className="space-y-3 rounded border border-border-hairline bg-paper p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg text-ink">Manual KDP Publishing Checklist</h2>
            <span className="font-mono text-xs text-ink-muted">
              {completedChecklist} of {draft.checklist.length} completed
            </span>
          </div>
          <p className="text-xs text-ink-muted">
            External steps are never auto-completed. Update each step honestly after performing it in Amazon KDP.
          </p>
          <div className="divide-y divide-border-hairline">
            {draft.checklist.map((item) => (
              <div key={item.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">
                      <span className="mr-2 font-mono text-xs text-ink-muted">{String(item.order).padStart(2, '0')}</span>
                      {item.label}
                      {item.externalStep && (
                        <span className="ml-2 rounded border border-amber-accent/40 bg-amber-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-accent">
                          External manual
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 pl-6 text-xs text-ink-secondary">{item.guidance}</p>
                  </div>
                  <select
                    value={item.state}
                    onChange={(e) => void handleChecklistItemChange(item.id, e.target.value as ChecklistItemState, item.note)}
                    className="rounded border border-border-strong bg-ivory px-2.5 py-1 text-xs text-ink"
                  >
                    <option value="not_started">Not started</option>
                    <option value="in_progress">In progress</option>
                    <option value="completed">Completed</option>
                    <option value="needs_attention">Needs attention</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-3 pl-6">
                  <input
                    type="text"
                    value={item.note}
                    placeholder="Add review notes..."
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft({
                        ...draft,
                        checklist: draft.checklist.map((c) => (c.id === item.id ? { ...c, note: val } : c)),
                      });
                    }}
                    onBlur={(e) => void handleChecklistItemChange(item.id, item.state, e.target.value)}
                    className="flex-1 rounded border border-border-hairline bg-ivory px-2.5 py-1 text-xs text-ink"
                  />
                  {item.completed_at && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-status-ok">
                      <Clock className="h-3 w-3" /> {item.completed_at.slice(0, 10)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 7: MULTI-MARKETPLACE MANAGEMENT                               */}
      {/* ================================================================= */}
      {tab === 'marketplaces' && overview && (
        <div className="space-y-5">
          <div className="rounded border border-border-hairline bg-paper p-5">
            <h2 className="font-display text-lg text-ink">Add or Update Marketplace Entry</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Track user-provided pricing notes, distribution plans, and live external links per marketplace.
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <select
                value={mpCode}
                onChange={(e) => {
                  const found = AMAZON_MARKETPLACES.find((m) => m.code === e.target.value);
                  setMpCode(e.target.value);
                  if (found) {
                    setMpLabel(found.label);
                    setMpCurrency(found.currency);
                    setMpPlatform(found.code === 'other_print' ? 'generic_print' : 'amazon_kdp');
                  }
                }}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              >
                {AMAZON_MARKETPLACES.map((m) => (
                  <option key={m.code} value={m.code}>{m.label}</option>
                ))}
              </select>
              <select
                value={mpStatus}
                onChange={(e) => setMpStatus(e.target.value as typeof mpStatus)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              >
                <option value="planned">Planned</option>
                <option value="preparing">Preparing</option>
                <option value="submitted_externally">Submitted externally</option>
                <option value="live">Live</option>
                <option value="paused">Paused</option>
                <option value="rejected">Rejected</option>
              </select>
              <input
                type="text"
                placeholder="List price note (e.g. $9.99)"
                value={mpPrice}
                onChange={(e) => setMpPrice(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <input
                type="text"
                placeholder="External ASIN / listing ID"
                value={mpAsin}
                onChange={(e) => setMpAsin(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <input
                type="url"
                placeholder="https://www.amazon.com/dp/..."
                value={mpUrl}
                onChange={(e) => setMpUrl(e.target.value)}
                className="rounded border border-border-strong bg-ivory px-3 py-1.5 text-xs text-ink"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAddMarketplace()}
                className="rounded bg-ink px-3 py-1.5 text-xs font-medium text-ivory"
              >
                Save Marketplace
              </button>
            </div>
          </div>

          <div className="rounded border border-border-hairline bg-paper p-5">
            <h3 className="font-display text-base text-ink">Tracked Marketplaces ({overview.marketplaces.length})</h3>
            {overview.marketplaces.length === 0 ? (
              <p className="mt-2 text-xs text-ink-muted">No marketplaces added yet.</p>
            ) : (
              <div className="mt-3 divide-y divide-border-hairline">
                {overview.marketplaces.map((mp) => (
                  <div key={mp.marketplace_code} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                    <div>
                      <p className="font-medium text-ink">
                        {mp.marketplace_label}{' '}
                        <span className="ml-1.5 font-mono text-[10px] uppercase text-ink-muted">[{mp.status}]</span>
                      </p>
                      <p className="text-ink-muted">
                        {[mp.currency, mp.list_price_note, mp.external_asin_or_id, mp.external_listing_url].filter(Boolean).join(' · ') || 'No notes yet'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteMarketplace(activeBook, mp.marketplace_code, isCloud, accessToken).then(() => loadData())}
                      className="text-ink-muted hover:text-status-err"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 8: PUBLICATION STATUS & IMMUTABLE HISTORY                     */}
      {/* ================================================================= */}
      {tab === 'status' && overview && draft && (
        <div className="space-y-5">
          <div className="rounded border border-border-hairline bg-paper p-5">
            <h2 className="font-display text-lg text-ink">Record Publication Status Change</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Status changes are recorded only on explicit user action. Marking &ldquo;Ready for Upload&rdquo; requires all blocking readiness checks to pass.
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className="block text-xs">
                <span className="font-medium text-ink">New Status</span>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as PublishingStatus)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                >
                  {PUBLISHING_STATUSES.map((st) => (
                    <option key={st} value={st}>{STATUS_LABEL[st]}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-ink">External Identifier / ASIN (optional)</span>
                <input
                  type="text"
                  value={statusExtId}
                  onChange={(e) => setStatusExtId(e.target.value)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                />
              </label>
              <label className="block text-xs md:col-span-2">
                <span className="font-medium text-ink">External Book URL (optional)</span>
                <input
                  type="url"
                  placeholder="https://www.amazon.com/dp/..."
                  value={statusUrl}
                  onChange={(e) => setStatusUrl(e.target.value)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                />
              </label>
              <label className="block text-xs md:col-span-2">
                <span className="font-medium text-ink">Audit Note</span>
                <input
                  type="text"
                  placeholder="Describe why status changed (e.g. Uploaded v3 interior & v2 cover manually to KDP)"
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  className="mt-1 w-full rounded border border-border-strong bg-ivory px-3 py-2 text-sm text-ink"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleTransitionStatus()}
              className="mt-3 rounded bg-ink px-4 py-2 text-xs font-medium text-ivory hover:bg-ink/90 disabled:opacity-50"
            >
              Record Status Transition
            </button>
          </div>

          <div className="rounded border border-border-hairline bg-paper p-5">
            <h3 className="font-display text-base text-ink">Immutable Status History</h3>
            {overview.statusHistory.length === 0 ? (
              <p className="mt-2 text-xs text-ink-muted">No status transitions recorded yet.</p>
            ) : (
              <div className="mt-3 divide-y divide-border-hairline">
                {overview.statusHistory.map((h) => (
                  <div key={h.id} className="py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink">
                        {STATUS_LABEL[h.from_status] ?? h.from_status} → {STATUS_LABEL[h.to_status] ?? h.to_status}
                      </span>
                      <span className="font-mono text-[10px] text-ink-muted">{h.created_at.slice(0, 19).replace('T', ' ')} UTC</span>
                    </div>
                    {h.note && <p className="mt-0.5 text-ink-secondary">{h.note}</p>}
                    <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                      {[h.marketplace_code, `Ed ${h.edition_number}`, h.isbn_snapshot ? `ISBN ${h.isbn_snapshot}` : '', h.external_identifier].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
