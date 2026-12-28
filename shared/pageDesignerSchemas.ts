import { z } from 'zod';
import {
  evaluateKdpSpecs,
  KDP_CONSTANTS,
  KDP_RULESET_METADATA,
  type KdpSpecInput,
} from './kdpSpecs.ts';

/**
 * Deterministic Page Designer Coordinate System:
 * - Stored units: PDF points (pt), where 1 inch = 72 pt.
 * - Origin (0, 0): Top-left corner of the TRIM box.
 * - Bleed extends outside the trim box into negative coordinates (-bleedPt) up to (trimPt + bleedPt).
 * - Canvas pixel conversion: px = pt * scale, where scale = (basePpi / 72) * zoom.
 */
export const PT_PER_INCH = 72;
export const BASE_CANVAS_DPI = 96;

export const DESIGNER_ELEMENT_TYPES = [
  'text',
  'heading',
  'instruction',
  'caption',
  'page_number',
  'image',
  'background',
  'shape',
  'number_label',
  'writing_lines',
  'tracing_letters',
  'worksheet_grid',
  'answer_area',
  'matching_activity',
  'qa_block',
  'vocabulary_list',
] as const;

export type DesignerElementType = (typeof DESIGNER_ELEMENT_TYPES)[number];

export const TEXT_BEARING_ELEMENT_TYPES = new Set<DesignerElementType>([
  'text',
  'heading',
  'instruction',
  'caption',
  'page_number',
  'number_label',
  'qa_block',
  'vocabulary_list',
  'tracing_letters',
  'matching_activity',
]);

export const designerElementTypeSchema = z.enum(DESIGNER_ELEMENT_TYPES);

export const pageElementStyleSchema = z
  .object({
    fontFamily: z.string().max(120).optional(),
    fontSize: z.number().min(4).max(200).optional(),
    fontWeight: z.union([z.string().max(20), z.number().min(100).max(900)]).optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    color: z.string().max(40).optional(),
    backgroundColor: z.string().max(40).optional(),
    textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
    lineHeight: z.number().min(0.8).max(4).optional(),
    letterSpacing: z.number().min(-4).max(30).optional(),
    paragraphSpacing: z.number().min(0).max(80).optional(),
    padding: z.number().min(0).max(120).optional(),
    borderColor: z.string().max(40).optional(),
    borderWidth: z.number().min(0).max(24).optional(),
    borderStyle: z.enum(['none', 'solid', 'dashed', 'dotted']).optional(),
    borderRadius: z.number().min(0).max(200).optional(),
    opacity: z.number().min(0).max(1).optional(),
    objectFit: z.enum(['contain', 'cover', 'fill']).optional(),
    shapeKind: z.enum(['rectangle', 'rounded_rect', 'ellipse', 'line', 'star', 'badge']).optional(),
    cropX: z.number().min(0).max(100).optional(),
    cropY: z.number().min(0).max(100).optional(),
    cropScale: z.number().min(1).max(3).optional(),
    lineColor: z.string().max(40).optional(),
    strokeDasharray: z.string().max(40).optional(),
  })
  .passthrough();

export type PageElementStyle = z.infer<typeof pageElementStyleSchema>;

export const pageElementInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    element_type: designerElementTypeSchema,
    name: z.string().trim().max(120).optional().default(''),
    z_index: z.number().int().min(-1000).max(10000).default(0),
    x: z.number().finite().min(-5000).max(5000),
    y: z.number().finite().min(-5000).max(5000),
    width: z.number().finite().min(4).max(5000),
    height: z.number().finite().min(4).max(5000),
    rotation: z.number().finite().min(-360).max(360).default(0),
    content: z.record(z.string(), z.unknown()).default({}),
    style: pageElementStyleSchema.default({}),
    locked: z.boolean().default(false),
    visible: z.boolean().default(true),
    group_id: z.string().trim().max(120).nullable().optional(),
    illustration_id: z.string().uuid().nullable().optional(),
    provenance: z
      .enum(['human_created', 'human_edited', 'ai_assisted', 'ai_generated'])
      .default('human_created'),
  })
  .strict();

export type PageElementInput = z.infer<typeof pageElementInputSchema>;

export interface DesignerElement extends PageElementInput {
  id: string;
  page_id?: string;
  book_id?: string;
  created_at?: string;
  updated_at?: string;
}

