import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckSquare,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  FilePlus2,
  Grid3x3,
  Hand,
  History,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Lock,
  Magnet,
  Maximize2,
  Plus,
  Redo2,
  RotateCcw,
  Ruler,
  Save,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DESIGNER_ELEMENT_TYPES,
  TEXT_BEARING_ELEMENT_TYPES,
  alignElements,
  computeFitZoom,
  diffPageSnapshots,
  distributeElements,
  getPageGeometryPt,
  inToPt,
  ptToScreenPx,
  reorderElementLayers,
  roundPt,
  screenPxToPt,
  snapPositionToGuides,
  validatePageLayout,
  type AlignMode,
  type DesignerElement,
  type DesignerElementType,
  type LayerOrderAction,
  type PageGeometryPt,
} from '../../shared/pageDesignerSchemas.ts';
import {
  BUILTIN_PAGE_TEMPLATES,
  type BuiltinPageTemplate,
} from '../../shared/pageTemplates.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import { formatRelativeDate } from '../lib/formatters.ts';
import {
  createHistoryStack,
  pushHistory,
  redoHistory,
  resetHistory,
  undoHistory,
  type HistoryStack,
} from '../lib/historyStack.ts';
import {
  clearLocalRecoverySnapshot,
  createDesignerPage,
  createPageVersionSnapshot,
  deleteCustomTemplate,
  deleteDesignerPage,
  duplicateDesignerPage,
  listPageVersions,
  loadDesignerOverview,
  loadLocalRecoverySnapshot,
  reorderDesignerPages,
  restorePageVersionSnapshot,
  runBulkPageAction,
  saveCustomTemplate,
  saveDesignerPageLayout,
  saveLocalRecoverySnapshot,
  type PageRecoverySnapshot,
} from '../lib/pageDesignerRepository.ts';
import type { IllustrationRecord } from '../types/phase5.ts';
import {
  ELEMENT_TYPE_LABELS,
  PAGE_STATUS_LABELS,
  PAGE_TYPES,
  PageRevisionConflictError,
  type BookPageRecord,
  type CustomTemplateRecord,
  type PageApprovalStatus,
  type PageVersionRecord,
} from '../types/phase6.ts';
import type { BookRecord } from '../types/studio.ts';
import { ElementRenderer } from './pageDesigner/ElementRenderer.tsx';
import { InspectorPanel } from './pageDesigner/InspectorPanel.tsx';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'conflict' | 'error';

type InteractionState =
  | {
      mode: 'move';
      startX: number;
      startY: number;
      origins: Record<string, { x: number; y: number }>;
    }
  | {
      mode: 'resize';
      handle: string;
      elementId: string;
      startX: number;
      startY: number;
      origin: { x: number; y: number; width: number; height: number };
      aspectRatio: number | null;
    }
  | {
      mode: 'rotate';
      elementId: string;
      centerScreenX: number;
      centerScreenY: number;
      startAngleDeg: number;
      originRotation: number;
    }
  | {
      mode: 'pan';
      startX: number;
      startY: number;
      originScrollLeft: number;
      originScrollTop: number;
    };

interface ContextMenuState {
  x: number;
  y: number;
  elementId: string;
}

