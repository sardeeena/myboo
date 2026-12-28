/**
 * Official Amazon KDP print specification calculator & validator.
 * Source: kdp.amazon.com help documentation (paperback & case laminate hardcover specs).
 *
 * IMPORTANT: Always verify final print-ready files against Amazon KDP's official
 * Print Cover Calculator & Previewer before publishing.
 */

export type KdpBookFormat = 'paperback' | 'hardcover' | 'ebook';
export type KdpInteriorType = 'black_and_white' | 'standard_color' | 'premium_color';
export type KdpPaperType = 'white' | 'cream';
export type KdpInkType = 'black' | 'color';
export type KdpBleedConfig = 'no_bleed' | 'bleed';

export interface KdpTrimDefinition {
  value: string;
  label: string;
  widthIn: number;
  heightIn: number;
  paperbackSupported: boolean;
  hardcoverSupported: boolean;
  isLargeTrim: boolean;
}

/**
 * Trim size definitions.
 * KDP classifies a paperback trim as "large" when width > 6.12" OR height > 9".
 * 8.25" x 11" is hardcover-only on KDP.
 */
export const KDP_TRIM_CATALOG: KdpTrimDefinition[] = [
  {
    value: '5.5x8.5',
    label: '5.5" × 8.5" (Digest)',
    widthIn: 5.5,
    heightIn: 8.5,
    paperbackSupported: true,
    hardcoverSupported: true,
    isLargeTrim: false,
  },
  {
    value: '6x9',
    label: '6" × 9" (Compact Reader)',
    widthIn: 6,
    heightIn: 9,
    paperbackSupported: true,
    hardcoverSupported: true,
    isLargeTrim: false,
  },
  {
    value: '6.14x9.21',
    label: '6.14" × 9.21" (Royal / Hardcover)',
    widthIn: 6.14,
    heightIn: 9.21,
    paperbackSupported: true,
    hardcoverSupported: true,
    isLargeTrim: true,
  },
  {
    value: '7x10',
    label: '7" × 10" (Educational Workbook)',
    widthIn: 7,
    heightIn: 10,
    paperbackSupported: true,
    hardcoverSupported: true,
    isLargeTrim: true,
  },
  {
    value: '7.5x9.25',
    label: '7.5" × 9.25" (Composition Workbook)',
    widthIn: 7.5,
    heightIn: 9.25,
    paperbackSupported: true,
    hardcoverSupported: false,
    isLargeTrim: true,
  },
  {
    value: '8x10',
    label: '8" × 10" (Activity & Storybooks)',
    widthIn: 8,
    heightIn: 10,
    paperbackSupported: true,
    hardcoverSupported: false,
    isLargeTrim: true,
  },
  {
    value: '8.25x11',
    label: '8.25" × 11" (Hardcover Only)',
    widthIn: 8.25,
    heightIn: 11,
    paperbackSupported: false,
    hardcoverSupported: true,
    isLargeTrim: true,
  },
  {
    value: '8.5x8.5',
    label: '8.5" × 8.5" (Square Picture Books)',
    widthIn: 8.5,
    heightIn: 8.5,
    paperbackSupported: true,
    hardcoverSupported: false,
    isLargeTrim: true,
  },
  {
    value: '8.5x11',
    label: '8.5" × 11" (Workbooks & Coloring)',
    widthIn: 8.5,
    heightIn: 11,
    paperbackSupported: true,
    hardcoverSupported: false,
    isLargeTrim: true,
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
  hardcoverMinPages: 75,
  hardcoverMaxPages: 550,
  hardcoverSpineAllowanceIn: 0.189, // ~4.8 mm case laminate board allowance
  hardcoverWrapIn: 0.591, // ~15 mm wrap on all 4 outer edges
  hardcoverHingeIn: 0.394, // ~10 mm hinge channel on each side of spine
  outsideMarginNoBleedIn: 0.25,
  outsideMarginWithBleedIn: 0.375,
  minDpi: 300,
  barcodeWidthIn: 2.0,
  barcodeHeightIn: 1.2,
  inchesToMm: 25.4,
} as const;

export interface SpecCheckItem {
  id: string;
  label: string;
  severity: 'pass' | 'warning' | 'error';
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

export interface KdpPageCountBounds {
  min: number;
  max: number;
}

export interface KdpComputedGeometry {
  isPrint: boolean;
  trim: KdpTrimDefinition | null;
  pageBounds: KdpPageCountBounds | null;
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
  errorCount: number;
  warningCount: number;
  passedCount: number;
  isEligible: boolean;
}

export function findTrimDefinition(trimSize: string): KdpTrimDefinition | null {
  return KDP_TRIM_CATALOG.find((t) => t.value === trimSize) ?? null;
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

/**
 * Returns KDP minimum inside (gutter) margin in inches based on total page count.
 */
export function getGutterMarginIn(pageCount: number): number {
  if (pageCount <= 150) return 0.375;
  if (pageCount <= 300) return 0.5;
  if (pageCount <= 500) return 0.625;
  if (pageCount <= 700) return 0.75;
  return 0.875;
}

/**
 * Computes official KDP page count bounds for the selected format, trim size, ink, and paper.
 */
export function getPageCountBounds(
  format: KdpBookFormat,
  trim: KdpTrimDefinition | null,
  interiorType: KdpInteriorType,
  paperType: KdpPaperType,
): KdpPageCountBounds | null {
  if (format === 'ebook') return null;

  if (format === 'hardcover') {
    return {
      min: KDP_CONSTANTS.hardcoverMinPages,
      max: KDP_CONSTANTS.hardcoverMaxPages,
    };
  }

  // Paperback bounds depend on ink/paper + whether trim is regular vs large
  const isLarge = trim?.isLargeTrim ?? true;

  if (interiorType === 'standard_color') {
    return { min: 72, max: 600 };
  }
  if (interiorType === 'premium_color') {
    return { min: 24, max: isLarge ? 590 : 828 };
  }
  // Black & white
  if (paperType === 'cream') {
    return { min: 24, max: isLarge ? 550 : 776 };
  }
  return { min: 24, max: isLarge ? 590 : 828 };
}

function roundTo(n: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

export function evaluateKdpSpecs(input: KdpSpecInput): KdpComputedGeometry {
  const checks: SpecCheckItem[] = [];
  const trim = findTrimDefinition(input.trim_size);
  const pages = Math.max(0, Math.floor(Number(input.target_page_count) || 0));
  const isPrint = input.book_format !== 'ebook';

  if (!isPrint) {
    checks.push({
      id: 'format_ebook',
      label: 'Digital format',
      severity: 'pass',
      message: 'eBooks do not use fixed print trim sizes, bleed, or spine dimensions.',
    });
    return {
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
      errorCount: 0,
      warningCount: 0,
      passedCount: 1,
      isEligible: true,
    };
  }

  // 1. Trim size eligibility
  if (!trim) {
    checks.push({
      id: 'trim_unknown',
      label: 'Trim size',
      severity: 'error',
      message: `Trim size "${input.trim_size}" is not in the supported KDP catalog.`,
    });
  } else if (input.book_format === 'paperback' && !trim.paperbackSupported) {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'error',
      message: `${trim.label} is not available for paperback. Choose another trim size or switch format to hardcover.`,
    });
  } else if (input.book_format === 'hardcover' && !trim.hardcoverSupported) {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'error',
      message: `${trim.label} is not available for KDP hardcover. Supported hardcover trims: 5.5"×8.5", 6"×9", 6.14"×9.21", 7"×10", and 8.25"×11".`,
    });
  } else {
    checks.push({
      id: 'trim_format',
      label: 'Trim size eligibility',
      severity: 'pass',
      message: `${trim.label} is supported for ${input.book_format} (${trim.isLargeTrim ? 'large trim' : 'regular trim'}).`,
    });
  }

  // 2. Paper & ink compatibility
  const colorRequiresWhite =
    (input.interior_type === 'standard_color' || input.interior_type === 'premium_color') &&
    input.paper_type !== 'white';

  if (colorRequiresWhite) {
    checks.push({
      id: 'paper_ink_compat',
      label: 'Paper & ink compatibility',
      severity: 'error',
      message: 'Color interiors (Standard Color and Premium Color) require white paper on KDP.',
    });
  } else {
    checks.push({
      id: 'paper_ink_compat',
      label: 'Paper & ink compatibility',
      severity: 'pass',
      message:
        input.interior_type === 'black_and_white'
          ? `Black & white interior on ${input.paper_type} paper is compatible.`
          : `${input.interior_type === 'standard_color' ? 'Standard' : 'Premium'} color on white paper is compatible.`,
    });
  }

  // 3. Ink field sync sanity check
  const expectedInk: KdpInkType =
    input.interior_type === 'black_and_white' ? 'black' : 'color';
  if (input.ink_type !== expectedInk) {
    checks.push({
      id: 'ink_sync',
      label: 'Ink setting consistency',
      severity: 'warning',
      message: `Ink type ("${input.ink_type}") differs from interior type ("${input.interior_type}"). Saving will normalize ink to "${expectedInk}".`,
    });
  }

  // 4. Page count eligibility
  const pageBounds = getPageCountBounds(
    input.book_format,
    trim,
    input.interior_type,
    input.paper_type,
  );
  if (pageBounds) {
    if (pages < pageBounds.min || pages > pageBounds.max) {
      checks.push({
        id: 'page_count_bounds',
        label: 'Page count limits',
        severity: 'error',
        message: `Page count (${pages}) must be between ${pageBounds.min} and ${pageBounds.max} pages for this format, trim, ink, and paper combination.`,
      });
    } else {
      checks.push({
        id: 'page_count_bounds',
        label: 'Page count limits',
        severity: 'pass',
        message: `${pages} pages falls within the ${pageBounds.min}–${pageBounds.max} page range.`,
      });
    }
  }

  if (pages > 0 && pages % 2 !== 0) {
    checks.push({
      id: 'even_pages',
      label: 'Even page count',
      severity: 'warning',
      message:
        'Odd page counts are rounded up to an even number during KDP print manufacturing (an extra blank page is appended).',
    });
  }

  // 5. Spine text minimum check
  const spineTextMinPages =
    input.book_format === 'hardcover'
      ? KDP_CONSTANTS.hardcoverSpineTextMinPages
      : KDP_CONSTANTS.paperbackSpineTextMinPages;
  const spineTextAllowed = pages >= spineTextMinPages;
  checks.push({
    id: 'spine_text',
    label: 'Spine text eligibility',
    severity: spineTextAllowed ? 'pass' : 'warning',
    message: spineTextAllowed
      ? `At ${pages} pages, spine text is permitted (minimum ${spineTextMinPages} pages).`
      : `Spine text is not permitted below ${spineTextMinPages} pages for ${input.book_format}. Keep the spine blank.`,
  });

  // 6. Hardcover wrap disclaimer
  if (input.book_format === 'hardcover') {
    checks.push({
      id: 'hardcover_verify',
      label: 'Hardcover cover template check',
      severity: 'warning',
      message:
        'Hardcover wraparound dimensions include case board (+0.189") and wrap/hinge estimates. Verify against the official KDP Print Cover Calculator template before final upload.',
    });
  }

  // 7. Bleed notice
  checks.push({
    id: 'bleed_info',
    label: 'Interior bleed & margins',
    severity: 'pass',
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

  const errorCount = checks.filter((c) => c.severity === 'error').length;
  const warningCount = checks.filter((c) => c.severity === 'warning').length;
  const passedCount = checks.filter((c) => c.severity === 'pass').length;

  return {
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
    errorCount,
    warningCount,
    passedCount,
    isEligible: errorCount === 0,
  };
}