export const pageCreateSchema = z
  .object({
    title: z.string().trim().min(1, 'Page title is required').max(200),
    section_title: z.string().trim().max(160).optional().default(''),
    page_type: z.string().trim().min(1).max(60).optional().default('activity'),
    difficulty_level: z.string().trim().max(60).optional().default('beginner'),
    learning_objective: z.string().trim().max(600).optional().default(''),
    template_id: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(2000).optional().default(''),
    background_spec: z.record(z.string(), z.unknown()).optional().default({ backgroundColor: '#ffffff' }),
    elements: z.array(pageElementInputSchema).max(200).optional().default([]),
    page_width_pt: z.number().positive().max(3000).optional().nullable(),
    page_height_pt: z.number().positive().max(3000).optional().nullable(),
    bleed_enabled: z.boolean().optional().nullable(),
  })
  .strict();

export const pageSaveLayoutSchema = z
  .object({
    expected_revision: z.number().int().min(1).nullable().optional(),
    page_patch: z
      .object({
        title: z.string().trim().min(1).max(200).optional(),
        section_title: z.string().trim().max(160).optional(),
        page_type: z.string().trim().min(1).max(60).optional(),
        difficulty_level: z.string().trim().max(60).optional(),
        learning_objective: z.string().trim().max(600).optional(),
        notes: z.string().trim().max(2000).optional(),
        approval_status: z.enum(['draft', 'in_review', 'approved', 'rejected']).optional(),
        background_spec: z.record(z.string(), z.unknown()).optional(),
        page_width_pt: z.number().positive().max(3000).nullable().optional(),
        page_height_pt: z.number().positive().max(3000).nullable().optional(),
        bleed_enabled: z.boolean().nullable().optional(),
        validation_report: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .optional()
      .default({}),
    elements: z.array(pageElementInputSchema).max(200),
  })
  .strict();

export const pageReorderSchema = z
  .object({
    page_ids: z.array(z.string().uuid()).min(1).max(1000),
  })
  .strict();

export const pageBulkActionSchema = z
  .object({
    action: z.enum(['delete', 'duplicate', 'set_status']),
    page_ids: z.array(z.string().uuid()).min(1).max(200),
    approval_status: z.enum(['draft', 'in_review', 'approved', 'rejected']).optional(),
  })
  .strict();

export const pageVersionCreateSchema = z
  .object({
    label: z.string().trim().min(1, 'Version label is required').max(140),
    summary: z.string().trim().max(800).optional().default(''),
    version_kind: z
      .enum(['manual', 'auto_checkpoint', 'auto_recovery', 'restored'])
      .optional()
      .default('manual'),
  })
  .strict();

export const customTemplateCreateSchema = z
  .object({
    name: z.string().trim().min(1, 'Template name is required').max(120),
    description: z.string().trim().max(500).optional().default(''),
    category: z
      .enum([
        'workbook',
        'tracing_handwriting',
        'activity_book',
        'coloring_book',
        'storybook',
        'alphabet_numbers',
        'preschool_learning',
        'other',
      ])
      .optional()
      .default('workbook'),
    page_type: z.string().trim().min(1).max(60).optional().default('custom'),
    trim_size: z.string().trim().min(1).max(40).default('8.5x11'),
    layout_schema: z.object({
      background_spec: z.record(z.string(), z.unknown()).optional(),
      elements: z.array(pageElementInputSchema).max(200),
    }),
  })
  .strict();

// =============================================================================
// COORDINATE SYSTEM, ZOOM, SNAPPING, ALIGNMENT & DISTRIBUTION HELPERS
// =============================================================================

export interface PageGeometryPt {
  trimWidthIn: number;
  trimHeightIn: number;
  trimWidthPt: number;
  trimHeightPt: number;
  bleedIn: number;
  bleedPt: number;
  pdfWidthPt: number;
  pdfHeightPt: number;
  insideMarginIn: number;
  outsideMarginIn: number;
  topBottomMarginIn: number;
  leftMarginPt: number;
  rightMarginPt: number;
  topMarginPt: number;
  bottomMarginPt: number;
  isOddPage: boolean;
  safeRectPt: { x: number; y: number; width: number; height: number };
}

export function inToPt(inches: number): number {
  return roundPt(inches * PT_PER_INCH);
}

export function ptToIn(pt: number): number {
  return Math.round((pt / PT_PER_INCH) * 1000) / 1000;
}

export function roundPt(value: number): number {
  return Math.round(value * 100) / 100;
}

export function ptToScreenPx(pt: number, zoom = 1): number {
  return pt * (BASE_CANVAS_DPI / PT_PER_INCH) * zoom;
}

export function screenPxToPt(px: number, zoom = 1): number {
  const safeZoom = Math.max(0.1, zoom);
  return roundPt(px / ((BASE_CANVAS_DPI / PT_PER_INCH) * safeZoom));
}

export function computeFitZoom(
  geometry: Pick<PageGeometryPt, 'pdfWidthPt' | 'pdfHeightPt'>,
  viewportWidthPx: number,
  viewportHeightPx: number,
  paddingPx = 64,
): number {
  const availW = Math.max(120, viewportWidthPx - paddingPx * 2);
  const availH = Math.max(120, viewportHeightPx - paddingPx * 2);
  const baseW = geometry.pdfWidthPt * (BASE_CANVAS_DPI / PT_PER_INCH);
  const baseH = geometry.pdfHeightPt * (BASE_CANVAS_DPI / PT_PER_INCH);
  const fit = Math.min(availW / baseW, availH / baseH);
  return Math.max(0.25, Math.min(2.5, Math.round(fit * 100) / 100));
}

export function getPageGeometryPt(
  spec: KdpSpecInput,
  pageNumber = 1,
  bleedOverride?: boolean | null,
): PageGeometryPt {
  const effectiveBleed =
    typeof bleedOverride === 'boolean'
      ? bleedOverride
        ? 'bleed'
        : 'no_bleed'
      : spec.bleed_config;
  const kdp = evaluateKdpSpecs({ ...spec, bleed_config: effectiveBleed });
  const trimWIn = kdp.trim?.widthIn ?? 8.5;
  const trimHIn = kdp.trim?.heightIn ?? 11;
  const bleedIn = effectiveBleed === 'bleed' ? KDP_CONSTANTS.paperbackBleedIn : 0;
  const insideIn = Math.max(0.375, kdp.insideMarginIn || 0.375);
  const outsideIn = Math.max(0.25, kdp.outsideMarginIn || 0.25);
  const topBottomIn = Math.max(0.25, kdp.topBottomMarginIn || 0.25);
  const isOddPage = Math.max(1, pageNumber) % 2 === 1;

  // On odd (right-hand / recto) pages the gutter is on the left; on even (verso) pages it's on the right.
  const leftMarginPt = inToPt(isOddPage ? insideIn : outsideIn);
  const rightMarginPt = inToPt(isOddPage ? outsideIn : insideIn);
  const topMarginPt = inToPt(topBottomIn);
  const bottomMarginPt = inToPt(topBottomIn);
  const trimWidthPt = inToPt(trimWIn);
  const trimHeightPt = inToPt(trimHIn);
  const bleedPt = inToPt(bleedIn);

  return {
    trimWidthIn: trimWIn,
    trimHeightIn: trimHIn,
    trimWidthPt,
    trimHeightPt,
    bleedIn,
    bleedPt,
    pdfWidthPt: roundPt(trimWidthPt + bleedPt * 2),
    pdfHeightPt: roundPt(trimHeightPt + bleedPt * 2),
    insideMarginIn: insideIn,
    outsideMarginIn: outsideIn,
    topBottomMarginIn: topBottomIn,
    leftMarginPt,
    rightMarginPt,
    topMarginPt,
    bottomMarginPt,
    isOddPage,
    safeRectPt: {
      x: leftMarginPt,
      y: topMarginPt,
      width: Math.max(36, roundPt(trimWidthPt - leftMarginPt - rightMarginPt)),
      height: Math.max(36, roundPt(trimHeightPt - topMarginPt - bottomMarginPt)),
    },
  };
}

export interface SnapResult {
  x: number;
  y: number;
  guides: { orientation: 'vertical' | 'horizontal'; positionPt: number }[];
}

export function snapPositionToGuides(
  x: number,
  y: number,
  width: number,
  height: number,
  geometry: PageGeometryPt,
  options?: {
    gridStepPt?: number;
    thresholdPt?: number;
    enableGrid?: boolean;
    enableGuides?: boolean;
    otherElements?: Pick<DesignerElement, 'x' | 'y' | 'width' | 'height'>[];
  },
): SnapResult {
  const threshold = options?.thresholdPt ?? 6;
  const guides: SnapResult['guides'] = [];
  let snappedX = x;
  let snappedY = y;

  if (options?.enableGuides !== false) {
    const vTargets = [
      0,
      geometry.trimWidthPt / 2,
      geometry.trimWidthPt,
      geometry.safeRectPt.x,
      geometry.safeRectPt.x + geometry.safeRectPt.width / 2,
      geometry.safeRectPt.x + geometry.safeRectPt.width,
    ];
    const hTargets = [
      0,
      geometry.trimHeightPt / 2,
      geometry.trimHeightPt,
      geometry.safeRectPt.y,
      geometry.safeRectPt.y + geometry.safeRectPt.height / 2,
      geometry.safeRectPt.y + geometry.safeRectPt.height,
    ];

    for (const other of options?.otherElements ?? []) {
      vTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
      hTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
    }

    const xAnchors = [0, width / 2, width];
    let bestDx = threshold + 1;
    let bestVTarget: number | null = null;
    let bestX = x;
    for (const anchor of xAnchors) {
      for (const target of vTargets) {
        const d = Math.abs(x + anchor - target);
        if (d < bestDx) {
          bestDx = d;
          bestX = target - anchor;
          bestVTarget = target;
        }
      }
    }
    if (bestVTarget !== null && bestDx <= threshold) {
      snappedX = bestX;
      guides.push({ orientation: 'vertical', positionPt: roundPt(bestVTarget) });
    }

    const yAnchors = [0, height / 2, height];
    let bestDy = threshold + 1;
    let bestHTarget: number | null = null;
    let bestY = y;
    for (const anchor of yAnchors) {
      for (const target of hTargets) {
        const d = Math.abs(y + anchor - target);
        if (d < bestDy) {
          bestDy = d;
          bestY = target - anchor;
          bestHTarget = target;
        }
      }
    }
    if (bestHTarget !== null && bestDy <= threshold) {
      snappedY = bestY;
      guides.push({ orientation: 'horizontal', positionPt: roundPt(bestHTarget) });
    }
  }

  if (options?.enableGrid) {
    const step = Math.max(4, options.gridStepPt ?? 18); // 0.25 in default
    if (!guides.some((g) => g.orientation === 'vertical')) {
      snappedX = Math.round(snappedX / step) * step;
    }
    if (!guides.some((g) => g.orientation === 'horizontal')) {
      snappedY = Math.round(snappedY / step) * step;
    }
  }

  return {
    x: roundPt(snappedX),
    y: roundPt(snappedY),
    guides,
  };
}

export type AlignMode = 'left' | 'center_h' | 'right' | 'top' | 'center_v' | 'bottom';

export function alignElements(
  elements: DesignerElement[],
  selectedIds: string[],
  mode: AlignMode,
  geometry: PageGeometryPt,
): DesignerElement[] {
  const idSet = new Set(selectedIds);
  const targets = elements.filter((el) => idSet.has(el.id) && !el.locked);
  if (targets.length === 0) return elements;

  const useSafeBox = targets.length === 1;
  const refX = useSafeBox ? geometry.safeRectPt.x : Math.min(...targets.map((e) => e.x));
  const refY = useSafeBox ? geometry.safeRectPt.y : Math.min(...targets.map((e) => e.y));
  const refMaxX = useSafeBox
    ? geometry.safeRectPt.x + geometry.safeRectPt.width
    : Math.max(...targets.map((e) => e.x + e.width));
  const refMaxY = useSafeBox
    ? geometry.safeRectPt.y + geometry.safeRectPt.height
    : Math.max(...targets.map((e) => e.y + e.height));
  const refCenterX = (refX + refMaxX) / 2;
  const refCenterY = (refY + refMaxY) / 2;

  return elements.map((el) => {
    if (!idSet.has(el.id) || el.locked) return el;
    if (mode === 'left') return { ...el, x: roundPt(refX) };
    if (mode === 'right') return { ...el, x: roundPt(refMaxX - el.width) };
    if (mode === 'center_h') return { ...el, x: roundPt(refCenterX - el.width / 2) };
    if (mode === 'top') return { ...el, y: roundPt(refY) };
    if (mode === 'bottom') return { ...el, y: roundPt(refMaxY - el.height) };
    return { ...el, y: roundPt(refCenterY - el.height / 2) };
  });
}

export function distributeElements(
  elements: DesignerElement[],
  selectedIds: string[],
  axis: 'horizontal' | 'vertical',
): DesignerElement[] {
  const idSet = new Set(selectedIds);
  const targets = elements
    .filter((el) => idSet.has(el.id) && !el.locked)
    .sort((a, b) => (axis === 'horizontal' ? a.x - b.x : a.y - b.y));
  if (targets.length < 3) return elements;

  const updates = new Map<string, { x?: number; y?: number }>();
  if (axis === 'horizontal') {
    const first = targets[0];
    const last = targets[targets.length - 1];
    const totalW = targets.reduce((sum, e) => sum + e.width, 0);
    const span = last.x + last.width - first.x;
    const gap = (span - totalW) / (targets.length - 1);
    let cursor = first.x;
    for (const el of targets) {
      updates.set(el.id, { x: roundPt(cursor) });
      cursor += el.width + gap;
    }
  } else {
    const first = targets[0];
    const last = targets[targets.length - 1];
    const totalH = targets.reduce((sum, e) => sum + e.height, 0);
    const span = last.y + last.height - first.y;
    const gap = (span - totalH) / (targets.length - 1);
    let cursor = first.y;
    for (const el of targets) {
      updates.set(el.id, { y: roundPt(cursor) });
      cursor += el.height + gap;
    }
  }

  return elements.map((el) => {
    const patch = updates.get(el.id);
    return patch ? { ...el, ...patch } : el;
  });
}

export type LayerOrderAction = 'bring_forward' | 'send_backward' | 'bring_to_front' | 'send_to_back';

export function reorderElementLayers(
  elements: DesignerElement[],
  selectedIds: string[],
  action: LayerOrderAction,
): DesignerElement[] {
  if (selectedIds.length === 0) return elements;
  const idSet = new Set(selectedIds);
  const sorted = [...elements].sort((a, b) => a.z_index - b.z_index);

  let next: DesignerElement[];
  if (action === 'bring_to_front') {
    next = [...sorted.filter((e) => !idSet.has(e.id)), ...sorted.filter((e) => idSet.has(e.id))];
  } else if (action === 'send_to_back') {
    next = [...sorted.filter((e) => idSet.has(e.id)), ...sorted.filter((e) => !idSet.has(e.id))];
  } else if (action === 'bring_forward') {
    next = [...sorted];
    for (let i = next.length - 2; i >= 0; i -= 1) {
      if (idSet.has(next[i].id) && !idSet.has(next[i + 1].id)) {
        const tmp = next[i];
        next[i] = next[i + 1];
        next[i + 1] = tmp;
      }
    }
  } else {
    next = [...sorted];
    for (let i = 1; i < next.length; i += 1) {
      if (idSet.has(next[i].id) && !idSet.has(next[i - 1].id)) {
        const tmp = next[i];
        next[i] = next[i - 1];
        next[i - 1] = tmp;
      }
    }
  }

  return next.map((el, idx) => ({ ...el, z_index: idx }));
}

// =============================================================================
// TEXT OVERFLOW DETECTION (Deterministic metric estimate)
// =============================================================================

export interface TextOverflowResult {
  overflows: boolean;
  estimatedLines: number;
  maxVisibleLines: number;
  estimatedHeightPt: number;
  availableHeightPt: number;
}

export function extractElementPlainText(el: Pick<DesignerElement, 'element_type' | 'content'>): string {
  const c = el.content ?? {};
  if (typeof c.text === 'string' && c.text.trim()) return c.text;
  if (typeof c.label === 'string' && c.label.trim() && !Array.isArray(c.items)) return c.label;
  if (el.element_type === 'qa_block' && Array.isArray(c.qa_items)) {
    return (c.qa_items as Array<{ q?: string; a?: string }>)
      .map((item) => `Q: ${item.q ?? ''}\nA: ${item.a ?? ''}`)
      .join('\n\n');
  }
  if (el.element_type === 'matching_activity') {
    const left = Array.isArray(c.left_items) ? (c.left_items as string[]) : [];
    const right = Array.isArray(c.right_items) ? (c.right_items as string[]) : [];
    return [...left, ...right].join('\n');
  }
  if (el.element_type === 'vocabulary_list' && Array.isArray(c.entries)) {
    return (c.entries as Array<{ word?: string; definition?: string }>)
      .map((item) => `${item.word ?? ''}: ${item.definition ?? ''}`)
      .join('\n');
  }
  if (Array.isArray(c.items)) {
    return (c.items as unknown[]).map(String).join('\n');
  }
  return '';
}

export function detectTextOverflow(el: Pick<DesignerElement, 'element_type' | 'width' | 'height' | 'content' | 'style'>): TextOverflowResult {
  const text = extractElementPlainText(el);
  if (!text || !TEXT_BEARING_ELEMENT_TYPES.has(el.element_type)) {
    return {
      overflows: false,
      estimatedLines: 0,
      maxVisibleLines: 999,
      estimatedHeightPt: 0,
      availableHeightPt: el.height,
    };
  }

  const style = el.style ?? {};
  const fontSize = Math.max(6, Number(style.fontSize ?? (el.element_type === 'heading' ? 22 : 12)));
  const lineHeight = Math.max(0.9, Number(style.lineHeight ?? 1.35));
  const letterSpacing = Number(style.letterSpacing ?? 0);
  const paragraphSpacing = Number(style.paragraphSpacing ?? 4);
  const padding = Number(style.padding ?? 4);
  const borderWidth = Number(style.borderWidth ?? 0);

  const availW = Math.max(12, el.width - (padding + borderWidth) * 2);
  const availH = Math.max(8, el.height - (padding + borderWidth) * 2);

  // Average glyph width factor ~0.53 em for proportional sans/serif fonts
  const avgCharW = Math.max(2, fontSize * 0.53 + letterSpacing);
  const charsPerLine = Math.max(1, Math.floor(availW / avgCharW));

  const paragraphs = text.split(/\r?\n/);
  let estimatedLines = 0;
  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      estimatedLines += 1;
      continue;
    }
    const words = para.split(/\s+/);
    let lineLen = 0;
    let paraLines = 1;
    for (const word of words) {
      if (lineLen === 0) {
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        } else {
          lineLen = word.length;
        }
      } else if (lineLen + 1 + word.length <= charsPerLine) {
        lineLen += 1 + word.length;
      } else {
        paraLines += 1;
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        } else {
          lineLen = word.length;
        }
      }
    }
    estimatedLines += paraLines;
  }

  const lineBoxH = fontSize * lineHeight;
  const estimatedHeightPt = roundPt(
    estimatedLines * lineBoxH + Math.max(0, paragraphs.length - 1) * paragraphSpacing,
  );
  const maxVisibleLines = Math.max(0, Math.floor(availH / lineBoxH));

  return {
    overflows: estimatedHeightPt > availH + 2,
    estimatedLines,
    maxVisibleLines,
    estimatedHeightPt,
    availableHeightPt: roundPt(availH),
  };
}

