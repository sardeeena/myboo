import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileText,
  Info,
  Lock,
  Palette,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { computeCoverWrapGeometry, validateCoverDesign } from '../../shared/coverSchemas.ts';
import {
  evaluateKdpSpecs,
  KDP_RULESET_METADATA,
  KDP_TRIM_CATALOG,
  type KdpBleedConfig,
  type KdpBookFormat,
  type KdpInkType,
  type KdpInteriorType,
  type KdpPaperType,
} from '../../shared/kdpSpecs.ts';
import {
  buildDefaultProductionConfigFromBook,
  productionConfigToKdpSpec,
  type ExportMode,
  type PdfPreflightReport,
  type ProductionConfig,
  type ProductionProfile,
  type ReadingDirection,
  type TargetPlatform,
} from '../../shared/pdfProductionSchemas.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import {
  approveBookProduction,
  deleteBookExport,
  generateAndDownloadLocalPdf,
  generateCloudPdfExport,
  getAuthorizedExportDownloadUrl,
  listBookExports,
  loadCoverOverview,
  loadProductionOverview,
  saveProductionConfig,
} from '../lib/coverPdfRepository.ts';
import { loadDesignerOverview } from '../lib/pageDesignerRepository.ts';
import type {
  CoverOverviewResponse,
  ExportRecord,
  ProductionOverviewResponse,
} from '../types/phase7.ts';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function PreflightBadge({ status }: { status?: string | null }) {
  if (status === 'passed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-status-ok-bg text-status-ok">
        <CheckCircle2 className="w-3 h-3" />
        Preflight passed
      </span>
    );
  }
  if (status === 'passed_with_warnings') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-status-warn-bg text-status-warn">
        <AlertTriangle className="w-3 h-3" />
        Preflight warnings
      </span>
    );
  }
  if (status === 'blocked') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-status-err-bg text-status-err">
        <XCircle className="w-3 h-3" />
        Preflight blocked
      </span>
    );
  }
  return null;
}

