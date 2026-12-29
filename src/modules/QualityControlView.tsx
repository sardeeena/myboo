import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FileDown,
  History,
  Info,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  BUILT_IN_QC_PROFILES,
  type QcFinding,
  type QcFindingState,
  type QcHistoryEntry,
  type QcModule,
  type QcProfileConfig,
  type QcReportResult,
  type QcSeverity,
  type QcSuggestionRecord,
} from '../../shared/qcSchemas.ts';
import { KDP_RULESET_METADATA } from '../../shared/kdpSpecs.ts';
import { useStudio } from '../context/StudioContext.tsx';
import {
  loadQcOverview,
  requestQcSuggestion,
  reviewQcSuggestion,
  runBookQualityCheck,
  saveQcProfile,
  updateFindingState,
} from '../lib/qcRepository.ts';
import type { NavModuleId } from '../types/studio.ts';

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

function severityBadgeClass(severity: QcSeverity): string {
  if (severity === 'error') {
    return 'bg-status-err-bg text-status-err border-status-err/30';
  }
  if (severity === 'warning') {
    return 'bg-status-warn-bg text-status-warn border-amber-rule';
  }
  return 'bg-cream text-ink-secondary border-border-hairline';
}

function stateBadgeLabel(state: QcFindingState): string {
  if (state === 'reviewed') return 'Reviewed';
  if (state === 'dismissed') return 'Dismissed';
  if (state === 'resolved') return 'Resolved';
  return 'Open';
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function QualityControlView() {
  const { activeBook, backendMode, accessToken, setActiveNav, showNotice } = useStudio();
  const isCloud = backendMode === 'supabase_authenticated';

  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [activeTab, setActiveTab] = useState<'findings' | 'history'>('findings');

  const [profile, setProfile] = useState<QcProfileConfig>(BUILT_IN_QC_PROFILES.kdp_print_strict);
  const [draftProfile, setDraftProfile] = useState<QcProfileConfig>(
    BUILT_IN_QC_PROFILES.kdp_print_strict,
  );
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [latestReport, setLatestReport] = useState<QcReportResult | null>(null);
  const [history, setHistory] = useState<QcHistoryEntry[]>([]);
  const [suggestions, setSuggestions] = useState<QcSuggestionRecord[]>([]);
  const [aiConfigured, setAiConfigured] = useState(false);

  // Filters
  const [severityFilter, setSeverityFilter] = useState<'all' | QcSeverity>('all');
  const [moduleFilter, setModuleFilter] = useState<'all' | QcModule>('all');
  const [stateFilter, setStateFilter] = useState<'active' | 'all' | QcFindingState>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Dismiss reason modal
  const [dismissTarget, setDismissTarget] = useState<QcFinding | null>(null);
  const [dismissReason, setDismissReason] = useState('');

  // AI suggestion generation busy fingerprint
  const [suggestingFp, setSuggestingFp] = useState<string | null>(null);
  const [selectedHistoryEntry, setSelectedHistoryEntry] = useState<QcHistoryEntry | null>(null);

  const refreshOverview = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const ov = await loadQcOverview(activeBook, isCloud, accessToken);
      setProfile(ov.profile);
      setDraftProfile(ov.profile);
      setHistory(ov.history);
      setSuggestions(ov.suggestions);
      setAiConfigured(ov.aiAdvisor.configured);
      if (ov.latestReport) {
        const entry = ov.latestReport;
        const findings = Array.isArray(entry.findings) ? entry.findings : [];
        const categorySummaries = (Object.keys(MODULE_LABELS) as QcModule[]).map((mod) => {
          const activeMod = findings.filter(
            (f) => f.module === mod && f.workflowState !== 'dismissed' && f.workflowState !== 'resolved',
          );
          const errC = activeMod.filter((f) => f.severity === 'error').length;
          const warnC = activeMod.filter((f) => f.severity === 'warning').length;
          const infoC = activeMod.filter((f) => f.severity === 'info').length;
          return {
            module: mod,
            label: MODULE_LABELS[mod],
            errorCount: errC,
            warningCount: warnC,
            infoCount: infoC,
            passedChecks: 0,
            status: (errC > 0 ? 'error' : warnC > 0 ? 'warning' : 'pass') as 'error' | 'warning' | 'pass',
          };
        });
        setLatestReport({
          rulesetVersion: entry.ruleset_version || entry.spec_version || KDP_RULESET_METADATA.version,
          profileId: entry.profile_id || ov.profile.profile_id,
          profileConfig: entry.profile_config || ov.profile,
          readinessStatus: entry.readiness_status,
          blockingReasons: Array.isArray(entry.blocking_reasons) ? entry.blocking_reasons : [],
          errorCount: entry.error_count,
          warningCount: entry.warning_count,
          infoCount: entry.info_count,
          passedCount: entry.passed_count,
          dismissedCount: findings.filter((f) => f.workflowState === 'dismissed').length,
          resolvedCount: findings.filter((f) => f.workflowState === 'resolved').length,
          summary: entry.summary,
          findings,
          categorySummaries,
          sourceSnapshotMeta: entry.source_snapshot_meta ?? {
            researchCount: 0,
            hasPlan: false,
            planStatus: null,
            characterCount: 0,
            visualRefCount: 0,
            draftCount: 0,
            illustrationCount: 0,
            pageCount: 0,
            elementCount: 0,
            hasCover: false,
          },
          disclaimer:
            'Automated checks help identify issues early, but do NOT replace human editorial review or the official Amazon KDP Print Previewer.',
          checkedAt: entry.created_at,
        });
      } else {
        setLatestReport(null);
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load Quality Control.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, isCloud, accessToken, showNotice]);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const handleRunQc = async (profileIdOverride?: string) => {
    if (!activeBook) return;
    setRunning(true);
    try {
      const res = await runBookQualityCheck(activeBook, isCloud, accessToken, {
        profileId: profileIdOverride,
      });
      setLatestReport(res.report);
      setHistory((prev) => [res.historyEntry, ...prev]);
      showNotice(
        res.report.readinessStatus === 'blocked' ? 'warning' : 'success',
        `QC run #${res.historyEntry.run_number} complete: ${res.report.errorCount} error(s), ${res.report.warningCount} warning(s).`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Quality check failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleSwitchBuiltInProfile = async (profileId: string) => {
    if (!activeBook) return;
    const preset = BUILT_IN_QC_PROFILES[profileId as keyof typeof BUILT_IN_QC_PROFILES];
    if (!preset) return;
    try {
      const saved = await saveQcProfile(activeBook.id, preset, isCloud, accessToken);
      setProfile(saved);
      setDraftProfile(saved);
      showNotice('success', `Validation profile switched to "${saved.profile_name}".`);
      await handleRunQc(saved.profile_id);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not switch profile.');
    }
  };

  const handleSaveCustomProfile = async () => {
    if (!activeBook) return;
    setSavingProfile(true);
    try {
      const saved = await saveQcProfile(activeBook.id, draftProfile, isCloud, accessToken);
      setProfile(saved);
      setProfileModalOpen(false);
      showNotice('success', `Saved profile "${saved.profile_name}".`);
      await handleRunQc(saved.profile_id);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const applyFindingStateLocal = (
    fingerprint: string,
    status: QcFindingState,
    dismissNote?: string | null,
    resolutionNote?: string | null,
  ) => {
    setLatestReport((prev) => {
      if (!prev) return prev;
      const nextFindings = prev.findings.map((f) => {
        if (f.fingerprint !== fingerprint) return f;
        const done = status === 'dismissed' || status === 'resolved';
        return {
          ...f,
          workflowState: status,
          dismissReason: status === 'dismissed' ? dismissNote ?? f.dismissReason : null,
          resolutionNote: status === 'resolved' ? resolutionNote ?? f.resolutionNote : null,
          reviewedAt: status === 'open' ? null : new Date().toISOString(),
          isBlocking:
            !done &&
            (f.severity === 'error' ||
              (prev.profileConfig.block_on_warnings && f.severity === 'warning')),
        };
      });
      const active = nextFindings.filter(
        (f) => f.workflowState !== 'dismissed' && f.workflowState !== 'resolved',
      );
      const blocking = nextFindings.filter((f) => f.isBlocking);
      const errC = active.filter((f) => f.severity === 'error').length;
      const warnC = active.filter((f) => f.severity === 'warning').length;
      const infoC = active.filter((f) => f.severity === 'info').length;
      return {
        ...prev,
        findings: nextFindings,
        errorCount: errC,
        warningCount: warnC,
        infoCount: infoC,
        dismissedCount: nextFindings.filter((f) => f.workflowState === 'dismissed').length,
        resolvedCount: nextFindings.filter((f) => f.workflowState === 'resolved').length,
        blockingReasons: blocking.slice(0, 8).map((f) => f.title),
        readinessStatus:
          blocking.length > 0 ? 'blocked' : warnC > 0 ? 'ready_with_warnings' : 'ready',
      };
    });
  };

  const handleFindingTransition = async (
    finding: QcFinding,
    status: QcFindingState,
    reason = '',
  ) => {
    if (!activeBook) return;
    try {
      await updateFindingState(
        activeBook.id,
        finding.fingerprint,
        {
          status,
          reason,
          resolution_note: status === 'resolved' ? 'Resolved during QC review.' : '',
          finding_title: finding.title,
          module: finding.module,
          severity: finding.severity,
        },
        isCloud,
        accessToken,
      );
      applyFindingStateLocal(
        finding.fingerprint,
        status,
        reason,
        status === 'resolved' ? 'Resolved during QC review.' : null,
      );
      showNotice('success', `Marked finding as ${status}.`);
      setDismissTarget(null);
      setDismissReason('');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update finding.');
    }
  };

  const handleRequestSuggestion = async (finding: QcFinding) => {
    if (!activeBook) return;
    setSuggestingFp(finding.fingerprint);
    try {
      const sug = await requestQcSuggestion(
        activeBook.id,
        finding.fingerprint,
        {
          finding_title: finding.title,
          finding_message: finding.message,
          module: finding.module,
          severity: finding.severity,
          page_number: finding.link.pageNumber ?? null,
          page_id: finding.link.pageId ?? null,
          element_id: finding.link.elementId ?? null,
        },
        isCloud,
        accessToken,
      );
      setSuggestions((prev) => [sug, ...prev]);
      showNotice('success', 'AI improvement proposal ready for your review (not auto-applied).');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not generate suggestion.');
    } finally {
      setSuggestingFp(null);
    }
  };

  const handleReviewSuggestion = async (
    suggestion: QcSuggestionRecord,
    decision: 'approved' | 'rejected' | 'applied',
  ) => {
    if (!activeBook) return;
    try {
      const updated = await reviewQcSuggestion(
        activeBook.id,
        suggestion.id,
        decision,
        decision === 'approved'
          ? 'Approved by editor for manual follow-through.'
          : decision === 'applied'
            ? 'Editor confirmed fix was applied.'
            : 'Rejected by editor.',
        isCloud,
        accessToken,
      );
      setSuggestions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showNotice('success', `Suggestion marked ${decision}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not record decision.');
    }
  };

  const suggestionsByFingerprint = useMemo(() => {
    const map = new Map<string, QcSuggestionRecord[]>();
    for (const s of suggestions) {
      const arr = map.get(s.finding_fingerprint) ?? [];
      arr.push(s);
      map.set(s.finding_fingerprint, arr);
    }
    return map;
  }, [suggestions]);

  const filteredFindings = useMemo(() => {
    if (!latestReport) return [];
    const q = searchQuery.trim().toLowerCase();
    return latestReport.findings.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (moduleFilter !== 'all' && f.module !== moduleFilter) return false;
      if (stateFilter === 'active') {
        if (f.workflowState === 'dismissed' || f.workflowState === 'resolved') return false;
      } else if (stateFilter !== 'all' && f.workflowState !== stateFilter) {
        return false;
      }
      if (q) {
        const hay = `${f.title} ${f.message} ${f.module} ${f.remediation}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [latestReport, severityFilter, moduleFilter, stateFilter, searchQuery]);

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border-hairline rounded-lg p-10 text-center max-w-xl mx-auto mt-10">
        <BookOpen className="w-9 h-9 text-ink-muted mx-auto mb-3" />
        <h2 className="font-display text-2xl text-ink mb-2">
          Select a book to run Quality Control
        </h2>
        <p className="text-sm text-ink-secondary mb-5">
          Audit KDP print specifications, content safety, character continuity, illustration DPI,
          page margins, cover geometry, and international Unicode font coverage in one place.
        </p>
        <button
          type="button"
          onClick={() => setActiveNav('books')}
          className="px-4 py-2 rounded-md bg-ink text-paper text-sm font-medium cursor-pointer"
        >
          Go to My Books
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">
            Phase 7 · Pre-Flight &amp; Editorial Audit
          </p>
          <h1 className="font-display text-3xl text-ink mt-0.5">Quality Control</h1>
          <p className="text-sm text-ink-secondary mt-1">
            {activeBook.title} · {activeBook.trim_size} · {activeBook.book_format} · Ages{' '}
            {activeBook.target_age_group || '4–8'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Validation profile"
            value={profile.profile_id}
            onChange={(e) => void handleSwitchBuiltInProfile(e.target.value)}
            className="px-3 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink cursor-pointer"
          >
            {Object.values(BUILT_IN_QC_PROFILES).map((p) => (
              <option key={p.profile_id} value={p.profile_id}>
                {p.profile_name}
              </option>
            ))}
            {!(profile.profile_id in BUILT_IN_QC_PROFILES) && (
              <option value={profile.profile_id}>{profile.profile_name} (Custom)</option>
            )}
          </select>
          <button
            type="button"
            onClick={() => {
              setDraftProfile(profile);
              setProfileModalOpen(true);
            }}
            className="px-3 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink flex items-center gap-1.5 hover:bg-cream cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Configure
          </button>
          <button
            type="button"
            onClick={() => void handleRunQc()}
            disabled={running}
            className="px-4 py-1.5 rounded-md bg-ink text-paper text-xs font-medium flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
            {running ? 'Running Checks…' : latestReport ? 'Recheck Book' : 'Run Quality Check'}
          </button>
        </div>
      </div>

      {/* Production Readiness Banner */}
      {latestReport ? (
        <div
          className={`rounded-lg border px-5 py-4 flex flex-wrap items-start justify-between gap-4 ${
            latestReport.readinessStatus === 'blocked'
              ? 'bg-status-err-bg border-status-err/30 text-status-err'
              : latestReport.readinessStatus === 'ready_with_warnings'
                ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                : 'bg-status-ok-bg border-status-ok/30 text-status-ok'
          }`}
        >
          <div className="flex items-start gap-3 max-w-3xl">
            {latestReport.readinessStatus === 'blocked' ? (
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            ) : latestReport.readinessStatus === 'ready_with_warnings' ? (
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg leading-none">
                  {latestReport.readinessStatus === 'blocked'
                    ? 'Production Blocked'
                    : latestReport.readinessStatus === 'ready_with_warnings'
                      ? 'Ready with Warnings'
                      : 'Ready for PDF Production'}
                </h2>
                <span className="text-[11px] font-mono opacity-80">
                  Checked {formatDateTime(latestReport.checkedAt)} · {latestReport.profileConfig.profile_name}
                </span>
              </div>
              <p className="text-xs opacity-95">{latestReport.summary}</p>
              {latestReport.blockingReasons.length > 0 && (
                <ul className="text-xs list-disc pl-4 space-y-0.5 opacity-95">
                  {latestReport.blockingReasons.map((reason, i) => (
                    <li key={i}>{reason}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveNav('pdf')}
            className="px-3.5 py-2 rounded-md bg-paper border border-current/25 text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            Open PDF Production
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-border-hairline bg-cream px-5 py-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-ink-muted mt-0.5" />
            <div>
              <h2 className="font-display text-lg text-ink">No quality report recorded yet</h2>
              <p className="text-xs text-ink-secondary mt-0.5">
                Run a full audit across Research Lab, Book Planner, AI Writer, Illustration Lab,
                Page Designer, Cover Studio, and Unicode PDF fonts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleRunQc()}
            disabled={running || loading}
            className="px-4 py-2 rounded-md bg-ink text-paper text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {running ? 'Running…' : 'Run First Quality Check'}
          </button>
        </div>
      )}

      {/* Summary KPIs + Module Health Grid */}
      {latestReport && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-paper border border-border-hairline rounded-lg p-3.5">
              <p className="text-[11px] font-mono uppercase text-ink-muted">Errors</p>
              <p className="font-display text-2xl text-status-err mt-1">
                {latestReport.errorCount}
              </p>
            </div>
            <div className="bg-paper border border-border-hairline rounded-lg p-3.5">
              <p className="text-[11px] font-mono uppercase text-ink-muted">Warnings</p>
              <p className="font-display text-2xl text-status-warn mt-1">
                {latestReport.warningCount}
              </p>
            </div>
            <div className="bg-paper border border-border-hairline rounded-lg p-3.5">
              <p className="text-[11px] font-mono uppercase text-ink-muted">Info Notes</p>
              <p className="font-display text-2xl text-ink mt-1">{latestReport.infoCount}</p>
            </div>
            <div className="bg-paper border border-border-hairline rounded-lg p-3.5">
              <p className="text-[11px] font-mono uppercase text-ink-muted">Checks Passed</p>
              <p className="font-display text-2xl text-status-ok mt-1">
                {latestReport.passedCount}
              </p>
            </div>
            <div className="bg-paper border border-border-hairline rounded-lg p-3.5 col-span-2 sm:col-span-1">
              <p className="text-[11px] font-mono uppercase text-ink-muted">Reviewed / Closed</p>
              <p className="font-display text-2xl text-ink-secondary mt-1">
                {latestReport.dismissedCount + latestReport.resolvedCount}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {latestReport.categorySummaries.map((cat) => {
              const selected = moduleFilter === cat.module;
              return (
                <button
                  key={cat.module}
                  type="button"
                  onClick={() =>
                    setModuleFilter((prev) => (prev === cat.module ? 'all' : cat.module))
                  }
                  className={`text-left rounded-md border px-3 py-2.5 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-cream border-ink'
                      : 'bg-paper border-border-hairline hover:bg-cream/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink truncate">{cat.label}</span>
                    {cat.status === 'error' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-status-err shrink-0" />
                    ) : cat.status === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-status-warn shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-status-ok shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-ink-muted mt-1">
                    {cat.errorCount}E · {cat.warningCount}W · {cat.infoCount}I
                  </p>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Tabs: Findings vs Immutable Report History */}
      <div className="flex items-center justify-between border-b border-border-hairline">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('findings')}
            className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'findings'
                ? 'border-ink text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Findings {latestReport ? `(${latestReport.findings.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`pb-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'history'
                ? 'border-ink text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Immutable Report History ({history.length})
          </button>
        </div>

        <p className="hidden md:block text-[11px] font-mono text-ink-muted pb-2">
          Ruleset {KDP_RULESET_METADATA.version}
        </p>
      </div>

      {/* FINDINGS TAB */}
      {activeTab === 'findings' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search findings, modules, or fixes…"
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink"
              />
            </div>

            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'all' | QcSeverity)}
              className="px-2.5 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink"
            >
              <option value="all">All Severities</option>
              <option value="error">Errors Only</option>
              <option value="warning">Warnings Only</option>
              <option value="info">Info Only</option>
            </select>

            <select
              aria-label="Filter by module"
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value as 'all' | QcModule)}
              className="px-2.5 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink"
            >
              <option value="all">All Modules</option>
              {(Object.keys(MODULE_LABELS) as QcModule[]).map((m) => (
                <option key={m} value={m}>
                  {MODULE_LABELS[m]}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by workflow state"
              value={stateFilter}
              onChange={(e) =>
                setStateFilter(e.target.value as 'active' | 'all' | QcFindingState)
              }
              className="px-2.5 py-1.5 rounded-md border border-border-strong bg-paper text-xs text-ink"
            >
              <option value="all">All States</option>
              <option value="active">Active Only</option>
              <option value="open">Open</option>
              <option value="reviewed">Reviewed</option>
              <option value="dismissed">Dismissed</option>
              <option value="resolved">Resolved</option>
            </select>
          </div>

          {/* Finding Cards */}
          {!latestReport ? (
            <div className="bg-paper border border-border-hairline rounded-lg p-8 text-center text-sm text-ink-muted">
              Click <strong>Run Quality Check</strong> above to inspect your book across all studio modules.
            </div>
          ) : filteredFindings.length === 0 ? (
            <div className="bg-paper border border-border-hairline rounded-lg p-8 text-center text-sm text-ink-secondary">
              <CheckCircle2 className="w-6 h-6 text-status-ok mx-auto mb-2" />
              No findings match the active filters.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredFindings.map((finding) => {
                const fpSuggestions = suggestionsByFingerprint.get(finding.fingerprint) ?? [];
                const isClosed =
                  finding.workflowState === 'dismissed' || finding.workflowState === 'resolved';
                return (
                  <article
                    key={finding.fingerprint}
                    className={`bg-paper border rounded-lg p-4 space-y-3 ${
                      isClosed
                        ? 'border-border-hairline opacity-75'
                        : finding.severity === 'error'
                          ? 'border-status-err/35'
                          : finding.severity === 'warning'
                            ? 'border-amber-rule'
                            : 'border-border-hairline'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border ${severityBadgeClass(
                              finding.severity,
                            )}`}
                          >
                            {finding.severity}
                          </span>
                          <span className="text-[11px] font-mono text-ink-muted">
                            {MODULE_LABELS[finding.module]}
                          </span>
                          {finding.workflowState !== 'open' && (
                            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-border-strong bg-cream text-ink-secondary">
                              {stateBadgeLabel(finding.workflowState)}
                            </span>
                          )}
                          {finding.requiresHumanReview && (
                            <span className="text-[10px] font-mono text-ink-muted">
                              · Human review
                            </span>
                          )}
                        </div>
                        <h3 className="font-medium text-sm text-ink">{finding.title}</h3>
                        <p className="text-xs text-ink-secondary leading-relaxed">
                          {finding.message}
                        </p>
                        <p className="text-xs text-ink-muted">
                          <strong className="text-ink-secondary font-medium">Fix:</strong>{' '}
                          {finding.remediation}
                        </p>
                        {finding.dismissReason && (
                          <p className="text-[11px] font-mono text-ink-secondary bg-cream px-2.5 py-1 rounded border border-border-hairline">
                            Dismiss reason: {finding.dismissReason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveNav(finding.link.navTarget as NavModuleId)}
                          className="px-2.5 py-1 rounded border border-border-strong bg-ivory text-xs text-ink flex items-center gap-1 hover:bg-cream cursor-pointer"
                        >
                          {finding.link.label}
                          <ArrowUpRight className="w-3 h-3" />
                        </button>

                        {finding.workflowState === 'open' && (
                          <button
                            type="button"
                            onClick={() => void handleFindingTransition(finding, 'reviewed')}
                            className="px-2 py-1 rounded border border-border-hairline text-xs text-ink-secondary hover:text-ink hover:bg-cream flex items-center gap-1 cursor-pointer"
                            title="Mark reviewed"
                          >
                            <Eye className="w-3 h-3" />
                            Review
                          </button>
                        )}

                        {!isClosed ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleFindingTransition(finding, 'resolved')}
                              className="px-2 py-1 rounded border border-status-ok/30 bg-status-ok-bg text-xs text-status-ok cursor-pointer"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDismissTarget(finding);
                                setDismissReason('');
                              }}
                              className="px-2 py-1 rounded border border-border-hairline text-xs text-ink-muted hover:text-ink cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleFindingTransition(finding, 'open')}
                            className="px-2 py-1 rounded border border-border-strong text-xs text-ink flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reopen
                          </button>
                        )}

                        {isCloud && (
                          <button
                            type="button"
                            onClick={() => void handleRequestSuggestion(finding)}
                            disabled={suggestingFp === finding.fingerprint || !aiConfigured}
                            title={
                              aiConfigured
                                ? 'Generate an AI improvement proposal requiring your explicit approval'
                                : 'Configure GEMINI_API_KEY on the server to enable AI QC suggestions'
                            }
                            className="px-2 py-1 rounded border border-amber-rule bg-status-warn-bg text-xs text-status-warn flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" />
                            {suggestingFp === finding.fingerprint ? 'Drafting…' : 'AI Suggest'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Linked AI Suggestion Proposals (Always Require Explicit Human Approval) */}
                    {fpSuggestions.length > 0 && (
                      <div className="pt-2 border-t border-border-hairline space-y-2">
                        {fpSuggestions.map((sug) => (
                          <div
                            key={sug.id}
                            className="rounded-md bg-cream border border-border-hairline p-3 text-xs space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[10px] uppercase text-ink-muted">
                                AI Proposal ({sug.provider} / {sug.model}) · Status:{' '}
                                <strong className="text-ink">{sug.status}</strong>
                              </span>
                              <div className="flex items-center gap-1.5">
                                {sug.status === 'pending' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleReviewSuggestion(sug, 'approved')}
                                      className="px-2 py-0.5 rounded bg-status-ok-bg border border-status-ok/30 text-status-ok flex items-center gap-1 cursor-pointer"
                                    >
                                      <ThumbsUp className="w-3 h-3" />
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleReviewSuggestion(sug, 'rejected')}
                                      className="px-2 py-0.5 rounded bg-status-err-bg border border-status-err/30 text-status-err flex items-center gap-1 cursor-pointer"
                                    >
                                      <ThumbsDown className="w-3 h-3" />
                                      Reject
                                    </button>
                                  </>
                                )}
                                {sug.status === 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleReviewSuggestion(sug, 'applied')}
                                    className="px-2 py-0.5 rounded bg-ink text-paper cursor-pointer"
                                  >
                                    Mark Manually Applied
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="font-medium text-ink">{sug.proposal.summary}</p>
                            {sug.proposal.suggestedText && (
                              <blockquote className="border-l-2 border-amber-rule pl-2.5 text-ink-secondary italic">
                                {sug.proposal.suggestedText}
                              </blockquote>
                            )}
                            {sug.proposal.actionSteps?.length > 0 && (
                              <ul className="list-disc pl-4 space-y-0.5 text-ink-secondary">
                                {sug.proposal.actionSteps.map((step, i) => (
                                  <li key={i}>{step}</li>
                                ))}
                              </ul>
                            )}
                            {sug.proposal.caution && (
                              <p className="text-[11px] text-ink-muted flex items-start gap-1">
                                <Info className="w-3 h-3 shrink-0 mt-0.5" />
                                {sug.proposal.caution}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {latestReport && (
            <p className="text-[11px] text-ink-muted pt-2">{latestReport.disclaimer}</p>
          )}
        </div>
      )}

      {/* IMMUTABLE HISTORY TAB */}
      {activeTab === 'history' && (
        <div className="space-y-3">
          {history.length === 0 ? (
            <div className="bg-paper border border-border-hairline rounded-lg p-8 text-center text-sm text-ink-muted">
              No immutable QC snapshots recorded yet. Run a check to create Run #1.
            </div>
          ) : (
            history.map((entry) => (
              <div
                key={entry.id}
                className="bg-paper border border-border-hairline rounded-lg p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-cream border border-border-hairline text-ink">
                      Run #{entry.run_number}
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                        entry.readiness_status === 'blocked'
                          ? 'bg-status-err-bg text-status-err border-status-err/30'
                          : entry.readiness_status === 'ready_with_warnings'
                            ? 'bg-status-warn-bg text-status-warn border-amber-rule'
                            : 'bg-status-ok-bg text-status-ok border-status-ok/30'
                      }`}
                    >
                      {entry.readiness_status.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs text-ink-secondary flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatDateTime(entry.created_at)}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono text-ink-secondary">
                    <span className="text-status-err">{entry.error_count}E</span>
                    <span className="text-status-warn">{entry.warning_count}W</span>
                    <span>{entry.info_count}I</span>
                    <span className="text-status-ok">{entry.passed_count}P</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedHistoryEntry((prev) => (prev?.id === entry.id ? null : entry))
                      }
                      className="text-ink underline cursor-pointer"
                    >
                      {selectedHistoryEntry?.id === entry.id ? 'Hide Snapshot' : 'Inspect'}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-ink-secondary">
                  {entry.summary} · Profile:{' '}
                  <span className="font-mono">{entry.profile_config?.profile_name ?? entry.profile_id}</span>
                </p>

                {selectedHistoryEntry?.id === entry.id && (
                  <div className="pt-2 border-t border-border-hairline space-y-1.5 text-xs">
                    {(entry.findings ?? []).slice(0, 25).map((f) => (
                      <div key={f.fingerprint} className="flex items-center justify-between gap-2">
                        <span className="text-ink truncate">
                          [{f.severity.toUpperCase()}] {f.title}
                        </span>
                        <span className="font-mono text-[10px] text-ink-muted shrink-0">
                          {MODULE_LABELS[f.module]} · {f.workflowState}
                        </span>
                      </div>
                    ))}
                    {(entry.findings ?? []).length > 25 && (
                      <p className="text-[11px] text-ink-muted">
                        +{(entry.findings ?? []).length - 25} more finding(s) in immutable snapshot.
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Dismiss Reason Modal */}
      {dismissTarget && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4">
          <div className="bg-paper border border-border-strong rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg text-ink">Dismiss Finding</h3>
                <p className="text-xs text-ink-secondary mt-0.5">{dismissTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setDismissTarget(null)}
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-ink">
                Reason for dismissing (required for audit trail)
              </span>
              <textarea
                value={dismissReason}
                onChange={(e) => setDismissReason(e.target.value)}
                rows={3}
                placeholder="e.g., Intentional blank page facing chapter opener."
                className="w-full px-3 py-2 rounded-md border border-border-strong bg-ivory text-xs text-ink"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDismissTarget(null)}
                className="px-3 py-1.5 rounded border border-border-strong text-xs text-ink cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={dismissReason.trim().length < 5}
                onClick={() =>
                  void handleFindingTransition(dismissTarget, 'dismissed', dismissReason.trim())
                }
                className="px-3.5 py-1.5 rounded bg-ink text-paper text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                Dismiss Finding
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Configurable Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4">
          <div className="bg-paper border border-border-strong rounded-lg max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg text-ink">Configure Validation Profile</h3>
                <p className="text-xs text-ink-secondary">
                  Customize thresholds for this book’s pre-flight and editorial audit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 col-span-2">
                <span className="font-medium text-ink">Profile Name</span>
                <input
                  type="text"
                  value={draftProfile.profile_name}
                  onChange={(e) =>
                    setDraftProfile((p) => ({
                      ...p,
                      profile_id: 'custom',
                      profile_name: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded border border-border-strong bg-ivory text-ink"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-ink">Target Image DPI</span>
                <input
                  type="number"
                  min={72}
                  max={600}
                  value={draftProfile.min_image_dpi}
                  onChange={(e) =>
                    setDraftProfile((p) => ({
                      ...p,
                      min_image_dpi: Math.max(72, Math.min(600, Number(e.target.value) || 300)),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded border border-border-strong bg-ivory text-ink"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-ink">Critical Blocking DPI</span>
                <input
                  type="number"
                  min={50}
                  max={300}
                  value={draftProfile.critical_image_dpi}
                  onChange={(e) =>
                    setDraftProfile((p) => ({
                      ...p,
                      critical_image_dpi: Math.max(50, Math.min(300, Number(e.target.value) || 150)),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded border border-border-strong bg-ivory text-ink"
                />
              </label>

              <label className="space-y-1 col-span-2">
                <span className="font-medium text-ink">Minimum Body Font Size (pt)</span>
                <input
                  type="number"
                  min={6}
                  max={36}
                  value={draftProfile.min_body_font_pt}
                  onChange={(e) =>
                    setDraftProfile((p) => ({
                      ...p,
                      min_body_font_pt: Math.max(6, Math.min(36, Number(e.target.value) || 10)),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded border border-border-strong bg-ivory text-ink"
                />
              </label>
            </div>

            <div className="space-y-2 text-xs text-ink">
              {(
                [
                  ['require_approved_plan', 'Require approved Book Plan'],
                  ['require_cover_design', 'Require Cover Studio design for print editions'],
                  ['require_research_sources', 'Require verified Research Lab citation URLs'],
                  ['check_age_appropriateness', 'Check reading level & child safety'],
                  ['check_character_consistency', 'Check character visual references'],
                  ['check_layout_margins', 'Check margins, gutter, overflow & page sequence'],
                  ['check_international_fonts', 'Check Unicode PDF font coverage'],
                  ['block_on_warnings', 'Treat active warnings as export blockers'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draftProfile[key])}
                    onChange={(e) =>
                      setDraftProfile((p) => ({ ...p, [key]: e.target.checked }))
                    }
                    className="rounded border-border-strong"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border-hairline">
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="px-3 py-1.5 rounded border border-border-strong text-xs text-ink cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => void handleSaveCustomProfile()}
                className="px-4 py-1.5 rounded bg-ink text-paper text-xs font-medium disabled:opacity-60 cursor-pointer"
              >
                {savingProfile ? 'Saving…' : 'Save & Recheck'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
