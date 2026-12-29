import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  FileDown,
  FileText,
  Palette,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { computeCoverWrapGeometry, validateCoverDesign } from '../../shared/coverSchemas.ts';
import { evaluateKdpSpecs, KDP_RULESET_METADATA, type KdpSpecInput } from '../../shared/kdpSpecs.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import {
  deleteBookExport,
  generateAndDownloadLocalPdf,
  generateCloudPdfExport,
  listBookExports,
  loadCoverOverview,
} from '../lib/coverPdfRepository.ts';
import { loadDesignerOverview } from '../lib/pageDesignerRepository.ts';
import type { CoverOverviewResponse, ExportRecord } from '../types/phase7.ts';

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PdfProductionView() {
  const { activeBook, backendMode, accessToken, setActiveNav, showNotice } = useStudio();
  const isCloud = backendMode === 'supabase_authenticated';

  const [loading, setLoading] = useState(false);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [coverOverview, setCoverOverview] = useState<CoverOverviewResponse | null>(null);
  const [designedPageCount, setDesignedPageCount] = useState(0);
  const [exportType, setExportType] = useState<'interior_pdf' | 'cover_pdf'>('interior_pdf');
  const [includeProofGuides, setIncludeProofGuides] = useState(false);
  const [pageCountOverride, setPageCountOverride] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExportRecord | null>(null);
  const [expandedExportId, setExpandedExportId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const kdpSpec: KdpSpecInput | null = useMemo(() => {
    if (!activeBook) return null;
    return {
      book_format: activeBook.book_format,
      interior_type: activeBook.interior_type,
      paper_type: activeBook.paper_type,
      ink_type: activeBook.ink_type,
      trim_size: activeBook.trim_size,
      target_page_count: activeBook.target_page_count,
      bleed_config: activeBook.bleed_config,
    };
  }, [activeBook]);

  const kdpReport = useMemo(() => (kdpSpec ? evaluateKdpSpecs(kdpSpec) : null), [kdpSpec]);

  const overrideNum = useMemo(() => {
    const t = pageCountOverride.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 24 && n <= 828 ? Math.floor(n) : null;
  }, [pageCountOverride]);

  const coverGeometry = useMemo(
    () => (kdpSpec ? computeCoverWrapGeometry(kdpSpec, overrideNum ?? coverOverview?.cover?.page_count_override ?? null) : null),
    [kdpSpec, overrideNum, coverOverview],
  );

  const coverValidation = useMemo(() => {
    if (!kdpSpec) return null;
    const elements = coverOverview?.cover?.elements ?? coverOverview?.defaultElements ?? [];
    return validateCoverDesign({
      spec: kdpSpec,
      elements,
      includeBarcodeZone: coverOverview?.cover ? coverOverview.cover.include_barcode_zone : true,
      pageCountOverride: overrideNum ?? coverOverview?.cover?.page_count_override ?? null,
    });
  }, [kdpSpec, coverOverview, overrideNum]);

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const [exp, cov, des] = await Promise.all([
        listBookExports(activeBook.id, isCloud, accessToken),
        loadCoverOverview(activeBook, isCloud, accessToken).catch(() => null),
        loadDesignerOverview(isCloud ? accessToken : null, activeBook).catch(() => null),
      ]);
      setExportsList(exp);
      setCoverOverview(cov);
      setDesignedPageCount(des?.pages?.length ?? cov?.actualPageCount ?? 0);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not load export history.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, isCloud, accessToken, showNotice]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleGenerate = async () => {
    if (!activeBook) return;
    setGenerating(true);
    setExportError(null);
    try {
      if (isCloud && accessToken) {
        const res = await generateCloudPdfExport(
          activeBook.id,
          {
            export_type: exportType,
            include_proof_guides: includeProofGuides,
            page_count_override: exportType === 'cover_pdf' ? overrideNum : null,
          },
          accessToken,
        );
        setExportsList((prev) => [res.exportRecord, ...prev]);
        showNotice(
          'success',
          `Generated ${res.exportRecord.file_name} (${res.warnings.length} warning${res.warnings.length === 1 ? '' : 's'}).`,
        );
      } else {
        const res = await generateAndDownloadLocalPdf(activeBook, {
          export_type: exportType,
          include_proof_guides: includeProofGuides,
          page_count_override: exportType === 'cover_pdf' ? overrideNum : null,
        });
        setExportsList((prev) => [res.exportRecord, ...prev]);
        showNotice(
          'success',
          `Downloaded ${res.exportRecord.file_name} (${res.warnings.length} warning${res.warnings.length === 1 ? '' : 's'}).`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'PDF generation failed.';
      setExportError(message);
      showNotice('error', message);
    } finally {
      setGenerating(false);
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

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border rounded-lg p-10 text-center max-w-xl mx-auto mt-10">
        <BookOpen className="w-9 h-9 text-muted mx-auto mb-3" />
        <h2 className="font-serif text-2xl text-ink mb-2">Select a book to open PDF Production</h2>
        <p className="text-sm text-muted mb-5">
          Generate print-ready vector interior and wraparound cover PDFs with exact MediaBox, TrimBox, BleedBox, and alternating gutter margins.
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
          <h1 className="font-serif text-3xl text-ink">PDF Production</h1>
          <p className="text-sm text-muted mt-1">
            {activeBook.title} · {activeBook.trim_size} · {activeBook.book_format} · {activeBook.bleed_config}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveNav('designer')}
            className="px-3 py-1.5 rounded border border-border bg-paper text-xs text-ink cursor-pointer"
          >
            Page Designer
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('cover')}
            className="px-3 py-1.5 rounded border border-border bg-paper text-xs text-ink flex items-center gap-1.5 cursor-pointer"
          >
            <Palette className="w-3.5 h-3.5" />
            Cover Studio
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('qc')}
            className="px-3 py-1.5 rounded border border-border bg-paper text-xs text-ink flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Quality Control
          </button>
          <button
            type="button"
            onClick={loadData}
            className="p-1.5 rounded border border-border bg-paper text-ink cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Mode & Disclaimer Notice */}
      <div className="bg-status-warn-bg border border-amber-rule rounded-lg px-4 py-3 text-xs text-status-warn flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-medium">
            {isCloud
              ? 'Cloud Export Mode: Generated PDFs are stored privately in your book-exports bucket with signed download URLs.'
              : 'Local Dev Export Mode: PDFs are streamed directly as real binary vector PDFs from the local Node.js server (disabled when Supabase is configured).'}
          </p>
          <p className="opacity-90">
            Ruleset <span className="font-mono">{KDP_RULESET_METADATA.version}</span>. Internal KDP checks do not replace the official Amazon KDP Cover Calculator &amp; Print Previewer. Always inspect final PDFs before uploading.
          </p>
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="bg-status-err-bg border border-status-err/30 rounded-lg px-4 py-3 text-xs text-status-err flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-medium">PDF Export Blocked</p>
            <p>{exportError}</p>
          </div>
        </div>
      )}

      {/* Main Grid: Generator + Pre-flight */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-5">
        {/* Export Generator */}
        <section className="bg-paper border border-border rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-xl text-ink">Generate Vector PDF</h2>
            <span className="text-[11px] font-mono text-muted">pdf-lib · 72 pt/in</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setExportType('interior_pdf')}
              className={`p-3.5 rounded-lg border text-left cursor-pointer transition-colors ${
                exportType === 'interior_pdf'
                  ? 'border-ink bg-ivory'
                  : 'border-border bg-paper hover:border-border-strong'
              }`}
            >
              <div className="flex items-center gap-2 font-medium text-sm text-ink">
                <FileText className="w-4 h-4" />
                Interior Manuscript PDF
              </div>
              <p className="text-xs text-muted mt-1">
                {designedPageCount} designed page{designedPageCount === 1 ? '' : 's'} with MediaBox/TrimBox/BleedBox &amp; odd/even gutters.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setExportType('cover_pdf')}
              className={`p-3.5 rounded-lg border text-left cursor-pointer transition-colors ${
                exportType === 'cover_pdf'
                  ? 'border-ink bg-ivory'
                  : 'border-border bg-paper hover:border-border-strong'
              }`}
            >
              <div className="flex items-center gap-2 font-medium text-sm text-ink">
                <Palette className="w-4 h-4" />
                Wraparound Cover PDF
              </div>
              <p className="text-xs text-muted mt-1">
                {coverGeometry
                  ? `${coverGeometry.fullWidthIn.toFixed(3)}" × ${coverGeometry.fullHeightIn.toFixed(3)}" (spine ${coverGeometry.spineWidthIn.toFixed(3)}")`
                  : 'Front + spine + back wrap spread'}
              </p>
            </button>
          </div>

          <div className="space-y-3 pt-1">
            <label className="flex items-start gap-2.5 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={includeProofGuides}
                onChange={(e) => setIncludeProofGuides(e.target.checked)}
              />
              <span>
                <strong>Include proof guides</strong> — draws subtle trim, fold/hinge, gutter, and safe-margin lines for review. Turn OFF before final KDP upload.
              </span>
            </label>

            {exportType === 'cover_pdf' && (
              <label className="block space-y-1 text-xs">
                <span className="text-muted">Optional Cover Page-Count Override (defaults to saved cover or {activeBook.target_page_count} pp)</span>
                <input
                  type="number"
                  min={24}
                  max={828}
                  placeholder="Leave blank to use book target"
                  value={pageCountOverride}
                  onChange={(e) => setPageCountOverride(e.target.value)}
                  className="w-full sm:w-56 px-2.5 py-1.5 rounded border border-border bg-ivory text-ink font-mono"
                />
              </label>
            )}
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerate}
            className="w-full sm:w-auto px-5 py-2.5 rounded-md bg-ink text-paper text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <FileDown className="w-4 h-4" />
            {generating
              ? 'Generating Vector PDF…'
              : exportType === 'cover_pdf'
                ? 'Generate Cover PDF'
                : 'Generate Interior PDF'}
          </button>
        </section>

        {/* Pre-flight Summary */}
        <section className="bg-paper border border-border rounded-lg p-5 space-y-3">
          <h2 className="font-serif text-xl text-ink">Pre-Flight Readiness</h2>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded border border-border bg-ivory">
              <div className="text-muted">Designed / Target Pages</div>
              <div className="font-mono text-sm text-ink mt-0.5">
                {designedPageCount} / {activeBook.target_page_count}
              </div>
            </div>
            <div className="p-2.5 rounded border border-border bg-ivory">
              <div className="text-muted">Spine Text Eligible</div>
              <div className={`text-sm font-medium mt-0.5 ${coverGeometry?.spineTextAllowed ? 'text-status-ok' : 'text-status-warn'}`}>
                {coverGeometry?.spineTextAllowed
                  ? `Yes (${coverGeometry.spineWidthIn.toFixed(3)}")`
                  : `No (< ${coverGeometry?.spineTextMinPages ?? 79} pp)`}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs max-h-52 overflow-y-auto pr-1">
            {kdpReport?.errors.map((err) => (
              <div key={err.id} className="p-2 rounded bg-status-err-bg border border-status-err/30 text-status-err flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{err.message}</span>
              </div>
            ))}
            {kdpReport?.warnings.map((w) => (
              <div key={w.id} className="p-2 rounded bg-status-warn-bg border border-amber-rule text-status-warn flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w.message}</span>
              </div>
            ))}
            {designedPageCount % 2 === 1 && (
              <div className="p-2 rounded bg-status-warn-bg border border-amber-rule text-status-warn flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>Odd designed page count ({designedPageCount}). KDP requires even page counts for print interiors.</span>
              </div>
            )}
            {coverValidation?.issues
              .filter((i) => i.severity === 'error' || i.severity === 'warning')
              .map((issue) => (
                <div
                  key={issue.id}
                  className={`p-2 rounded border flex items-start gap-2 ${
                    issue.severity === 'error'
                      ? 'bg-status-err-bg border-status-err/30 text-status-err'
                      : 'bg-status-warn-bg border-amber-rule text-status-warn'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span><strong>Cover:</strong> {issue.message}</span>
                </div>
              ))}
            {(!kdpReport || (kdpReport.errors.length === 0 && kdpReport.warnings.length === 0)) &&
              designedPageCount % 2 === 0 &&
              (coverValidation?.errorCount ?? 0) === 0 && (
                <div className="p-2.5 rounded bg-status-ok-bg border border-status-ok/30 text-status-ok flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Core KDP specification checks passed.</span>
                </div>
              )}
          </div>
        </section>
      </div>

      {/* Export History */}
      <section className="bg-paper border border-border rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
          <h2 className="font-serif text-xl text-ink">Export History ({exportsList.length})</h2>
        </div>

        {exportsList.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            No PDF exports generated for this book yet. Choose Interior or Cover PDF above to build your first print-ready file.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {exportsList.map((row) => {
              const warnings = row.validation_report?.warnings ?? [];
              const expanded = expandedExportId === row.id;
              return (
                <div key={row.id} className="px-5 py-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm text-ink truncate">
                          {row.file_name || `${row.export_type}-v${row.version_number}.pdf`}
                        </span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-ivory border border-border text-muted">
                          {row.export_type === 'cover_pdf' ? 'Cover' : 'Interior'} v{row.version_number}
                        </span>
                        {row.validation_report?.include_proof_guides && (
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-status-warn-bg text-status-warn">
                            Proof Guides
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted mt-0.5 flex items-center gap-3 flex-wrap font-mono">
                        <span>{row.page_count ?? 0} pp</span>
                        {row.validation_report?.width_in && row.validation_report?.height_in && (
                          <span>
                            {Number(row.validation_report.width_in).toFixed(3)}&quot; ×{' '}
                            {Number(row.validation_report.height_in).toFixed(3)}&quot;
                          </span>
                        )}
                        <span>{formatBytes(row.file_size_bytes)}</span>
                        <span>{new Date(row.created_at).toLocaleString()}</span>
                        {row.checksum_sha256 && (
                          <button
                            type="button"
                            onClick={() => copyChecksum(row.checksum_sha256!)}
                            className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                            title="Copy full SHA-256 checksum"
                          >
                            sha256:{row.checksum_sha256.slice(0, 10)}…
                            <Copy className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {warnings.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedExportId(expanded ? null : row.id)}
                          className="text-xs px-2 py-1 rounded bg-status-warn-bg text-status-warn cursor-pointer"
                        >
                          {warnings.length} note{warnings.length === 1 ? '' : 's'}
                        </button>
                      )}
                      {row.signed_url ? (
                        <a
                          href={row.signed_url}
                          download={row.file_name}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded border border-border bg-ivory text-xs text-ink flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>
                      ) : (
                        <span className="text-[11px] text-muted px-2">Downloaded locally</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(row)}
                        className="p-1.5 rounded text-status-err hover:bg-status-err-bg cursor-pointer"
                        title="Delete export"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && warnings.length > 0 && (
                    <div className="bg-ivory border border-border rounded p-2.5 space-y-1 text-xs">
                      {warnings.map((w, idx) => (
                        <div
                          key={`${row.id}-w-${idx}`}
                          className={w.severity === 'error' ? 'text-status-err' : 'text-status-warn'}
                        >
                          {w.pageNumber ? `[p.${w.pageNumber}] ` : ''}
                          {w.message}
                        </div>
                      ))}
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
        title="Delete export record?"
        description="This removes the export record (and its private cloud PDF file when in Supabase mode). It cannot be undone."
        confirmLabel="Delete Export"
        cancelLabel="Cancel"
        destructive
        onConfirm={handleDeleteExport}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
