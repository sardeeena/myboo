import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  CheckCircle2,
  Eye,
  EyeOff,
  Group,
  Image as ImageIcon,
  Layers,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import {
  detectTextOverflow,
  type AlignMode,
  type DesignerElement,
  type LayerOrderAction,
  type PageGeometryPt,
  type PageLayoutValidationReport,
} from '../../../shared/pageDesignerSchemas.ts';
import {
  DESIGNER_FONT_FAMILIES,
  ELEMENT_TYPE_LABELS,
  PAGE_STATUS_LABELS,
  PAGE_TYPES,
  type BookPageRecord,
  type PageApprovalStatus,
} from '../../types/phase6.ts';
import { useState } from 'react';

type InspectorTab = 'properties' | 'page' | 'layers' | 'kdp';

interface InspectorPanelProps {
  page: BookPageRecord | null;
  elements: DesignerElement[];
  selectedIds: string[];
  geometry: PageGeometryPt;
  validationReport: PageLayoutValidationReport | null;
  onSelectIds: (ids: string[]) => void;
  onUpdateElement: (id: string, patch: Partial<DesignerElement>) => void;
  onUpdatePage: (patch: Partial<BookPageRecord>) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: 'horizontal' | 'vertical') => void;
  onLayerOrder: (action: LayerOrderAction) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onDeleteSelected: () => void;
  onOpenIllustrationPicker: () => void;
}