function PreflightPanel({
  report,
  title = 'Latest PDF Preflight Results',
}: {
  report: Partial<PdfPreflightReport>;
  title?: string;
}) {
  const errors = report.errors ?? [];
  const warnings = report.warnings ?? [];
  const infos = report.infos ?? [];
  const humanReview = report.humanReview ?? [];

  return (
    <div className="bg-paper border border-border-hairline rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-3">
        <div>
          <h3 className="font-display text-lg text-ink">{title}</h3>
          <p className="text-xs text-ink-muted mt-0.5">
            {report.exportType === 'cover_pdf' ? 'Cover wraparound PDF' : 'Interior PDF'} ·{' '}
            {report.pageCount ?? '—'} page{report.pageCount === 1 ? '' : 's'} ·{' '}
            {report.mediaBox ? `${report.mediaBox.widthIn}" × ${report.mediaBox.heightIn}"` : 'dimensions verified'} ·{' '}
            {report.hasEmbeddedFonts ? 'Fonts embedded' : 'Check fonts'}
          </p>
        </div>
        <PreflightBadge status={report.status} />
      </div>

      {errors.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-status-err uppercase tracking-wide">
            Blocking Errors ({errors.length})
          </p>
          <ul className="space-y-1">
            {errors.map((f, idx) => (
              <li
                key={f.id ?? idx}
                className="text-xs text-status-err bg-status-err-bg border border-status-err/20 rounded px-3 py-2 flex items-start gap-2"
              >
                <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{f.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-status-warn uppercase tracking-wide">
            Warnings ({warnings.length})
          </p>
          <ul className="space-y-1">
            {warnings.map((f, idx) => (
              <li
                key={f.id ?? idx}
                className="text-xs text-status-warn bg-status-warn-bg border border-amber-rule rounded px-3 py-2 flex items-start gap-2"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{f.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {humanReview.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-ink-secondary uppercase tracking-wide">
            Requires Human Review ({humanReview.length})
          </p>
          <ul className="space-y-1">
            {humanReview.map((f, idx) => (
              <li
                key={f.id ?? idx}
                className="text-xs text-ink-secondary bg-cream border border-border-hairline rounded px-3 py-2 flex items-start gap-2"
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-accent" />
                <span>{f.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {infos.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">
            Verified Checks ({infos.length})
          </p>
          <ul className="space-y-1">
            {infos.map((f, idx) => (
              <li
                key={f.id ?? idx}
                className="text-xs text-ink-secondary bg-ivory border border-border-hairline rounded px-3 py-1.5 flex items-start gap-2"
              >
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-status-ok" />
                <span>{f.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.disclaimer && (
        <p className="text-[11px] text-ink-muted pt-2 border-t border-border-hairline">
          {report.disclaimer}
        </p>
      )}
    </div>
  );
}

export function PdfProductionView() {
  const { activeBook, backendMode, accessToken, setActiveNav, showNotice } = useStudio();
  const isCloud = backendMode === 'supabase_authenticated';

  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<ProductionOverviewResponse | null>(null);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [coverOverview, setCoverOverview] = useState<CoverOverviewResponse | null>(null);
  const [designedPageCount, setDesignedPageCount] = useState(0);

  // Editable production configuration state
  const [config, setConfig] = useState<ProductionConfig | null>(null);
  const [configDirty, setConfigDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Export options
  const [exportType, setExportType] = useState<'interior_pdf' | 'cover_pdf'>('interior_pdf');
  const [exportMode, setExportMode] = useState<ExportMode>('proof');
  const [includeProofGuides, setIncludeProofGuides] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastPreflight, setLastPreflight] = useState<Partial<PdfPreflightReport> | null>(null);

  // Human approval form
  const [ackHumanReview, setAckHumanReview] = useState(false);
  const [ackKdpPreviewer, setAckKdpPreviewer] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');
  const [approving, setApproving] = useState(false);

  // History actions
  const [deleteTarget, setDeleteTarget] = useState<ExportRecord | null>(null);
  const [expandedExportId, setExpandedExportId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      if (isCloud && accessToken) {
        const [ov, cov] = await Promise.all([
          loadProductionOverview(activeBook.id, accessToken),
          loadCoverOverview(activeBook, true, accessToken).catch(() => null),
        ]);
        setOverview(ov);
        setConfig(ov.config);
        setConfigDirty(false);
        setExportsList(ov.exports);
        setDesignedPageCount(ov.interiorSummary.pageCount);
        setCoverOverview(cov);
        const latestWithPreflight = ov.exports.find(
          (e) => e.preflight_report && Object.keys(e.preflight_report).length > 0,
        );
        if (latestWithPreflight?.preflight_report) {
          setLastPreflight(latestWithPreflight.preflight_report);
        }
      } else {
        const [exp, cov, des] = await Promise.all([
          listBookExports(activeBook.id, false, null),
          loadCoverOverview(activeBook, false, null).catch(() => null),
          loadDesignerOverview(null, activeBook).catch(() => null),
        ]);
        setOverview(null);
        setConfig(buildDefaultProductionConfigFromBook(activeBook));
        setConfigDirty(false);
        setExportsList(exp);
        setCoverOverview(cov);
        setDesignedPageCount(des?.pages?.length ?? cov?.actualPageCount ?? 0);
        const latestWithPreflight = exp.find(
          (e) => e.preflight_report && Object.keys(e.preflight_report).length > 0,
        );
        if (latestWithPreflight?.preflight_report) {
          setLastPreflight(latestWithPreflight.preflight_report);
        }
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not load PDF Production workspace.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, isCloud, accessToken, showNotice]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const effectiveConfig = useMemo<ProductionConfig | null>(() => {
    if (config) return config;
    if (!activeBook) return null;
    return buildDefaultProductionConfigFromBook(activeBook);
  }, [config, activeBook]);

  const kdpSpec = useMemo(() => {
    if (!effectiveConfig || !activeBook) return null;
    return productionConfigToKdpSpec(effectiveConfig, activeBook.target_page_count);
  }, [effectiveConfig, activeBook]);

  const kdpReport = useMemo(() => (kdpSpec ? evaluateKdpSpecs(kdpSpec) : null), [kdpSpec]);

  const coverGeometry = useMemo(
    () =>
      kdpSpec && effectiveConfig
        ? computeCoverWrapGeometry(kdpSpec, effectiveConfig.page_count_override ?? null)
        : null,
    [kdpSpec, effectiveConfig],
  );

  const coverValidation = useMemo(() => {
    if (!kdpSpec || !effectiveConfig) return null;
    const elements = coverOverview?.cover?.elements ?? coverOverview?.defaultElements ?? [];
    return validateCoverDesign({
      spec: kdpSpec,
      elements,
      includeBarcodeZone: effectiveConfig.include_barcode_zone,
      pageCountOverride: effectiveConfig.page_count_override ?? null,
    });
  }, [kdpSpec, effectiveConfig, coverOverview]);

  const updateConfigField = <K extends keyof ProductionConfig>(key: K, value: ProductionConfig[K]) => {
    setConfig((prev) => {
      const base = prev ?? (activeBook ? buildDefaultProductionConfigFromBook(activeBook) : null);
      if (!base) return prev;
      const next: ProductionConfig = { ...base, [key]: value };
      if (key === 'interior_type') {
        next.ink_type = value === 'black_and_white' ? 'black' : 'color';
      }
      return next;
    });
    setConfigDirty(true);
  };

  const handleSaveConfig = async () => {
    if (!activeBook || !effectiveConfig || !isCloud || !accessToken) return;
    setSavingConfig(true);
    setExportError(null);
    try {
      await saveProductionConfig(activeBook.id, effectiveConfig, accessToken);
      setConfigDirty(false);
      showNotice(
        'success',
        'Production configuration saved. Any prior production approval is now marked stale if settings changed.',
      );
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save production configuration.';
      setExportError(msg);
      showNotice('error', msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApprove = async () => {
    if (!activeBook || !isCloud || !accessToken) return;
    if (!ackHumanReview || !ackKdpPreviewer) {
      showNotice('error', 'Confirm both checkboxes before recording human production approval.');
      return;
    }
    setApproving(true);
    setExportError(null);
    try {
      await approveBookProduction(
        activeBook.id,
        {
          acknowledged_human_review: true,
          acknowledged_kdp_previewer: true,
          approval_note: approvalNote.trim(),
          qc_report_id: overview?.latestQcReport?.id ?? null,
        },
        accessToken,
      );
      setAckHumanReview(false);
      setAckKdpPreviewer(false);
      setApprovalNote('');
      showNotice('success', 'Human production approval recorded. Final print exports are now unlocked.');
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not record production approval.';
      setExportError(msg);
      showNotice('error', msg);
    } finally {
      setApproving(false);
    }
  };

  const handleGenerate = async () => {
    if (!activeBook || !effectiveConfig) return;
    if (exportMode === 'final' && includeProofGuides) {
      setExportError('Turn off proof guide overlays before exporting a final print-ready PDF.');
      return;
    }
    setGenerating(true);
    setExportError(null);
    try {
      if (isCloud && accessToken) {
        const res = await generateCloudPdfExport(
          activeBook.id,
          exportMode === 'final'
            ? {
                export_type: exportType,
                mode: 'final',
                include_proof_guides: false,
              }
            : {
                export_type: exportType,
                mode: 'proof',
                include_proof_guides: includeProofGuides,
                page_count_override: effectiveConfig.page_count_override ?? null,
                reading_direction: effectiveConfig.reading_direction,
              },
          accessToken,
        );
        setExportsList((prev) => [res.exportRecord, ...prev]);
        if (res.preflight) setLastPreflight(res.preflight);
        showNotice(
          res.preflight?.status === 'blocked' ? 'error' : 'success',
          `Generated ${res.exportRecord.file_name} (preflight: ${res.preflight?.status ?? 'done'}).`,
        );
        await loadData();
      } else {
        const res = await generateAndDownloadLocalPdf(activeBook, {
          export_type: exportType,
          include_proof_guides: includeProofGuides,
          page_count_override: effectiveConfig.page_count_override ?? null,
          reading_direction: effectiveConfig.reading_direction,
        });
        setExportsList((prev) => [res.exportRecord, ...prev]);
        if (res.preflight) setLastPreflight(res.preflight);
        showNotice(
          'success',
          `Downloaded ${res.exportRecord.file_name} (${res.warnings.length} warning${res.warnings.length === 1 ? '' : 's'}).`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'PDF generation failed.';
      setExportError(message);
      showNotice('error', message);
      if (isCloud && accessToken) {
        await loadData();
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleAuthorizedDownload = async (exp: ExportRecord) => {
    if (!activeBook || !isCloud || !accessToken) return;
    setDownloadingId(exp.id);
    try {
      const res = await getAuthorizedExportDownloadUrl(activeBook.id, exp.id, accessToken);
      const a = document.createElement('a');
      a.href = res.signedUrl;
      a.download = res.fileName;
      a.rel = 'noopener noreferrer';
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
      showNotice('success', `Download link ready for ${res.fileName}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not authorize PDF download.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteExport = async () => {
    if (!activeBook || !deleteTarget) return;
    try {
      await deleteBookExport(activeBook.id, deleteTarget.id, isCloud, accessToken);
      setExportsList((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      setDeleteTarget(null);
      showNotice('success', 'Export deleted.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not delete export.');
    }
  };

  const copyChecksum = async (checksum: string) => {
    try {
      await navigator.clipboard.writeText(checksum);
      showNotice('info', 'SHA-256 checksum copied.');
    } catch {
      showNotice('error', 'Clipboard copy failed.');
    }
  };

  if (!activeBook || !effectiveConfig) {
    return (
      <div className="bg-paper border border-border-hairline rounded-lg p-10 text-center max-w-xl mx-auto mt-10">
        <BookOpen className="w-9 h-9 text-ink-muted mx-auto mb-3" />
        <h2 className="font-display text-2xl text-ink mb-2">Select a book to open PDF Production</h2>
        <p className="text-sm text-ink-muted mb-5">
          Configure KDP print settings, run binary PDF preflight checks, record human production approval, and export print-ready interior and cover PDFs.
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

  const gate = overview?.gate ?? null;
  const qcOk = Boolean(gate ? gate.isQcFresh && (overview?.latestQcReport?.error_count ?? 0) === 0 : false);
  const configOk = Boolean(kdpReport?.isEligible && effectiveConfig.book_format !== 'ebook');
  const hasInteriorExport = exportsList.some((e) => e.export_type === 'interior_pdf' && e.status === 'completed');
  const hasCoverExport = exportsList.some((e) => e.export_type === 'cover_pdf' && e.status === 'completed');
  const preflightOk = lastPreflight?.status === 'passed' || lastPreflight?.status === 'passed_with_warnings';
  const finalReady = Boolean(gate?.canExportFinal && !configDirty);

  const workflowSteps = [
    { label: 'Quality Control', done: qcOk, onClick: () => setActiveNav('qc') },
    { label: 'Production Config', done: configOk && !configDirty },
    { label: 'Interior PDF', done: hasInteriorExport },
    { label: 'Cover PDF', done: hasCoverExport },
    { label: 'Preflight', done: preflightOk },
    { label: 'Final Export', done: finalReady },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-amber-accent mb-1">
            Phase 8 · Print Production
          </p>
          <h1 className="font-display text-3xl text-ink">PDF Production</h1>
          <p className="text-sm text-ink-muted mt-1">
            {activeBook.title} · {effectiveConfig.trim_size} · {effectiveConfig.book_format} ·{' '}
            {effectiveConfig.bleed_config} · {effectiveConfig.reading_direction.toUpperCase()}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveNav('qc')}
            className="px-3 py-1.5 rounded border border-border-hairline bg-paper text-xs text-ink flex items-center gap-1.5 hover:border-border-strong cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-accent" />
            Quality Control
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('designer')}
            className="px-3 py-1.5 rounded border border-border-hairline bg-paper text-xs text-ink hover:border-border-strong cursor-pointer"
          >
            Page Designer
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('cover')}
            className="px-3 py-1.5 rounded border border-border-hairline bg-paper text-xs text-ink flex items-center gap-1.5 hover:border-border-strong cursor-pointer"
          >
            <Palette className="w-3.5 h-3.5" />
            Cover Studio
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="p-1.5 rounded border border-border-hairline bg-paper text-ink hover:border-border-strong cursor-pointer"
            title="Refresh production status"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Production Workflow Stepper */}
      <div className="bg-paper border border-border-hairline rounded-lg p-4">
        <div className="flex flex-wrap items-center gap-2">
          {workflowSteps.map((step, idx) => (
            <div key={step.label} className="flex items-center gap-2">
              <button
                type="button"
                onClick={step.onClick}
                disabled={!step.onClick}
                className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded border ${
                  step.done
                    ? 'bg-status-ok-bg border-status-ok/25 text-status-ok'
                    : 'bg-cream border-border-hairline text-ink-secondary'
                } ${step.onClick ? 'cursor-pointer hover:border-border-strong' : 'cursor-default'}`}
              >
                {step.done ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <span className="font-mono text-[10px] opacity-75">{idx + 1}</span>
                )}
                <span>{step.label}</span>
              </button>
              {idx < workflowSteps.length - 1 && (
                <ArrowRight className="w-3 h-3 text-ink-muted shrink-0" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Honest Platform & External Previewer Disclaimer */}
      <div className="bg-status-warn-bg border border-amber-rule rounded-lg px-4 py-3 text-xs text-status-warn flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-medium">
            {isCloud
              ? 'Cloud Production Mode: PDFs are validated via binary preflight and stored privately in book-exports with owner-verified signed downloads.'
              : 'Local Preview Mode: PDFs are streamed directly from the local Node.js PDF engine with binary preflight checks (local export is automatically disabled when Supabase is configured).'}
          </p>
          <p className="opacity-90">
            Ruleset <span className="font-mono">{KDP_RULESET_METADATA.version}</span>. Amazon KDP Print Previewer remains the mandatory final external validation step before publishing. Hardcover wraparound dimensions are calculated estimates.
          </p>
        </div>
      </div>

      {/* Export / Approval Error Banner */}
      {exportError && (
        <div
          role="alert"
          className="bg-status-err-bg border border-status-err/30 rounded-lg px-4 py-3 text-xs text-status-err flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">Production action blocked</p>
            <p>{exportError}</p>
          </div>
        </div>
      )}

      {/* Main Two-Column Grid: Config + Approval Gate */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Production Configuration Panel (2 cols) */}
        <section className="xl:col-span-2 bg-paper border border-border-hairline rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-3">
            <div>
              <h2 className="font-display text-xl text-ink">Production Configuration</h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Validated live against KDP ruleset <span className="font-mono">{KDP_RULESET_METADATA.version}</span>. Unsupported combinations are explicitly blocked.
              </p>
            </div>
            {isCloud && (
              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={savingConfig || !configDirty}
                className="px-3 py-1.5 rounded bg-ink text-paper text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingConfig ? 'Saving…' : configDirty ? 'Save Config' : 'Saved'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Book Format</span>
              <select
                value={effectiveConfig.book_format}
                onChange={(e) => updateConfigField('book_format', e.target.value as KdpBookFormat)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="paperback">Paperback</option>
                <option value="hardcover">Hardcover (estimate)</option>
                <option value="ebook">eBook (not print PDF)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Trim Size</span>
              <select
                value={effectiveConfig.trim_size}
                onChange={(e) => updateConfigField('trim_size', e.target.value)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                {KDP_TRIM_CATALOG.map((trim) => (
                  <option key={trim.value} value={trim.value}>
                    {trim.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Interior Ink Type</span>
              <select
                value={effectiveConfig.interior_type}
                onChange={(e) => updateConfigField('interior_type', e.target.value as KdpInteriorType)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="black_and_white">Black &amp; White</option>
                <option value="standard_color">Standard Color</option>
                <option value="premium_color">Premium Color</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Paper Type</span>
              <select
                value={effectiveConfig.paper_type}
                onChange={(e) => updateConfigField('paper_type', e.target.value as KdpPaperType)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="white">White</option>
                <option value="cream">Cream (B&amp;W only)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Bleed Setting</span>
              <select
                value={effectiveConfig.bleed_config}
                onChange={(e) => updateConfigField('bleed_config', e.target.value as KdpBleedConfig)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="no_bleed">No Bleed (exact trim)</option>
                <option value="bleed">Bleed (+0.125" W / +0.25" H)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Reading Direction</span>
              <select
                value={effectiveConfig.reading_direction}
                onChange={(e) => updateConfigField('reading_direction', e.target.value as ReadingDirection)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="ltr">LTR (Left-to-Right)</option>
                <option value="rtl">RTL (Arabic/Hebrew mirrored gutter)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Target Platform</span>
              <select
                value={effectiveConfig.target_platform}
                onChange={(e) => updateConfigField('target_platform', e.target.value as TargetPlatform)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="amazon_kdp">Amazon KDP (strict)</option>
                <option value="generic_print_pdf">Generic Print PDF</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Production Profile</span>
              <select
                value={effectiveConfig.production_profile}
                onChange={(e) => updateConfigField('production_profile', e.target.value as ProductionProfile)}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink"
              >
                <option value="kdp_print_ready">KDP Print-Ready</option>
                <option value="review_proof">Review Proof</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-ink-secondary">Cover Page Count Override</span>
              <input
                type="number"
                min={24}
                max={828}
                placeholder={`Default: ${activeBook.target_page_count}`}
                value={effectiveConfig.page_count_override ?? ''}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    updateConfigField('page_count_override', null);
                    return;
                  }
                  const n = Number(raw);
                  if (Number.isFinite(n)) updateConfigField('page_count_override', Math.floor(n));
                }}
                className="w-full px-2.5 py-2 rounded border border-border-strong bg-ivory text-ink font-mono"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-ink-secondary">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveConfig.include_barcode_zone}
                onChange={(e) => updateConfigField('include_barcode_zone', e.target.checked)}
              />
              Reserve 2.0" × 1.2" back-cover barcode zone
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveConfig.cover_finish === 'glossy'}
                onChange={(e) => updateConfigField('cover_finish', e.target.checked ? 'glossy' : 'matte')}
              />
              Glossy cover finish (default: matte)
            </label>
            <input type="hidden" value={effectiveConfig.ink_type as KdpInkType} readOnly />
          </div>

          {/* KDP Spec Validation Output */}
          {kdpReport && (
            <div className="border-t border-border-hairline pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-ink">
                  Spec Status:{' '}
                  <span className={kdpReport.isEligible ? 'text-status-ok' : 'text-status-err'}>
                    {kdpReport.isEligible ? 'Eligible for KDP print geometry' : `${kdpReport.errorCount} blocking spec issue(s)`}
                  </span>
                </span>
                <span className="font-mono text-[11px] text-ink-muted">
                  Interior: {kdpReport.interiorPdfWidthIn}" × {kdpReport.interiorPdfHeightIn}" · Spine: {kdpReport.spineWidthIn}" ({kdpReport.spineWidthMm} mm)
                </span>
              </div>

              {kdpReport.errors.map((err) => (
                <div
                  key={err.id}
                  className="text-xs text-status-err bg-status-err-bg rounded px-3 py-1.5 flex items-start gap-2"
                >
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{err.message}</span>
                </div>
              ))}

              {kdpReport.warnings.map((w) => (
                <div
                  key={w.id}
                  className="text-xs text-status-warn bg-status-warn-bg rounded px-3 py-1.5 flex items-start gap-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w.message}</span>
                </div>
              ))}

              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-ink-muted">
                <span>Official references:</span>
                {KDP_RULESET_METADATA.sourceUrls.map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline hover:text-ink"
                  >
                    {url.replace('https://', '').split('/').slice(0, 2).join('/')}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* QC & Human Production Approval Gate */}
        <section className="bg-paper border border-border-hairline rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 border-b border-border-hairline pb-3">
            <div>
              <h2 className="font-display text-xl text-ink">Approval Gate</h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Required before final print exports
              </p>
            </div>
            {gate?.canExportFinal ? (
              <ShieldCheck className="w-5 h-5 text-status-ok shrink-0" />
            ) : (
              <Lock className="w-5 h-5 text-amber-accent shrink-0" />
            )}
          </div>

          {!isCloud ? (
            <div className="text-xs text-ink-secondary bg-cream border border-border-hairline rounded p-3 space-y-2">
              <p className="font-medium text-ink">Local preview mode active</p>
              <p>
                Connect Supabase to persist production configurations, immutable human approvals, and server-enforced final export gating. You can still generate proof PDFs with real binary preflight below.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-ink-muted">Latest QC Report</span>
                  {overview?.latestQcReport ? (
                    <span className="font-mono text-ink">
                      #{overview.latestQcReport.run_number ?? '?'} ·{' '}
                      {(overview.latestQcReport.error_count ?? 0) > 0
                        ? `${overview.latestQcReport.error_count} error(s)`
                        : gate?.isQcFresh
                          ? 'Fresh & clear'
                          : 'Stale'}
                    </span>
                  ) : (
                    <span className="text-status-warn">None yet</span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-muted">Source Fingerprint</span>
                  <span className="font-mono text-[11px] text-ink-secondary">
                    {overview?.sourceFingerprint.slice(0, 12)}…
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-muted">Approval Status</span>
                  <span
                    className={`font-medium ${
                      gate?.isApprovalValid
                        ? 'text-status-ok'
                        : gate?.isApprovalStale
                          ? 'text-status-err'
                          : 'text-status-warn'
                    }`}
                  >
                    {gate?.isApprovalValid
                      ? 'Approved'
                      : gate?.isApprovalStale
                        ? 'Stale — re-approve'
                        : 'Pending human sign-off'}
                  </span>
                </div>
              </div>

              {gate && gate.blockingReasons.length > 0 && (
                <ul className="space-y-1.5">
                  {gate.blockingReasons.map((reason, idx) => (
                    <li
                      key={idx}
                      className="text-xs text-status-err bg-status-err-bg rounded px-2.5 py-2 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{reason}</span>
                    </li>
                  ))}
                </ul>
              )}

              {gate?.isApprovalValid && overview?.latestApproval && (
                <div className="text-xs bg-status-ok-bg border border-status-ok/25 text-status-ok rounded p-3 space-y-1">
                  <p className="font-semibold flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4" />
                    Approved for Final Export
                  </p>
                  <p className="opacity-90">
                    By {overview.latestApproval.approved_by_label || 'owner'} ·{' '}
                    {formatDateTime(overview.latestApproval.created_at)}
                  </p>
                  {overview.latestApproval.approval_note && (
                    <p className="italic">“{overview.latestApproval.approval_note}”</p>
                  )}
                </div>
              )}

              {gate?.canApprove && !gate.isApprovalValid && (
                <div className="space-y-3 border-t border-border-hairline pt-3 text-xs">
                  <label className="flex items-start gap-2 cursor-pointer text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={ackHumanReview}
                      onChange={(e) => setAckHumanReview(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I have personally reviewed this book, its Quality Control report, and its print specifications.</span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={ackKdpPreviewer}
                      onChange={(e) => setAckKdpPreviewer(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I understand final PDFs must also pass Amazon KDP Print Previewer before publishing.</span>
                  </label>
                  <textarea
                    rows={2}
                    value={approvalNote}
                    onChange={(e) => setApprovalNote(e.target.value)}
                    placeholder="Optional approval note (saved immutably)"
                    className="w-full px-2.5 py-1.5 rounded border border-border-strong bg-ivory text-ink text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={approving || !ackHumanReview || !ackKdpPreviewer || configDirty}
                    className="w-full px-3 py-2 rounded bg-status-ok text-paper font-medium disabled:opacity-40 cursor-pointer"
                  >
                    {approving ? 'Recording approval…' : 'Approve for Final Export'}
                  </button>
                  {configDirty && (
                    <p className="text-[11px] text-status-warn">
                      Save your configuration changes first before approving.
                    </p>
                  )}
                </div>
              )}

              {!gate?.canApprove && (
                <button
                  type="button"
                  onClick={() => setActiveNav('qc')}
                  className="w-full px-3 py-2 rounded border border-border-strong bg-cream text-xs font-medium text-ink cursor-pointer"
                >
                  Open Quality Control
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* Interior & Cover Readiness Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-paper border border-border-hairline rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg text-ink flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-accent" />
              Interior PDF Status
            </h3>
            <span className="font-mono text-xs text-ink-muted">
              {designedPageCount} designed / {activeBook.target_page_count} target pp
            </span>
          </div>
          <p className="text-xs text-ink-secondary">
            {kdpReport
              ? `${kdpReport.interiorPdfWidthIn}" × ${kdpReport.interiorPdfHeightIn}" · Inside gutter ${kdpReport.insideMarginIn}" (${effectiveConfig.reading_direction === 'rtl' ? 'mirrored RTL' : 'LTR'}) · Outside margin ${kdpReport.outsideMarginIn}"`
              : 'Configure print specs above.'}
          </p>
          <p className="text-[11px] text-ink-muted">
            Deterministic PDF output with embedded Unicode fonts (English, Arabic shaping/BiDi, Hebrew, Devanagari, Cyrillic, Greek). Missing glyphs explicitly block export.
          </p>
        </div>

        <div className="bg-paper border border-border-hairline rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg text-ink flex items-center gap-2">
              <Palette className="w-4 h-4 text-amber-accent" />
              Cover PDF Status
            </h3>
            <span className="font-mono text-xs text-ink-muted">
              {coverOverview?.cover ? `rev ${coverOverview.cover.revision_number}` : 'default layout'}
            </span>
          </div>
          <p className="text-xs text-ink-secondary">
            {coverGeometry
              ? `Full wrap ${coverGeometry.fullWidthIn}" × ${coverGeometry.fullHeightIn}" · Spine ${coverGeometry.spineWidthIn}" (${coverGeometry.spineWidthMm} mm)${coverGeometry.isHardcoverEstimate ? ' · ESTIMATE' : ''}`
              : 'Configure print specs above.'}
          </p>
          {coverValidation && (
            <p className="text-[11px] text-ink-muted">
              Cover checks: {coverValidation.errorCount} error(s), {coverValidation.warningCount} warning(s).{' '}
              {coverGeometry?.isHardcoverEstimate
                ? 'Cross-check hardcover wraparound against Amazon KDP Cover Template.'
                : 'Barcode safety box reserved at lower-right back cover when enabled.'}
            </p>
          )}
        </div>
      </div>

      {/* Generate Export Control Bar */}
      <section className="bg-paper border border-border-hairline rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-ink">Generate Print PDF</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Every export runs binary PDF preflight inspection and preserves full version history.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setExportMode('proof')}
              className={`px-3 py-1.5 rounded border cursor-pointer ${
                exportMode === 'proof'
                  ? 'bg-amber-soft border-amber-rule text-ink font-medium'
                  : 'bg-ivory border-border-hairline text-ink-secondary'
              }`}
            >
              Proof Export
            </button>
            <button
              type="button"
              onClick={() => {
                setExportMode('final');
                setIncludeProofGuides(false);
              }}
              className={`px-3 py-1.5 rounded border flex items-center gap-1 cursor-pointer ${
                exportMode === 'final'
                  ? 'bg-status-ok-bg border-status-ok/40 text-status-ok font-medium'
                  : 'bg-ivory border-border-hairline text-ink-secondary'
              }`}
            >
              {!finalReady && <Lock className="w-3 h-3" />}
              Final Print Export
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <label className="space-y-1 text-xs min-w-[210px]">
            <span className="font-medium text-ink-secondary">Export Artifact</span>
            <select
              value={exportType}
              onChange={(e) => setExportType(e.target.value as 'interior_pdf' | 'cover_pdf')}
              className="w-full px-3 py-2 rounded border border-border-strong bg-ivory text-ink"
            >
              <option value="interior_pdf">Interior PDF (all designed pages)</option>
              <option value="cover_pdf">Wraparound Cover PDF</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-ink-secondary pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={exportMode === 'final' ? false : includeProofGuides}
              disabled={exportMode === 'final'}
              onChange={(e) => setIncludeProofGuides(e.target.checked)}
            />
            Include trim / margin / fold proof guides (proof only)
          </label>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || (exportMode === 'final' && (!isCloud || !finalReady))}
            className="ml-auto px-5 py-2.5 rounded-md bg-ink text-paper text-sm font-medium flex items-center gap-2 disabled:opacity-40 cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            {generating
              ? 'Generating & inspecting…'
              : exportMode === 'final'
                ? 'Generate Final Print PDF'
                : 'Generate Proof PDF'}
          </button>
        </div>

        {exportMode === 'final' && !isCloud && (
          <p className="text-xs text-status-warn">
            Final Print Export requires an authenticated Supabase session so the approval gate and immutable audit log are enforced server-side.
          </p>
        )}
        {exportMode === 'final' && isCloud && !finalReady && (
          <p className="text-xs text-status-err">
            Final Print Export is locked on the server until KDP configuration is valid & saved, Quality Control is fresh with zero blocking errors, and explicit human approval is recorded.
          </p>
        )}
      </section>

      {/* Latest Binary Preflight Results */}
      {lastPreflight && <PreflightPanel report={lastPreflight} />}

      {/* Immutable Export History */}
      <section className="bg-paper border border-border-hairline rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-hairline flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl text-ink">Export History</h2>
            <p className="text-xs text-ink-muted">
              Historical versions are preserved permanently. Outdated exports reflect content changes made after generation.
            </p>
          </div>
          <span className="font-mono text-xs text-ink-muted">
            {exportsList.length} version{exportsList.length === 1 ? '' : 's'}
          </span>
        </div>

        {exportsList.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            No PDF exports generated yet for this book.
          </div>
        ) : (
          <div className="divide-y divide-border-hairline">
            {exportsList.map((exp) => {
              const isExpanded = expandedExportId === exp.id;
              const isFailed = exp.status === 'failed';
              return (
                <div key={exp.id} className="px-5 py-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-ink">
                          {exp.file_name || `${exp.export_type}-v${exp.version_number}.pdf`}
                        </span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-cream text-ink-secondary">
                          v{exp.version_number}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                            exp.is_final
                              ? 'bg-status-ok-bg text-status-ok'
                              : 'bg-amber-soft text-amber-accent'
                          }`}
                        >
                          {exp.is_final ? 'Final' : 'Proof'}
                        </span>
                        {exp.is_outdated && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-status-warn-bg text-status-warn">
                            <Clock className="w-3 h-3" />
                            Outdated
                          </span>
                        )}
                        {isFailed && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-status-err-bg text-status-err">
                            <XCircle className="w-3 h-3" />
                            Failed{exp.failed_stage ? ` (${exp.failed_stage})` : ''}
                          </span>
                        )}
                        {!isFailed && <PreflightBadge status={exp.preflight_report?.status} />}
                      </div>

                      <p className="text-[11px] text-ink-muted font-mono">
                        {formatDateTime(exp.created_at)} · {exp.page_count ?? '—'} pp ·{' '}
                        {formatBytes(exp.file_size_bytes)} · {exp.trim_size ?? '—'} ·{' '}
                        {exp.ruleset_version ?? KDP_RULESET_METADATA.version}
                      </p>
                      {isFailed && exp.error_message && (
                        <p className="text-xs text-status-err">{exp.error_message}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpandedExportId(isExpanded ? null : exp.id)}
                        className="px-2.5 py-1 rounded border border-border-hairline bg-ivory text-xs text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        {isExpanded ? 'Hide details' : 'Details'}
                      </button>

                      {exp.status === 'completed' && isCloud && accessToken && (
                        <button
                          type="button"
                          onClick={() => void handleAuthorizedDownload(exp)}
                          disabled={downloadingId === exp.id}
                          className="px-2.5 py-1 rounded bg-ink text-paper text-xs flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {downloadingId === exp.id ? 'Authorizing…' : 'Download'}
                        </button>
                      )}

                      {exp.checksum_sha256 && (
                        <button
                          type="button"
                          onClick={() => void copyChecksum(exp.checksum_sha256!)}
                          className="p-1.5 rounded border border-border-hairline bg-ivory text-ink-secondary hover:text-ink cursor-pointer"
                          title="Copy SHA-256 checksum"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(exp)}
                        className="p-1.5 rounded border border-border-hairline bg-ivory text-status-err hover:bg-status-err-bg cursor-pointer"
                        title="Delete export"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="bg-ivory border border-border-hairline rounded-md p-3 space-y-2 text-xs">
                      {exp.checksum_sha256 && (
                        <p className="font-mono text-[11px] text-ink-secondary break-all">
                          SHA-256: {exp.checksum_sha256}
                        </p>
                      )}
                      {exp.source_fingerprint && (
                        <p className="font-mono text-[11px] text-ink-secondary break-all">
                          Source fingerprint: {exp.source_fingerprint}
                        </p>
                      )}
                      {exp.preflight_report && Object.keys(exp.preflight_report).length > 0 && (
                        <PreflightPanel report={exp.preflight_report} title="Export Preflight Snapshot" />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete PDF export record?"
        description={
          deleteTarget
            ? `Remove ${deleteTarget.file_name || `v${deleteTarget.version_number}`} from export history${isCloud ? ' and private storage' : ''}? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete export"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteExport()}
      />
    </div>
  );
}
