import { z } from 'zod';
import {
  evaluateKdpSpecs,
  KDP_CONSTANTS,
  KDP_RULESET_METADATA,
  type KdpSpecInput,
} from './kdpSpecs.ts';
import {
  PT_PER_INCH,
  detectTextOverflow,
  inToPt,
  roundPt,
  pageElementStyleSchema,
} from './pageDesignerSchemas.ts';

/**
 * Deterministic Wraparound Cover Coordinate System:
 * - Stored units: PDF points (pt), 1 inch = 72 pt.
 * - Origin (0, 0): Top-left corner of the FULL cover PDF spread (including outer bleed or hardcover wrap).
 * - Horizontal layout left-to-right:
 *   [bleed/wrap] [BACK COVER] [left hinge] [SPINE] [right hinge] [FRONT COVER] [bleed/wrap]
 */

export const COVER_ZONES = ['front', 'spine', 'back', 'spread'] as const;
export type CoverZone = (typeof COVER_ZONES)[number];

export const COVER_ELEMENT_TYPES = ['heading', 'text', 'image', 'shape'] as const;
export type CoverElementType = (typeof COVER_ELEMENT_TYPES)[number];

export const coverBackgroundSchema = z
  .object({
    front: z.string().max(40).default('#FAF7F1'),
    spine: z.string().max(40).default('#1F1D1A'),
    back: z.string().max(40).default('#FAF7F1'),
  })
  .strict();

export type CoverBackgroundSpec = z.infer<typeof coverBackgroundSchema>;

export const coverElementSchema = z
  .object({
    id: z.string().min(1).max(120),
    zone: z.enum(COVER_ZONES).default('front'),
    element_type: z.enum(COVER_ELEMENT_TYPES),
    name: z.string().trim().max(120).default(''),
    z_index: z.number().int().min(-100).max(1000).default(0),
    x: z.number().finite().min(-5000).max(10000),
    y: z.number().finite().min(-5000).max(10000),
    width: z.number().finite().min(4).max(10000),
    height: z.number().finite().min(4).max(10000),
    rotation: z.number().finite().min(-360).max(360).default(0),
    content: z.record(z.string(), z.unknown()).default({}),
    style: pageElementStyleSchema.default({}),
    locked: z.boolean().default(false),
    visible: z.boolean().default(true),
    illustration_id: z.string().uuid().nullable().optional(),
    provenance: z
      .enum(['human_created', 'human_edited', 'ai_assisted', 'ai_generated'])
      .default('human_created'),
  })
  .strict();

export type CoverElement = z.infer<typeof coverElementSchema>;

export const coverSaveSchema = z
  .object({
    expected_revision: z.number().int().min(1).nullable().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    finish: z.enum(['matte', 'glossy']).optional(),
    background_spec: coverBackgroundSchema.optional(),
    elements: z.array(coverElementSchema).max(120).optional(),
    page_count_override: z.number().int().min(24).max(828).nullable().optional(),
    include_barcode_zone: z.boolean().optional(),
  })
  .strict();

export const coverVersionCreateSchema = z
  .object({
    label: z.string().trim().min(1, 'Version label is required').max(140),
    summary: z.string().trim().max(800).optional().default(''),
    version_kind: z.enum(['manual', 'auto_recovery', 'restored']).optional().default('manual'),
  })
  .strict();

export const pdfExportRequestSchema = z
  .object({
    export_type: z.enum(['interior_pdf', 'cover_pdf']),
    include_proof_guides: z.boolean().optional().default(false),
    page_count_override: z.number().int().min(24).max(828).nullable().optional(),
    allow_warnings: z.boolean().optional().default(true),
  })
  .strict();