// =============================================================================
// KDP-AWARE PAGE LAYOUT VALIDATION (Never invents KDP rules)
// =============================================================================

export interface PageLayoutIssue {
  id: string;
  elementId?: string;
  severity: 'error' | 'warning' | 'pass';
  category:
    | 'printable_area'
    | 'safe_margin'
    | 'gutter'
    | 'text_overflow'
    | 'page_dimensions'
    | 'image_resolution'
    | 'kdp_spec';
  label: string;
  message: string;
}

export interface PageLayoutValidationReport {
  rulesetVersion: string;
  verifiedDate: string;
  sourceUrls: readonly string[];
  disclaimer: string;
  status: 'pass' | 'warning' | 'error';
  errorCount: number;
  warningCount: number;
  passedCount: number;
  issues: PageLayoutIssue[];
  checkedAt: string;
}

export function validatePageLayout(input: {
  spec: KdpSpecInput;
  pageNumber: number;
  bleedOverride?: boolean | null;
  storedWidthPt?: number | null;
  storedHeightPt?: number | null;
  elements: DesignerElement[];
}): PageLayoutValidationReport {
  const kdp = evaluateKdpSpecs(input.spec);
  const geom = getPageGeometryPt(input.spec, input.pageNumber, input.bleedOverride);
  const issues: PageLayoutIssue[] = [];

  // 1. Underlying book KDP specification errors
  for (const err of kdp.errors) {
    issues.push({
      id: `kdp_${err.id}`,
      severity: 'error',
      category: 'kdp_spec',
      label: `Book spec: ${err.label}`,
      message: err.message,
    });
  }

  // 2. Stored page dimensions vs selected book trim size
  if (
    typeof input.storedWidthPt === 'number' &&
    typeof input.storedHeightPt === 'number' &&
    (Math.abs(input.storedWidthPt - geom.trimWidthPt) > 2 ||
      Math.abs(input.storedHeightPt - geom.trimHeightPt) > 2)
  ) {
    issues.push({
      id: 'page_dim_mismatch',
      severity: 'warning',
      category: 'page_dimensions',
      label: 'Page dimensions differ from book trim size',
      message: `Saved page dimensions (${ptToIn(input.storedWidthPt)}" × ${ptToIn(input.storedHeightPt)}") differ from current book trim (${geom.trimWidthIn}" × ${geom.trimHeightIn}").`,
    });
  }

  const minX = -geom.bleedPt;
  const minY = -geom.bleedPt;
  const maxX = geom.trimWidthPt + geom.bleedPt;
  const maxY = geom.trimHeightPt + geom.bleedPt;
  const safeLeft = geom.safeRectPt.x;
  const safeRight = geom.safeRectPt.x + geom.safeRectPt.width;
  const safeTop = geom.safeRectPt.y;
  const safeBottom = geom.safeRectPt.y + geom.safeRectPt.height;

  for (const el of input.elements) {
    if (!el.visible) continue;
    const isFullBleedDecor =
      el.element_type === 'background' ||
      (el.element_type === 'image' &&
        (el.content?.placement_mode === 'full_page' || el.content?.placement_mode === 'background'));
    const labelName = el.name || el.element_type.replace(/_/g, ' ');

    // 3. Elements outside printable area (trim + bleed)
    const outsideTol = 1.5;
    if (
      el.x < minX - outsideTol ||
      el.y < minY - outsideTol ||
      el.x + el.width > maxX + outsideTol ||
      el.y + el.height > maxY + outsideTol
    ) {
      issues.push({
        id: `outside_${el.id}`,
        elementId: el.id,
        severity: 'error',
        category: 'printable_area',
        label: `Outside printable area: ${labelName}`,
        message: `"${labelName}" extends beyond the ${geom.bleedIn > 0 ? 'bleed' : 'trim'} boundary and may be clipped by KDP print trimming.`,
      });
    }

    // 4. Text / important content crossing gutter or safe margins
    if (!isFullBleedDecor && el.element_type !== 'background') {
      const isText = TEXT_BEARING_ELEMENT_TYPES.has(el.element_type);
      const crossesGutter = geom.isOddPage
        ? el.x < safeLeft - 1
        : el.x + el.width > safeRight + 1;
      const crossesOuter = geom.isOddPage
        ? el.x + el.width > safeRight + 1
        : el.x < safeLeft - 1;
      const crossesTopBottom = el.y < safeTop - 1 || el.y + el.height > safeBottom + 1;

      if (crossesGutter) {
        issues.push({
          id: `gutter_${el.id}`,
          elementId: el.id,
          severity: isText ? 'error' : 'warning',
          category: 'gutter',
          label: `Insufficient gutter clearance: ${labelName}`,
          message: `"${labelName}" enters the ${geom.insideMarginIn}" ${geom.isOddPage ? 'left' : 'right'} gutter margin for page ${input.pageNumber}.`,
        });
      } else if (crossesOuter || crossesTopBottom) {
        issues.push({
          id: `margin_${el.id}`,
          elementId: el.id,
          severity: isText ? 'warning' : 'warning',
          category: 'safe_margin',
          label: `Crosses safe margin: ${labelName}`,
          message: `"${labelName}" crosses the safe print margin (${geom.outsideMarginIn}" outside / ${geom.topBottomMarginIn}" top-bottom).`,
        });
      }
    }

    // 5. Text overflow check
    const overflow = detectTextOverflow(el);
    if (overflow.overflows) {
      issues.push({
        id: `overflow_${el.id}`,
        elementId: el.id,
        severity: 'error',
        category: 'text_overflow',
        label: `Text overflow risk: ${labelName}`,
        message: `Estimated text height (${overflow.estimatedHeightPt} pt, ~${overflow.estimatedLines} lines) exceeds box height (${overflow.availableHeightPt} pt). Enlarge the box or shorten text.`,
      });
    }

    // 6. Image resolution check against placed physical dimensions
    if (el.element_type === 'image') {
      const natW = Number(el.content?.natural_width_px ?? 0);
      const natH = Number(el.content?.natural_height_px ?? 0);
      const wIn = Math.max(0.1, el.width / PT_PER_INCH);
      const hIn = Math.max(0.1, el.height / PT_PER_INCH);
      if (natW > 0 && natH > 0) {
        const effDpi = Math.round(Math.min(natW / wIn, natH / hIn));
        if (effDpi < KDP_CONSTANTS.minDpi) {
          issues.push({
            id: `dpi_${el.id}`,
            elementId: el.id,
            severity: effDpi < 150 ? 'error' : 'warning',
            category: 'image_resolution',
            label: `Image resolution ~${effDpi} DPI: ${labelName}`,
            message: `${natW}×${natH} px placed at ${wIn.toFixed(2)}"×${hIn.toFixed(2)}" yields ~${effDpi} DPI. KDP recommends ${KDP_CONSTANTS.minDpi} DPI for print.`,
          });
        }
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const passedCount = errorCount === 0 && warningCount === 0 ? 1 : 0;

  if (issues.length === 0) {
    issues.push({
      id: 'layout_ok',
      severity: 'pass',
      category: 'kdp_spec',
      label: 'All checked KDP layout boundaries passed',
      message: `No clipping, overflow, margin, or resolution issues detected under ${KDP_RULESET_METADATA.version}.`,
    });
  }

  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    disclaimer:
      'Internal KDP validation helps catch layout issues early, but it does NOT replace the official Amazon KDP Print Previewer before publishing.',
    status: errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass',
    errorCount,
    warningCount,
    passedCount,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

// =============================================================================
// PAGE VERSION DIFF HELPER
// =============================================================================

export interface PageVersionDiff {
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  pageFieldsChanged: string[];
  summary: string;
}

export function diffPageSnapshots(
  older: { page?: Record<string, unknown>; elements?: DesignerElement[] } | null | undefined,
  newer: { page?: Record<string, unknown>; elements?: DesignerElement[] } | null | undefined,
): PageVersionDiff {
  const oldPage = older?.page ?? {};
  const newPage = newer?.page ?? {};
  const pageFieldsChanged: string[] = [];
  for (const key of ['title', 'section_title', 'page_type', 'difficulty_level', 'learning_objective', 'approval_status', 'notes']) {
    if (String(oldPage[key] ?? '') !== String(newPage[key] ?? '')) {
      pageFieldsChanged.push(key);
    }
  }

  const oldEls = Array.isArray(older?.elements) ? older!.elements : [];
  const newEls = Array.isArray(newer?.elements) ? newer!.elements : [];
  const oldMap = new Map(oldEls.map((e) => [e.id, e]));
  const newMap = new Map(newEls.map((e) => [e.id, e]));

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;

  for (const [id, el] of newMap) {
    const prev = oldMap.get(id);
    if (!prev) {
      addedCount += 1;
    } else if (
      prev.x !== el.x ||
      prev.y !== el.y ||
      prev.width !== el.width ||
      prev.height !== el.height ||
      prev.rotation !== el.rotation ||
      prev.z_index !== el.z_index ||
      prev.visible !== el.visible ||
      prev.locked !== el.locked ||
      JSON.stringify(prev.content) !== JSON.stringify(el.content) ||
      JSON.stringify(prev.style) !== JSON.stringify(el.style)
    ) {
      modifiedCount += 1;
    }
  }
  for (const id of oldMap.keys()) {
    if (!newMap.has(id)) removedCount += 1;
  }

  const parts: string[] = [];
  if (addedCount > 0) parts.push(`+${addedCount} added`);
  if (removedCount > 0) parts.push(`-${removedCount} removed`);
  if (modifiedCount > 0) parts.push(`~${modifiedCount} modified`);
  if (pageFieldsChanged.length > 0) parts.push(`page metadata (${pageFieldsChanged.join(', ')})`);

  return {
    addedCount,
    removedCount,
    modifiedCount,
    pageFieldsChanged,
    summary: parts.length > 0 ? parts.join(', ') : 'No structural changes detected',
  };
}
