import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileDown,
  History,
  Image as ImageIcon,
  Layers,
  Lock,
  Maximize2,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeCoverWrapGeometry,
  createDefaultCoverElements,
  diffCoverSnapshots,
  validateCoverDesign,
  type CoverBackgroundSpec,
  type CoverElement,
  type CoverZone,
} from '../../shared/coverSchemas.ts';
import type { KdpSpecInput } from '../../shared/kdpSpecs.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import {
  createCoverVersionSnapshot,
  generateAndDownloadLocalPdf,
  generateCloudPdfExport,
  listCoverVersions,
  loadCoverOverview,
  restoreCoverVersionSnapshot,
  saveBookCover,
} from '../lib/coverPdfRepository.ts';
import {
  createHistoryStack,
  pushHistory,
  redoHistory,
  resetHistory,
  undoHistory,
  type HistoryStack,
} from '../lib/historyStack.ts';
import type { IllustrationRecord } from '../types/phase5.ts';
import {
  CoverRevisionConflictError,
  type BookCoverRecord,
  type CoverFinish,
  type CoverVersionRecord,
} from '../types/phase7.ts';

interface CoverEditorState {
  title: string;
  finish: CoverFinish;
  background_spec: CoverBackgroundSpec;
  elements: CoverElement[];
  page_count_override: number | null;
  include_barcode_zone: boolean;
}

const DEFAULT_BG: CoverBackgroundSpec = {
  front: '#FAF7F1',
  spine: '#1F1D1A',
  back: '#FAF7F1',
};

const EMPTY_EDITOR: CoverEditorState = {
  title: 'Primary Cover',
  finish: 'matte',
  background_spec: DEFAULT_BG,
  elements: [],
  page_count_override: null,
  include_barcode_zone: true,
};

function makeElId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function getZoneColorBadge(zone: CoverZone): string {
  if (zone === 'front') return 'bg-ink/10 text-ink';
  if (zone === 'spine') return 'bg-amber-rule/30 text-status-warn';
  if (zone === 'back') return 'bg-status-ok-bg text-status-ok';
  return 'bg-border/60 text-muted';
}