export interface CoverRectPt {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CoverWrapGeometryPt {
  rulesetVersion: string;
  verifiedDate: string;
  sourceUrls: readonly string[];
  bookFormat: KdpSpecInput['book_format'];
  pageCountUsed: number;
  isHardcoverEstimate: boolean;
  trimWidthIn: number;
  trimHeightIn: number;
  edgeAllowanceIn: number;
  hingeWidthIn: number;
  spineWidthIn: number;
  spineWidthMm: number;
  fullWidthIn: number;
  fullHeightIn: number;
  fullWidthMm: number;
  fullHeightMm: number;
  fullWidthPt: number;
  fullHeightPt: number;
  edgeAllowancePt: number;
  hingeWidthPt: number;
  spineWidthPt: number;
  trimWidthPt: number;
  trimHeightPt: number;
  safeMarginPt: number;
  spineTextAllowed: boolean;
  spineTextMinPages: number;
  backRectPt: CoverRectPt;
  leftHingeRectPt: CoverRectPt;
  spineRectPt: CoverRectPt;
  rightHingeRectPt: CoverRectPt;
  frontRectPt: CoverRectPt;
  barcodeSafeRectPt: CoverRectPt;
}

export function computeCoverWrapGeometry(
  spec: KdpSpecInput,
  pageCountOverride?: number | null,
): CoverWrapGeometryPt {
  const effectivePages =
    typeof pageCountOverride === 'number' && Number.isFinite(pageCountOverride) && pageCountOverride >= 24
      ? Math.floor(pageCountOverride)
      : Math.max(24, Math.floor(spec.target_page_count || 80));

  const kdp = evaluateKdpSpecs({
    ...spec,
    target_page_count: effectivePages,
  });

  const trimWidthIn = kdp.trim?.widthIn ?? 8.5;
  const trimHeightIn = kdp.trim?.heightIn ?? 11;
  const edgeAllowanceIn = kdp.isPrint ? kdp.coverEdgeAllowanceIn : KDP_CONSTANTS.paperbackBleedIn;
  const hingeWidthIn = kdp.isPrint ? kdp.hingeWidthIn : 0;
  const spineWidthIn = kdp.isPrint ? kdp.spineWidthIn : 0;
  const fullWidthIn = kdp.isPrint ? kdp.coverFullWidthIn : trimWidthIn * 2 + edgeAllowanceIn * 2;
  const fullHeightIn = kdp.isPrint ? kdp.coverFullHeightIn : trimHeightIn + edgeAllowanceIn * 2;

  const edgeAllowancePt = inToPt(edgeAllowanceIn);
  const hingeWidthPt = inToPt(hingeWidthIn);
  const spineWidthPt = inToPt(spineWidthIn);
  const trimWidthPt = inToPt(trimWidthIn);
  const trimHeightPt = inToPt(trimHeightIn);
  const fullWidthPt = roundPt(edgeAllowancePt * 2 + trimWidthPt * 2 + hingeWidthPt * 2 + spineWidthPt);
  const fullHeightPt = roundPt(edgeAllowancePt * 2 + trimHeightPt);
  const safeMarginPt = inToPt(kdp.isHardcoverEstimate ? 0.5 : 0.25);

  const backX = edgeAllowancePt;
  const leftHingeX = roundPt(backX + trimWidthPt);
  const spineX = roundPt(leftHingeX + hingeWidthPt);
  const rightHingeX = roundPt(spineX + spineWidthPt);
  const frontX = roundPt(rightHingeX + hingeWidthPt);

  // KDP paperback barcode box is 2.0" × 1.2" positioned bottom-right of back cover, 0.25" inside trim edges.
  const barcodeW = inToPt(KDP_CONSTANTS.barcodeWidthIn);
  const barcodeH = inToPt(KDP_CONSTANTS.barcodeHeightIn);
  const barcodeMargin = inToPt(0.25);

  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    bookFormat: spec.book_format,
    pageCountUsed: effectivePages,
    isHardcoverEstimate: kdp.isHardcoverEstimate,
    trimWidthIn,
    trimHeightIn,
    edgeAllowanceIn,
    hingeWidthIn,
    spineWidthIn,
    spineWidthMm: kdp.spineWidthMm,
    fullWidthIn,
    fullHeightIn,
    fullWidthMm: kdp.coverFullWidthMm,
    fullHeightMm: kdp.coverFullHeightMm,
    fullWidthPt,
    fullHeightPt,
    edgeAllowancePt,
    hingeWidthPt,
    spineWidthPt,
    trimWidthPt,
    trimHeightPt,
    safeMarginPt,
    spineTextAllowed: kdp.spineTextAllowed,
    spineTextMinPages: kdp.spineTextMinPages,
    backRectPt: { x: backX, y: edgeAllowancePt, width: trimWidthPt, height: trimHeightPt },
    leftHingeRectPt: { x: leftHingeX, y: edgeAllowancePt, width: hingeWidthPt, height: trimHeightPt },
    spineRectPt: { x: spineX, y: edgeAllowancePt, width: spineWidthPt, height: trimHeightPt },
    rightHingeRectPt: { x: rightHingeX, y: edgeAllowancePt, width: hingeWidthPt, height: trimHeightPt },
    frontRectPt: { x: frontX, y: edgeAllowancePt, width: trimWidthPt, height: trimHeightPt },
    barcodeSafeRectPt: {
      x: roundPt(backX + trimWidthPt - barcodeMargin - barcodeW),
      y: roundPt(edgeAllowancePt + trimHeightPt - barcodeMargin - barcodeH),
      width: barcodeW,
      height: barcodeH,
    },
  };
}