export function InspectorPanel({
  page,
  elements,
  selectedIds,
  geometry,
  validationReport,
  onSelectIds,
  onUpdateElement,
  onUpdatePage,
  onAlign,
  onDistribute,
  onLayerOrder,
  onGroup,
  onUngroup,
  onDeleteSelected,
  onOpenIllustrationPicker,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('properties');

  const selectedElements = elements.filter((e) => selectedIds.includes(e.id));
  const primary = selectedElements.length === 1 ? selectedElements[0] : null;
  const sortedLayers = [...elements].sort((a, b) => b.z_index - a.z_index);
  const primaryOverflow = primary ? detectTextOverflow(primary) : null;

  const updateStyle = (patch: Record<string, unknown>) => {
    if (!primary) return;
    onUpdateElement(primary.id, {
      style: { ...(primary.style ?? {}), ...patch },
    });
  };

  const updateContent = (patch: Record<string, unknown>) => {
    if (!primary) return;
    onUpdateElement(primary.id, {
      content: { ...(primary.content ?? {}), ...patch },
    });
  };

  return (
    <aside className="bg-paper border border-border rounded-lg flex flex-col overflow-hidden h-full min-h-[420px]">
      <div className="flex border-b border-border text-[11px] font-medium">
        {(
          [
            { id: 'properties', label: 'Style', icon: SlidersHorizontal },
            { id: 'page', label: 'Page', icon: SlidersHorizontal },
            { id: 'layers', label: 'Layers', icon: Layers },
            {
              id: 'kdp',
              label: `KDP${validationReport && validationReport.errorCount > 0 ? ` (${validationReport.errorCount})` : ''}`,
              icon: ShieldCheck,
            },
          ] as { id: InspectorTab; label: string; icon: typeof Layers }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex-1 py-2.5 px-1.5 border-b-2 cursor-pointer whitespace-nowrap transition-colors ${
              tab === item.id
                ? 'border-ink text-ink bg-ivory'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
        {/* PROPERTIES TAB */}
        {tab === 'properties' && (
          <>
            {selectedElements.length === 0 && (
              <div className="text-center py-8 space-y-2 text-ink-muted">
                <SlidersHorizontal className="w-6 h-6 mx-auto opacity-60" />
                <p>Select an element on the canvas to edit its position, typography, colors, and KDP alignment.</p>
              </div>
            )}

            {selectedElements.length > 1 && (
              <div className="space-y-3">
                <p className="font-semibold text-ink">
                  {selectedElements.length} elements selected
                </p>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                    Align Selection
                  </p>
                  <div className="grid grid-cols-6 gap-1">
                    {(
                      [
                        ['left', AlignStartVertical, 'Align left'],
                        ['center_h', AlignCenterVertical, 'Center horizontally'],
                        ['right', AlignEndVertical, 'Align right'],
                        ['top', AlignStartHorizontal, 'Align top'],
                        ['center_v', AlignCenterHorizontal, 'Center vertically'],
                        ['bottom', AlignEndHorizontal, 'Align bottom'],
                      ] as const
                    ).map(([mode, Icon, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onAlign(mode)}
                        title={label}
                        className="p-1.5 rounded border border-border bg-ivory hover:border-ink flex items-center justify-center cursor-pointer"
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                </div>

                {selectedElements.length >= 3 && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onDistribute('horizontal')}
                      className="px-2 py-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                    >
                      Distribute H
                    </button>
                    <button
                      type="button"
                      onClick={() => onDistribute('vertical')}
                      className="px-2 py-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                    >
                      Distribute V
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onGroup}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                  >
                    <Group className="w-3.5 h-3.5" /> Group
                  </button>
                  <button
                    type="button"
                    onClick={onUngroup}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                  >
                    <Ungroup className="w-3.5 h-3.5" /> Ungroup
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onDeleteSelected}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-status-err/30 bg-status-err-bg text-status-err cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Selected
                </button>
              </div>
            )}

            {primary && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-amber-deep">
                      {ELEMENT_TYPE_LABELS[primary.element_type]}
                    </p>
                    <input
                      type="text"
                      value={primary.name ?? ''}
                      onChange={(e) => onUpdateElement(primary.id, { name: e.target.value })}
                      placeholder="Element label"
                      className="w-full mt-0.5 px-2 py-1 bg-ivory border border-border rounded text-xs text-ink"
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUpdateElement(primary.id, { visible: !primary.visible })}
                      title={primary.visible ? 'Hide element' : 'Show element'}
                      className="p-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                    >
                      {primary.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateElement(primary.id, { locked: !primary.locked })}
                      title={primary.locked ? 'Unlock element' : 'Lock element'}
                      className="p-1.5 rounded border border-border bg-ivory hover:border-ink cursor-pointer"
                    >
                      {primary.locked ? <Lock className="w-3.5 h-3.5 text-amber-deep" /> : <Unlock className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Overflow warning */}
                {primaryOverflow?.overflows && (
                  <div className="p-2.5 rounded border border-status-err/30 bg-status-err-bg text-status-err flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Text overflow detected</p>
                      <p className="opacity-90">
                        Needs ~{primaryOverflow.estimatedHeightPt} pt (box is {primaryOverflow.availableHeightPt} pt).
                      </p>
                    </div>
                  </div>
                )}

                {/* Transform (pt) */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                    Position &amp; Size (pt · 72 pt = 1 in)
                  </p>
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                    {(
                      [
                        ['X', 'x'],
                        ['Y', 'y'],
                        ['W', 'width'],
                        ['H', 'height'],
                        ['Rot°', 'rotation'],
                      ] as const
                    ).map(([label, field]) => (
                      <label key={field} className="flex items-center gap-1.5 bg-ivory border border-border rounded px-2 py-1">
                        <span className="text-ink-muted w-7 shrink-0">{label}</span>
                        <input
                          type="number"
                          step={field === 'rotation' ? 1 : 2}
                          disabled={primary.locked}
                          value={Math.round(Number(primary[field] ?? 0) * 10) / 10}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            onUpdateElement(primary.id, {
                              [field]: field === 'width' || field === 'height' ? Math.max(4, val) : val,
                            });
                          }}
                          className="w-full bg-transparent text-ink focus:outline-none disabled:opacity-50"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Quick Align & Layer */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                    Align to Safe Margin &amp; Layers
                  </p>
                  <div className="grid grid-cols-6 gap-1">
                    {(
                      [
                        ['left', AlignStartVertical, 'Align left'],
                        ['center_h', AlignCenterVertical, 'Center H'],
                        ['right', AlignEndVertical, 'Align right'],
                        ['top', AlignStartHorizontal, 'Align top'],
                        ['center_v', AlignCenterHorizontal, 'Center V'],
                        ['bottom', AlignEndHorizontal, 'Align bottom'],
                      ] as const
                    ).map(([mode, Icon, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onAlign(mode)}
                        title={label}
                        className="p-1.5 rounded border border-border bg-ivory hover:border-ink flex items-center justify-center cursor-pointer"
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        ['send_to_back', ArrowDownToLine, 'Send to back'],
                        ['send_backward', ArrowDown, 'Send backward'],
                        ['bring_forward', ArrowUp, 'Bring forward'],
                        ['bring_to_front', ArrowUpToLine, 'Bring to front'],
                      ] as const
                    ).map(([act, Icon, label]) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => onLayerOrder(act)}
                        title={label}
                        className="p-1.5 rounded border border-border bg-ivory hover:border-ink flex items-center justify-center cursor-pointer"
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Text Content & Typography */}
                {['text', 'heading', 'instruction', 'caption', 'page_number', 'number_label', 'tracing_letters'].includes(
                  primary.element_type,
                ) && (
                  <div className="space-y-2.5 border-t border-border pt-3">
                    <label className="block space-y-1">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                        Text Content
                      </span>
                      <textarea
                        rows={4}
                        disabled={primary.locked}
                        value={String(primary.content?.text ?? '')}
                        onChange={(e) => updateContent({ text: e.target.value })}
                        className="w-full px-2.5 py-1.5 bg-ivory border border-border rounded text-xs text-ink"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="col-span-2 space-y-1">
                        <span className="text-[10px] text-ink-muted">Font Family</span>
                        <select
                          value={primary.style?.fontFamily ?? 'Plus Jakarta Sans'}
                          onChange={(e) => updateStyle({ fontFamily: e.target.value })}
                          className="w-full px-2 py-1.5 bg-ivory border border-border rounded"
                        >
                          {DESIGNER_FONT_FAMILIES.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Size (pt)</span>
                        <input
                          type="number"
                          min={6}
                          max={120}
                          value={Number(primary.style?.fontSize ?? 12)}
                          onChange={(e) => updateStyle({ fontSize: Number(e.target.value) || 12 })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Weight</span>
                        <select
                          value={String(primary.style?.fontWeight ?? '400')}
                          onChange={(e) => updateStyle({ fontWeight: e.target.value })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded"
                        >
                          <option value="400">Regular</option>
                          <option value="500">Medium</option>
                          <option value="600">SemiBold</option>
                          <option value="700">Bold</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Style</span>
                        <select
                          value={primary.style?.fontStyle ?? 'normal'}
                          onChange={(e) => updateStyle({ fontStyle: e.target.value })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded"
                        >
                          <option value="normal">Normal</option>
                          <option value="italic">Italic</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Align</span>
                        <select
                          value={primary.style?.textAlign ?? 'left'}
                          onChange={(e) => updateStyle({ textAlign: e.target.value })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded"
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                          <option value="justify">Justify</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Line Height</span>
                        <input
                          type="number"
                          step={0.05}
                          min={0.9}
                          max={3}
                          value={Number(primary.style?.lineHeight ?? 1.35)}
                          onChange={(e) => updateStyle({ lineHeight: Number(e.target.value) || 1.35 })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Letter Sp.</span>
                        <input
                          type="number"
                          step={0.5}
                          min={-2}
                          max={20}
                          value={Number(primary.style?.letterSpacing ?? 0)}
                          onChange={(e) => updateStyle({ letterSpacing: Number(e.target.value) || 0 })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Para Sp. (pt)</span>
                        <input
                          type="number"
                          min={0}
                          max={48}
                          value={Number(primary.style?.paragraphSpacing ?? 4)}
                          onChange={(e) => updateStyle({ paragraphSpacing: Number(e.target.value) || 0 })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Text Color</span>
                        <input
                          type="color"
                          value={primary.style?.color ?? '#1F1D1A'}
                          onChange={(e) => updateStyle({ color: e.target.value })}
                          className="w-full h-7 bg-ivory border border-border rounded cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Image Controls */}
                {primary.element_type === 'image' && (
                  <div className="space-y-2.5 border-t border-border pt-3">
                    <button
                      type="button"
                      onClick={onOpenIllustrationPicker}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-ink bg-ivory hover:bg-ivory-deep text-ink font-medium cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      {primary.illustration_id ? 'Replace Illustration' : 'Choose from Illustration Lab'}
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Fit Mode</span>
                        <select
                          value={primary.style?.objectFit ?? 'contain'}
                          onChange={(e) => updateStyle({ objectFit: e.target.value })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded"
                        >
                          <option value="contain">Contain</option>
                          <option value="cover">Cover (crop)</option>
                          <option value="fill">Stretch</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] text-ink-muted">Crop Zoom</span>
                        <input
                          type="number"
                          step={0.1}
                          min={1}
                          max={3}
                          value={Number(primary.style?.cropScale ?? 1)}
                          onChange={(e) => updateStyle({ cropScale: Math.max(1, Number(e.target.value) || 1) })}
                          className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                        />
                      </label>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-ink">
                      <input
                        type="checkbox"
                        checked={primary.content?.preserve_aspect_ratio !== false}
                        onChange={(e) => updateContent({ preserve_aspect_ratio: e.target.checked })}
                      />
                      Preserve aspect ratio on resize
                    </label>
                  </div>
                )}

                {/* Activity-specific fields */}
                {primary.element_type === 'writing_lines' && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <label className="space-y-1 block">
                      <span className="text-[10px] text-ink-muted">Number of Writing Lines</span>
                      <input
                        type="number"
                        min={1}
                        max={16}
                        value={Number(primary.content?.lines ?? 4)}
                        onChange={(e) => updateContent({ lines: Math.max(1, Number(e.target.value) || 1) })}
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={primary.content?.showMidline !== false}
                        onChange={(e) => updateContent({ showMidline: e.target.checked })}
                      />
                      Show dashed midline
                    </label>
                  </div>
                )}

                {primary.element_type === 'worksheet_grid' && (
                  <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Rows</span>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={Number(primary.content?.rows ?? 3)}
                        onChange={(e) => updateContent({ rows: Math.max(1, Number(e.target.value) || 1) })}
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Columns</span>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={Number(primary.content?.cols ?? 3)}
                        onChange={(e) => updateContent({ cols: Math.max(1, Number(e.target.value) || 1) })}
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>
                  </div>
                )}

                {/* Appearance (Background, Padding, Border, Opacity) */}
                <div className="space-y-2 border-t border-border pt-3">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                    Box Appearance
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Background</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="color"
                          value={
                            primary.style?.backgroundColor && primary.style.backgroundColor.startsWith('#') && primary.style.backgroundColor.length === 7
                              ? primary.style.backgroundColor
                              : '#FFFFFF'
                          }
                          onChange={(e) => updateStyle({ backgroundColor: e.target.value })}
                          className="w-8 h-7 border border-border rounded cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() => updateStyle({ backgroundColor: 'transparent' })}
                          className="text-[10px] px-1.5 py-1 border border-border rounded bg-ivory cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Padding (pt)</span>
                      <input
                        type="number"
                        min={0}
                        max={64}
                        value={Number(primary.style?.padding ?? 0)}
                        onChange={(e) => updateStyle({ padding: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Border (pt)</span>
                      <input
                        type="number"
                        min={0}
                        max={12}
                        step={0.5}
                        value={Number(primary.style?.borderWidth ?? 0)}
                        onChange={(e) =>
                          updateStyle({
                            borderWidth: Math.max(0, Number(e.target.value) || 0),
                            borderStyle: Number(e.target.value) > 0 ? primary.style?.borderStyle || 'solid' : 'none',
                          })
                        }
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Border Color</span>
                      <input
                        type="color"
                        value={primary.style?.borderColor ?? '#CFC8B8'}
                        onChange={(e) => updateStyle({ borderColor: e.target.value })}
                        className="w-full h-7 border border-border rounded cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Radius (pt)</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={Number(primary.style?.borderRadius ?? 0)}
                        onChange={(e) => updateStyle({ borderRadius: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full px-2 py-1 bg-ivory border border-border rounded font-mono"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-ink-muted">Opacity</span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={typeof primary.style?.opacity === 'number' ? primary.style.opacity : 1}
                        onChange={(e) => updateStyle({ opacity: Number(e.target.value) })}
                        className="w-full mt-1"
                      />
                    </label>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onDeleteSelected}
                  disabled={primary.locked}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-status-err/30 bg-status-err-bg text-status-err cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Element
                </button>
              </div>
            )}
          </>
        )}

        {/* PAGE TAB */}
        {tab === 'page' && page && (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                Page Title
              </span>
              <input
                type="text"
                value={page.title}
                onChange={(e) => onUpdatePage({ title: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-ivory border border-border rounded"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] text-ink-muted">Section</span>
              <input
                type="text"
                value={page.section_title}
                onChange={(e) => onUpdatePage({ section_title: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-ivory border border-border rounded"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-ink-muted">Page Type</span>
                <select
                  value={page.page_type}
                  onChange={(e) => onUpdatePage({ page_type: e.target.value })}
                  className="w-full px-2 py-1.5 bg-ivory border border-border rounded"
                >
                  {PAGE_TYPES.map((pt) => (
                    <option key={pt.value} value={pt.value}>
                      {pt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[10px] text-ink-muted">Status</span>
                <select
                  value={page.approval_status}
                  onChange={(e) => onUpdatePage({ approval_status: e.target.value as PageApprovalStatus })}
                  className="w-full px-2 py-1.5 bg-ivory border border-border rounded"
                >
                  {(Object.keys(PAGE_STATUS_LABELS) as PageApprovalStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {PAGE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] text-ink-muted">Page Background Color</span>
              <input
                type="color"
                value={String(page.background_spec?.backgroundColor ?? '#FFFFFF')}
                onChange={(e) =>
                  onUpdatePage({
                    background_spec: { ...(page.background_spec ?? {}), backgroundColor: e.target.value },
                  })
                }
                className="w-full h-8 border border-border rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                checked={Boolean(page.bleed_enabled)}
                onChange={(e) => onUpdatePage({ bleed_enabled: e.target.checked })}
              />
              Enable bleed area (0.125" outer edges)
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] text-ink-muted">Production Notes</span>
              <textarea
                rows={3}
                value={page.notes}
                onChange={(e) => onUpdatePage({ notes: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-ivory border border-border rounded"
              />
            </label>

            <div className="border-t border-border pt-3 space-y-1 font-mono text-[11px] tabular-nums text-ink-muted">
              <p>Page #{page.page_number} · {geometry.isOddPage ? 'Right (recto)' : 'Left (verso)'}</p>
              <p>Trim: {geometry.trimWidthIn}" × {geometry.trimHeightIn}"</p>
              <p>Gutter: {geometry.insideMarginIn}" ({geometry.isOddPage ? 'left' : 'right'})</p>
              <p>Revision: r{page.revision_number}</p>
            </div>
          </div>
        )}

        {/* LAYERS TAB */}
        {tab === 'layers' && (
          <div className="space-y-1.5">
            {sortedLayers.length === 0 ? (
              <p className="text-ink-muted text-center py-6">No elements on this page.</p>
            ) : (
              sortedLayers.map((el) => {
                const selected = selectedIds.includes(el.id);
                return (
                  <div
                    key={el.id}
                    onClick={() => onSelectIds([el.id])}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded border cursor-pointer ${
                      selected ? 'bg-ivory-deep border-ink text-ink' : 'bg-ivory border-border text-ink-muted hover:text-ink'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate text-ink">
                        {el.name || ELEMENT_TYPE_LABELS[el.element_type]}
                      </p>
                      <p className="font-mono text-[10px] text-ink-muted">
                        z{el.z_index} · {el.element_type}
                        {el.group_id ? ' · grouped' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateElement(el.id, { visible: !el.visible });
                        }}
                        className="p-1 hover:text-ink cursor-pointer"
                      >
                        {el.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateElement(el.id, { locked: !el.locked });
                        }}
                        className="p-1 hover:text-ink cursor-pointer"
                      >
                        {el.locked ? <Lock className="w-3 h-3 text-amber-deep" /> : <Unlock className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* KDP VALIDATION TAB */}
        {tab === 'kdp' && validationReport && (
          <div className="space-y-3">
            <div className="p-2.5 rounded border border-border bg-ivory space-y-1">
              <p className="font-mono text-[10px] text-ink-muted">
                Ruleset: {validationReport.rulesetVersion}
              </p>
              <p className="font-mono text-[10px] text-ink-muted">
                Verified: {validationReport.verifiedDate}
              </p>
              <p className="text-[11px] text-ink-muted leading-snug pt-1">
                {validationReport.disclaimer}
              </p>
            </div>

            <div className="space-y-2">
              {validationReport.issues.map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => {
                    if (issue.elementId) onSelectIds([issue.elementId]);
                  }}
                  className={`w-full text-left p-2.5 rounded border text-[11px] space-y-0.5 cursor-pointer ${
                    issue.severity === 'error'
                      ? 'bg-status-err-bg border-status-err/30 text-status-err'
                      : issue.severity === 'warning'
                        ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                        : 'bg-status-ok-bg border-status-ok/30 text-status-ok'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {issue.severity === 'pass' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{issue.label}</span>
                  </div>
                  <p className="opacity-90 leading-snug">{issue.message}</p>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