const RESIZE_HANDLES = [
  { key: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize' },
  { key: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
  { key: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize' },
  { key: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
  { key: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
  { key: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
  { key: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { key: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
] as const;

function makeLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

function getBookSpec(book: BookRecord) {
  return {
    book_format: book.book_format,
    interior_type: book.interior_type,
    paper_type: book.paper_type,
    ink_type: book.ink_type,
    trim_size: book.trim_size,
    target_page_count: book.target_page_count,
    bleed_config: book.bleed_config,
  };
}

function statusPillClass(status: PageApprovalStatus): string {
  if (status === 'approved') return 'bg-status-ok-bg text-status-ok border-status-ok/30';
  if (status === 'rejected') return 'bg-status-err-bg text-status-err border-status-err/30';
  if (status === 'in_review') return 'bg-status-warn-bg text-status-warn border-amber-rule';
  return 'bg-ivory-deep text-ink-muted border-border';
}

function buildDefaultElement(
  type: DesignerElementType,
  geom: PageGeometryPt,
  zIndex: number,
  pageNumber: number,
): DesignerElement {
  const s = geom.safeRectPt;
  const base: DesignerElement = {
    id: makeLocalId(),
    element_type: type,
    name: ELEMENT_TYPE_LABELS[type],
    z_index: zIndex,
    x: roundPt(s.x + 12),
    y: roundPt(s.y + 12),
    width: Math.min(260, roundPt(s.width - 24)),
    height: 72,
    rotation: 0,
    content: {},
    style: {},
    locked: false,
    visible: true,
    group_id: null,
    illustration_id: null,
    provenance: 'human_created',
  };

  switch (type) {
    case 'heading':
      return {
        ...base,
        width: s.width,
        height: 44,
        content: { text: 'New Heading' },
        style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
      };
    case 'instruction':
      return {
        ...base,
        width: s.width,
        height: 42,
        content: { text: 'Directions: Follow the steps below.' },
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 12,
          color: '#1F1D1A',
          backgroundColor: '#FAF7F1',
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#E5DEC9',
          borderRadius: 6,
          padding: 8,
        },
      };
    case 'caption':
      return {
        ...base,
        width: roundPt(s.width * 0.7),
        height: 32,
        content: { text: 'Caption or note text' },
        style: { fontFamily: 'Plus Jakarta Sans', fontSize: 10, fontStyle: 'italic', color: '#5C574E', padding: 4 },
      };
    case 'page_number':
      return {
        ...base,
        x: roundPt(s.x + s.width / 2 - 28),
        y: roundPt(s.y + s.height - 24),
        width: 56,
        height: 20,
        content: { text: String(pageNumber), auto_number: true },
        style: { fontFamily: 'Plus Jakarta Sans', fontSize: 10, color: '#5C574E', textAlign: 'center' },
      };
    case 'number_label':
      return {
        ...base,
        width: 54,
        height: 36,
        content: { text: `#${pageNumber}` },
        style: {
          fontFamily: 'IBM Plex Mono',
          fontSize: 13,
          fontWeight: '600',
          backgroundColor: '#F3EFE6',
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#CFC8B8',
          borderRadius: 6,
          textAlign: 'center',
          padding: 8,
        },
      };
    case 'image':
      return {
        ...base,
        width: Math.min(260, s.width),
        height: 200,
        content: { title: 'Illustration slot', alt: 'Illustration', preserve_aspect_ratio: true },
        style: {
          objectFit: 'contain',
          backgroundColor: '#F6F2EA',
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: '#CFC8B8',
          borderRadius: 6,
        },
      };
    case 'background':
      return {
        ...base,
        x: -geom.bleedPt,
        y: -geom.bleedPt,
        width: geom.pdfWidthPt,
        height: geom.pdfHeightPt,
        z_index: 0,
        style: { backgroundColor: '#FAF7F1' },
      };
    case 'shape':
      return {
        ...base,
        width: 140,
        height: 100,
        style: {
          shapeKind: 'rounded_rect',
          backgroundColor: '#F6F2EA',
          borderWidth: 1.5,
          borderStyle: 'solid',
          borderColor: '#1F1D1A',
          borderRadius: 8,
        },
      };
    case 'writing_lines':
      return {
        ...base,
        width: s.width,
        height: 120,
        content: { lines: 4, showMidline: true },
        style: { lineColor: '#7A746A' },
      };
    case 'tracing_letters':
      return {
        ...base,
        width: s.width,
        height: 110,
        content: { text: 'A  a  A  a  A  a', rows: 2, showGuideLines: true },
        style: { fontFamily: 'Plus Jakarta Sans', fontSize: 36, color: '#8A8478', lineColor: '#B5AFA2' },
      };
    case 'worksheet_grid':
      return {
        ...base,
        width: s.width,
        height: 210,
        content: { rows: 3, cols: 3, label: 'Draw or solve in each square' },
        style: { borderColor: '#3A3732', borderWidth: 1, lineColor: '#8B8579' },
      };
    case 'answer_area':
      return {
        ...base,
        width: s.width,
        height: 100,
        content: { label: 'Answer space' },
        style: {
          backgroundColor: '#FAF7F1',
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: '#8B8579',
          borderRadius: 8,
          padding: 10,
        },
      };
    case 'matching_activity':
      return {
        ...base,
        width: s.width,
        height: 200,
        content: {
          left_items: ['Sun', 'Leaf', 'Cloud'],
          right_items: ['Sky', 'Yellow', 'Green'],
        },
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 13,
          color: '#1F1D1A',
          backgroundColor: '#FFFFFF',
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#DFD8C8',
          borderRadius: 8,
          padding: 14,
        },
      };
    case 'qa_block':
      return {
        ...base,
        width: s.width,
        height: 180,
        content: {
          qa_items: [
            { q: '1. Question one?', a: '' },
            { q: '2. Question two?', a: '' },
          ],
        },
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 13,
          color: '#1F1D1A',
          lineHeight: 1.5,
          backgroundColor: '#FFFFFF',
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#DFD8C8',
          borderRadius: 8,
          padding: 12,
        },
      };
    case 'vocabulary_list':
      return {
        ...base,
        width: s.width,
        height: 170,
        content: {
          entries: [
            { word: 'Acorn', definition: 'The small nut of an oak tree.' },
            { word: 'Meadow', definition: 'A sunny field of grass and flowers.' },
          ],
        },
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 12,
          color: '#1F1D1A',
          lineHeight: 1.5,
          backgroundColor: '#FAF7F1',
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#E5DEC9',
          borderRadius: 8,
          padding: 12,
        },
      };
    case 'text':
    default:
      return {
        ...base,
        content: { text: 'Double-click or use the Inspector to edit this text block.' },
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 13,
          color: '#1F1D1A',
          lineHeight: 1.45,
          padding: 6,
        },
      };
  }
}

export function PageDesignerView() {
  const { activeBook, accessToken, setActiveNav, setHasUnsavedChanges, showNotice } = useStudio();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const clipboardRef = useRef<DesignerElement[]>([]);
  const interactionRef = useRef<InteractionState | null>(null);
  const elementsDraftRef = useRef<DesignerElement[]>([]);

  const [loading, setLoading] = useState(false);
  const [pages, setPages] = useState<BookPageRecord[]>([]);
  const [elementsByPage, setElementsByPage] = useState<Record<string, DesignerElement[]>>({});
  const [illustrations, setIllustrations] = useState<IllustrationRecord[]>([]);
  const [customTemplates, setCustomTemplates] = useState<CustomTemplateRecord[]>([]);

  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  // History stack for active page elements
  const [history, setHistory] = useState<HistoryStack<DesignerElement[]>>(() =>
    createHistoryStack<DesignerElement[]>([]),
  );
  const [pagePatchDirty, setPagePatchDirty] = useState<Partial<BookPageRecord>>({});
  const [dirtyPageIds, setDirtyPageIds] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [conflictPayload, setConflictPayload] = useState<PageRevisionConflictError | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<PageRecoverySnapshot | null>(null);

  // Left panel filters & bulk selection
  const [pageSearch, setPageSearch] = useState('');
  const [pageTypeFilter, setPageTypeFilter] = useState('all');
  const [pageStatusFilter, setPageStatusFilter] = useState('all');
  const [checkedPageIds, setCheckedPageIds] = useState<string[]>([]);
  const [confirmDeletePageId, setConfirmDeletePageId] = useState<string | null>(null);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);

  // Canvas view controls
  const [zoom, setZoom] = useState(0.75);
  const [panMode, setPanMode] = useState(false);
  const [showRulers, setShowRulers] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [showBleed, setShowBleed] = useState(true);
  const [showMargins, setShowMargins] = useState(true);
  const [enableSnap, setEnableSnap] = useState(true);
  const [activeSnapGuides, setActiveSnapGuides] = useState<
    { orientation: 'vertical' | 'horizontal'; positionPt: number }[]
  >([]);
  const [liveDragElements, setLiveDragElements] = useState<DesignerElement[] | null>(null);

  // Menus & Modals
  const [addElementOpen, setAddElementOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [customTemplateName, setCustomTemplateName] = useState('');
  const [customTemplateDesc, setCustomTemplateDesc] = useState('');
  const [pendingApplyTemplate, setPendingApplyTemplate] = useState<
    { kind: 'builtin'; template: BuiltinPageTemplate } | { kind: 'custom'; template: CustomTemplateRecord } | null
  >(null);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  const [illustrationPickerOpen, setIllustrationPickerOpen] = useState(false);
  const [illustrationPickerReplaceId, setIllustrationPickerReplaceId] = useState<string | null>(null);
  const [illSearch, setIllSearch] = useState('');
  const [illStatusFilter, setIllStatusFilter] = useState('all');

  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<PageVersionRecord[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [newVersionLabel, setNewVersionLabel] = useState('');
  const [newVersionSummary, setNewVersionSummary] = useState('');
  const [compareVersionId, setCompareVersionId] = useState<string | null>(null);
  const [confirmRestoreVersionId, setConfirmRestoreVersionId] = useState<string | null>(null);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) ?? null,
    [pages, activePageId],
  );

  const displayedElements = liveDragElements ?? history.present;
  elementsDraftRef.current = history.present;

  const illustrationsById = useMemo(() => {
    const map = new Map<string, IllustrationRecord>();
    for (const ill of illustrations) map.set(ill.id, ill);
    return map;
  }, [illustrations]);

  const effectiveGeometry = useMemo(() => {
    if (!activeBook) return null;
    return getPageGeometryPt(
      getBookSpec(activeBook),
      activePage?.page_number ?? 1,
      activePage?.bleed_enabled,
    );
  }, [activeBook, activePage?.page_number, activePage?.bleed_enabled]);

  const validationReport = useMemo(() => {
    if (!activeBook || !activePage) return null;
    return validatePageLayout({
      spec: getBookSpec(activeBook),
      pageNumber: activePage.page_number,
      bleedOverride: activePage.bleed_enabled,
      storedWidthPt: activePage.page_width_pt,
      storedHeightPt: activePage.page_height_pt,
      elements: displayedElements,
    });
  }, [activeBook, activePage, displayedElements]);

  const isDirty = saveState === 'unsaved' || saveState === 'conflict' || saveState === 'error';

  useEffect(() => {
    setHasUnsavedChanges(isDirty && dirtyPageIds.size > 0);
    return () => setHasUnsavedChanges(false);
  }, [isDirty, dirtyPageIds.size, setHasUnsavedChanges]);

  // Warn on tab close/reload with unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const loadWorkspace = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const overview = await loadDesignerOverview(accessToken, activeBook);
      setPages(overview.pages);
      setElementsByPage(overview.elementsByPage);
      setIllustrations(overview.illustrations);
      setCustomTemplates(overview.templates);

      const firstId =
        activePageId && overview.pages.some((p) => p.id === activePageId)
          ? activePageId
          : (overview.pages[0]?.id ?? null);
      setActivePageId(firstId);
      if (firstId) {
        setHistory(resetHistory(history, overview.elementsByPage[firstId] ?? []));
        const rec = loadLocalRecoverySnapshot(firstId);
        const serverPage = overview.pages.find((p) => p.id === firstId);
        if (rec && serverPage && rec.bookId === activeBook.id) {
          setRecoveryCandidate(rec);
        } else {
          setRecoveryCandidate(null);
        }
      } else {
        setHistory(createHistoryStack([]));
      }
      setPagePatchDirty({});
      setDirtyPageIds(new Set());
      setSaveState('saved');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load Page Designer.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, activeBook?.id]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleFitZoom = useCallback(() => {
    if (!effectiveGeometry || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    setZoom(computeFitZoom(effectiveGeometry, rect.width, rect.height, 72));
  }, [effectiveGeometry]);

  useEffect(() => {
    if (effectiveGeometry && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      if (rect.width > 160 && rect.height > 160) {
        setZoom(computeFitZoom(effectiveGeometry, rect.width, rect.height, 72));
      }
    }
    // Fit once per page trim change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.trim_size, activePage?.id]);

  const persistCurrentPage = useCallback(
    async (
      targetPage: BookPageRecord,
      nextElements: DesignerElement[],
      patch: Partial<BookPageRecord>,
      opts?: { forceOverwrite?: boolean; silent?: boolean },
    ) => {
      if (!activeBook) return false;
      setSaveState('saving');
      setSaveErrorText(null);
      try {
        const result = await saveDesignerPageLayout(accessToken, activeBook, targetPage.id, {
          expected_revision: opts?.forceOverwrite ? null : targetPage.revision_number,
          page_patch: {
            title: patch.title ?? targetPage.title,
            section_title: patch.section_title ?? targetPage.section_title,
            page_type: patch.page_type ?? targetPage.page_type,
            difficulty_level: patch.difficulty_level ?? targetPage.difficulty_level,
            learning_objective: patch.learning_objective ?? targetPage.learning_objective,
            notes: patch.notes ?? targetPage.notes,
            approval_status: patch.approval_status ?? targetPage.approval_status,
            background_spec: patch.background_spec ?? targetPage.background_spec,
            bleed_enabled:
              patch.bleed_enabled !== undefined ? patch.bleed_enabled : targetPage.bleed_enabled,
          },
          elements: nextElements,
        });

        setPages((prev) => prev.map((p) => (p.id === result.page.id ? result.page : p)));
        setElementsByPage((prev) => ({ ...prev, [result.page.id]: result.elements }));
        clearLocalRecoverySnapshot(targetPage.id);
        setRecoveryCandidate((curr) => (curr?.pageId === targetPage.id ? null : curr));
        setDirtyPageIds((prev) => {
          const next = new Set(prev);
          next.delete(targetPage.id);
          return next;
        });
        setPagePatchDirty({});
        setConflictPayload(null);
        setSaveState('saved');
        if (!opts?.silent) {
          showNotice('success', `Saved "${result.page.title}" (r${result.page.revision_number}).`);
        }
        return true;
      } catch (err) {
        if (err instanceof PageRevisionConflictError) {
          setConflictPayload(err);
          setSaveState('conflict');
          showNotice('warning', 'Revision conflict detected. Choose how to resolve before saving.');
          return false;
        }
        const message = err instanceof Error ? err.message : 'Unable to save page layout.';
        setSaveErrorText(message);
        setSaveState('error');
        showNotice('error', message);
        return false;
      }
    },
    [accessToken, activeBook, showNotice],
  );

  // Schedule debounced autosave + crash recovery snapshot whenever user edits
  const markDirty = useCallback(
    (nextElements: DesignerElement[], nextPatch: Partial<BookPageRecord>) => {
      if (!activeBook || !activePage) return;
      setSaveState('unsaved');
      setDirtyPageIds((prev) => new Set(prev).add(activePage.id));
      saveLocalRecoverySnapshot({
        pageId: activePage.id,
        bookId: activeBook.id,
        baseRevision: activePage.revision_number,
        pagePatch: nextPatch,
        elements: nextElements,
        savedAt: new Date().toISOString(),
      });

      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      const snapPage = { ...activePage };
      autosaveTimerRef.current = window.setTimeout(() => {
        void persistCurrentPage(snapPage, nextElements, nextPatch, { silent: true });
      }, 1500);
    },
    [activeBook, activePage, persistCurrentPage],
  );

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const commitElements = useCallback(
    (nextElements: DesignerElement[], recordUndo = true) => {
      setElementsByPage((prev) =>
        activePageId ? { ...prev, [activePageId]: nextElements } : prev,
      );
      setHistory((prev) =>
        recordUndo ? pushHistory(prev, nextElements) : { ...prev, present: structuredClone(nextElements) },
      );
      markDirty(nextElements, pagePatchDirty);
    },
    [activePageId, markDirty, pagePatchDirty],
  );

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<DesignerElement>) => {
      const next = elementsDraftRef.current.map((el) =>
        el.id === id ? { ...el, ...patch } : el,
      );
      commitElements(next, true);
    },
    [commitElements],
  );

  const handleUpdatePage = useCallback(
    (patch: Partial<BookPageRecord>) => {
      if (!activePage) return;
      const mergedPage = { ...activePage, ...patch };
      const mergedPatch = { ...pagePatchDirty, ...patch };
      setPages((prev) => prev.map((p) => (p.id === activePage.id ? mergedPage : p)));
      setPagePatchDirty(mergedPatch);
      markDirty(elementsDraftRef.current, mergedPatch);
    },
    [activePage, pagePatchDirty, markDirty],
  );

  const handleSelectPage = useCallback(
    async (pageId: string) => {
      if (pageId === activePageId) return;
      // Flush pending autosave for the page we're leaving
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (activePage && dirtyPageIds.has(activePage.id)) {
        const ok = await persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty, {
          silent: true,
        });
        if (!ok) return;
      }

      setActivePageId(pageId);
      setSelectedIds([]);
      setEditingTextId(null);
      setContextMenu(null);
      setHistory(resetHistory(history, elementsByPage[pageId] ?? []));
      setPagePatchDirty({});
      setSaveState('saved');
      const rec = loadLocalRecoverySnapshot(pageId);
      setRecoveryCandidate(rec && activeBook && rec.bookId === activeBook.id ? rec : null);
    },
    [
      activePageId,
      activePage,
      activeBook,
      dirtyPageIds,
      persistCurrentPage,
      pagePatchDirty,
      history,
      elementsByPage,
    ],
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const next = undoHistory(prev);
      markDirty(next.present, pagePatchDirty);
      if (activePageId) {
        setElementsByPage((m) => ({ ...m, [activePageId]: next.present }));
      }
      return next;
    });
  }, [activePageId, markDirty, pagePatchDirty]);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = redoHistory(prev);
      markDirty(next.present, pagePatchDirty);
      if (activePageId) {
        setElementsByPage((m) => ({ ...m, [activePageId]: next.present }));
      }
      return next;
    });
  }, [activePageId, markDirty, pagePatchDirty]);

  const handleAddElement = useCallback(
    (type: DesignerElementType) => {
      if (!effectiveGeometry || !activePage) return;
      const maxZ = elementsDraftRef.current.reduce((m, e) => Math.max(m, e.z_index), -1);
      const created = buildDefaultElement(type, effectiveGeometry, maxZ + 1, activePage.page_number);
      const next = [...elementsDraftRef.current, created];
      commitElements(next, true);
      setSelectedIds([created.id]);
      setAddElementOpen(false);
    },
    [effectiveGeometry, activePage, commitElements],
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const idSet = new Set(selectedIds);
    const next = elementsDraftRef.current.filter((e) => !idSet.has(e.id) || e.locked);
    if (next.length === elementsDraftRef.current.length) {
      showNotice('info', 'Unlock selected elements before deleting them.');
      return;
    }
    commitElements(next, true);
    setSelectedIds([]);
    setContextMenu(null);
  }, [selectedIds, commitElements, showNotice]);

  const handleDuplicateSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const idSet = new Set(selectedIds);
    const clones = elementsDraftRef.current
      .filter((e) => idSet.has(e.id))
      .map((e, idx) => ({
        ...structuredClone(e),
        id: makeLocalId(),
        x: roundPt(e.x + 14),
        y: roundPt(e.y + 14),
        z_index: elementsDraftRef.current.length + idx,
        locked: false,
      }));
    if (clones.length === 0) return;
    commitElements([...elementsDraftRef.current, ...clones], true);
    setSelectedIds(clones.map((c) => c.id));
    setContextMenu(null);
  }, [selectedIds, commitElements]);

  const handleCopy = useCallback(() => {
    if (selectedIds.length === 0) return;
    const idSet = new Set(selectedIds);
    clipboardRef.current = elementsDraftRef.current
      .filter((e) => idSet.has(e.id))
      .map((e) => structuredClone(e));
    showNotice('info', `Copied ${clipboardRef.current.length} element(s).`);
    setContextMenu(null);
  }, [selectedIds, showNotice]);

  const handlePaste = useCallback(() => {
    if (clipboardRef.current.length === 0 || !activePage) return;
    const clones = clipboardRef.current.map((e, idx) => ({
      ...structuredClone(e),
      id: makeLocalId(),
      x: roundPt(e.x + 18),
      y: roundPt(e.y + 18),
      z_index: elementsDraftRef.current.length + idx,
      locked: false,
    }));
    commitElements([...elementsDraftRef.current, ...clones], true);
    setSelectedIds(clones.map((c) => c.id));
    setContextMenu(null);
  }, [activePage, commitElements]);

  const handleAlign = useCallback(
    (mode: AlignMode) => {
      if (!effectiveGeometry) return;
      commitElements(
        alignElements(elementsDraftRef.current, selectedIds, mode, effectiveGeometry),
        true,
      );
    },
    [effectiveGeometry, selectedIds, commitElements],
  );

  const handleDistribute = useCallback(
    (axis: 'horizontal' | 'vertical') => {
      commitElements(distributeElements(elementsDraftRef.current, selectedIds, axis), true);
    },
    [selectedIds, commitElements],
  );

  const handleLayerOrder = useCallback(
    (action: LayerOrderAction) => {
      commitElements(reorderElementLayers(elementsDraftRef.current, selectedIds, action), true);
      setContextMenu(null);
    },
    [selectedIds, commitElements],
  );

  const handleGroup = useCallback(() => {
    if (selectedIds.length < 2) return;
    const gid = `grp_${makeLocalId().slice(0, 8)}`;
    const idSet = new Set(selectedIds);
    commitElements(
      elementsDraftRef.current.map((e) => (idSet.has(e.id) ? { ...e, group_id: gid } : e)),
      true,
    );
    showNotice('info', `Grouped ${selectedIds.length} elements.`);
  }, [selectedIds, commitElements, showNotice]);

  const handleUngroup = useCallback(() => {
    const idSet = new Set(selectedIds);
    commitElements(
      elementsDraftRef.current.map((e) => (idSet.has(e.id) ? { ...e, group_id: null } : e)),
      true,
    );
  }, [selectedIds, commitElements]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (activePage) {
          if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
          void persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty);
        }
        return;
      }

      if (inInput) return;

      if (meta && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((meta && e.key.toLowerCase() === 'z' && e.shiftKey) || (meta && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        handleRedo();
      } else if (meta && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopy();
      } else if (meta && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePaste();
      } else if (meta && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if (e.key === 'Escape') {
        setSelectedIds([]);
        setContextMenu(null);
        setAddElementOpen(false);
        setEditingTextId(null);
      } else if (
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
        selectedIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const idSet = new Set(selectedIds);
        commitElements(
          elementsDraftRef.current.map((el) =>
            idSet.has(el.id) && !el.locked
              ? { ...el, x: roundPt(el.x + dx), y: roundPt(el.y + dy) }
              : el,
          ),
          true,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePage,
    pagePatchDirty,
    persistCurrentPage,
    handleUndo,
    handleRedo,
    handleCopy,
    handlePaste,
    handleDuplicateSelected,
    handleDeleteSelected,
    selectedIds,
    commitElements,
  ]);

  // Global pointer handlers for drag / resize / rotate / pan
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const inter = interactionRef.current;
      if (!inter || !effectiveGeometry) return;

      if (inter.mode === 'pan') {
        if (viewportRef.current) {
          viewportRef.current.scrollLeft = inter.originScrollLeft - (e.clientX - inter.startX);
          viewportRef.current.scrollTop = inter.originScrollTop - (e.clientY - inter.startY);
        }
        return;
      }

      if (inter.mode === 'rotate') {
        const angle = (Math.atan2(e.clientY - inter.centerScreenY, e.clientX - inter.centerScreenX) * 180) / Math.PI;
        let nextRot = Math.round(inter.originRotation + (angle - inter.startAngleDeg));
        if (e.shiftKey) nextRot = Math.round(nextRot / 15) * 15;
        setLiveDragElements(
          elementsDraftRef.current.map((el) =>
            el.id === inter.elementId ? { ...el, rotation: nextRot } : el,
          ),
        );
        return;
      }

      const dxPt = screenPxToPt(e.clientX - inter.startX, zoom);
      const dyPt = screenPxToPt(e.clientY - inter.startY, zoom);

      if (inter.mode === 'move') {
        const movedIds = Object.keys(inter.origins);
        const primaryId = movedIds[0];
        const primaryOrigin = inter.origins[primaryId];
        const primaryEl = elementsDraftRef.current.find((el) => el.id === primaryId);
        let snapDx = dxPt;
        let snapDy = dyPt;
        if (primaryEl && movedIds.length === 1 && (enableSnap || showGrid)) {
          const otherEls = elementsDraftRef.current.filter((el) => !inter.origins[el.id] && el.visible);
          const snapped = snapPositionToGuides(
            primaryOrigin.x + dxPt,
            primaryOrigin.y + dyPt,
            primaryEl.width,
            primaryEl.height,
            effectiveGeometry,
            {
              enableGuides: enableSnap && showGuides,
              enableGrid: enableSnap && showGrid,
              otherElements: otherEls,
            },
          );
          snapDx = snapped.x - primaryOrigin.x;
          snapDy = snapped.y - primaryOrigin.y;
          setActiveSnapGuides(snapped.guides);
        } else {
          setActiveSnapGuides([]);
        }
        setLiveDragElements(
          elementsDraftRef.current.map((el) => {
            const orig = inter.origins[el.id];
            return orig ? { ...el, x: roundPt(orig.x + snapDx), y: roundPt(orig.y + snapDy) } : el;
          }),
        );
      } else if (inter.mode === 'resize') {
        const { origin, handle, elementId, aspectRatio } = inter;
        let x = origin.x;
        let y = origin.y;
        let w = origin.width;
        let h = origin.height;
        if (handle.includes('e')) w = Math.max(12, origin.width + dxPt);
        if (handle.includes('s')) h = Math.max(12, origin.height + dyPt);
        if (handle.includes('w')) {
          const nextW = Math.max(12, origin.width - dxPt);
          x = origin.x + (origin.width - nextW);
          w = nextW;
        }
        if (handle.includes('n')) {
          const nextH = Math.max(12, origin.height - dyPt);
          y = origin.y + (origin.height - nextH);
          h = nextH;
        }
        if (aspectRatio && handle.length === 2) {
          h = Math.max(12, w / aspectRatio);
          if (handle.includes('n')) {
            y = origin.y + (origin.height - h);
          }
        }
        setLiveDragElements(
          elementsDraftRef.current.map((el) =>
            el.id === elementId
              ? { ...el, x: roundPt(x), y: roundPt(y), width: roundPt(w), height: roundPt(h) }
              : el,
          ),
        );
      }
    };

    const onPointerUp = () => {
      const inter = interactionRef.current;
      interactionRef.current = null;
      setActiveSnapGuides([]);
      if (inter && inter.mode !== 'pan') {
        setLiveDragElements((latest) => {
          if (latest) {
            commitElements(latest, true);
          }
          return null;
        });
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [zoom, effectiveGeometry, enableSnap, showGuides, showGrid, commitElements]);

  // Page CRUD actions
  const handleCreatePage = async (opts?: {
    title?: string;
    page_type?: string;
    elements?: DesignerElement[];
    background_spec?: Record<string, unknown>;
  }) => {
    if (!activeBook) return;
    try {
      const { page, elements } = await createDesignerPage(accessToken, activeBook, {
        title: opts?.title ?? `Page ${pages.length + 1}`,
        page_type: opts?.page_type ?? 'activity',
        background_spec: opts?.background_spec ?? { backgroundColor: '#ffffff' },
        elements: opts?.elements?.map((e) => ({ ...e, id: undefined })) ?? [],
      });
      setPages((prev) => [...prev, page]);
      setElementsByPage((prev) => ({ ...prev, [page.id]: elements }));
      setActivePageId(page.id);
      setHistory(resetHistory(history, elements));
      setSelectedIds([]);
      setSaveState('saved');
      showNotice('success', `Added "${page.title}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to create page.');
    }
  };

  const handleDuplicatePage = async (pageId: string) => {
    if (!activeBook) return;
    try {
      const { page, elements } = await duplicateDesignerPage(accessToken, activeBook.id, pageId);
      setPages((prev) => [...prev, page]);
      setElementsByPage((prev) => ({ ...prev, [page.id]: elements }));
      setActivePageId(page.id);
      setHistory(resetHistory(history, elements));
      showNotice('success', `Duplicated as "${page.title}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to duplicate page.');
    }
  };

  const handleConfirmDeletePage = async () => {
    if (!activeBook || !confirmDeletePageId) return;
    const targetId = confirmDeletePageId;
    setConfirmDeletePageId(null);
    try {
      await deleteDesignerPage(accessToken, activeBook.id, targetId);
      const remaining = pages
        .filter((p) => p.id !== targetId)
        .map((p, idx) => ({ ...p, page_number: idx + 1 }));
      setPages(remaining);
      setElementsByPage((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      clearLocalRecoverySnapshot(targetId);
      setCheckedPageIds((prev) => prev.filter((id) => id !== targetId));
      if (activePageId === targetId) {
        const nextId = remaining[0]?.id ?? null;
        setActivePageId(nextId);
        setHistory(resetHistory(history, nextId ? (elementsByPage[nextId] ?? []) : []));
      }
      showNotice('info', 'Page deleted and remaining pages renumbered.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to delete page.');
    }
  };

  const handleMovePageOrder = async (pageId: string, dir: -1 | 1) => {
    if (!activeBook) return;
    const idx = pages.findIndex((p) => p.id === pageId);
    const swapIdx = idx + dir;
    if (idx === -1 || swapIdx < 0 || swapIdx >= pages.length) return;
    const reordered = [...pages];
    const [item] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, item);
    const optimistic = reordered.map((p, i) => ({ ...p, page_number: i + 1 }));
    setPages(optimistic);
    try {
      const serverPages = await reorderDesignerPages(
        accessToken,
        activeBook.id,
        optimistic.map((p) => p.id),
      );
      setPages(serverPages);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to reorder pages.');
      void loadWorkspace();
    }
  };

  const handleBulkAction = async (
    action: 'duplicate' | 'delete' | 'set_status',
    status?: PageApprovalStatus,
  ) => {
    if (!activeBook || checkedPageIds.length === 0) return;
    try {
      await runBulkPageAction(accessToken, activeBook.id, {
        action,
        page_ids: checkedPageIds,
        approval_status: status,
      });
      setCheckedPageIds([]);
      await loadWorkspace();
      showNotice('success', `Bulk ${action.replace('_', ' ')} completed.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Bulk action failed.');
    }
  };

  // Templates
  const applyTemplateToPage = async (
    source: { kind: 'builtin'; template: BuiltinPageTemplate } | { kind: 'custom'; template: CustomTemplateRecord },
    mode: 'new' | 'replace',
  ) => {
    if (!activeBook) return;
    const targetNum = mode === 'new' ? pages.length + 1 : (activePage?.page_number ?? 1);
    const geom = getPageGeometryPt(getBookSpec(activeBook), targetNum, activePage?.bleed_enabled);
    const tplElements =
      source.kind === 'builtin'
        ? source.template.buildElements(geom, targetNum).map((e) => ({ ...e, id: makeLocalId() }))
        : (source.template.layout_schema.elements ?? []).map((e) => ({ ...e, id: makeLocalId() }));
    const bgSpec =
      source.kind === 'custom'
        ? (source.template.layout_schema.background_spec ?? { backgroundColor: '#ffffff' })
        : { backgroundColor: '#ffffff' };

    if (mode === 'new' || !activePage) {
      await handleCreatePage({
        title: source.template.name,
        page_type:
          source.kind === 'builtin' ? source.template.pageType : (source.template.page_type ?? 'custom'),
        elements: tplElements,
        background_spec: bgSpec,
      });
    } else {
      commitElements(tplElements, true);
      handleUpdatePage({ background_spec: bgSpec as BookPageRecord['background_spec'] });
      showNotice('success', `Applied "${source.template.name}" to current page.`);
    }
    setPendingApplyTemplate(null);
    setTemplatesOpen(false);
  };

  const handleSaveAsCustomTemplate = async () => {
    if (!activeBook || !activePage || !customTemplateName.trim()) return;
    try {
      const created = await saveCustomTemplate(accessToken, {
        name: customTemplateName.trim(),
        description: customTemplateDesc.trim(),
        category: activeBook.category,
        page_type: activePage.page_type,
        trim_size: activeBook.trim_size,
        layout_schema: {
          background_spec: activePage.background_spec,
          elements: elementsDraftRef.current.map(({ page_id: _p, book_id: _b, id: _i, created_at: _c, updated_at: _u, ...rest }) => rest),
        },
      });
      setCustomTemplates((prev) => [created, ...prev]);
      setCustomTemplateName('');
      setCustomTemplateDesc('');
      showNotice('success', `Saved custom template "${created.name}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to save template.');
    }
  };

  const handleConfirmDeleteTemplate = async () => {
    if (!confirmDeleteTemplateId) return;
    const id = confirmDeleteTemplateId;
    setConfirmDeleteTemplateId(null);
    try {
      await deleteCustomTemplate(accessToken, id);
      setCustomTemplates((prev) => prev.filter((t) => t.id !== id));
      showNotice('info', 'Deleted custom template.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to delete template.');
    }
  };

  // Illustration Lab integration (never overwrites source asset; preserves provenance)
  const handleSelectIllustration = (ill: IllustrationRecord) => {
    if (!effectiveGeometry) return;
    const natW = ill.width_px ?? 0;
    const natH = ill.height_px ?? 0;
    const ratio = natW > 0 && natH > 0 ? natW / natH : 1;

    if (illustrationPickerReplaceId) {
      const next = elementsDraftRef.current.map((el) => {
        if (el.id !== illustrationPickerReplaceId) return el;
        return {
          ...el,
          illustration_id: ill.id,
          name: ill.title || el.name,
          provenance: ill.provenance === 'ai_generated' ? ('ai_generated' as const) : ('human_edited' as const),
          content: {
            ...(el.content ?? {}),
            title: ill.title,
            alt: ill.title,
            natural_width_px: natW || undefined,
            natural_height_px: natH || undefined,
            illustration_version: ill.version_number,
            source_provenance: ill.provenance,
            source_approval_status: ill.approval_status,
            placement_mode: ill.placement_mode,
            preserve_aspect_ratio: el.content?.preserve_aspect_ratio !== false,
          },
        };
      });
      commitElements(next, true);
    } else {
      const maxW = Math.min(280, effectiveGeometry.safeRectPt.width - 24);
      const w = roundPt(maxW);
      const h = roundPt(Math.min(effectiveGeometry.safeRectPt.height - 24, maxW / ratio));
      const newEl: DesignerElement = {
        id: makeLocalId(),
        element_type: 'image',
        name: ill.title || 'Illustration',
        z_index: elementsDraftRef.current.reduce((m, e) => Math.max(m, e.z_index), -1) + 1,
        x: roundPt(effectiveGeometry.safeRectPt.x + (effectiveGeometry.safeRectPt.width - w) / 2),
        y: roundPt(effectiveGeometry.safeRectPt.y + 40),
        width: w,
        height: Math.max(48, h),
        rotation: 0,
        illustration_id: ill.id,
        provenance: ill.provenance === 'ai_generated' ? 'ai_generated' : 'human_created',
        locked: false,
        visible: true,
        content: {
          title: ill.title,
          alt: ill.title,
          natural_width_px: natW || undefined,
          natural_height_px: natH || undefined,
          illustration_version: ill.version_number,
          source_provenance: ill.provenance,
          source_approval_status: ill.approval_status,
          placement_mode: ill.placement_mode,
          preserve_aspect_ratio: true,
        },
        style: { objectFit: 'contain' },
      };
      commitElements([...elementsDraftRef.current, newEl], true);
      setSelectedIds([newEl.id]);
    }
    setIllustrationPickerOpen(false);
    setIllustrationPickerReplaceId(null);
    showNotice('success', `Inserted "${ill.title}" (v${ill.version_number}, ${ill.provenance}).`);
  };

  // Page Version History
  const openVersionsDrawer = async () => {
    if (!activeBook || !activePage) return;
    setVersionsOpen(true);
    setVersionsLoading(true);
    try {
      const list = await listPageVersions(accessToken, activeBook.id, activePage.id);
      setVersions(list);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load version history.');
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleCreateVersion = async () => {
    if (!activeBook || !activePage || !newVersionLabel.trim()) return;
    try {
      if (dirtyPageIds.has(activePage.id)) {
        await persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty, {
          silent: true,
        });
      }
      const created = await createPageVersionSnapshot(accessToken, activeBook.id, activePage.id, {
        label: newVersionLabel.trim(),
        summary: newVersionSummary.trim(),
        version_kind: 'manual',
      });
      setVersions((prev) => [created, ...prev]);
      setNewVersionLabel('');
      setNewVersionSummary('');
      showNotice('success', `Saved snapshot v${created.version_number}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to create snapshot.');
    }
  };

  const handleConfirmRestoreVersion = async () => {
    if (!activeBook || !activePage || !confirmRestoreVersionId) return;
    const vId = confirmRestoreVersionId;
    setConfirmRestoreVersionId(null);
    try {
      const res = await restorePageVersionSnapshot(accessToken, activeBook, activePage.id, vId);
      setPages((prev) => prev.map((p) => (p.id === res.page.id ? res.page : p)));
      setElementsByPage((prev) => ({ ...prev, [res.page.id]: res.elements }));
      setHistory(resetHistory(history, res.elements));
      setPagePatchDirty({});
      setDirtyPageIds((prev) => {
        const next = new Set(prev);
        next.delete(res.page.id);
        return next;
      });
      clearLocalRecoverySnapshot(res.page.id);
      setSaveState('saved');
      const updatedList = await listPageVersions(accessToken, activeBook.id, activePage.id);
      setVersions(updatedList);
      showNotice(
        'success',
        `Restored page with auto-recovery snapshot v${res.recovery_version.version_number} created first.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to restore page version.');
    }
  };

  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    return pages.filter((p) => {
      if (pageTypeFilter !== 'all' && p.page_type !== pageTypeFilter) return false;
      if (pageStatusFilter !== 'all' && p.approval_status !== pageStatusFilter) return false;
      if (q && !`${p.title} ${p.page_number} ${p.section_title}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [pages, pageSearch, pageTypeFilter, pageStatusFilter]);

  const filteredIllustrations = useMemo(() => {
    const q = illSearch.trim().toLowerCase();
    return illustrations.filter((ill) => {
      if (illStatusFilter !== 'all' && ill.approval_status !== illStatusFilter) return false;
      if (q && !`${ill.title} ${ill.asset_kind} ${ill.tags.join(' ')}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [illustrations, illSearch, illStatusFilter]);

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border rounded-lg p-12 text-center space-y-4">
        <BookOpen className="w-10 h-10 mx-auto text-ink-muted opacity-60" />
        <div className="space-y-1">
          <h1 className="font-display text-2xl text-ink">Select a book to open Page Designer</h1>
          <p className="text-sm text-ink-muted max-w-md mx-auto">
            Page Designer uses your selected book’s exact KDP trim size, bleed setting, and gutter margins.
          </p>
        </div>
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

  const geom = effectiveGeometry!;
  const canvasWidthPx = ptToScreenPx(geom.pdfWidthPt, zoom);
  const canvasHeightPx = ptToScreenPx(geom.pdfHeightPt, zoom);
  const trimOffsetX = ptToScreenPx(geom.bleedPt, zoom);
  const trimOffsetY = ptToScreenPx(geom.bleedPt, zoom);
  const inchTicks = Math.ceil(geom.trimWidthIn);
  const inchTicksV = Math.ceil(geom.trimHeightIn);
  const gridPx = ptToScreenPx(18, zoom); // 0.25 in grid

  return (
    <div className="space-y-4" onClick={() => setContextMenu(null)}>
      {/* Top Studio Header & Toolbar */}
      <div className="bg-paper border border-border rounded-lg px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber-deep">
              Phase 6 · Deterministic KDP Layout Editor
            </p>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-display text-2xl text-ink truncate">Page Designer</h1>
              <span className="font-mono text-xs text-ink-muted">
                {activeBook.title} · {geom.trimWidthIn}&quot; × {geom.trimHeightIn}&quot;
                {geom.bleedIn > 0 ? ' · Bleed' : ' · No Bleed'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[11px] ${
                saveState === 'saved'
                  ? 'bg-status-ok-bg text-status-ok border-status-ok/30'
                  : saveState === 'saving'
                    ? 'bg-ivory-deep text-ink-muted border-border'
                    : saveState === 'conflict' || saveState === 'error'
                      ? 'bg-status-err-bg text-status-err border-status-err/30'
                      : 'bg-status-warn-bg text-status-warn border-amber-rule'
              }`}
            >
              {saveState === 'saved' && <Check className="w-3 h-3" />}
              {saveState === 'saving' && 'Saving…'}
              {saveState === 'saved' && `Saved${activePage ? ` · r${activePage.revision_number}` : ''}`}
              {saveState === 'unsaved' && 'Unsaved changes'}
              {saveState === 'conflict' && 'Revision conflict'}
              {saveState === 'error' && 'Save error'}
            </span>

            <button
              type="button"
              onClick={() => setTemplatesOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer"
            >
              <LayoutTemplate className="w-3.5 h-3.5" /> Templates
            </button>
            <button
              type="button"
              onClick={() => {
                setIllustrationPickerReplaceId(null);
                setIllustrationPickerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" /> Illustrations
            </button>
            <button
              type="button"
              disabled={!activePage}
              onClick={() => void openVersionsDrawer()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer disabled:opacity-40"
            >
              <History className="w-3.5 h-3.5" /> Versions
            </button>
            <button
              type="button"
              onClick={() => setActiveNav('cover')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer"
            >
              Cover
            </button>
            <button
              type="button"
              onClick={() => setActiveNav('pdf')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer"
            >
              Export PDF
            </button>
            <button
              type="button"
              disabled={!activePage || saveState === 'saving'}
              onClick={() => {
                if (!activePage) return;
                if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
                void persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-ink text-paper hover:opacity-90 cursor-pointer disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" /> Save
            </button>
          </div>
        </div>

        {/* Canvas Controls Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={history.past.length === 0}
              onClick={handleUndo}
              title="Undo (Ctrl/Cmd+Z)"
              className="p-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={history.future.length === 0}
              onClick={handleRedo}
              title="Redo (Ctrl/Cmd+Shift+Z)"
              className="p-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <div className="relative ml-1">
              <button
                type="button"
                disabled={!activePage}
                onClick={(e) => {
                  e.stopPropagation();
                  setAddElementOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-ink bg-ivory hover:bg-ivory-deep font-medium cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" /> Add Element
              </button>
              {addElementOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full mt-1 w-56 max-h-80 overflow-y-auto bg-paper border border-border-strong rounded-md shadow-md z-40 p-1 grid grid-cols-1 gap-0.5"
                >
                  {DESIGNER_ELEMENT_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleAddElement(t)}
                      className="text-left px-2.5 py-1.5 rounded text-xs hover:bg-ivory-deep text-ink cursor-pointer"
                    >
                      {ELEMENT_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPanMode((v) => !v)}
              title="Pan canvas tool"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded border cursor-pointer ${
                panMode ? 'bg-ink text-paper border-ink' : 'bg-ivory border-border text-ink-muted hover:text-ink'
              }`}
            >
              <Hand className="w-3.5 h-3.5" /> Pan
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['Rulers', showRulers, () => setShowRulers((v) => !v), Ruler],
                ['Grid', showGrid, () => setShowGrid((v) => !v), Grid3x3],
                ['Snap', enableSnap, () => setEnableSnap((v) => !v), Magnet],
                ['Bleed', showBleed, () => setShowBleed((v) => !v), Layers],
                ['Margins', showMargins, () => setShowMargins((v) => !v), ShieldCheck],
                ['Guides', showGuides, () => setShowGuides((v) => !v), Eye],
              ] as const
            ).map(([label, active, toggle, Icon]) => (
              <button
                key={label}
                type="button"
                onClick={toggle}
                title={`Toggle ${label}`}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                  active ? 'bg-ivory-deep border-border-strong text-ink font-medium' : 'bg-paper border-border text-ink-muted'
                }`}
              >
                <Icon className="w-3 h-3" /> {label}
              </button>
            ))}

            <div className="flex items-center gap-1 ml-1 border border-border rounded bg-ivory px-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}
                className="p-1 hover:text-ink cursor-pointer"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[11px] tabular-nums w-11 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.1) * 100) / 100))}
                className="p-1 hover:text-ink cursor-pointer"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFitZoom}
                className="p-1 hover:text-ink cursor-pointer border-l border-border pl-1.5"
                title="Fit page to screen"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Unsaved Recovery Banner */}
      {recoveryCandidate && activePage && recoveryCandidate.pageId === activePage.id && (
        <div className="bg-status-warn-bg border border-amber-rule rounded-md px-4 py-2.5 text-xs text-status-warn flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Unsaved recovery snapshot found from {formatRelativeDate(recoveryCandidate.savedAt)}. Restore those edits?
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                commitElements(recoveryCandidate.elements, true);
                if (Object.keys(recoveryCandidate.pagePatch).length > 0) {
                  handleUpdatePage(recoveryCandidate.pagePatch);
                }
                setRecoveryCandidate(null);
                showNotice('success', 'Recovered unsaved local edits.');
              }}
              className="px-2.5 py-1 rounded bg-ink text-paper cursor-pointer"
            >
              Restore edits
            </button>
            <button
              type="button"
              onClick={() => {
                clearLocalRecoverySnapshot(recoveryCandidate.pageId);
                setRecoveryCandidate(null);
              }}
              className="px-2.5 py-1 rounded border border-amber-rule bg-paper cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Save Error Banner */}
      {saveState === 'error' && saveErrorText && (
        <div className="bg-status-err-bg border border-status-err/30 rounded-md px-4 py-2.5 text-xs text-status-err flex items-center justify-between gap-2">
          <span>Autosave failed: {saveErrorText}. Your edits remain safe in local recovery storage.</span>
          <button
            type="button"
            onClick={() => {
              if (activePage) void persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty);
            }}
            className="px-2.5 py-1 rounded bg-status-err text-paper cursor-pointer shrink-0"
          >
            Retry Save
          </button>
        </div>
      )}

      {/* Main 3-Panel Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)_286px] gap-4 items-stretch min-h-[640px]">
        {/* LEFT PANEL — PAGES */}
        <aside className="bg-paper border border-border rounded-lg flex flex-col overflow-hidden max-h-[760px]">
          <div className="p-3 border-b border-border space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                Pages ({pages.length})
              </span>
              <button
                type="button"
                onClick={() => void handleCreatePage()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-ink text-paper text-[11px] cursor-pointer"
              >
                <FilePlus2 className="w-3 h-3" /> Add
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pageSearch}
                onChange={(e) => setPageSearch(e.target.value)}
                placeholder="Search pages…"
                className="w-full pl-8 pr-2 py-1.5 text-xs bg-ivory border border-border rounded"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <select
                value={pageTypeFilter}
                onChange={(e) => setPageTypeFilter(e.target.value)}
                className="px-1.5 py-1 bg-ivory border border-border rounded"
              >
                <option value="all">All types</option>
                {PAGE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <select
                value={pageStatusFilter}
                onChange={(e) => setPageStatusFilter(e.target.value)}
                className="px-1.5 py-1 bg-ivory border border-border rounded"
              >
                <option value="all">All statuses</option>
                {(Object.keys(PAGE_STATUS_LABELS) as PageApprovalStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {PAGE_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>

            {checkedPageIds.length > 0 && (
              <div className="p-2 rounded bg-ivory-deep border border-border space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between font-medium text-ink">
                  <span>{checkedPageIds.length} selected</span>
                  <button
                    type="button"
                    onClick={() => setCheckedPageIds([])}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('duplicate')}
                    className="px-2 py-1 rounded border border-border bg-paper hover:border-ink cursor-pointer"
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkAction('set_status', 'approved')}
                    className="px-2 py-1 rounded border border-border bg-paper hover:border-ink cursor-pointer"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDeleteOpen(true)}
                    className="px-2 py-1 rounded border border-status-err/30 bg-status-err-bg text-status-err cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {loading && pages.length === 0 ? (
              <p className="text-xs text-ink-muted text-center py-8">Loading pages…</p>
            ) : filteredPages.length === 0 ? (
              <div className="text-center py-8 px-3 space-y-2 text-xs text-ink-muted">
                <p>{pages.length === 0 ? 'No pages yet.' : 'No matching pages.'}</p>
                {pages.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setTemplatesOpen(true)}
                    className="px-3 py-1.5 rounded border border-ink text-ink cursor-pointer"
                  >
                    Start from template
                  </button>
                )}
              </div>
            ) : (
              filteredPages.map((pg) => {
                const isActive = pg.id === activePageId;
                const isChecked = checkedPageIds.includes(pg.id);
                const pageEls = isActive ? displayedElements : (elementsByPage[pg.id] ?? []);
                const pgGeom = getPageGeometryPt(getBookSpec(activeBook), pg.page_number, pg.bleed_enabled);
                const thumbZoom = 66 / (pgGeom.trimWidthPt * (96 / 72));
                const idx = pages.findIndex((p) => p.id === pg.id);

                return (
                  <div
                    key={pg.id}
                    onClick={() => void handleSelectPage(pg.id)}
                    className={`rounded-md border p-2 cursor-pointer transition-colors ${
                      isActive ? 'bg-ivory border-ink' : 'bg-paper border-border hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCheckedPageIds((prev) =>
                            isChecked ? prev.filter((id) => id !== pg.id) : [...prev, pg.id],
                          );
                        }}
                        className="mt-0.5 text-ink-muted hover:text-ink cursor-pointer shrink-0"
                        title="Select for bulk action"
                      >
                        {isChecked ? <CheckSquare className="w-3.5 h-3.5 text-ink" /> : <Square className="w-3.5 h-3.5" />}
                      </button>

                      {/* Mini Live Thumbnail */}
                      <div
                        className="relative shrink-0 border border-border-strong bg-white overflow-hidden shadow-xs"
                        style={{
                          width: `${ptToScreenPx(pgGeom.trimWidthPt, thumbZoom)}px`,
                          height: `${ptToScreenPx(pgGeom.trimHeightPt, thumbZoom)}px`,
                          backgroundColor: String(pg.background_spec?.backgroundColor ?? '#ffffff'),
                        }}
                      >
                        {[...pageEls]
                          .filter((el) => el.visible)
                          .sort((a, b) => a.z_index - b.z_index)
                          .map((el) => (
                            <div
                              key={el.id}
                              style={{
                                position: 'absolute',
                                left: `${ptToScreenPx(el.x, thumbZoom)}px`,
                                top: `${ptToScreenPx(el.y, thumbZoom)}px`,
                                width: `${ptToScreenPx(el.width, thumbZoom)}px`,
                                height: `${ptToScreenPx(el.height, thumbZoom)}px`,
                                transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                              }}
                            >
                              <ElementRenderer
                                element={el}
                                zoom={thumbZoom}
                                illustrationsById={illustrationsById}
                                compact
                              />
                            </div>
                          ))}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                            p.{pg.page_number}
                          </span>
                          {dirtyPageIds.has(pg.id) && (
                            <span
                              title="Unsaved changes"
                              className="w-2 h-2 rounded-full bg-amber-deep shrink-0"
                            />
                          )}
                        </div>
                        <p className="text-xs font-medium text-ink truncate">{pg.title || 'Untitled'}</p>
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-[10px] text-ink-muted capitalize">
                            {pg.page_type.replace(/_/g, ' ')}
                          </span>
                          <span className={`text-[9px] px-1 py-0.5 rounded border ${statusPillClass(pg.approval_status)}`}>
                            {PAGE_STATUS_LABELS[pg.approval_status]}
                          </span>
                        </div>

                        <div
                          className="flex items-center gap-0.5 pt-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={idx <= 0}
                            onClick={() => void handleMovePageOrder(pg.id, -1)}
                            title="Move up"
                            className="p-1 rounded hover:bg-ivory-deep disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx >= pages.length - 1}
                            onClick={() => void handleMovePageOrder(pg.id, 1)}
                            title="Move down"
                            className="p-1 rounded hover:bg-ivory-deep disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDuplicatePage(pg.id)}
                            title="Duplicate page"
                            className="p-1 rounded hover:bg-ivory-deep cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePageId(pg.id)}
                            title="Delete page"
                            className="p-1 rounded hover:bg-status-err-bg text-status-err cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* CENTER PANEL — DESIGN CANVAS */}
        <section
          ref={viewportRef}
          onPointerDown={(e) => {
            if (panMode || e.button === 1) {
              interactionRef.current = {
                mode: 'pan',
                startX: e.clientX,
                startY: e.clientY,
                originScrollLeft: viewportRef.current?.scrollLeft ?? 0,
                originScrollTop: viewportRef.current?.scrollTop ?? 0,
              };
            } else if (e.target === e.currentTarget) {
              setSelectedIds([]);
              setEditingTextId(null);
            }
          }}
          className={`bg-ivory-deep border border-border rounded-lg overflow-auto relative min-h-[540px] max-h-[760px] flex items-start justify-center p-10 ${
            panMode ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          {!activePage ? (
            <div className="m-auto text-center space-y-3 max-w-sm">
              <LayoutTemplate className="w-10 h-10 mx-auto text-ink-muted opacity-60" />
              <h2 className="font-display text-xl text-ink">Create your first page</h2>
              <p className="text-xs text-ink-muted">
                Start from one of 11 structured KDP-aware templates or a blank canvas.
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setTemplatesOpen(true)}
                  className="px-3.5 py-2 rounded bg-ink text-paper text-xs font-medium cursor-pointer"
                >
                  Browse Templates
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreatePage()}
                  className="px-3.5 py-2 rounded border border-border bg-paper text-xs font-medium cursor-pointer"
                >
                  Blank Page
                </button>
              </div>
            </div>
          ) : (
            <div
              className="relative select-none shrink-0"
              style={{
                paddingTop: showRulers ? '22px' : 0,
                paddingLeft: showRulers ? '22px' : 0,
              }}
            >
              {/* Horizontal Inch Ruler */}
              {showRulers && (
                <div
                  className="absolute top-0 bg-paper border-b border-r border-border font-mono text-[9px] text-ink-muted overflow-hidden"
                  style={{
                    left: '22px',
                    width: `${canvasWidthPx}px`,
                    height: '22px',
                  }}
                >
                  {Array.from({ length: inchTicks + 1 }).map((_, inch) => (
                    <div
                      key={inch}
                      className="absolute top-0 h-full border-l border-border-strong pl-0.5 pt-0.5"
                      style={{ left: `${trimOffsetX + ptToScreenPx(inToPt(inch), zoom)}px` }}
                    >
                      {inch}&quot;
                    </div>
                  ))}
                </div>
              )}

              {/* Vertical Inch Ruler */}
              {showRulers && (
                <div
                  className="absolute left-0 bg-paper border-r border-b border-border font-mono text-[9px] text-ink-muted overflow-hidden"
                  style={{
                    top: '22px',
                    width: '22px',
                    height: `${canvasHeightPx}px`,
                  }}
                >
                  {Array.from({ length: inchTicksV + 1 }).map((_, inch) => (
                    <div
                      key={inch}
                      className="absolute left-0 w-full border-t border-border-strong pl-0.5"
                      style={{ top: `${trimOffsetY + ptToScreenPx(inToPt(inch), zoom)}px` }}
                    >
                      {inch}
                    </div>
                  ))}
                </div>
              )}

              {/* Actual PDF Page Surface (Trim + Bleed) */}
              <div
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setSelectedIds([]);
                    setEditingTextId(null);
                  }
                }}
                className="relative shadow-md border border-border-strong overflow-visible"
                style={{
                  width: `${canvasWidthPx}px`,
                  height: `${canvasHeightPx}px`,
                  backgroundColor: String(activePage.background_spec?.backgroundColor ?? '#ffffff'),
                  backgroundImage: showGrid
                    ? `linear-gradient(to right, rgba(31,29,26,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(31,29,26,0.06) 1px, transparent 1px)`
                    : undefined,
                  backgroundSize: showGrid ? `${gridPx}px ${gridPx}px` : undefined,
                  backgroundPosition: `${trimOffsetX}px ${trimOffsetY}px`,
                }}
              >
                {/* Bleed Boundary Overlay */}
                {showBleed && geom.bleedPt > 0 && (
                  <div
                    className="pointer-events-none absolute border border-dashed border-status-err/60"
                    style={{
                      left: `${trimOffsetX}px`,
                      top: `${trimOffsetY}px`,
                      width: `${ptToScreenPx(geom.trimWidthPt, zoom)}px`,
                      height: `${ptToScreenPx(geom.trimHeightPt, zoom)}px`,
                      zIndex: 5000,
                    }}
                  >
                    <span className="absolute -top-4 left-1 font-mono text-[9px] text-status-err bg-paper/90 px-1 rounded">
                      Trim ({geom.trimWidthIn}&quot;×{geom.trimHeightIn}&quot;)
                    </span>
                  </div>
                )}

                {/* Safe Margin & Gutter Overlay */}
                {showMargins && (
                  <>
                    <div
                      className="pointer-events-none absolute bg-amber-rule/15"
                      style={{
                        top: `${trimOffsetY}px`,
                        left: geom.isOddPage
                          ? `${trimOffsetX}px`
                          : `${trimOffsetX + ptToScreenPx(geom.trimWidthPt - geom.rightMarginPt, zoom)}px`,
                        width: `${ptToScreenPx(geom.isOddPage ? geom.leftMarginPt : geom.rightMarginPt, zoom)}px`,
                        height: `${ptToScreenPx(geom.trimHeightPt, zoom)}px`,
                        zIndex: 4990,
                      }}
                    />
                    <div
                      className="pointer-events-none absolute border border-dashed border-status-ok/70"
                      style={{
                        left: `${trimOffsetX + ptToScreenPx(geom.safeRectPt.x, zoom)}px`,
                        top: `${trimOffsetY + ptToScreenPx(geom.safeRectPt.y, zoom)}px`,
                        width: `${ptToScreenPx(geom.safeRectPt.width, zoom)}px`,
                        height: `${ptToScreenPx(geom.safeRectPt.height, zoom)}px`,
                        zIndex: 4995,
                      }}
                    />
                  </>
                )}

                {/* Dynamic Snap Guides */}
                {activeSnapGuides.map((g, idx) =>
                  g.orientation === 'vertical' ? (
                    <div
                      key={idx}
                      className="pointer-events-none absolute top-0 bottom-0 border-l border-amber-deep"
                      style={{
                        left: `${trimOffsetX + ptToScreenPx(g.positionPt, zoom)}px`,
                        zIndex: 6000,
                      }}
                    />
                  ) : (
                    <div
                      key={idx}
                      className="pointer-events-none absolute left-0 right-0 border-t border-amber-deep"
                      style={{
                        top: `${trimOffsetY + ptToScreenPx(g.positionPt, zoom)}px`,
                        zIndex: 6000,
                      }}
                    />
                  ),
                )}

                {/* Structured Page Elements */}
                {[...displayedElements]
                  .filter((el) => el.visible)
                  .sort((a, b) => a.z_index - b.z_index)
                  .map((el) => {
                    const isSelected = selectedIds.includes(el.id);
                    const isInlineEdit = editingTextId === el.id;
                    const leftPx = trimOffsetX + ptToScreenPx(el.x, zoom);
                    const topPx = trimOffsetY + ptToScreenPx(el.y, zoom);
                    const widthPx = ptToScreenPx(el.width, zoom);
                    const heightPx = ptToScreenPx(el.height, zoom);

                    return (
                      <div
                        key={el.id}
                        style={{
                          position: 'absolute',
                          left: `${leftPx}px`,
                          top: `${topPx}px`,
                          width: `${widthPx}px`,
                          height: `${heightPx}px`,
                          transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                          zIndex: isSelected ? 4000 + el.z_index : 10 + el.z_index,
                          cursor: panMode ? 'grab' : el.locked ? 'not-allowed' : 'move',
                        }}
                        className={`group ${
                          isSelected
                            ? 'ring-2 ring-amber-deep'
                            : 'hover:ring-1 hover:ring-ink/40'
                        }`}
                        onPointerDown={(e) => {
                          if (panMode || isInlineEdit || e.button !== 0) return;
                          e.stopPropagation();
                          setContextMenu(null);
                          let nextSelected: string[];
                          if (e.shiftKey) {
                            nextSelected = isSelected
                              ? selectedIds.filter((id) => id !== el.id)
                              : [...selectedIds, el.id];
                          } else if (el.group_id) {
                            nextSelected = elementsDraftRef.current
                              .filter((item) => item.group_id === el.group_id)
                              .map((item) => item.id);
                          } else {
                            nextSelected = isSelected ? selectedIds : [el.id];
                          }
                          setSelectedIds(nextSelected);

                          if (!el.locked) {
                            const origins: Record<string, { x: number; y: number }> = {};
                            for (const item of elementsDraftRef.current) {
                              if (nextSelected.includes(item.id) && !item.locked) {
                                origins[item.id] = { x: item.x, y: item.y };
                              }
                            }
                            if (Object.keys(origins).length > 0) {
                              interactionRef.current = {
                                mode: 'move',
                                startX: e.clientX,
                                startY: e.clientY,
                                origins,
                              };
                            }
                          }
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (
                            !el.locked &&
                            TEXT_BEARING_ELEMENT_TYPES.has(el.element_type) &&
                            typeof el.content?.text === 'string'
                          ) {
                            setEditingTextId(el.id);
                            setSelectedIds([el.id]);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedIds((curr) => (curr.includes(el.id) ? curr : [el.id]));
                          setContextMenu({ x: e.clientX, y: e.clientY, elementId: el.id });
                        }}
                      >
                        {isInlineEdit ? (
                          <textarea
                            autoFocus
                            value={String(el.content?.text ?? '')}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              const next = elementsDraftRef.current.map((item) =>
                                item.id === el.id
                                  ? { ...item, content: { ...(item.content ?? {}), text: nextVal } }
                                  : item,
                              );
                              commitElements(next, false);
                            }}
                            onBlur={() => setEditingTextId(null)}
                            className="w-full h-full bg-paper/95 text-ink p-1 border border-amber-deep resize-none focus:outline-none"
                            style={{
                              fontSize: `${Math.max(9, ptToScreenPx(Number(el.style?.fontSize ?? 12), zoom))}px`,
                              fontFamily: el.style?.fontFamily ?? 'Plus Jakarta Sans',
                            }}
                          />
                        ) : (
                          <ElementRenderer
                            element={el}
                            zoom={zoom}
                            illustrationsById={illustrationsById}
                          />
                        )}

                        {/* Lock badge */}
                        {el.locked && (
                          <div className="absolute -top-2 -right-2 bg-ink text-paper rounded-full p-0.5 pointer-events-none">
                            <Lock className="w-2.5 h-2.5" />
                          </div>
                        )}

                        {/* Selection resize & rotate handles */}
                        {isSelected && selectedIds.length === 1 && !el.locked && !isInlineEdit && (
                          <>
                            {RESIZE_HANDLES.map((h) => (
                              <div
                                key={h.key}
                                className={`absolute w-2.5 h-2.5 bg-paper border-2 border-amber-deep rounded-xs ${h.className}`}
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  const keepRatio =
                                    el.element_type === 'image' &&
                                    el.content?.preserve_aspect_ratio !== false &&
                                    el.height > 0;
                                  interactionRef.current = {
                                    mode: 'resize',
                                    handle: h.key,
                                    elementId: el.id,
                                    startX: e.clientX,
                                    startY: e.clientY,
                                    origin: { x: el.x, y: el.y, width: el.width, height: el.height },
                                    aspectRatio: keepRatio ? el.width / el.height : null,
                                  };
                                }}
                              />
                            ))}
                            <div
                              title="Drag to rotate (Shift = 15° steps)"
                              className="absolute -top-6 left-1/2 -translate-x-1/2 w-3.5 h-3.5 bg-amber-deep border border-paper rounded-full cursor-grab"
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.parentElement!.getBoundingClientRect();
                                const cx = rect.left + rect.width / 2;
                                const cy = rect.top + rect.height / 2;
                                const startAngle =
                                  (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
                                interactionRef.current = {
                                  mode: 'rotate',
                                  elementId: el.id,
                                  centerScreenX: cx,
                                  centerScreenY: cy,
                                  startAngleDeg: startAngle,
                                  originRotation: el.rotation ?? 0,
                                };
                              }}
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </section>

        {/* RIGHT PANEL — PROPERTIES INSPECTOR */}
        <div className="max-h-[760px]">
          <InspectorPanel
            page={activePage}
            elements={displayedElements}
            selectedIds={selectedIds}
            geometry={geom}
            validationReport={validationReport}
            onSelectIds={setSelectedIds}
            onUpdateElement={handleUpdateElement}
            onUpdatePage={handleUpdatePage}
            onAlign={handleAlign}
            onDistribute={handleDistribute}
            onLayerOrder={handleLayerOrder}
            onGroup={handleGroup}
            onUngroup={handleUngroup}
            onDeleteSelected={handleDeleteSelected}
            onOpenIllustrationPicker={() => {
              setIllustrationPickerReplaceId(selectedIds.length === 1 ? selectedIds[0] : null);
              setIllustrationPickerOpen(true);
            }}
          />
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 bg-paper border border-border-strong rounded-md shadow-lg p-1 text-xs"
        >
          <button type="button" onClick={handleCopy} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer">
            <Copy className="w-3.5 h-3.5" /> Copy
          </button>
          <button type="button" onClick={handlePaste} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer">
            <ClipboardPaste className="w-3.5 h-3.5" /> Paste
          </button>
          <button type="button" onClick={handleDuplicateSelected} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer">
            <Copy className="w-3.5 h-3.5" /> Duplicate
          </button>
          <div className="my-1 border-t border-border" />
          <button type="button" onClick={() => handleLayerOrder('bring_to_front')} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer">
            Bring to Front
          </button>
          <button type="button" onClick={() => handleLayerOrder('send_to_back')} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer">
            Send to Back
          </button>
          <button
            type="button"
            onClick={() => {
              const target = elementsDraftRef.current.find((e) => e.id === contextMenu.elementId);
              if (target) handleUpdateElement(target.id, { locked: !target.locked });
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer"
          >
            {elementsDraftRef.current.find((e) => e.id === contextMenu.elementId)?.locked ? (
              <>
                <Unlock className="w-3.5 h-3.5" /> Unlock
              </>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5" /> Lock
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              const target = elementsDraftRef.current.find((e) => e.id === contextMenu.elementId);
              if (target) handleUpdateElement(target.id, { visible: !target.visible });
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-ivory-deep cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" /> Hide
          </button>
          <div className="my-1 border-t border-border" />
          <button
            type="button"
            onClick={handleDeleteSelected}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-status-err-bg text-status-err cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
        </div>
      )}

      {/* Templates Modal */}
      {templatesOpen && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-paper border border-border-strong rounded-lg w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl text-ink">Structured Page Templates</h2>
                <p className="text-xs text-ink-muted">
                  11 built-in KDP-aware layouts plus your saved reusable custom templates.
                </p>
              </div>
              <button type="button" onClick={() => setTemplatesOpen(false)} className="p-1.5 hover:bg-ivory-deep rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {activePage && (
                <div className="p-4 rounded-md border border-border bg-ivory space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-amber-deep">
                    Save Current Page as Reusable Template
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={customTemplateName}
                      onChange={(e) => setCustomTemplateName(e.target.value)}
                      placeholder="Template name"
                      className="px-2.5 py-1.5 bg-paper border border-border rounded text-xs"
                    />
                    <input
                      type="text"
                      value={customTemplateDesc}
                      onChange={(e) => setCustomTemplateDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      className="px-2.5 py-1.5 bg-paper border border-border rounded text-xs"
                    />
                    <button
                      type="button"
                      disabled={!customTemplateName.trim()}
                      onClick={() => void handleSaveAsCustomTemplate()}
                      className="px-3 py-1.5 rounded bg-ink text-paper text-xs font-medium disabled:opacity-40 cursor-pointer"
                    >
                      Save Template
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                  Built-In Templates ({BUILTIN_PAGE_TEMPLATES.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {BUILTIN_PAGE_TEMPLATES.map((tpl) => (
                    <div key={tpl.key} className="p-3.5 rounded-md border border-border bg-ivory flex flex-col gap-2">
                      <div>
                        <p className="text-sm font-semibold text-ink">{tpl.name}</p>
                        <p className="text-[11px] text-ink-muted mt-0.5 leading-snug">{tpl.description}</p>
                      </div>
                      <div className="mt-auto flex items-center gap-1.5 pt-2">
                        <button
                          type="button"
                          onClick={() => void applyTemplateToPage({ kind: 'builtin', template: tpl }, 'new')}
                          className="flex-1 px-2 py-1.5 rounded bg-ink text-paper text-[11px] cursor-pointer"
                        >
                          New Page
                        </button>
                        {activePage && (
                          <button
                            type="button"
                            onClick={() => setPendingApplyTemplate({ kind: 'builtin', template: tpl })}
                            className="px-2 py-1.5 rounded border border-border bg-paper text-[11px] hover:border-ink cursor-pointer"
                          >
                            Replace
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {customTemplates.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                    Saved Custom Templates ({customTemplates.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {customTemplates.map((tpl) => (
                      <div key={tpl.id} className="p-3.5 rounded-md border border-border bg-ivory flex flex-col gap-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-ink">{tpl.name}</p>
                            <p className="text-[11px] text-ink-muted">
                              {tpl.trim_size} · {tpl.layout_schema.elements?.length ?? 0} elements
                            </p>
                          </div>
                          {!tpl.is_system && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTemplateId(tpl.id)}
                              className="p-1 text-status-err hover:bg-status-err-bg rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => void applyTemplateToPage({ kind: 'custom', template: tpl }, 'new')}
                            className="flex-1 px-2 py-1.5 rounded bg-ink text-paper text-[11px] cursor-pointer"
                          >
                            New Page
                          </button>
                          {activePage && (
                            <button
                              type="button"
                              onClick={() => setPendingApplyTemplate({ kind: 'custom', template: tpl })}
                              className="px-2 py-1.5 rounded border border-border bg-paper text-[11px] hover:border-ink cursor-pointer"
                            >
                              Replace
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Illustration Picker Modal */}
      {illustrationPickerOpen && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-paper border border-border-strong rounded-lg w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl text-ink">
                  {illustrationPickerReplaceId ? 'Replace Illustration' : 'Insert from Illustration Lab'}
                </h2>
                <p className="text-xs text-ink-muted">
                  Inserts a linked reference preserving provenance &amp; version. Original assets are never overwritten.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIllustrationPickerOpen(false);
                  setIllustrationPickerReplaceId(null);
                }}
                className="p-1.5 hover:bg-ivory-deep rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-border flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={illSearch}
                onChange={(e) => setIllSearch(e.target.value)}
                placeholder="Search illustrations…"
                className="flex-1 min-w-[180px] px-2.5 py-1.5 bg-ivory border border-border rounded"
              />
              <select
                value={illStatusFilter}
                onChange={(e) => setIllStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-ivory border border-border rounded"
              >
                <option value="all">All statuses</option>
                <option value="approved">Approved only</option>
                <option value="in_review">In review</option>
                <option value="draft">Draft</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setIllustrationPickerOpen(false);
                  setActiveNav('illustrations');
                }}
                className="px-2.5 py-1.5 rounded border border-border bg-ivory hover:bg-ivory-deep cursor-pointer"
              >
                Open Illustration Lab
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {filteredIllustrations.length === 0 ? (
                <p className="text-center text-sm text-ink-muted py-12">
                  No matching illustrations found for this book. Upload or generate assets in Illustration Lab first.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredIllustrations.map((ill) => {
                    const src = ill.signed_url || ill.local_preview_url || null;
                    return (
                      <button
                        key={ill.id}
                        type="button"
                        onClick={() => handleSelectIllustration(ill)}
                        className="text-left rounded-md border border-border bg-ivory hover:border-ink overflow-hidden flex flex-col cursor-pointer"
                      >
                        <div className="aspect-square bg-paper flex items-center justify-center overflow-hidden border-b border-border">
                          {src ? (
                            <img src={src} alt={ill.title} className="w-full h-full object-contain" />
                          ) : (
                            <ImageIcon className="w-8 h-8 text-ink-muted opacity-40" />
                          )}
                        </div>
                        <div className="p-2.5 space-y-1 text-[11px]">
                          <p className="font-medium text-ink truncate">{ill.title}</p>
                          <p className="font-mono text-[10px] text-ink-muted">
                            v{ill.version_number} · {ill.provenance.replace(/_/g, ' ')}
                            {ill.width_px && ill.height_px ? ` · ${ill.width_px}×${ill.height_px}` : ''}
                          </p>
                          <span className="inline-block px-1.5 py-0.5 rounded bg-ivory-deep border border-border text-[9px] capitalize">
                            {ill.approval_status}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Version History Drawer */}
      {versionsOpen && activePage && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex justify-end" role="dialog" aria-modal="true">
          <div className="bg-paper border-l border-border-strong w-full max-w-md h-full flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl text-ink">Page Version History</h2>
                <p className="text-xs text-ink-muted">
                  p.{activePage.page_number} · {activePage.title} (immutable snapshots)
                </p>
              </div>
              <button type="button" onClick={() => setVersionsOpen(false)} className="p-1.5 hover:bg-ivory-deep rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-border bg-ivory space-y-2 text-xs">
              <p className="font-mono text-[10px] uppercase tracking-wider text-amber-deep">
                Create Manual Snapshot
              </p>
              <input
                type="text"
                value={newVersionLabel}
                onChange={(e) => setNewVersionLabel(e.target.value)}
                placeholder="Snapshot label (e.g. Before typography pass)"
                className="w-full px-2.5 py-1.5 bg-paper border border-border rounded"
              />
              <input
                type="text"
                value={newVersionSummary}
                onChange={(e) => setNewVersionSummary(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full px-2.5 py-1.5 bg-paper border border-border rounded"
              />
              <button
                type="button"
                disabled={!newVersionLabel.trim()}
                onClick={() => void handleCreateVersion()}
                className="w-full px-3 py-1.5 rounded bg-ink text-paper font-medium disabled:opacity-40 cursor-pointer"
              >
                Save Snapshot
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
              {versionsLoading ? (
                <p className="text-center text-ink-muted py-6">Loading versions…</p>
              ) : versions.length === 0 ? (
                <p className="text-center text-ink-muted py-6">
                  No snapshots yet. Save a snapshot to lock in a restore point.
                </p>
              ) : (
                versions.map((ver) => {
                  const isComparing = compareVersionId === ver.id;
                  const diff = isComparing
                    ? diffPageSnapshots(
                        {
                          page: ver.snapshot.page as unknown as Record<string, unknown>,
                          elements: ver.snapshot.elements,
                        },
                        {
                          page: activePage as unknown as Record<string, unknown>,
                          elements: elementsDraftRef.current,
                        },
                      )
                    : null;
                  return (
                    <div key={ver.id} className="p-3 rounded-md border border-border bg-ivory space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-ink">
                            v{ver.version_number} · {ver.label}
                          </p>
                          <p className="font-mono text-[10px] text-ink-muted">
                            {ver.version_kind.replace(/_/g, ' ')} · {ver.element_count} elements ·{' '}
                            {formatRelativeDate(ver.created_at)}
                          </p>
                        </div>
                      </div>
                      {ver.summary && <p className="text-ink-muted">{ver.summary}</p>}
                      {diff && (
                        <div className="p-2 rounded bg-paper border border-border font-mono text-[10px] text-ink">
                          vs Current: {diff.summary}
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setCompareVersionId(isComparing ? null : ver.id)}
                          className="px-2.5 py-1 rounded border border-border bg-paper hover:border-ink cursor-pointer"
                        >
                          {isComparing ? 'Hide diff' : 'Compare'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRestoreVersionId(ver.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-ink text-paper cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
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

      {/* Optimistic Concurrency Conflict Resolution Modal */}
      {conflictPayload && activePage && (
        <div className="fixed inset-0 z-50 bg-ink/45 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-paper border border-border-strong rounded-lg w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="space-y-1">
              <h2 className="font-display text-xl text-ink">Concurrent Edit Conflict</h2>
              <p className="text-xs text-ink-muted leading-relaxed">
                {conflictPayload.message}
              </p>
            </div>
            <div className="flex flex-col gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (conflictPayload.currentPage) {
                    setPages((prev) =>
                      prev.map((p) => (p.id === conflictPayload.currentPage!.id ? conflictPayload.currentPage! : p)),
                    );
                  }
                  setElementsByPage((prev) => ({
                    ...prev,
                    [activePage.id]: conflictPayload.currentElements,
                  }));
                  setHistory(resetHistory(history, conflictPayload.currentElements));
                  setPagePatchDirty({});
                  clearLocalRecoverySnapshot(activePage.id);
                  setConflictPayload(null);
                  setSaveState('saved');
                  showNotice('info', 'Reloaded latest saved revision.');
                }}
                className="w-full px-3 py-2 rounded bg-ink text-paper font-medium cursor-pointer"
              >
                Reload Latest Version (discard local edits)
              </button>
              <button
                type="button"
                onClick={() => {
                  void persistCurrentPage(activePage, elementsDraftRef.current, pagePatchDirty, {
                    forceOverwrite: true,
                  });
                }}
                className="w-full px-3 py-2 rounded border border-status-err/40 bg-status-err-bg text-status-err font-medium cursor-pointer"
              >
                Overwrite Server with My Edits
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={Boolean(confirmDeletePageId)}
        title="Delete page?"
        description="This removes the page and its elements and renumbers the remaining pages. This cannot be undone."
        confirmLabel="Delete page"
        destructive
        onConfirm={() => void handleConfirmDeletePage()}
        onCancel={() => setConfirmDeletePageId(null)}
      />

      <ConfirmDialog
        open={confirmBulkDeleteOpen}
        title={`Delete ${checkedPageIds.length} selected pages?`}
        description="Selected pages and their elements will be permanently removed and remaining pages will be renumbered."
        confirmLabel="Delete selected"
        destructive
        onConfirm={() => {
          setConfirmBulkDeleteOpen(false);
          void handleBulkAction('delete');
        }}
        onCancel={() => setConfirmBulkDeleteOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingApplyTemplate)}
        title="Replace current page layout?"
        description="Applying this template will replace all current elements on the active page. You can undo with Ctrl/Cmd+Z or save a snapshot first."
        confirmLabel="Replace layout"
        destructive
        onConfirm={() => {
          if (pendingApplyTemplate) void applyTemplateToPage(pendingApplyTemplate, 'replace');
        }}
        onCancel={() => setPendingApplyTemplate(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteTemplateId)}
        title="Delete custom template?"
        description="This removes the saved reusable template from your account. Existing pages created from it are unaffected."
        confirmLabel="Delete template"
        destructive
        onConfirm={() => void handleConfirmDeleteTemplate()}
        onCancel={() => setConfirmDeleteTemplateId(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmRestoreVersionId)}
        title="Restore this page snapshot?"
        description="An automatic recovery snapshot of the current page will be saved first so no work is lost."
        confirmLabel="Restore snapshot"
        onConfirm={() => void handleConfirmRestoreVersion()}
        onCancel={() => setConfirmRestoreVersionId(null)}
      />
    </div>
  );
}
