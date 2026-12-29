import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { KDP_RULESET_METADATA } from '../shared/kdpSpecs.ts';
import { ptToIn } from '../shared/pageDesignerSchemas.ts';
import type {
  PdfPreflightReport,
  PreflightBoxMeasurement,
  PreflightFinding,
  ProductionConfig,
} from '../shared/pdfProductionSchemas.ts';
import type { PdfGenerationWarning } from './pdfEngine.ts';

/**
 * Phase 8 — Real Binary PDF Preflight Validator.
 *
 * Inspects the actual generated PDF bytes using pdf-lib:
 * - Verifies PDF opens cleanly without corruption
 * - Verifies exact page count matches expected
 * - Verifies MediaBox / TrimBox / BleedBox dimensions & cross-page consistency
 * - Verifies embedded font presence in PDF page /Font dictionaries
 * - Checks unexpected blank interior pages, skipped images, overflow, RTL & config consistency
 * - Composes cleanly with Phase 7 QC / pdfEngine warnings (zero duplicate rule sets)
 * - Separates findings into: error (blocking), warning, info, human_review
 */

const BOX_TOLERANCE_PT = 1.5;

function toBoxMeasurement(box: { x: number; y: number; width: number; height: number }): PreflightBoxMeasurement {
  return {
    xPt: Math.round(box.x * 100) / 100,
    yPt: Math.round(box.y * 100) / 100,
    widthPt: Math.round(box.width * 100) / 100,
    heightPt: Math.round(box.height * 100) / 100,
    widthIn: ptToIn(box.width),
    heightIn: ptToIn(box.height),
  };
}

