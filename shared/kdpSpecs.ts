/**
 * Versioned Amazon KDP print specification calculator & validator.
 *
 * Official sources:
 * - https://kdp.amazon.com/en_US/help/topic/G201834180 (Paperback & Hardcover Specs)
 * - https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6 (Trim Size, Bleed, Margins)
 * - https://kdp.amazon.com/cover-templates (Official Cover Calculator & Templates)
 *
 * IMPORTANT: Always verify final print-ready files against Amazon KDP's official
 * Print Cover Calculator & Previewer before publishing. Passing these checks does
 * not guarantee Amazon approval.
 */

export const KDP_RULESET_METADATA = {
  version: 'kdp-print-rules-2026-12-28',
  verifiedDate: '2026-12-28',
  sourceUrls: [
    'https://kdp.amazon.com/en_US/help/topic/G201834180',
    'https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6',
    'https://kdp.amazon.com/cover-templates',
  ],
} as const;

export type KdpBookFormat = 'paperback' | 'hardcover' | 'ebook';
export type KdpInteriorType = 'black_and_white' | 'standard_color' | 'premium_color';
export type KdpPaperType = 'white' | 'cream';
export type KdpInkType = 'black' | 'color';
export type KdpBleedConfig = 'no_bleed' | 'bleed';

export interface KdpPageRange {
  min: number;
  max: number;
}

export interface KdpTrimDefinition {
  value: string;
  label: string;
  widthIn: number;
  heightIn: number;
  isLargeTrim: boolean;
  /** Exact paperback page bounds per interior/paper combination; null means unsupported. */
  paperbackLimits: {
    black_and_white_white: KdpPageRange | null;
    black_and_white_cream: KdpPageRange | null;
    standard_color_white: KdpPageRange | null;
    premium_color_white: KdpPageRange | null;
  };
  /** Exact hardcover (case laminate) page bounds per interior/paper combination; null means unsupported. */
  hardcoverLimits: {
    black_and_white_white: KdpPageRange | null;
    black_and_white_cream: KdpPageRange | null;
    standard_color_white: KdpPageRange | null;
    premium_color_white: KdpPageRange | null;
  };
  paperbackSupported: boolean;
  hardcoverSupported: boolean;
}

const STANDARD_PAPERBACK_LIMITS = {
  black_and_white_white: { min: 24, max: 828 },
  black_and_white_cream: { min: 24, max: 776 },
  standard_color_white: { min: 72, max: 600 },
  premium_color_white: { min: 24, max: 828 },
} as const;

const WIDE_LETTER_PAPERBACK_LIMITS = {
  black_and_white_white: { min: 24, max: 590 },
  black_and_white_cream: { min: 24, max: 550 },
  standard_color_white: { min: 72, max: 600 },
  premium_color_white: { min: 24, max: 590 },
} as const;

const UNSUPPORTED_PAPERBACK_LIMITS = {
  black_and_white_white: null,
  black_and_white_cream: null,
  standard_color_white: null,
  premium_color_white: null,
} as const;

/**
 * Official KDP Hardcover (case laminate) does NOT support Standard Color.
 * Only 5 standard trim sizes support hardcover, 75–550 pages.
 */
const SUPPORTED_HARDCOVER_LIMITS = {
  black_and_white_white: { min: 75, max: 550 },
  black_and_white_cream: { min: 75, max: 550 },
  standard_color_white: null, // Unsupported by KDP for hardcover
  premium_color_white: { min: 75, max: 550 },
} as const;

const UNSUPPORTED_HARDCOVER_LIMITS = {
  black_and_white_white: null,
  black_and_white_cream: null,
  standard_color_white: null,
  premium_color_white: null,
} as const;

/**
 * Versioned trim catalog with exact per-trim, per-format, per-ink/paper limits.
 * Large trim classification on KDP: width > 6.12" OR height > 9".
 */