export function CoverStudioView() {
  const {
    activeBook,
    backendMode,
    accessToken,
    setActiveNav,
    showNotice,
    setHasUnsavedChanges,
  } = useStudio();

  const isCloud = backendMode === 'supabase_authenticated';
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [coverRecord, setCoverRecord] = useState<BookCoverRecord | null>(null);
  const [actualPageCount, setActualPageCount] = useState(0);
  const [illustrations, setIllustrations] = useState<IllustrationRecord[]>([]);
  const [history, setHistory] = useState<HistoryStack<CoverEditorState>>(() =>
    createHistoryStack(EMPTY_EDITOR, 50),
  );
  const [savedSnapshotJson, setSavedSnapshotJson] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'element' | 'cover' | 'validation'>('element');
  const [zoom, setZoom] = useState(0.55);
  const [showBleed, setShowBleed] = useState(true);
  const [showFolds, setShowFolds] = useState(true);
  const [showSafe, setShowSafe] = useState(true);
  const [showBarcode, setShowBarcode] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<CoverVersionRecord[]>([]);
  const [newVersionLabel, setNewVersionLabel] = useState('');
  const [newVersionSummary, setNewVersionSummary] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<CoverVersionRecord | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [conflictCover, setConflictCover] = useState<BookCoverRecord | null>(null);

  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    id: string;
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    latestState: CoverEditorState;
  } | null>(null);

  const editor = history.present;
  const isDirty = useMemo(
    () => savedSnapshotJson !== '' && JSON.stringify(editor) !== savedSnapshotJson,
    [editor, savedSnapshotJson],
  );

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
    return () => setHasUnsavedChanges(false);
  }, [isDirty, setHasUnsavedChanges]);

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

  const geometry = useMemo(() => {
    if (!kdpSpec) return null;
    return computeCoverWrapGeometry(kdpSpec, editor.page_count_override);
  }, [kdpSpec, editor.page_count_override]);

  const validationReport = useMemo(() => {
    if (!kdpSpec) return null;
    return validateCoverDesign({
      spec: kdpSpec,
      elements: editor.elements,
      includeBarcodeZone: editor.include_barcode_zone,
      pageCountOverride: editor.page_count_override,
    });
  }, [kdpSpec, editor.elements, editor.include_barcode_zone, editor.page_count_override]);

  const illustrationMap = useMemo(() => {
    const map = new Map<string, IllustrationRecord>();
    for (const ill of illustrations) map.set(ill.id, ill);
    return map;
  }, [illustrations]);

  const selectedElement = useMemo(
    () => editor.elements.find((e) => e.id === selectedId) ?? null,
    [editor.elements, selectedId],
  );

  const fitZoom = useCallback(() => {
    if (!geometry || !canvasViewportRef.current) return;
    const rect = canvasViewportRef.current.getBoundingClientRect();
    const availW = Math.max(320, rect.width - 64);
    const availH = Math.max(280, rect.height - 64);
    const nextZoom = Math.min(availW / geometry.fullWidthPt, availH / geometry.fullHeightPt, 1.5);
    setZoom(Math.max(0.2, Math.round(nextZoom * 100) / 100));
  }, [geometry]);

  const loadData = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const overview = await loadCoverOverview(activeBook, isCloud, accessToken);
      setCoverRecord(overview.cover);
      setActualPageCount(overview.actualPageCount);
      setIllustrations(overview.illustrations);
      const initial: CoverEditorState = overview.cover
        ? {
            title: overview.cover.title,
            finish: overview.cover.finish,
            background_spec: overview.cover.background_spec ?? DEFAULT_BG,
            elements: overview.cover.elements ?? [],
            page_count_override: overview.cover.page_count_override ?? null,
            include_barcode_zone: overview.cover.include_barcode_zone,
          }
        : {
            title: `${activeBook.title} Cover`,
            finish: 'matte',
            background_spec: DEFAULT_BG,
            elements: overview.defaultElements,
            page_count_override: null,
            include_barcode_zone: true,
          };
      setHistory((prev) => resetHistory(prev, initial));
      setSavedSnapshotJson(JSON.stringify(initial));
      setSelectedId(initial.elements[0]?.id ?? null);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not load Cover Studio.');
    } finally {
      setLoading(false);
    }
  }, [activeBook, isCloud, accessToken, showNotice]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (geometry) {
      const t = setTimeout(fitZoom, 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [geometry?.fullWidthPt, geometry?.fullHeightPt, fitZoom]);

  const commitEditor = useCallback((updater: (curr: CoverEditorState) => CoverEditorState) => {
    setHistory((prev) => pushHistory(prev, updater(prev.present)));
  }, []);

  const updateSelectedElement = useCallback(
    (patch: Partial<CoverElement>) => {
      if (!selectedId) return;
      commitEditor((curr) => ({
        ...curr,
        elements: curr.elements.map((el) => (el.id === selectedId ? { ...el, ...patch } : el)),
      }));
    },
    [selectedId, commitEditor],
  );

  const handleSave = async (forceOverwrite = false) => {
    if (!activeBook) return;
    setSaving(true);
    try {
      const result = await saveBookCover(
        activeBook,
        {
          expected_revision: forceOverwrite ? null : (coverRecord?.revision_number ?? null),
          title: editor.title,
          finish: editor.finish,
          background_spec: editor.background_spec,
          elements: editor.elements,
          page_count_override: editor.page_count_override,
          include_barcode_zone: editor.include_barcode_zone,
        },
        isCloud,
        accessToken,
      );
      setCoverRecord(result.cover);
      setSavedSnapshotJson(JSON.stringify(editor));
      setConflictCover(null);
      showNotice('success', `Cover saved (rev ${result.cover.revision_number}).`);
    } catch (err) {
      if (err instanceof CoverRevisionConflictError) {
        setConflictCover(err.currentCover);
        showNotice('warning', 'Cover revision conflict detected. Choose how to resolve.');
      } else {
        showNotice('error', err instanceof Error ? err.message : 'Failed to save cover.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExportCoverPdf = async () => {
    if (!activeBook) return;
    setExporting(true);
    try {
      // Save latest edits before exporting so PDF matches canvas
      if (isDirty || !coverRecord) {
        await handleSave(false);
      }
      if (isCloud && accessToken) {
        const res = await generateCloudPdfExport(
          activeBook.id,
          {
            export_type: 'cover_pdf',
            include_proof_guides: false,
            page_count_override: editor.page_count_override,
          },
          accessToken,
        );
        if (res.signedUrl) {
          const link = document.createElement('a');
          link.href = res.signedUrl;
          link.download = res.exportRecord.file_name;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        }
        showNotice(
          'success',
          `Cover PDF v${res.exportRecord.version_number} saved to private exports (${res.warnings.length} warning${res.warnings.length === 1 ? '' : 's'}).`,
        );
      } else {
        const res = await generateAndDownloadLocalPdf(activeBook, {
          export_type: 'cover_pdf',
          include_proof_guides: false,
          page_count_override: editor.page_count_override,
        });
        showNotice(
          'success',
          `Downloaded ${res.exportRecord.file_name} (${res.warnings.length} warning${res.warnings.length === 1 ? '' : 's'}).`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Cover PDF export failed.');
    } finally {
      setExporting(false);
    }
  };

  const addElement = (kind: 'heading' | 'text' | 'shape') => {
    if (!geometry) return;
    const fr = geometry.frontRectPt;
    const id = makeElId(kind);
    const nextEl: CoverElement =
      kind === 'heading'
        ? {
            id,
            zone: 'front',
            element_type: 'heading',
            name: 'Cover Heading',
            z_index: editor.elements.length + 1,
            x: Math.round(fr.x + 36),
            y: Math.round(fr.y + 84),
            width: Math.max(120, Math.round(fr.width - 72)),
            height: 64,
            rotation: 0,
            content: { text: 'New Cover Title' },
            style: {
              fontFamily: 'serif',
              fontSize: 28,
              fontWeight: 'bold',
              textAlign: 'center',
              color: '#1F1D1A',
            },
            locked: false,
            visible: true,
            provenance: 'human_created',
          }
        : kind === 'text'
          ? {
              id,
              zone: 'back',
              element_type: 'text',
              name: 'Back Blurb',
              z_index: editor.elements.length + 1,
              x: Math.round(geometry.backRectPt.x + 36),
              y: Math.round(geometry.backRectPt.y + 84),
              width: Math.max(120, Math.round(geometry.backRectPt.width - 72)),
              height: 96,
              rotation: 0,
              content: { text: 'Add a short parent-friendly description of this book.' },
              style: {
                fontFamily: 'sans',
                fontSize: 12,
                fontWeight: 'normal',
                textAlign: 'left',
                color: '#2A2723',
              },
              locked: false,
              visible: true,
              provenance: 'human_created',
            }
          : {
              id,
              zone: 'front',
              element_type: 'shape',
              name: 'Accent Panel',
              z_index: Math.max(0, editor.elements.length),
              x: Math.round(fr.x + 36),
              y: Math.round(fr.y + fr.height - 130),
              width: Math.max(100, Math.round(fr.width - 72)),
              height: 64,
              rotation: 0,
              content: { shape: 'rounded_rect' },
              style: {
                backgroundColor: '#EFE7D8',
                borderColor: '#C5B89E',
                borderWidth: 1,
                borderRadius: 8,
              },
              locked: false,
              visible: true,
              provenance: 'human_created',
            };
    commitEditor((curr) => ({ ...curr, elements: [...curr.elements, nextEl] }));
    setSelectedId(id);
    setInspectorTab('element');
  };

  const addIllustrationElement = (ill: IllustrationRecord) => {
    if (!geometry) return;
    const fr = geometry.frontRectPt;
    const aspect = ill.width_px && ill.height_px ? ill.width_px / ill.height_px : 1;
    const maxW = Math.min(260, fr.width - 72);
    const width = Math.round(maxW);
    const height = Math.round(Math.min(fr.height - 160, Math.max(80, width / aspect)));
    const id = makeElId('img');
    const el: CoverElement = {
      id,
      zone: 'front',
      element_type: 'image',
      name: ill.title || 'Cover Illustration',
      z_index: editor.elements.length + 1,
      x: Math.round(fr.x + (fr.width - width) / 2),
      y: Math.round(fr.y + Math.max(96, (fr.height - height) / 2)),
      width,
      height,
      rotation: 0,
      content: {
        illustration_id: ill.id,
        natural_width_px: ill.width_px ?? undefined,
        natural_height_px: ill.height_px ?? undefined,
        illustration_version: ill.version_number,
        source_provenance: ill.provenance,
        fit: 'contain',
      },
      style: {},
      locked: false,
      visible: true,
      illustration_id: ill.id,
      provenance: ill.provenance === 'ai_generated' ? 'ai_generated' : 'human_created',
    };
    commitEditor((curr) => ({ ...curr, elements: [...curr.elements, el] }));
    setSelectedId(id);
    setPickerOpen(false);
    setInspectorTab('element');
  };

  const deleteElement = (id: string) => {
    commitEditor((curr) => ({
      ...curr,
      elements: curr.elements.filter((el) => el.id !== id),
    }));
    if (selectedId === id) setSelectedId(null);
  };

  const openVersionsDrawer = async () => {
    if (!activeBook) return;
    setVersionsOpen(true);
    try {
      const list = await listCoverVersions(activeBook.id, isCloud, accessToken);
      setVersions(list);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not load cover versions.');
    }
  };

  const handleCreateVersion = async () => {
    if (!activeBook || !newVersionLabel.trim()) return;
    try {
      if (isDirty || !coverRecord) {
        await handleSave(false);
      }
      const created = await createCoverVersionSnapshot(
        activeBook,
        newVersionLabel.trim(),
        newVersionSummary.trim(),
        isCloud,
        accessToken,
      );
      setVersions((prev) => [created, ...prev]);
      setNewVersionLabel('');
      setNewVersionSummary('');
      showNotice('success', `Snapshot v${created.version_number} created.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not create snapshot.');
    }
  };

  const handleRestoreVersion = async () => {
    if (!activeBook || !restoreTarget) return;
    try {
      const res = await restoreCoverVersionSnapshot(
        activeBook,
        restoreTarget.id,
        isCloud,
        accessToken,
      );
      setCoverRecord(res.cover);
      const nextEditor: CoverEditorState = {
        title: res.cover.title,
        finish: res.cover.finish,
        background_spec: res.cover.background_spec ?? DEFAULT_BG,
        elements: res.cover.elements ?? [],
        page_count_override: res.cover.page_count_override ?? null,
        include_barcode_zone: res.cover.include_barcode_zone,
      };
      setHistory((prev) => resetHistory(prev, nextEditor));
      setSavedSnapshotJson(JSON.stringify(nextEditor));
      setVersions((prev) => [res.restored_version, res.recovery_version, ...prev]);
      setRestoreTarget(null);
      showNotice(
        'success',
        `Restored v${restoreTarget.version_number} (auto-recovery snapshot v${res.recovery_version.version_number} saved).`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Restore failed.');
    }
  };

  // Drag / Resize handlers on spread canvas
  const startPointerInteraction = (
    e: React.PointerEvent,
    el: CoverElement,
    mode: 'move' | 'resize',
  ) => {
    if (el.locked || editingTextId === el.id) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedId(el.id);
    dragRef.current = {
      id: el.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: el.x,
      startY: el.y,
      startW: el.width,
      startH: el.height,
      latestState: editor,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dxPt = (e.clientX - drag.startClientX) / zoom;
    const dyPt = (e.clientY - drag.startClientY) / zoom;
    const nextElements = drag.latestState.elements.map((el) => {
      if (el.id !== drag.id) return el;
      if (drag.mode === 'move') {
        return {
          ...el,
          x: Math.round(drag.startX + dxPt),
          y: Math.round(drag.startY + dyPt),
        };
      }
      return {
        ...el,
        width: Math.max(24, Math.round(drag.startW + dxPt)),
        height: Math.max(16, Math.round(drag.startH + dyPt)),
      };
    });
    const nextState = { ...drag.latestState, elements: nextElements };
    drag.latestState = nextState;
    setHistory((prev) => ({ ...prev, present: nextState }));
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setHistory((prev) => pushHistory(prev, drag.latestState));
  };

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border rounded-lg p-10 text-center max-w-xl mx-auto mt-10">
        <BookOpen className="w-9 h-9 text-muted mx-auto mb-3" />
        <h2 className="font-serif text-2xl text-ink mb-2">Select a book to open Cover Studio</h2>
        <p className="text-sm text-muted mb-5">
          Cover Studio calculates exact wraparound dimensions, spine width, hinge allowance, and barcode safety zones from your book’s KDP specifications.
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

  const errCount = validationReport?.errorCount ?? 0;
  const warnCount = validationReport?.warningCount ?? 0;

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] min-h-[620px] gap-3">
      {/* Top Toolbar */}
      <div className="bg-paper border border-border rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="font-serif text-lg text-ink truncate">Cover Studio</h1>
          <span className="text-xs text-muted truncate hidden sm:inline">
            {activeBook.title} · {activeBook.trim_size} · Spine {geometry?.spineWidthIn.toFixed(3)}&quot;
            {coverRecord ? ` · Rev ${coverRecord.revision_number}` : ' · Unsaved draft'}
          </span>
          {isDirty && (
            <span className="text-[11px] px-2 py-0.5 rounded bg-status-warn-bg text-status-warn font-medium">
              Unsaved
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            title="Undo"
            disabled={history.past.length === 0}
            onClick={() => setHistory((prev) => undoHistory(prev))}
            className="p-1.5 rounded border border-border bg-ivory text-ink disabled:opacity-40 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Redo"
            disabled={history.future.length === 0}
            onClick={() => setHistory((prev) => redoHistory(prev))}
            className="p-1.5 rounded border border-border bg-ivory text-ink disabled:opacity-40 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="h-5 w-px bg-border mx-1" />

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.2, Math.round((z - 0.1) * 100) / 100))}
            className="p-1.5 rounded border border-border bg-ivory text-ink cursor-pointer"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono text-muted w-11 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Math.round((z + 0.1) * 100) / 100))}
            className="p-1.5 rounded border border-border bg-ivory text-ink cursor-pointer"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitZoom}
            className="p-1.5 rounded border border-border bg-ivory text-ink cursor-pointer"
            title="Fit spread"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <div className="h-5 w-px bg-border mx-1" />

          <button
            type="button"
            onClick={openVersionsDrawer}
            className="px-2.5 py-1.5 rounded border border-border bg-ivory text-xs text-ink flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            Versions
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('pdf')}
            className="px-2.5 py-1.5 rounded border border-border bg-ivory text-xs text-ink flex items-center gap-1.5 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            PDF Hub
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportCoverPdf}
            className="px-2.5 py-1.5 rounded border border-border-strong bg-paper text-xs text-ink font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting…' : 'Export Cover PDF'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className="px-3 py-1.5 rounded bg-ink text-paper text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {/* Main 3-Pane Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[240px_1fr_300px] gap-3 min-h-0">
        {/* Left Panel: Add & Layers */}
        <aside className="bg-paper border border-border rounded-lg p-3 flex flex-col gap-3 min-h-0 overflow-hidden">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-muted font-medium mb-2">
              Add Cover Elements
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => addElement('heading')}
                className="px-2 py-2 rounded border border-border bg-ivory hover:border-border-strong text-xs text-ink flex items-center gap-1.5 cursor-pointer"
              >
                <Type className="w-3.5 h-3.5" /> Heading
              </button>
              <button
                type="button"
                onClick={() => addElement('text')}
                className="px-2 py-2 rounded border border-border bg-ivory hover:border-border-strong text-xs text-ink flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Text
              </button>
              <button
                type="button"
                onClick={() => addElement('shape')}
                className="px-2 py-2 rounded border border-border bg-ivory hover:border-border-strong text-xs text-ink flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Shape
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="px-2 py-2 rounded border border-border bg-ivory hover:border-border-strong text-xs text-ink flex items-center gap-1.5 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5" /> Artwork
              </button>
            </div>
          </div>

          <div className="border-t border-border pt-2.5 flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] uppercase tracking-wider text-muted font-medium flex items-center gap-1.5">
                <Layers className="w-3 h-3" /> Layers ({editor.elements.length})
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
              {[...editor.elements]
                .sort((a, b) => b.z_index - a.z_index)
                .map((el) => {
                  const active = el.id === selectedId;
                  return (
                    <div
                      key={el.id}
                      onClick={() => {
                        setSelectedId(el.id);
                        setInspectorTab('element');
                      }}
                      className={`px-2 py-1.5 rounded border text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-ivory border-ink/50 text-ink'
                          : 'bg-paper border-border text-muted hover:text-ink'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className={`text-[10px] px-1 rounded uppercase ${getZoneColorBadge(el.zone)}`}>
                          {el.zone === 'spread' ? 'all' : el.zone[0]}
                        </span>
                        <span className="truncate">{el.name || el.element_type}</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            commitEditor((curr) => ({
                              ...curr,
                              elements: curr.elements.map((item) =>
                                item.id === el.id ? { ...item, visible: !item.visible } : item,
                              ),
                            }));
                          }}
                          className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                          title={el.visible ? 'Hide' : 'Show'}
                        >
                          {el.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            commitEditor((curr) => ({
                              ...curr,
                              elements: curr.elements.map((item) =>
                                item.id === el.id ? { ...item, locked: !item.locked } : item,
                              ),
                            }));
                          }}
                          className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                          title={el.locked ? 'Unlock' : 'Lock'}
                        >
                          {el.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Guide toggles */}
          <div className="border-t border-border pt-2.5 text-xs space-y-1">
            <p className="text-[11px] uppercase tracking-wider text-muted font-medium mb-1">Overlays</p>
            <label className="flex items-center gap-2 cursor-pointer text-ink">
              <input type="checkbox" checked={showBleed} onChange={(e) => setShowBleed(e.target.checked)} />
              Bleed / wrap allowance
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-ink">
              <input type="checkbox" checked={showFolds} onChange={(e) => setShowFolds(e.target.checked)} />
              Fold & hinge lines
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-ink">
              <input type="checkbox" checked={showSafe} onChange={(e) => setShowSafe(e.target.checked)} />
              Safe margins
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-ink">
              <input type="checkbox" checked={showBarcode} onChange={(e) => setShowBarcode(e.target.checked)} />
              Barcode safety zone
            </label>
          </div>
        </aside>

        {/* Center Canvas: Wraparound Spread */}
        <section
          ref={canvasViewportRef}
          onClick={() => {
            setSelectedId(null);
            setEditingTextId(null);
          }}
          className="bg-[#E9E3D7] border border-border rounded-lg overflow-auto relative flex items-center justify-center p-6 min-h-[400px]"
        >
          {loading || !geometry ? (
            <p className="text-sm text-muted">Loading wraparound cover geometry…</p>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center gap-4 text-[11px] font-mono text-muted">
                <span>
                  Full Wrap: {geometry.fullWidthIn.toFixed(3)}&quot; × {geometry.fullHeightIn.toFixed(3)}&quot;
                  ({geometry.fullWidthMm.toFixed(1)} × {geometry.fullHeightMm.toFixed(1)} mm)
                </span>
                <span>Spine: {geometry.spineWidthIn.toFixed(3)}&quot; ({geometry.spineWidthMm.toFixed(1)} mm)</span>
                <span>{geometry.pageCountUsed} pp</span>
              </div>

              <div
                style={{
                  width: geometry.fullWidthPt * zoom,
                  height: geometry.fullHeightPt * zoom,
                }}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="relative bg-white shadow-xl border border-ink/20 select-none overflow-hidden"
              >
                {/* Scaled interior coordinate space (72 pt/in) */}
                <div
                  style={{
                    width: geometry.fullWidthPt,
                    height: geometry.fullHeightPt,
                    transform: `scale(${zoom})`,
                    transformOrigin: 'top left',
                  }}
                  className="relative"
                >
                  {/* Zone Background Fills */}
                  <div
                    className="absolute"
                    style={{
                      left: 0,
                      top: 0,
                      width: geometry.backRectPt.x + geometry.backRectPt.width + geometry.hingeWidthPt,
                      height: geometry.fullHeightPt,
                      backgroundColor: editor.background_spec.back,
                    }}
                  />
                  <div
                    className="absolute"
                    style={{
                      left: geometry.spineRectPt.x,
                      top: 0,
                      width: geometry.spineRectPt.width,
                      height: geometry.fullHeightPt,
                      backgroundColor: editor.background_spec.spine,
                    }}
                  />
                  <div
                    className="absolute"
                    style={{
                      left: geometry.frontRectPt.x - geometry.hingeWidthPt,
                      top: 0,
                      width: geometry.frontRectPt.width + geometry.edgeAllowancePt + geometry.hingeWidthPt,
                      height: geometry.fullHeightPt,
                      backgroundColor: editor.background_spec.front,
                    }}
                  />

                  {/* Zone subtle labels */}
                  <div
                    className="absolute text-[10px] font-mono uppercase tracking-widest text-ink/35 pointer-events-none"
                    style={{ left: geometry.backRectPt.x + 10, top: geometry.backRectPt.y + 8 }}
                  >
                    Back Cover
                  </div>
                  <div
                    className="absolute text-[10px] font-mono uppercase tracking-widest text-ink/35 pointer-events-none"
                    style={{ left: geometry.frontRectPt.x + 10, top: geometry.frontRectPt.y + 8 }}
                  >
                    Front Cover
                  </div>

                  {/* Bleed / Trim overlay */}
                  {showBleed && (
                    <div
                      className="absolute border border-dashed border-rose-500/70 pointer-events-none"
                      style={{
                        left: geometry.edgeAllowancePt,
                        top: geometry.edgeAllowancePt,
                        width: geometry.fullWidthPt - geometry.edgeAllowancePt * 2,
                        height: geometry.fullHeightPt - geometry.edgeAllowancePt * 2,
                      }}
                    />
                  )}

                  {/* Fold & Hinge lines */}
                  {showFolds && (
                    <>
                      <div
                        className="absolute top-0 bottom-0 border-l border-dashed border-sky-500/80 pointer-events-none"
                        style={{ left: geometry.spineRectPt.x }}
                      />
                      <div
                        className="absolute top-0 bottom-0 border-l border-dashed border-sky-500/80 pointer-events-none"
                        style={{ left: geometry.spineRectPt.x + geometry.spineRectPt.width }}
                      />
                    </>
                  )}

                  {/* Safe margins on back and front */}
                  {showSafe && (
                    <>
                      <div
                        className="absolute border border-dotted border-emerald-600/60 pointer-events-none"
                        style={{
                          left: geometry.backRectPt.x + geometry.safeMarginPt,
                          top: geometry.backRectPt.y + geometry.safeMarginPt,
                          width: Math.max(0, geometry.backRectPt.width - geometry.safeMarginPt * 2),
                          height: Math.max(0, geometry.backRectPt.height - geometry.safeMarginPt * 2),
                        }}
                      />
                      <div
                        className="absolute border border-dotted border-emerald-600/60 pointer-events-none"
                        style={{
                          left: geometry.frontRectPt.x + geometry.safeMarginPt,
                          top: geometry.frontRectPt.y + geometry.safeMarginPt,
                          width: Math.max(0, geometry.frontRectPt.width - geometry.safeMarginPt * 2),
                          height: Math.max(0, geometry.frontRectPt.height - geometry.safeMarginPt * 2),
                        }}
                      />
                    </>
                  )}

                  {/* ISBN Barcode safety zone */}
                  {showBarcode && editor.include_barcode_zone && (
                    <div
                      className="absolute bg-white/95 border border-dashed border-ink/50 flex flex-col items-center justify-center pointer-events-none"
                      style={{
                        left: geometry.barcodeSafeRectPt.x,
                        top: geometry.barcodeSafeRectPt.y,
                        width: geometry.barcodeSafeRectPt.width,
                        height: geometry.barcodeSafeRectPt.height,
                      }}
                    >
                      <span className="text-[9px] font-mono text-ink/70 uppercase tracking-wider">
                        ISBN Barcode Zone
                      </span>
                      <span className="text-[8px] font-mono text-muted">2.0&quot; × 1.2&quot;</span>
                    </div>
                  )}

                  {/* Cover Elements */}
                  {[...editor.elements]
                    .filter((el) => el.visible)
                    .sort((a, b) => a.z_index - b.z_index)
                    .map((el) => {
                      const isSel = el.id === selectedId;
                      const isEditing = el.id === editingTextId;
                      const text = String(el.content.text ?? '');
                      const ill = el.illustration_id ? illustrationMap.get(el.illustration_id) : undefined;
                      const imgSrc = ill?.signed_url || ill?.local_preview_url || '';
                      const isSpineText =
                        el.zone === 'spine' && (el.element_type === 'heading' || el.element_type === 'text');
                      const spineBlocked = isSpineText && !geometry.spineTextAllowed;

                      return (
                        <div
                          key={el.id}
                          onPointerDown={(e) => startPointerInteraction(e, el, 'move')}
                          onDoubleClick={(e) => {
                            if (el.element_type === 'heading' || el.element_type === 'text') {
                              e.stopPropagation();
                              setEditingTextId(el.id);
                            }
                          }}
                          style={{
                            left: el.x,
                            top: el.y,
                            width: el.width,
                            height: el.height,
                            zIndex: 10 + el.z_index,
                            opacity: spineBlocked ? 0.35 : 1,
                            backgroundColor:
                              el.element_type === 'shape'
                                ? String(el.style.backgroundColor ?? '#EFE7D8')
                                : el.style.backgroundColor
                                  ? String(el.style.backgroundColor)
                                  : 'transparent',
                            borderColor: el.style.borderColor ? String(el.style.borderColor) : undefined,
                            borderWidth: el.style.borderWidth ? Number(el.style.borderWidth) : 0,
                            borderStyle: el.style.borderWidth ? 'solid' : 'none',
                            borderRadius: el.style.borderRadius ? Number(el.style.borderRadius) : 0,
                            transform:
                              el.rotation && !isSpineText ? `rotate(${el.rotation}deg)` : undefined,
                          }}
                          className={`absolute box-border ${
                            isSel ? 'ring-2 ring-sky-600' : 'hover:ring-1 hover:ring-sky-400/70'
                          } ${el.locked ? 'cursor-not-allowed' : 'cursor-move'}`}
                        >
                          {(el.element_type === 'heading' || el.element_type === 'text') &&
                            (isEditing ? (
                              <textarea
                                autoFocus
                                value={text}
                                onChange={(e) =>
                                  commitEditor((curr) => ({
                                    ...curr,
                                    elements: curr.elements.map((item) =>
                                      item.id === el.id
                                        ? {
                                            ...item,
                                            content: { ...item.content, text: e.target.value },
                                          }
                                        : item,
                                    ),
                                  }))
                                }
                                onBlur={() => setEditingTextId(null)}
                                className="w-full h-full bg-white/90 text-ink p-1 outline-none resize-none"
                                style={{
                                  fontSize: Number(el.style.fontSize ?? 16),
                                  fontWeight: el.style.fontWeight === 'bold' ? 700 : 400,
                                  textAlign: (el.style.textAlign as 'left' | 'center' | 'right') || 'left',
                                }}
                              />
                            ) : isSpineText ? (
                              <div className="w-full h-full flex items-center justify-center overflow-hidden">
                                <span
                                  className="whitespace-nowrap"
                                  style={{
                                    transform: 'rotate(-90deg)',
                                    color: String(el.style.color ?? '#FAF7F1'),
                                    fontSize: Number(el.style.fontSize ?? 10),
                                    fontFamily:
                                      el.style.fontFamily === 'serif'
                                        ? 'Georgia, serif'
                                        : el.style.fontFamily === 'mono'
                                          ? 'monospace'
                                          : 'sans-serif',
                                    fontWeight: el.style.fontWeight === 'bold' ? 700 : 400,
                                  }}
                                >
                                  {text}
                                </span>
                              </div>
                            ) : (
                              <div
                                className="w-full h-full overflow-hidden whitespace-pre-wrap leading-tight p-1"
                                style={{
                                  color: String(el.style.color ?? '#1F1D1A'),
                                  fontSize: Number(el.style.fontSize ?? 16),
                                  fontFamily:
                                    el.style.fontFamily === 'serif'
                                      ? 'Georgia, serif'
                                      : el.style.fontFamily === 'mono'
                                        ? 'monospace'
                                        : 'sans-serif',
                                  fontWeight: el.style.fontWeight === 'bold' ? 700 : 400,
                                  textAlign: (el.style.textAlign as 'left' | 'center' | 'right') || 'left',
                                }}
                              >
                                {text}
                              </div>
                            ))}

                          {el.element_type === 'image' && (
                            <div className="w-full h-full flex items-center justify-center bg-ivory/60 overflow-hidden">
                              {imgSrc ? (
                                <img
                                  src={imgSrc}
                                  alt={el.name || 'Cover artwork'}
                                  className="w-full h-full object-contain pointer-events-none"
                                />
                              ) : (
                                <div className="text-[10px] font-mono text-muted text-center px-2">
                                  {el.name || 'Linked Artwork'}
                                </div>
                              )}
                            </div>
                          )}

                          {isSel && !el.locked && (
                            <div
                              onPointerDown={(e) => startPointerInteraction(e, el, 'resize')}
                              className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 bg-sky-600 border border-white rounded-xs cursor-nwse-resize"
                            />
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Panel: Inspector */}
        <aside className="bg-paper border border-border rounded-lg flex flex-col min-h-0 overflow-hidden">
          <div className="grid grid-cols-3 border-b border-border text-xs">
            <button
              type="button"
              onClick={() => setInspectorTab('element')}
              className={`py-2.5 font-medium cursor-pointer ${
                inspectorTab === 'element' ? 'border-b-2 border-ink text-ink' : 'text-muted'
              }`}
            >
              Element
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('cover')}
              className={`py-2.5 font-medium cursor-pointer ${
                inspectorTab === 'cover' ? 'border-b-2 border-ink text-ink' : 'text-muted'
              }`}
            >
              Cover
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('validation')}
              className={`py-2.5 font-medium cursor-pointer flex items-center justify-center gap-1 ${
                inspectorTab === 'validation' ? 'border-b-2 border-ink text-ink' : 'text-muted'
              }`}
            >
              Checks
              {(errCount > 0 || warnCount > 0) && (
                <span
                  className={`text-[10px] px-1 rounded ${
                    errCount > 0 ? 'bg-status-err-bg text-status-err' : 'bg-status-warn-bg text-status-warn'
                  }`}
                >
                  {errCount + warnCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
            {inspectorTab === 'element' &&
              (!selectedElement ? (
                <p className="text-muted py-6 text-center">Select an element on the cover spread to edit its properties.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-ink truncate">{selectedElement.name || selectedElement.element_type}</span>
                    <button
                      type="button"
                      onClick={() => deleteElement(selectedElement.id)}
                      className="p-1 text-status-err hover:bg-status-err-bg rounded cursor-pointer"
                      title="Delete element"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-muted">Label</span>
                      <input
                        value={selectedElement.name}
                        onChange={(e) => updateSelectedElement({ name: e.target.value })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted">Zone</span>
                      <select
                        value={selectedElement.zone}
                        onChange={(e) => updateSelectedElement({ zone: e.target.value as CoverZone })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink"
                      >
                        <option value="front">Front</option>
                        <option value="spine">Spine</option>
                        <option value="back">Back</option>
                        <option value="spread">Full Spread</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-muted">X (pt)</span>
                      <input
                        type="number"
                        value={selectedElement.x}
                        onChange={(e) => updateSelectedElement({ x: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted">Y (pt)</span>
                      <input
                        type="number"
                        value={selectedElement.y}
                        onChange={(e) => updateSelectedElement({ y: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted">Width (pt)</span>
                      <input
                        type="number"
                        min={4}
                        value={selectedElement.width}
                        onChange={(e) => updateSelectedElement({ width: Math.max(4, Number(e.target.value)) })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted">Height (pt)</span>
                      <input
                        type="number"
                        min={4}
                        value={selectedElement.height}
                        onChange={(e) => updateSelectedElement({ height: Math.max(4, Number(e.target.value)) })}
                        className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink font-mono"
                      />
                    </label>
                  </div>

                  {(selectedElement.element_type === 'heading' || selectedElement.element_type === 'text') && (
                    <>
                      <label className="block space-y-1">
                        <span className="text-muted">Text</span>
                        <textarea
                          rows={3}
                          value={String(selectedElement.content.text ?? '')}
                          onChange={(e) =>
                            updateSelectedElement({
                              content: { ...selectedElement.content, text: e.target.value },
                            })
                          }
                          className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-muted">Font Size (pt)</span>
                          <input
                            type="number"
                            min={6}
                            max={120}
                            value={Number(selectedElement.style.fontSize ?? 16)}
                            onChange={(e) =>
                              updateSelectedElement({
                                style: { ...selectedElement.style, fontSize: Number(e.target.value) },
                              })
                            }
                            className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">Text Color</span>
                          <input
                            type="color"
                            value={String(selectedElement.style.color ?? '#1F1D1A')}
                            onChange={(e) =>
                              updateSelectedElement({
                                style: { ...selectedElement.style, color: e.target.value },
                              })
                            }
                            className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">Family</span>
                          <select
                            value={String(selectedElement.style.fontFamily ?? 'serif')}
                            onChange={(e) =>
                              updateSelectedElement({
                                style: { ...selectedElement.style, fontFamily: e.target.value },
                              })
                            }
                            className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink"
                          >
                            <option value="serif">Serif (Times)</option>
                            <option value="sans">Sans (Helvetica)</option>
                            <option value="mono">Mono (Courier)</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">Align</span>
                          <select
                            value={String(selectedElement.style.textAlign ?? 'center')}
                            onChange={(e) =>
                              updateSelectedElement({
                                style: {
                                  ...selectedElement.style,
                                  textAlign: e.target.value as 'left' | 'center' | 'right' | 'justify',
                                },
                              })
                            }
                            className="w-full px-2 py-1 rounded border border-border bg-ivory text-ink"
                          >
                            <option value="left">Left</option>
                            <option value="center">Center</option>
                            <option value="right">Right</option>
                          </select>
                        </label>
                      </div>
                    </>
                  )}

                  {selectedElement.element_type === 'shape' && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-muted">Fill</span>
                        <input
                          type="color"
                          value={String(selectedElement.style.backgroundColor ?? '#EFE7D8')}
                          onChange={(e) =>
                            updateSelectedElement({
                              style: { ...selectedElement.style, backgroundColor: e.target.value },
                            })
                          }
                          className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted">Border</span>
                        <input
                          type="color"
                          value={String(selectedElement.style.borderColor ?? '#C5B89E')}
                          onChange={(e) =>
                            updateSelectedElement({
                              style: { ...selectedElement.style, borderColor: e.target.value },
                            })
                          }
                          className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                        />
                      </label>
                    </div>
                  )}

                  <div className="pt-2 border-t border-border text-[11px] text-muted space-y-1">
                    <div>Provenance: <strong className="text-ink">{selectedElement.provenance}</strong></div>
                    {selectedElement.illustration_id && (
                      <div>Linked Illustration ID: <span className="font-mono">{selectedElement.illustration_id.slice(0, 8)}</span></div>
                    )}
                  </div>
                </>
              ))}

            {inspectorTab === 'cover' && (
              <>
                <label className="block space-y-1">
                  <span className="text-muted">Cover Title</span>
                  <input
                    value={editor.title}
                    onChange={(e) => commitEditor((c) => ({ ...c, title: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded border border-border bg-ivory text-ink"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-muted">Cover Finish</span>
                  <select
                    value={editor.finish}
                    onChange={(e) =>
                      commitEditor((c) => ({ ...c, finish: e.target.value as CoverFinish }))
                    }
                    className="w-full px-2 py-1.5 rounded border border-border bg-ivory text-ink"
                  >
                    <option value="matte">Matte (soft low-glare)</option>
                    <option value="glossy">Glossy (vibrant sheen)</option>
                  </select>
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-muted">Back BG</span>
                    <input
                      type="color"
                      value={editor.background_spec.back}
                      onChange={(e) =>
                        commitEditor((c) => ({
                          ...c,
                          background_spec: { ...c.background_spec, back: e.target.value },
                        }))
                      }
                      className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-muted">Spine BG</span>
                    <input
                      type="color"
                      value={editor.background_spec.spine}
                      onChange={(e) =>
                        commitEditor((c) => ({
                          ...c,
                          background_spec: { ...c.background_spec, spine: e.target.value },
                        }))
                      }
                      className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-muted">Front BG</span>
                    <input
                      type="color"
                      value={editor.background_spec.front}
                      onChange={(e) =>
                        commitEditor((c) => ({
                          ...c,
                          background_spec: { ...c.background_spec, front: e.target.value },
                        }))
                      }
                      className="w-full h-7 rounded border border-border bg-ivory cursor-pointer"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-muted">
                    Page Count Override (book target: {activeBook.target_page_count} pp, designed: {actualPageCount} pp)
                  </span>
                  <input
                    type="number"
                    min={24}
                    max={828}
                    placeholder="Use book target"
                    value={editor.page_count_override ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      commitEditor((c) => ({
                        ...c,
                        page_count_override: val === '' ? null : Math.max(24, Math.min(828, Number(val))),
                      }));
                    }}
                    className="w-full px-2 py-1.5 rounded border border-border bg-ivory text-ink font-mono"
                  />
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-ink pt-1">
                  <input
                    type="checkbox"
                    checked={editor.include_barcode_zone}
                    onChange={(e) =>
                      commitEditor((c) => ({ ...c, include_barcode_zone: e.target.checked }))
                    }
                  />
                  Reserve KDP ISBN barcode zone on back cover
                </label>

                <button
                  type="button"
                  onClick={() => setResetConfirmOpen(true)}
                  className="w-full mt-2 px-3 py-1.5 rounded border border-border text-xs text-muted hover:text-ink flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to Default Layout
                </button>
              </>
            )}

            {inspectorTab === 'validation' && validationReport && geometry && (
              <>
                <div className="p-2.5 rounded border border-border bg-ivory space-y-1 text-[11px]">
                  <div className="font-medium text-ink flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-status-ok" />
                    Geometry Summary
                  </div>
                  <div className="font-mono text-muted">
                    Wrap: {geometry.fullWidthIn.toFixed(3)}&quot; × {geometry.fullHeightIn.toFixed(3)}&quot;
                  </div>
                  <div className="font-mono text-muted">
                    Spine: {geometry.spineWidthIn.toFixed(3)}&quot; ({geometry.spineWidthMm.toFixed(1)} mm)
                  </div>
                  <div className="text-muted">
                    Spine text allowed:{' '}
                    <strong className={geometry.spineTextAllowed ? 'text-status-ok' : 'text-status-warn'}>
                      {geometry.spineTextAllowed
                        ? 'Yes'
                        : `No (requires ≥ ${geometry.spineTextMinPages} pp)`}
                    </strong>
                  </div>
                  <div className="text-muted">
                    Ruleset: <span className="font-mono">{validationReport.rulesetVersion}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {validationReport.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className={`p-2 rounded border text-[11px] flex items-start gap-2 ${
                        issue.severity === 'error'
                          ? 'bg-status-err-bg border-status-err/30 text-status-err'
                          : issue.severity === 'warning'
                            ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                            : 'bg-status-ok-bg border-status-ok/30 text-status-ok'
                      }`}
                    >
                      {issue.severity === 'pass' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-medium">{issue.label}</div>
                        <div className="opacity-90">{issue.message}</div>
                      </div>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] text-muted border-t border-border pt-2 leading-relaxed">
                  {validationReport.disclaimer}
                </p>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Illustration Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4">
          <div className="bg-paper border border-border rounded-lg w-full max-w-2xl max-h-[80vh] flex flex-col">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h3 className="font-serif text-lg text-ink">Place Illustration on Cover</h3>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1 text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-3">
              {illustrations.length === 0 ? (
                <div className="col-span-full text-center py-8 text-sm text-muted">
                  No illustrations found for this book yet. Upload or generate artwork in Illustration Lab first.
                </div>
              ) : (
                illustrations.map((ill) => (
                  <button
                    key={ill.id}
                    type="button"
                    onClick={() => addIllustrationElement(ill)}
                    className="border border-border hover:border-ink rounded p-2 text-left bg-ivory cursor-pointer flex flex-col gap-1.5"
                  >
                    <div className="aspect-square bg-white rounded overflow-hidden flex items-center justify-center">
                      {ill.signed_url || ill.local_preview_url ? (
                        <img
                          src={ill.signed_url || ill.local_preview_url || ''}
                          alt={ill.title}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-muted" />
                      )}
                    </div>
                    <div className="text-xs font-medium text-ink truncate">{ill.title}</div>
                    <div className="text-[10px] font-mono text-muted">
                      {ill.width_px ?? '?'}×{ill.height_px ?? '?'} · v{ill.version_number}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Version History Drawer */}
      {versionsOpen && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex justify-end">
          <div className="bg-paper border-l border-border w-full max-w-md h-full flex flex-col">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h3 className="font-serif text-lg text-ink">Cover Version History</h3>
              <button
                type="button"
                onClick={() => setVersionsOpen(false)}
                className="p-1 text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 border-b border-border space-y-2 text-xs">
              <input
                value={newVersionLabel}
                onChange={(e) => setNewVersionLabel(e.target.value)}
                placeholder="Snapshot label (e.g., Bold title test)"
                className="w-full px-2.5 py-1.5 rounded border border-border bg-ivory text-ink"
              />
              <input
                value={newVersionSummary}
                onChange={(e) => setNewVersionSummary(e.target.value)}
                placeholder="Optional summary note"
                className="w-full px-2.5 py-1.5 rounded border border-border bg-ivory text-ink"
              />
              <button
                type="button"
                disabled={!newVersionLabel.trim()}
                onClick={handleCreateVersion}
                className="w-full py-1.5 rounded bg-ink text-paper font-medium disabled:opacity-40 cursor-pointer"
              >
                Save Immutable Snapshot
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
              {versions.length === 0 ? (
                <p className="text-muted text-center py-6">No cover snapshots saved yet.</p>
              ) : (
                versions.map((ver) => {
                  const diff = diffCoverSnapshots(
                    ver.snapshot as { title?: string; finish?: string; elements?: CoverElement[] },
                    editor,
                  );
                  return (
                    <div key={ver.id} className="border border-border rounded p-3 bg-ivory space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-ink">
                          v{ver.version_number} · {ver.label}
                        </span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-paper border border-border text-muted">
                          {ver.version_kind}
                        </span>
                      </div>
                      {ver.summary && <p className="text-muted">{ver.summary}</p>}
                      <div className="text-[11px] font-mono text-muted">{diff.summary}</div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-muted">
                          {new Date(ver.created_at).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRestoreTarget(ver)}
                          className="text-ink underline text-[11px] cursor-pointer"
                        >
                          Restore
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Restore Confirmation */}
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title={`Restore cover snapshot v${restoreTarget?.version_number ?? ''}?`}
        description="An automatic recovery snapshot of your current cover will be created before restoring so nothing is ever lost."
        confirmLabel="Restore Snapshot"
        cancelLabel="Cancel"
        onConfirm={handleRestoreVersion}
        onCancel={() => setRestoreTarget(null)}
      />

      {/* Reset Layout Confirmation */}
      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reset cover to default layout?"
        description="This replaces current elements on the canvas with default front, spine, and back text blocks. You can undo or save a snapshot first."
        confirmLabel="Reset Layout"
        cancelLabel="Cancel"
        destructive
        onConfirm={() => {
          if (geometry && activeBook) {
            const defaults = createDefaultCoverElements(
              {
                title: activeBook.title,
                subtitle: activeBook.subtitle ?? '',
                description: activeBook.description ?? '',
                author_name: activeBook.author_name ?? '',
                publisher_name: activeBook.publisher_name ?? '',
              },
              geometry,
            );
            commitEditor((c) => ({ ...c, elements: defaults, background_spec: DEFAULT_BG }));
          }
          setResetConfirmOpen(false);
        }}
        onCancel={() => setResetConfirmOpen(false)}
      />

      {/* 409 Conflict Resolution Modal */}
      {conflictCover && (
        <div className="fixed inset-0 z-50 bg-ink/45 flex items-center justify-center p-4">
          <div className="bg-paper border border-border rounded-lg max-w-md w-full p-5 space-y-3">
            <h3 className="font-serif text-lg text-ink">Cover Revision Conflict</h3>
            <p className="text-sm text-muted">
              This cover was updated elsewhere (latest revision: {conflictCover.revision_number}). Load the latest version or overwrite it with your current edits.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const nextState: CoverEditorState = {
                    title: conflictCover.title,
                    finish: conflictCover.finish,
                    background_spec: conflictCover.background_spec ?? DEFAULT_BG,
                    elements: conflictCover.elements ?? [],
                    page_count_override: conflictCover.page_count_override ?? null,
                    include_barcode_zone: conflictCover.include_barcode_zone,
                  };
                  setCoverRecord(conflictCover);
                  setHistory((prev) => resetHistory(prev, nextState));
                  setSavedSnapshotJson(JSON.stringify(nextState));
                  setConflictCover(null);
                  showNotice('info', 'Loaded latest cover revision.');
                }}
                className="px-3 py-1.5 rounded border border-border bg-ivory text-xs text-ink cursor-pointer"
              >
                Load Latest
              </button>
              <button
                type="button"
                onClick={() => handleSave(true)}
                className="px-3 py-1.5 rounded bg-ink text-paper text-xs font-medium cursor-pointer"
              >
                Overwrite with Mine
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