export function rectsOverlap(a: CoverRectPt, b: CoverRectPt): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export interface CoverValidationIssue {
  id: string;
  elementId?: string;
  severity: 'error' | 'warning' | 'pass';
  category:
    | 'kdp_spec'
    | 'spine_text'
    | 'barcode_zone'
    | 'safe_zone'
    | 'bleed_bounds'
    | 'text_overflow'
    | 'image_resolution'
    | 'hardcover_template';
  label: string;
  message: string;
}

export interface CoverValidationReport {
  rulesetVersion: string;
  verifiedDate: string;
  sourceUrls: readonly string[];
  disclaimer: string;
  status: 'pass' | 'warning' | 'error';
  errorCount: number;
  warningCount: number;
  passedCount: number;
  issues: CoverValidationIssue[];
  checkedAt: string;
}

export function validateCoverDesign(input: {
  spec: KdpSpecInput;
  elements: CoverElement[];
  includeBarcodeZone: boolean;
  pageCountOverride?: number | null;
}): CoverValidationReport {
  const effectivePages =
    typeof input.pageCountOverride === 'number' && input.pageCountOverride >= 24
      ? Math.floor(input.pageCountOverride)
      : input.spec.target_page_count;

  const kdp = evaluateKdpSpecs({ ...input.spec, target_page_count: effectivePages });
  const geom = computeCoverWrapGeometry(input.spec, effectivePages);
  const issues: CoverValidationIssue[] = [];

  if (input.spec.book_format === 'ebook') {
    issues.push({
      id: 'cover_ebook_note',
      severity: 'warning',
      category: 'kdp_spec',
      label: 'eBook format selected',
      message: 'Wraparound print covers apply to Paperback and Hardcover titles. Switch format to print to verify spine dimensions.',
    });
  }

  for (const err of kdp.errors) {
    issues.push({
      id: `kdp_${err.id}`,
      severity: 'error',
      category: 'kdp_spec',
      label: `Book spec: ${err.label}`,
      message: err.message,
    });
  }

  if (geom.isHardcoverEstimate) {
    issues.push({
      id: 'hardcover_est',
      severity: 'warning',
      category: 'hardcover_template',
      label: 'Hardcover wraparound estimate',
      message:
        'Hardcover spine allowance (+0.189"), wrap (0.591"), and hinge (0.394") are estimates. Always cross-check against https://kdp.amazon.com/cover-templates before uploading.',
    });
  }

  for (const el of input.elements) {
    if (!el.visible) continue;
    const label = el.name || el.element_type;
    const rect: CoverRectPt = { x: el.x, y: el.y, width: el.width, height: el.height };

    // 1. Spine text minimum check
    if (el.zone === 'spine' && (el.element_type === 'text' || el.element_type === 'heading')) {
      const txt = String(el.content?.text ?? '').trim();
      if (txt.length > 0 && !geom.spineTextAllowed) {
        issues.push({
          id: `spine_min_${el.id}`,
          elementId: el.id,
          severity: 'error',
          category: 'spine_text',
          label: `Spine text not allowed (${geom.pageCountUsed} pp)`,
          message: `KDP prohibits spine text under ${geom.spineTextMinPages} pages for ${geom.bookFormat}. Clear or hide "${label}".`,
        });
      }
    }

    // 2. Outside full wraparound PDF bounds
    if (
      el.x < -1.5 ||
      el.y < -1.5 ||
      el.x + el.width > geom.fullWidthPt + 1.5 ||
      el.y + el.height > geom.fullHeightPt + 1.5
    ) {
      issues.push({
        id: `bleed_${el.id}`,
        elementId: el.id,
        severity: 'error',
        category: 'bleed_bounds',
        label: `Outside cover PDF: ${label}`,
        message: `"${label}" extends past the full wraparound PDF boundary (${geom.fullWidthIn}" × ${geom.fullHeightIn}").`,
      });
    }

    // 3. Barcode safe zone collision on back cover
    if (
      input.includeBarcodeZone &&
      el.element_type !== 'shape' &&
      rectsOverlap(rect, geom.barcodeSafeRectPt)
    ) {
      issues.push({
        id: `barcode_${el.id}`,
        elementId: el.id,
        severity: el.element_type === 'image' ? 'warning' : 'error',
        category: 'barcode_zone',
        label: `Overlaps barcode zone: ${label}`,
        message: `"${label}" overlaps the KDP 2.0" × 1.2" barcode safety box on the lower-right back cover.`,
      });
    }

    // 4. Text safe zone check (front/back text away from trim & fold edges)
    if ((el.element_type === 'text' || el.element_type === 'heading') && el.zone === 'front') {
      const fr = geom.frontRectPt;
      const m = geom.safeMarginPt;
      if (el.x < fr.x + m - 1 || el.x + el.width > fr.x + fr.width - m + 1 || el.y < fr.y + m - 1 || el.y + el.height > fr.y + fr.height - m + 1) {
        issues.push({
          id: `safe_front_${el.id}`,
          elementId: el.id,
          severity: 'warning',
          category: 'safe_zone',
          label: `Near front trim/fold edge: ${label}`,
          message: `Keep "${label}" inside the front cover safe margin to prevent clipping or hinge bending.`,
        });
      }
    }

    if ((el.element_type === 'text' || el.element_type === 'heading') && el.zone === 'back') {
      const br = geom.backRectPt;
      const m = geom.safeMarginPt;
      if (el.x < br.x + m - 1 || el.x + el.width > br.x + br.width - m + 1 || el.y < br.y + m - 1 || el.y + el.height > br.y + br.height - m + 1) {
        issues.push({
          id: `safe_back_${el.id}`,
          elementId: el.id,
          severity: 'warning',
          category: 'safe_zone',
          label: `Near back trim/fold edge: ${label}`,
          message: `Keep "${label}" inside the back cover safe margin.`,
        });
      }
    }

    // 5. Text overflow check (skip rotated spine text)
    if (el.zone !== 'spine' && (el.element_type === 'text' || el.element_type === 'heading')) {
      const ov = detectTextOverflow({
        element_type: el.element_type,
        width: el.width,
        height: el.height,
        content: el.content,
        style: el.style,
      });
      if (ov.overflows) {
        issues.push({
          id: `ovf_${el.id}`,
          elementId: el.id,
          severity: 'error',
          category: 'text_overflow',
          label: `Text overflow risk: ${label}`,
          message: `"${label}" needs ~${ov.estimatedHeightPt} pt vertically (box is ${ov.availableHeightPt} pt).`,
        });
      }
    }

    // 6. Image DPI check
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
            label: `Image resolution ~${effDpi} DPI: ${label}`,
            message: `${natW}×${natH} px at ${wIn.toFixed(2)}"×${hIn.toFixed(2)}" yields ~${effDpi} DPI (KDP recommends 300 DPI).`,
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
      id: 'cover_ok',
      severity: 'pass',
      category: 'kdp_spec',
      label: 'All checked KDP cover rules passed',
      message: `No bleed, barcode, spine text, overflow, or resolution issues found under ${KDP_RULESET_METADATA.version}.`,
    });
  }

  return {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    disclaimer:
      'Internal cover checks do NOT replace the official Amazon KDP Cover Calculator & Print Previewer before publishing.',
    status: errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass',
    errorCount,
    warningCount,
    passedCount,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

export function createDefaultCoverElements(
  book: {
    title: string;
    subtitle?: string;
    description?: string;
    author_name?: string;
    publisher_name?: string;
  },
  geom: CoverWrapGeometryPt,
): CoverElement[] {
  const fr = geom.frontRectPt;
  const br = geom.backRectPt;
  const sr = geom.spineRectPt;
  const pad = inToPt(0.5);

  const elements: CoverElement[] = [
    // Front Cover Elements
    {
      id: 'front-title',
      zone: 'front',
      element_type: 'heading',
      name: 'Front Title',
      z_index: 2,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + inToPt(0.9)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(1.8),
      rotation: 0,
      content: { text: book.title || 'My Children’s Book' },
      style: {
        fontFamily: 'Fraunces',
        fontSize: 34,
        fontWeight: '700',
        color: '#1F1D1A',
        textAlign: 'center',
        lineHeight: 1.15,
        padding: 6,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
    {
      id: 'front-subtitle',
      zone: 'front',
      element_type: 'text',
      name: 'Front Subtitle',
      z_index: 3,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + inToPt(2.8)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(0.9),
      rotation: 0,
      content: { text: book.subtitle || 'Fun, engaging activities for curious young minds' },
      style: {
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 15,
        fontStyle: 'italic',
        color: '#5C574E',
        textAlign: 'center',
        lineHeight: 1.35,
        padding: 4,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
    {
      id: 'front-art',
      zone: 'front',
      element_type: 'image',
      name: 'Front Cover Artwork',
      z_index: 1,
      x: roundPt(fr.x + fr.width / 2 - inToPt(2.1)),
      y: roundPt(fr.y + inToPt(3.8)),
      width: inToPt(4.2),
      height: inToPt(Math.min(4.2, Math.max(2.2, geom.trimHeightIn - 5.2))),
      rotation: 0,
      content: { title: 'Select cover artwork from Illustration Lab', preserve_aspect_ratio: true },
      style: {
        objectFit: 'contain',
        backgroundColor: '#F3EFE6',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: '#CFC8B8',
        borderRadius: 10,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
    {
      id: 'front-author',
      zone: 'front',
      element_type: 'text',
      name: 'Front Author Line',
      z_index: 4,
      x: roundPt(fr.x + pad),
      y: roundPt(fr.y + fr.height - inToPt(1.0)),
      width: roundPt(fr.width - pad * 2),
      height: inToPt(0.55),
      rotation: 0,
      content: { text: book.author_name || 'Author Name' },
      style: {
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 14,
        fontWeight: '600',
        color: '#1F1D1A',
        textAlign: 'center',
        padding: 4,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
    // Back Cover Elements (kept clear of bottom-right barcode safe zone)
    {
      id: 'back-blurb',
      zone: 'back',
      element_type: 'text',
      name: 'Back Cover Description',
      z_index: 2,
      x: roundPt(br.x + pad),
      y: roundPt(br.y + inToPt(1.2)),
      width: roundPt(br.width - pad * 2),
      height: inToPt(3.2),
      rotation: 0,
      content: {
        text:
          book.description ||
          'Write an engaging back-cover summary introducing what young readers will learn, trace, explore, and enjoy inside this book.',
      },
      style: {
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 12.5,
        color: '#1F1D1A',
        textAlign: 'left',
        lineHeight: 1.5,
        padding: 8,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
    {
      id: 'back-imprint',
      zone: 'back',
      element_type: 'text',
      name: 'Back Imprint',
      z_index: 3,
      x: roundPt(br.x + pad),
      y: roundPt(br.y + br.height - inToPt(1.1)),
      width: roundPt(Math.max(120, br.width - pad * 2 - inToPt(2.3))),
      height: inToPt(0.55),
      rotation: 0,
      content: { text: book.publisher_name || 'MyBoo Publishing' },
      style: {
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 11,
        fontWeight: '600',
        color: '#4A453D',
        textAlign: 'left',
        padding: 4,
      },
      locked: false,
      visible: true,
      illustration_id: null,
      provenance: 'human_created',
    },
  ];

  // Spine Title (auto-hidden when below KDP minimum page count)
  elements.push({
    id: 'spine-title',
    zone: 'spine',
    element_type: 'text',
    name: 'Spine Title',
    z_index: 5,
    x: roundPt(sr.x + Math.max(0, sr.width / 2 - inToPt(0.1))),
    y: roundPt(sr.y + inToPt(0.8)),
    width: roundPt(Math.max(12, Math.min(sr.width, inToPt(0.35)))),
    height: roundPt(Math.max(120, sr.height - inToPt(1.6))),
    rotation: 0,
    content: {
      text: `${book.title || 'Book Title'}${book.author_name ? `  ·  ${book.author_name}` : ''}`,
    },
    style: {
      fontFamily: 'Plus Jakarta Sans',
      fontSize: Math.max(6, Math.min(11, Math.floor((sr.width || 12) * 0.55))),
      fontWeight: '600',
      color: '#FAF7F1',
      textAlign: 'center',
    },
    locked: false,
    visible: geom.spineTextAllowed,
    illustration_id: null,
    provenance: 'human_created',
  });

  return elements;
}

export function diffCoverSnapshots(
  older: { title?: string; finish?: string; elements?: CoverElement[] } | null | undefined,
  newer: { title?: string; finish?: string; elements?: CoverElement[] } | null | undefined,
): { addedCount: number; removedCount: number; modifiedCount: number; summary: string } {
  const oldEls = Array.isArray(older?.elements) ? older!.elements : [];
  const newEls = Array.isArray(newer?.elements) ? newer!.elements : [];
  const oldMap = new Map(oldEls.map((e) => [e.id, e]));
  const newMap = new Map(newEls.map((e) => [e.id, e]));
  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  for (const [id, el] of newMap) {
    const prev = oldMap.get(id);
    if (!prev) addedCount += 1;
    else if (JSON.stringify(prev) !== JSON.stringify(el)) modifiedCount += 1;
  }
  for (const id of oldMap.keys()) {
    if (!newMap.has(id)) removedCount += 1;
  }
  const parts: string[] = [];
  if (addedCount > 0) parts.push(`+${addedCount} added`);
  if (removedCount > 0) parts.push(`-${removedCount} removed`);
  if (modifiedCount > 0) parts.push(`~${modifiedCount} modified`);
  if (older?.finish !== newer?.finish) parts.push('finish changed');
  if (older?.title !== newer?.title) parts.push('title changed');
  return {
    addedCount,
    removedCount,
    modifiedCount,
    summary: parts.length > 0 ? parts.join(', ') : 'No structural changes detected',
  };
}