export const KDP_TRIM_CATALOG: KdpTrimDefinition[] = [
  {
    value: '5.5x8.5',
    label: '5.5" × 8.5" (Digest)',
    widthIn: 5.5,
    heightIn: 8.5,
    isLargeTrim: false,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '6x9',
    label: '6" × 9" (Compact Reader)',
    widthIn: 6,
    heightIn: 9,
    isLargeTrim: false,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '6.14x9.21',
    label: '6.14" × 9.21" (Royal)',
    widthIn: 6.14,
    heightIn: 9.21,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '7x10',
    label: '7" × 10" (Educational Workbook)',
    widthIn: 7,
    heightIn: 10,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: true,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '7.5x9.25',
    label: '7.5" × 9.25" (Composition Workbook)',
    widthIn: 7.5,
    heightIn: 9.25,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '8x10',
    label: '8" × 10" (Activity & Storybooks)',
    widthIn: 8,
    heightIn: 10,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: STANDARD_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '8.25x11',
    label: '8.25" × 11" (Hardcover Only)',
    widthIn: 8.25,
    heightIn: 11,
    isLargeTrim: true,
    paperbackSupported: false,
    hardcoverSupported: true,
    paperbackLimits: UNSUPPORTED_PAPERBACK_LIMITS,
    hardcoverLimits: SUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '8.5x8.5',
    label: '8.5" × 8.5" (Square Picture Books)',
    widthIn: 8.5,
    heightIn: 8.5,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: WIDE_LETTER_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS,
  },
  {
    value: '8.5x11',
    label: '8.5" × 11" (Workbooks & Coloring)',
    widthIn: 8.5,
    heightIn: 11,
    isLargeTrim: true,
    paperbackSupported: true,
    hardcoverSupported: false,
    paperbackLimits: WIDE_LETTER_PAPERBACK_LIMITS,
    hardcoverLimits: UNSUPPORTED_HARDCOVER_LIMITS,
  },
];

/** Official KDP paper thickness multipliers (inches per page). */
export const KDP_SPINE_MULTIPLIER_IN = {
  black_and_white_white: 0.002252,
  black_and_white_cream: 0.0025,
  standard_color_white: 0.002252,
  premium_color_white: 0.002347,
} as const;

export const KDP_CONSTANTS = {
  paperbackBleedIn: 0.125,
  paperbackSpineTextMinPages: 79,
  hardcoverSpineTextMinPages: 80,
  hardcoverSpineAllowanceIn: 0.189, // ~4.8 mm case laminate board allowance (estimate)
  hardcoverWrapIn: 0.591, // ~15 mm wrap on all 4 outer edges (estimate)
  hardcoverHingeIn: 0.394, // ~10 mm hinge channel each side of spine (estimate)
  outsideMarginNoBleedIn: 0.25,
  outsideMarginWithBleedIn: 0.375,
  minDpi: 300,
  barcodeWidthIn: 2.0,
  barcodeHeightIn: 1.2,
  inchesToMm: 25.4,
} as const;

export type CheckKind = 'missing_selection' | 'unsupported_combination' | 'range_limit' | 'consistency' | 'advisory';

export interface SpecCheckItem {
  id: string;
  label: string;
  severity: 'pass' | 'warning' | 'error';
  kind: CheckKind;
  message: string;
}

export interface KdpSpecInput {
  book_format: KdpBookFormat;
  interior_type: KdpInteriorType;
  paper_type: KdpPaperType;
  ink_type: KdpInkType;
  trim_size: string;
  target_page_count: number;
  bleed_config: KdpBleedConfig;
}

export interface KdpComputedGeometry {
  rulesetVersion: string;
  verifiedDate: string;
  sourceUrls: readonly string[];
  selectedSpecs: KdpSpecInput;
  isPrint: boolean;
  trim: KdpTrimDefinition | null;
  pageBounds: KdpPageRange | null;
  insideMarginIn: number;
  outsideMarginIn: number;
  topBottomMarginIn: number;
  interiorPdfWidthIn: number;
  interiorPdfHeightIn: number;
  spineMultiplierIn: number;
  spineWidthIn: number;
  spineWidthMm: number;
  spineTextAllowed: boolean;
  spineTextMinPages: number;
  coverFullWidthIn: number;
  coverFullHeightIn: number;
  coverFullWidthMm: number;
  coverFullHeightMm: number;
  coverEdgeAllowanceIn: number;
  hingeWidthIn: number;
  isHardcoverEstimate: boolean;
  minRecommendedDpi: number;
  checks: SpecCheckItem[];
  errors: SpecCheckItem[];
  warnings: SpecCheckItem[];
  errorCount: number;
  warningCount: number;
  passedCount: number;
  isEligible: boolean;
}

export function findTrimDefinition(trimSize: string): KdpTrimDefinition | null {
  return KDP_TRIM_CATALOG.find((t) => t.value === trimSize) ?? null;
}