function collectEmbeddedFontNames(doc: PDFDocument): string[] {
  const names = new Set<string>();
  for (const page of doc.getPages()) {
    try {
      const resources = page.node.Resources();
      if (!(resources instanceof PDFDict)) continue;
      const fontDict = resources.lookup(PDFName.of('Font'));
      if (!(fontDict instanceof PDFDict)) continue;
      for (const [, ref] of fontDict.entries()) {
        const fontObj = doc.context.lookup(ref);
        if (fontObj instanceof PDFDict) {
          const baseFont = fontObj.lookup(PDFName.of('BaseFont'));
          if (baseFont) {
            names.add(String(baseFont).replace(/^\//, ''));
          }
        }
      }
    } catch {
      // Non-fatal resource inspection guard
    }
  }
  return Array.from(names);
}

export async function preflightGeneratedPdf(input: {
  pdfBytes: Uint8Array;
  exportType: 'interior_pdf' | 'cover_pdf';
  config: ProductionConfig;
  expectedPageCount: number;
  expectedWidthPt: number;
  expectedHeightPt: number;
  expectedBleedPt?: number;
  embeddedFonts: string[];
  skippedImageCount: number;
  generationWarnings: PdfGenerationWarning[];
  blankPageNumbers?: number[];
  hasRtlText?: boolean;
  includeProofGuides?: boolean;
  isFinalExport?: boolean;
}): Promise<PdfPreflightReport> {
  const findings: PreflightFinding[] = [];
  let seq = 1;
  const push = (
    severity: PreflightFinding['severity'],
    category: PreflightFinding['category'],
    code: string,
    message: string,
    extra?: { pageNumber?: number; elementId?: string },
  ) => {
    findings.push({
      id: `pf-${seq++}-${code}`,
      code,
      severity,
      category,
      message,
      pageNumber: extra?.pageNumber,
      elementId: extra?.elementId,
    });
  };

  let pdfOpensCleanly = false;
  let actualPageCount = 0;
  let pageSizeConsistent = true;
  let mediaBox: PreflightBoxMeasurement | null = null;
  let trimBox: PreflightBoxMeasurement | null = null;
  let bleedBox: PreflightBoxMeasurement | null = null;
  let embeddedFontNames: string[] = [];

  try {
    if (!input.pdfBytes || input.pdfBytes.byteLength < 64) {
      throw new Error('Generated PDF buffer is empty or truncated.');
    }
    const header = Buffer.from(input.pdfBytes.slice(0, 8)).toString('ascii');
    if (!header.startsWith('%PDF-')) {
      throw new Error('Generated file does not begin with a valid %PDF- header.');
    }
    const parsedDoc = await PDFDocument.load(input.pdfBytes, { ignoreEncryption: false });
    pdfOpensCleanly = true;

    const pages = parsedDoc.getPages();
    actualPageCount = pages.length;

    // 1. Page count verification
    if (actualPageCount !== input.expectedPageCount) {
      push(
        'error',
        'page_count',
        'page_count_mismatch',
        `Actual PDF page count (${actualPageCount}) does not match expected (${input.expectedPageCount}).`,
      );
    } else {
      push(
        'info',
        'page_count',
        'page_count_ok',
        `PDF page count verified: ${actualPageCount} page${actualPageCount === 1 ? '' : 's'}.`,
      );
    }

    // 2. Box & dimension verification on every page
    const firstPage = pages[0];
    if (firstPage) {
      const m0 = firstPage.getMediaBox();
      const t0 = firstPage.getTrimBox();
      const b0 = firstPage.getBleedBox();
      mediaBox = toBoxMeasurement(m0);
      trimBox = toBoxMeasurement(t0);
      bleedBox = toBoxMeasurement(b0);

      if (
        Math.abs(m0.width - input.expectedWidthPt) > BOX_TOLERANCE_PT ||
        Math.abs(m0.height - input.expectedHeightPt) > BOX_TOLERANCE_PT
      ) {
        push(
          'error',
          'dimensions',
          'media_box_mismatch',
          `PDF MediaBox (${mediaBox.widthIn}" × ${mediaBox.heightIn}", ${mediaBox.widthPt}×${mediaBox.heightPt} pt) does not match expected ${ptToIn(input.expectedWidthPt)}" × ${ptToIn(input.expectedHeightPt)}" (${input.expectedWidthPt}×${input.expectedHeightPt} pt).`,
        );
      } else {
        push(
          'info',
          'dimensions',
          'media_box_ok',
          `MediaBox verified at ${mediaBox.widthIn}" × ${mediaBox.heightIn}" (${mediaBox.widthPt} × ${mediaBox.heightPt} pt).`,
        );
      }

      if (
        Math.abs(b0.width - m0.width) > BOX_TOLERANCE_PT ||
        Math.abs(b0.height - m0.height) > BOX_TOLERANCE_PT
      ) {
        push(
          'warning',
          'boxes',
          'bleed_box_differs',
          `BleedBox (${bleedBox.widthPt}×${bleedBox.heightPt} pt) differs from MediaBox (${mediaBox.widthPt}×${mediaBox.heightPt} pt).`,
        );
      }

      if (typeof input.expectedBleedPt === 'number') {
        const expectedTrimW = input.expectedWidthPt - input.expectedBleedPt * 2;
        const expectedTrimH = input.expectedHeightPt - input.expectedBleedPt * 2;
        if (
          Math.abs(t0.width - expectedTrimW) > BOX_TOLERANCE_PT ||
          Math.abs(t0.height - expectedTrimH) > BOX_TOLERANCE_PT
        ) {
          push(
            'error',
            'boxes',
            'trim_box_mismatch',
            `TrimBox (${trimBox.widthPt}×${trimBox.heightPt} pt) does not match expected trim area (${Math.round(expectedTrimW * 100) / 100}×${Math.round(expectedTrimH * 100) / 100} pt).`,
          );
        }
      }

      for (let i = 1; i < pages.length; i += 1) {
        const mi = pages[i].getMediaBox();
        if (
          Math.abs(mi.width - m0.width) > BOX_TOLERANCE_PT ||
          Math.abs(mi.height - m0.height) > BOX_TOLERANCE_PT
        ) {
          pageSizeConsistent = false;
          push(
            'error',
            'dimensions',
            'inconsistent_page_size',
            `Page ${i + 1} size (${ptToIn(mi.width)}" × ${ptToIn(mi.height)}") differs from page 1 (${mediaBox.widthIn}" × ${mediaBox.heightIn}").`,
            { pageNumber: i + 1 },
          );
        }
      }
    }

    // 3. Embedded fonts check (inspect actual PDF dictionaries)
    embeddedFontNames = collectEmbeddedFontNames(parsedDoc);
    if (input.embeddedFonts.length > 0 && embeddedFontNames.length === 0) {
      push(
        'warning',
        'fonts',
        'font_dict_empty',
        'No /Font entries were detected in page resource dictionaries even though fonts were prepared.',
      );
    } else if (embeddedFontNames.length > 0) {
      push(
        'info',
        'fonts',
        'fonts_embedded_ok',
        `Embedded ${embeddedFontNames.length} font dictionary entr${embeddedFontNames.length === 1 ? 'y' : 'ies'} (${embeddedFontNames.slice(0, 6).join(', ')}).`,
      );
    }
  } catch (err) {
    pdfOpensCleanly = false;
    push(
      'error',
      'pdf_integrity',
      'pdf_parse_failed',
      `Generated PDF failed binary integrity check: ${err instanceof Error ? err.message : 'Could not parse PDF.'}`,
    );
  }

  // 4. Proof guides accidentally left on for a Final Export
  if (input.isFinalExport && input.includeProofGuides) {
    push(
      'error',
      'config_consistency',
      'proof_guides_in_final',
      'Proof guides (trim/margin/fold overlays) must be turned OFF for final print-ready exports.',
    );
  }

  // 5. Skipped images check
  if (input.skippedImageCount > 0) {
    push(
      input.isFinalExport ? 'error' : 'warning',
      'images',
      'skipped_images',
      `${input.skippedImageCount} image asset${input.skippedImageCount === 1 ? '' : 's'} could not be embedded in the PDF (missing file or unsupported format like WebP). Convert to PNG or JPEG before final export.`,
    );
  }

  // 6. Unexpected blank interior pages
  if (input.exportType === 'interior_pdf' && input.blankPageNumbers && input.blankPageNumbers.length > 0) {
    const list = input.blankPageNumbers.slice(0, 12).join(', ');
    push(
      'warning',
      'blank_page',
      'blank_interior_pages',
      `Detected ${input.blankPageNumbers.length} blank interior page${input.blankPageNumbers.length === 1 ? '' : 's'} with no visible foreground content (page${input.blankPageNumbers.length === 1 ? '' : 's'}: ${list}). Confirm this is intentional.`,
    );
  }

  // 7. Forward pdfEngine / KDP / layout / cover findings cleanly without duplicating rule definitions
  for (const w of input.generationWarnings) {
    const category: PreflightFinding['category'] = w.code.startsWith('cover_')
      ? 'cover'
      : w.code.startsWith('kdp_')
        ? 'config_consistency'
        : w.code.includes('image') || w.code.includes('dpi') || w.code.includes('webp')
          ? 'images'
          : 'layout';
    push(w.severity, category, w.code, w.message, {
      pageNumber: w.pageNumber,
      elementId: w.elementId,
    });
  }

  // 8. Reading direction & RTL review notices
  if (input.config.reading_direction === 'rtl') {
    push(
      'human_review',
      'reading_direction',
      'rtl_manual_review',
      'Right-to-left (RTL) layout is enabled with mirrored interior gutters. Visually verify text shaping, page order, and cover panel placement in a PDF viewer and KDP Previewer.',
    );
  } else if (input.hasRtlText) {
    push(
      'human_review',
      'reading_direction',
      'rtl_text_in_ltr_book',
      'Right-to-left script characters were rendered inside an LTR book configuration. Verify reading direction and gutter side before final upload.',
    );
  }

  // 9. Hardcover estimate & KDP Previewer external review (always explicit!)
  if (input.config.book_format === 'hardcover') {
    push(
      'human_review',
      'cover',
      'hardcover_template_review',
      'Hardcover wraparound dimensions are calculated estimates (+0.189" spine board allowance, 0.591" wrap, 0.394" hinge). Download and cross-check against the official Amazon KDP Cover Template before publishing.',
    );
  }

  if (input.config.target_platform === 'amazon_kdp') {
    push(
      'human_review',
      'kdp_review',
      'kdp_previewer_required',
      'Amazon KDP Print Previewer remains the mandatory final external validation step before publishing.',
    );
  }

  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const infos = findings.filter((f) => f.severity === 'info');
  const humanReview = findings.filter((f) => f.severity === 'human_review');

  const status: PdfPreflightReport['status'] =
    errors.length > 0 ? 'blocked' : warnings.length > 0 ? 'passed_with_warnings' : 'passed';

  return {
    status,
    rulesetVersion: KDP_RULESET_METADATA.version,
    checkedAt: new Date().toISOString(),
    exportType: input.exportType,
    pdfOpensCleanly,
    pageCount: actualPageCount,
    expectedPageCount: input.expectedPageCount,
    pageSizeConsistent,
    hasEmbeddedFonts: embeddedFontNames.length > 0 || input.embeddedFonts.length > 0,
    embeddedFontNames,
    hasRtlText: Boolean(input.hasRtlText),
    mediaBox,
    trimBox,
    bleedBox,
    expectedWidthPt: input.expectedWidthPt,
    expectedHeightPt: input.expectedHeightPt,
    errors,
    warnings,
    infos,
    humanReview,
    errorCount: errors.length,
    warningCount: warnings.length,
    infoCount: infos.length,
    humanReviewCount: humanReview.length,
    disclaimer:
      'Automated PDF preflight validates binary integrity, dimensions, print boxes, fonts, and saved layout rules. Always run the official Amazon KDP Print Previewer before publishing.',
  };
}