function resolveComboKey(
  interiorType: KdpInteriorType,
  paperType: KdpPaperType,
): keyof KdpTrimDefinition['paperbackLimits'] | null {
  if (interiorType === 'black_and_white') {
    return paperType === 'cream' ? 'black_and_white_cream' : 'black_and_white_white';
  }
  if (paperType !== 'white') return null; // Color requires white paper
  return interiorType === 'standard_color' ? 'standard_color_white' : 'premium_color_white';
}

export function getSpineMultiplierIn(
  interiorType: KdpInteriorType,
  paperType: KdpPaperType,
): number {
  if (interiorType === 'standard_color') return KDP_SPINE_MULTIPLIER_IN.standard_color_white;
  if (interiorType === 'premium_color') return KDP_SPINE_MULTIPLIER_IN.premium_color_white;
  return paperType === 'cream'
    ? KDP_SPINE_MULTIPLIER_IN.black_and_white_cream
    : KDP_SPINE_MULTIPLIER_IN.black_and_white_white;
}

export function getGutterMarginIn(pageCount: number): number {
  if (pageCount <= 150) return 0.375;
  if (pageCount <= 300) return 0.5;
  if (pageCount <= 500) return 0.625;
  if (pageCount <= 700) return 0.75;
  return 0.875;
}

export function getExactPageCountBounds(
  format: KdpBookFormat,
  trim: KdpTrimDefinition | null,
  interiorType: KdpInteriorType,
  paperType: KdpPaperType,
): KdpPageRange | null {
  if (format === 'ebook' || !trim) return null;
  const combo = resolveComboKey(interiorType, paperType);
  if (!combo) return null;
  return format === 'hardcover' ? trim.hardcoverLimits[combo] : trim.paperbackLimits[combo];
}

function roundTo(n: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

export function evaluateKdpSpecs(input: KdpSpecInput): KdpComputedGeometry {
  const checks: SpecCheckItem[] = [];
  const trim = input.trim_size ? findTrimDefinition(input.trim_size) : null;
  const pages = Math.max(0, Math.floor(Number(input.target_page_count) || 0));
  const isPrint = input.book_format !== 'ebook';

  const baseMeta = {
    rulesetVersion: KDP_RULESET_METADATA.version,
    verifiedDate: KDP_RULESET_METADATA.verifiedDate,
    sourceUrls: KDP_RULESET_METADATA.sourceUrls,
    selectedSpecs: { ...input },
  };

  if (!isPrint) {
    checks.push({
      id: 'format_ebook',
      label: 'Digital format',
      severity: 'pass',
      kind: 'advisory',
      message: 'eBooks do not use fixed print trim sizes, bleed, or spine dimensions.',
    });
    return {
      ...baseMeta,
      isPrint: false,
      trim,
      pageBounds: null,
      insideMarginIn: 0,
      outsideMarginIn: 0,
      topBottomMarginIn: 0,
      interiorPdfWidthIn: 0,
      interiorPdfHeightIn: 0,
      spineMultiplierIn: 0,
      spineWidthIn: 0,
      spineWidthMm: 0,
      spineTextAllowed: false,
      spineTextMinPages: 0,
      coverFullWidthIn: 0,
      coverFullHeightIn: 0,
      coverFullWidthMm: 0,
      coverFullHeightMm: 0,
      coverEdgeAllowanceIn: 0,
      hingeWidthIn: 0,
      isHardcoverEstimate: false,
      minRecommendedDpi: KDP_CONSTANTS.minDpi,
      checks,
      errors: [],
      warnings: [],
      errorCount: 0,
      warningCount: 0,
      passedCount: 1,
      isEligible: true,
    };
  }

  // 1. Missing vs unknown vs unsupported trim size
  if (!input.trim_size || !input.trim_size.trim()) {
    checks.push({
      id: 'trim_missing',
      label: 'Trim size selection',
      severity: 'error',
      kind: 'missing_selection',
      message: 'No trim size selected. Choose a supported KDP trim size.',
    });
  } else if (!trim) {
    checks.push({
      id: 'trim_unknown',
      label: 'Trim size',
      severity: 'error',
      kind: 'unsupported_combination',
      message: `Trim size "${input.trim_size}" is not in the supported KDP catalog (${KDP_RULESET_METADATA.version}).`,
    });
  } else if (input.book_format === 'paperback' && !trim.paperbackSupported) {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'error',
      kind: 'unsupported_combination',
      message: `${trim.label} is not supported for paperback. Choose another trim size or switch format to hardcover.`,
    });
  } else if (input.book_format === 'hardcover' && !trim.hardcoverSupported) {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'error',
      kind: 'unsupported_combination',
      message: `${trim.label} is not supported for KDP hardcover. Supported hardcover trims: 5.5"×8.5", 6"×9", 6.14"×9.21", 7"×10", and 8.25"×11".`,
    });
  } else {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'pass',
      kind: 'advisory',
      message: `${trim.label} is supported for ${input.book_format} (${trim.isLargeTrim ? 'large trim' : 'regular trim'}).`,
    });
  }

  // 2. Hardcover Standard Color rejection (unsupported on KDP!)
  if (input.book_format === 'hardcover' && input.interior_type === 'standard_color') {
    checks.push({
      id: 'hardcover_standard_color_unsupported',
      label: 'Hardcover ink compatibility',
      severity: 'error',
      kind: 'unsupported_combination',
      message:
        'Standard Color ink is NOT supported for Amazon KDP hardcover books. Choose Black & White or Premium Color on white paper.',
    });
  }

  // 3. Paper & ink compatibility
  const colorRequiresWhite =
    (input.interior_type === 'standard_color' || input.interior_type === 'premium_color') &&
    input.paper_type !== 'white';

  if (colorRequiresWhite) {
    checks.push({
      id: 'paper_ink_compat',
      label: 'Paper & ink compatibility',
      severity: 'error',
      kind: 'unsupported_combination',
      message: 'Color interiors (Standard Color and Premium Color) require white paper on KDP.',
    });
  } else if (!(input.book_format === 'hardcover' && input.interior_type === 'standard_color')) {
    checks.push({
      id: 'paper_ink_compat',
      label: 'Paper & ink compatibility',
      severity: 'pass',
      kind: 'advisory',
      message:
        input.interior_type === 'black_and_white'
          ? `Black & white interior on ${input.paper_type} paper is compatible.`
          : `${input.interior_type === 'standard_color' ? 'Standard' : 'Premium'} color on white paper is compatible for ${input.book_format}.`,
    });
  }

  // 4. Ink field consistency warning
  const expectedInk: KdpInkType =
    input.interior_type === 'black_and_white' ? 'black' : 'color';
  if (input.ink_type !== expectedInk) {
    checks.push({
      id: 'ink_sync',
      label: 'Ink setting consistency',
      severity: 'warning',
      kind: 'consistency',
      message: `Ink type ("${input.ink_type}") differs from interior type ("${input.interior_type}"). Saving will normalize ink to "${expectedInk}".`,
    });
  }

  // 5. Exact per-trim page count eligibility
  const pageBounds = getExactPageCountBounds(
    input.book_format,
    trim,
    input.interior_type,
    input.paper_type,
  );
  if (pages <= 0) {
    checks.push({
      id: 'page_count_missing',
      label: 'Page count selection',
      severity: 'error',
      kind: 'missing_selection',
      message: 'Enter a positive target page count.',
    });
  } else if (pageBounds) {
    if (pages < pageBounds.min || pages > pageBounds.max) {
      checks.push({
        id: 'page_count_bounds',
        label: 'Page count limits',
        severity: 'error',
        kind: 'range_limit',
        message: `Page count (${pages}) must be between ${pageBounds.min} and ${pageBounds.max} pages for ${trim?.value ?? input.trim_size} ${input.book_format} (${input.interior_type}, ${input.paper_type} paper).`,
      });
    } else {
      checks.push({
        id: 'page_count_bounds',
        label: 'Page count limits',
        severity: 'pass',
        kind: 'advisory',
        message: `${pages} pages falls within the exact ${pageBounds.min}–${pageBounds.max} page range for ${trim?.value ?? input.trim_size}.`,
      });
    }
  }

  if (pages > 0 && pages % 2 !== 0) {
    checks.push({
      id: 'even_pages',
      label: 'Even page count',
      severity: 'warning',
      kind: 'advisory',
      message:
        'Odd page counts are rounded up to an even number during KDP print manufacturing (an extra blank page is appended).',
    });
  }

  // 6. Spine text minimum check
  const spineTextMinPages =
    input.book_format === 'hardcover'
      ? KDP_CONSTANTS.hardcoverSpineTextMinPages
      : KDP_CONSTANTS.paperbackSpineTextMinPages;
  const spineTextAllowed = pages >= spineTextMinPages;
  checks.push({
    id: 'spine_text',
    label: 'Spine text eligibility',
    severity: spineTextAllowed ? 'pass' : 'warning',
    kind: 'advisory',
    message: spineTextAllowed
      ? `At ${pages} pages, spine text is permitted (minimum ${spineTextMinPages} pages).`
      : `Spine text is not permitted below ${spineTextMinPages} pages for ${input.book_format}. Keep the spine blank.`,
  });

  // 7. Hardcover cover template disclaimer
  if (input.book_format === 'hardcover') {
    checks.push({
      id: 'hardcover_verify',
      label: 'Hardcover cover template required',
      severity: 'warning',
      kind: 'advisory',
      message:
        'Hardcover wraparound dimensions are estimates (+0.189" board allowance, 0.591" wrap, 0.394" hinges). Always verify final artwork against https://kdp.amazon.com/cover-templates before upload.',
    });
  }

  // 8. Bleed & margin guidance
  checks.push({
    id: 'bleed_info',
    label: 'Interior bleed & margins',
    severity: 'pass',
    kind: 'advisory',
    message:
      input.bleed_config === 'bleed'
        ? 'Bleed enabled: interior PDF adds +0.125" width and +0.25" height. Outside, top, and bottom margins must be at least 0.375".'
        : 'No bleed: interior PDF matches exact trim dimensions. Outside, top, and bottom margins must be at least 0.25".',
  });

  // Geometry math
  const widthIn = trim?.widthIn ?? 8.5;
  const heightIn = trim?.heightIn ?? 11;
  const hasBleed = input.bleed_config === 'bleed';
  const insideMarginIn = getGutterMarginIn(pages);
  const outsideMarginIn = hasBleed
    ? KDP_CONSTANTS.outsideMarginWithBleedIn
    : KDP_CONSTANTS.outsideMarginNoBleedIn;
  const topBottomMarginIn = outsideMarginIn;

  const interiorPdfWidthIn = roundTo(
    hasBleed ? widthIn + KDP_CONSTANTS.paperbackBleedIn : widthIn,
    3,
  );
  const interiorPdfHeightIn = roundTo(
    hasBleed ? heightIn + KDP_CONSTANTS.paperbackBleedIn * 2 : heightIn,
    3,
  );

  const spineMultiplierIn = getSpineMultiplierIn(input.interior_type, input.paper_type);
  const isHardcover = input.book_format === 'hardcover';
  const spineWidthIn = roundTo(
    pages * spineMultiplierIn + (isHardcover ? KDP_CONSTANTS.hardcoverSpineAllowanceIn : 0),
    3,
  );
  const spineWidthMm = roundTo(spineWidthIn * KDP_CONSTANTS.inchesToMm, 2);

  const coverEdgeAllowanceIn = isHardcover
    ? KDP_CONSTANTS.hardcoverWrapIn
    : KDP_CONSTANTS.paperbackBleedIn;
  const hingeWidthIn = isHardcover ? KDP_CONSTANTS.hardcoverHingeIn : 0;

  const coverFullWidthIn = roundTo(
    coverEdgeAllowanceIn +
      widthIn +
      hingeWidthIn +
      spineWidthIn +
      hingeWidthIn +
      widthIn +
      coverEdgeAllowanceIn,
    3,
  );
  const coverFullHeightIn = roundTo(coverEdgeAllowanceIn * 2 + heightIn, 3);

  const errors = checks.filter((c) => c.severity === 'error');
  const warnings = checks.filter((c) => c.severity === 'warning');
  const passedCount = checks.filter((c) => c.severity === 'pass').length;

  return {
    ...baseMeta,
    isPrint: true,
    trim,
    pageBounds,
    insideMarginIn,
    outsideMarginIn,
    topBottomMarginIn,
    interiorPdfWidthIn,
    interiorPdfHeightIn,
    spineMultiplierIn,
    spineWidthIn,
    spineWidthMm,
    spineTextAllowed,
    spineTextMinPages,
    coverFullWidthIn,
    coverFullHeightIn,
    coverFullWidthMm: roundTo(coverFullWidthIn * KDP_CONSTANTS.inchesToMm, 2),
    coverFullHeightMm: roundTo(coverFullHeightIn * KDP_CONSTANTS.inchesToMm, 2),
    coverEdgeAllowanceIn,
    hingeWidthIn,
    isHardcoverEstimate: isHardcover,
    minRecommendedDpi: KDP_CONSTANTS.minDpi,
    checks,
    errors,
    warnings,
    errorCount: errors.length,
    warningCount: warnings.length,
    passedCount,
    isEligible: errors.length === 0,
  };
}
