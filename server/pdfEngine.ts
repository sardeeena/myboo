import crypto from 'node:crypto';
import {
  PDFDocument,
  rgb,
  degrees,
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import {
  KDP_CONSTANTS,
  KDP_RULESET_METADATA,
  evaluateKdpSpecs,
  type KdpSpecInput,
} from '../shared/kdpSpecs.ts';
import {
  PT_PER_INCH,
  ptToIn,
  validatePageLayout,
  type DesignerElement,
} from '../shared/pageDesignerSchemas.ts';
import {
  getMirroredPageGeometryPt,
  type ReadingDirection,
} from '../shared/pdfProductionSchemas.ts';
import {
  computeCoverWrapGeometry,
  validateCoverDesign,
  type CoverBackgroundSpec,
  type CoverElement,
  type CoverWrapGeometryPt,
} from '../shared/coverSchemas.ts';
import {
  PdfUnsupportedTextError,
  createUnicodeFontBundle,
  detectParagraphDirection,
  drawUnicodeTextLine,
  drawUnicodeWrappedText,
  findUnsupportedGlyphs,
  hasRtlCharacters,
  normalizeLineBreaks,
  pickBaseFontKey,
  type UnicodeFontBundle,
  type UnicodeFontKey,
} from './pdfUnicode.ts';

export { PdfUnsupportedTextError, findUnsupportedGlyphs, hasRtlCharacters };

export interface PdfImageAssetInput {
  id: string;
  mimeType: string;
  bytes: Uint8Array;
  widthPx?: number | null;
  heightPx?: number | null;
  title?: string;
}

export interface PdfGenerationWarning {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  pageNumber?: number;
  elementId?: string;
}

export interface PdfExportResult {
  pdfBytes: Uint8Array;
  fileSizeBytes: number;
  sha256: string;
  pageCount: number;
  widthIn: number;
  heightIn: number;
  embeddedImageCount: number;
  skippedImageCount: number;
  embeddedFonts: string[];
  hasRtlText: boolean;
  rulesetVersion: string;
  warnings: PdfGenerationWarning[];
  expectedWidthPt?: number;
  expectedHeightPt?: number;
  expectedBleedPt?: number;
  blankPageNumbers?: number[];
  readingDirection?: ReadingDirection;
}

export interface BookForPdf {
  title: string;
  subtitle?: string;
  author_name?: string;
  publisher_name?: string;
  keywords?: string[];
  book_format: KdpSpecInput['book_format'];
  interior_type: KdpSpecInput['interior_type'];
  paper_type: KdpSpecInput['paper_type'];
  ink_type: KdpSpecInput['ink_type'];
  trim_size: string;
  target_page_count: number;
  bleed_config: KdpSpecInput['bleed_config'];
}

export interface PageForPdf {
  id: string;
  page_number: number;
  title?: string;
  bleed_enabled?: boolean | null;
  background_spec?: { backgroundColor?: string; [key: string]: unknown } | null;
}

/** Parse #RGB, #RRGGBB, or #RRGGBBAA into pdf-lib rgb(). Falls back safely. */
function parseHexColor(value: unknown, fallbackHex = '#1F1D1A'): { color: RGB; opacity: number } | null {
  if (typeof value !== 'string') return { color: hexToRgb(fallbackHex), opacity: 1 };
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;
  if (trimmed === 'white') return { color: rgb(1, 1, 1), opacity: 1 };
  if (trimmed === 'black') return { color: rgb(0, 0, 0), opacity: 1 };

  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (!match) return { color: hexToRgb(fallbackHex), opacity: 1 };
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { color: rgb(r, g, b), opacity: a };
}

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  );
}

/**
 * Checks whether `text` has any unrenderable glyphs for the embedded Unicode font suite.
 * Never strips or silently alters characters.
 */
function checkTextGlyphs(
  bundle: UnicodeFontBundle,
  text: string,
  fontKey: UnicodeFontKey,
  ctx?: { pageNumber?: number; elementId?: string },
): boolean {
  const missing = findUnsupportedGlyphs(text, fontKey, ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return false;
  }
  return true;
}

/**
 * Draws a single line rotated -90 degrees (top-to-bottom spine text) while preserving
 * full Unicode script fallback, Arabic contextual shaping, and BiDi visual order.
 */
async function drawRotatedUnicodeSpineLine(
  page: PDFPage,
  text: string,
  bundle: UnicodeFontBundle,
  opts: {
    centerX: number;
    yTop: number;
    height: number;
    fontKey: UnicodeFontKey;
    fontSize: number;
    color: RGB;
    opacity?: number;
    ctx?: { elementId?: string };
  },
): Promise<{ hasRtl: boolean }> {
  const clean = normalizeLineBreaks(text).replace(/\n+/g, ' ').trim();
  if (!clean) return { hasRtl: false };
  if (!checkTextGlyphs(bundle, clean, opts.fontKey, opts.ctx)) {
    return { hasRtl: hasRtlCharacters(clean) };
  }
  const baseDir = detectParagraphDirection(clean);
  const runs = bundle.shapeAndReorderLine(clean, baseDir, opts.fontKey);
  const totalWidth = runs.reduce((sum, r) => sum + r.widthAt1pt * opts.fontSize, 0);
  let cursorY = opts.yTop - Math.max(12, (opts.height - totalWidth) / 2);

  for (const run of runs) {
    const runW = run.widthAt1pt * opts.fontSize;
    if (run.text.length > 0) {
      const pdfFont = await bundle.getFont(run.fontKey);
      page.drawText(run.text, {
        x: opts.centerX - opts.fontSize * 0.35,
        y: cursorY,
        size: opts.fontSize,
        font: pdfFont,
        color: opts.color,
        opacity: opts.opacity ?? 1,
        rotate: degrees(-90),
      });
    }
    cursorY -= runW;
  }
  return { hasRtl: baseDir === 'rtl' || hasRtlCharacters(clean) };
}

async function embedImageCached(
  doc: PDFDocument,
  asset: PdfImageAssetInput | undefined,
  cache: Map<string, PDFImage>,
  warnings: PdfGenerationWarning[],
  ctx: { pageNumber?: number; elementId?: string; widthPt: number; heightPt: number },
): Promise<PDFImage | null> {
  if (!asset || !asset.bytes || asset.bytes.length === 0) return null;
  if (cache.has(asset.id)) return cache.get(asset.id)!;

  const mime = (asset.mimeType || '').toLowerCase();
  let embedded: PDFImage | null = null;
  try {
    if (mime === 'image/png') {
      embedded = await doc.embedPng(asset.bytes);
    } else if (mime === 'image/jpeg' || mime === 'image/jpg') {
      embedded = await doc.embedJpg(asset.bytes);
    } else {
      warnings.push({
        code: 'unsupported_image_format',
        severity: 'warning',
        pageNumber: ctx.pageNumber,
        elementId: ctx.elementId,
        message: `Image "${asset.title || asset.id}" (${mime || 'unknown'}) could not be embedded directly. Convert WebP assets to PNG/JPEG before final KDP submission.`,
      });
      return null;
    }
  } catch {
    warnings.push({
      code: 'image_embed_failed',
      severity: 'warning',
      pageNumber: ctx.pageNumber,
      elementId: ctx.elementId,
      message: `Image "${asset.title || asset.id}" bytes could not be decoded for PDF embedding.`,
    });
    return null;
  }

  // Resolution check at placed physical size
  const wIn = Math.max(0.1, ctx.widthPt / PT_PER_INCH);
  const hIn = Math.max(0.1, ctx.heightPt / PT_PER_INCH);
  const effDpi = Math.round(Math.min(embedded.width / wIn, embedded.height / hIn));
  if (effDpi < KDP_CONSTANTS.minDpi) {
    warnings.push({
      code: 'low_image_dpi',
      severity: effDpi < 150 ? 'error' : 'warning',
      pageNumber: ctx.pageNumber,
      elementId: ctx.elementId,
      message: `Image "${asset.title || asset.id}" renders at ~${effDpi} DPI (KDP recommends ${KDP_CONSTANTS.minDpi} DPI).`,
    });
  }

  cache.set(asset.id, embedded);
  return embedded;
}

function drawFittedImage(
  page: PDFPage,
  image: PDFImage,
  boxX: number,
  boxYBottom: number,
  boxW: number,
  boxH: number,
  fit: 'contain' | 'cover' | 'fill',
  opacity = 1,
) {
  if (fit === 'fill') {
    page.drawImage(image, { x: boxX, y: boxYBottom, width: boxW, height: boxH, opacity });
    return;
  }
  const imgRatio = image.width / Math.max(1, image.height);
  const boxRatio = boxW / Math.max(1, boxH);
  let drawW = boxW;
  let drawH = boxH;
  if (fit === 'contain') {
    if (imgRatio > boxRatio) {
      drawW = boxW;
      drawH = boxW / imgRatio;
    } else {
      drawH = boxH;
      drawW = boxH * imgRatio;
    }
  } else {
    // cover — preserve aspect ratio safely inside box without distorting or overflowing page
    if (imgRatio > boxRatio) {
      drawW = boxW;
      drawH = boxW / imgRatio;
    } else {
      drawH = boxH;
      drawW = boxH * imgRatio;
    }
  }
  page.drawImage(image, {
    x: boxX + (boxW - drawW) / 2,
    y: boxYBottom + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
    opacity,
  });
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function extractBookSpec(book: BookForPdf): KdpSpecInput {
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

// =============================================================================
// 1. INTERIOR VECTOR PDF GENERATOR
// =============================================================================

export async function generateInteriorPdf(input: {
  book: BookForPdf;
  pages: PageForPdf[];
  elementsByPage: Record<string, DesignerElement[]>;
  imagesById?: Map<string, PdfImageAssetInput>;
  includeProofGuides?: boolean;
  readingDirection?: ReadingDirection;
  creationDate?: Date;
}): Promise<PdfExportResult> {
  const {
    book,
    pages,
    elementsByPage,
    imagesById,
    includeProofGuides = false,
    readingDirection = 'ltr',
    creationDate,
  } = input;
  const spec = extractBookSpec(book);
  const kdp = evaluateKdpSpecs(spec);
  const warnings: PdfGenerationWarning[] = [];

  for (const err of kdp.errors) {
    warnings.push({ code: `kdp_${err.id}`, severity: 'error', message: err.message });
  }
  if (pages.length === 0) {
    warnings.push({
      code: 'no_pages',
      severity: 'warning',
      message: 'No Page Designer pages were found; generated a single blank trim-sized proof page.',
    });
  }
  if (pages.length > 0 && pages.length % 2 !== 0) {
    warnings.push({
      code: 'odd_page_count',
      severity: 'warning',
      message: `Interior has ${pages.length} pages (odd). KDP automatically appends a blank page during print manufacturing.`,
    });
  }

  const doc = await PDFDocument.create();
  const pdfTimestamp = creationDate ?? new Date('2026-01-01T00:00:00.000Z');
  doc.setTitle(normalizeLineBreaks(book.title || 'MyBoo Book Interior'));
  doc.setAuthor(normalizeLineBreaks(book.author_name || ''));
  doc.setSubject(normalizeLineBreaks(book.subtitle || 'Children’s Book Interior PDF'));
  doc.setKeywords((book.keywords ?? []).map((kw) => normalizeLineBreaks(String(kw))));
  doc.setCreator('MyBoo Book Studio (Phase 8 PDF Engine)');
  doc.setProducer(`MyBoo Book Studio / pdf-lib + fontkit / ${KDP_RULESET_METADATA.version}`);
  doc.setCreationDate(pdfTimestamp);
  doc.setModificationDate(pdfTimestamp);

  const unicodeFonts = createUnicodeFontBundle(doc);
  let hasRtlText = false;
  const imageCache = new Map<string, PDFImage>();
  let embeddedImageCount = 0;
  let skippedImageCount = 0;
  const blankPageNumbers: number[] = [];

  const sortedPages = [...pages].sort((a, b) => a.page_number - b.page_number);
  const renderList: PageForPdf[] =
    sortedPages.length > 0
      ? sortedPages
      : [{ id: '__blank__', page_number: 1, title: 'Blank Page', background_spec: { backgroundColor: '#ffffff' } }];

  const firstGeom = getMirroredPageGeometryPt(spec, 1, renderList[0].bleed_enabled, readingDirection);

  for (const pg of renderList) {
    const geom = getMirroredPageGeometryPt(spec, pg.page_number, pg.bleed_enabled, readingDirection);
    const pdfPage = doc.addPage([geom.pdfWidthPt, geom.pdfHeightPt]);

    // Standard PDF print boxes
    pdfPage.setMediaBox(0, 0, geom.pdfWidthPt, geom.pdfHeightPt);
    pdfPage.setBleedBox(0, 0, geom.pdfWidthPt, geom.pdfHeightPt);
    pdfPage.setTrimBox(geom.bleedPt, geom.bleedPt, geom.trimWidthPt, geom.trimHeightPt);

    // Background fill
    const bgParsed = parseHexColor(pg.background_spec?.backgroundColor ?? '#ffffff', '#ffffff');
    if (bgParsed) {
      pdfPage.drawRectangle({
        x: 0,
        y: 0,
        width: geom.pdfWidthPt,
        height: geom.pdfHeightPt,
        color: bgParsed.color,
        opacity: bgParsed.opacity,
      });
    }

    const els = [...(elementsByPage[pg.id] ?? [])]
      .filter((el) => el.visible !== false)
      .sort((a, b) => a.z_index - b.z_index);

    const hasForegroundContent = els.some((el) => el.element_type !== 'background');
    if (!hasForegroundContent) {
      blankPageNumbers.push(pg.page_number);
    }

    // Record layout QC warnings per page
    const layoutReport = validatePageLayout({
      spec,
      pageNumber: pg.page_number,
      bleedOverride: pg.bleed_enabled,
      elements: els,
    });
    for (const issue of layoutReport.issues) {
      if (issue.severity === 'error' || issue.severity === 'warning') {
        warnings.push({
          code: `layout_${issue.category}`,
          severity: issue.severity,
          pageNumber: pg.page_number,
          elementId: issue.elementId,
          message: `p.${pg.page_number}: ${issue.message}`,
        });
      }
    }

    // Coordinate mapper: designer origin (top-left of trim box) -> PDF origin (bottom-left of MediaBox)
    const toPdfX = (xPt: number) => geom.bleedPt + xPt;
    const toPdfTopY = (yPt: number) => geom.pdfHeightPt - (geom.bleedPt + yPt);

    for (const el of els) {
      const s = el.style ?? {};
      const c = el.content ?? {};
      const x = toPdfX(el.x);
      const yTop = toPdfTopY(el.y);
      const yBottom = yTop - el.height;
      const opacity = typeof s.opacity === 'number' ? Math.max(0, Math.min(1, s.opacity)) : 1;

      const bg = parseHexColor(s.backgroundColor, '#ffffff');
      const borderColor = parseHexColor(s.borderColor, '#CFC8B8');
      const borderW = Number(s.borderWidth ?? 0);

      // Draw box background / border for non-image/non-line elements
      if (bg && el.element_type !== 'shape') {
        pdfPage.drawRectangle({
          x,
          y: yBottom,
          width: el.width,
          height: el.height,
          color: bg.color,
          opacity: bg.opacity * opacity,
        });
      }
      if (borderColor && borderW > 0 && s.borderStyle !== 'none' && el.element_type !== 'shape') {
        pdfPage.drawRectangle({
          x,
          y: yBottom,
          width: el.width,
          height: el.height,
          borderColor: borderColor.color,
          borderWidth: borderW,
          borderOpacity: borderColor.opacity * opacity,
          borderDashArray: s.borderStyle === 'dashed' ? [5, 4] : undefined,
        });
      }

      if (el.element_type === 'background') {
        continue;
      }

      if (el.element_type === 'image') {
        const asset = el.illustration_id ? imagesById?.get(el.illustration_id) : undefined;
        if (asset) {
          const img = await embedImageCached(doc, asset, imageCache, warnings, {
            pageNumber: pg.page_number,
            elementId: el.id,
            widthPt: el.width,
            heightPt: el.height,
          });
          if (img) {
            if ((s.objectFit ?? 'contain') === 'cover') {
              const imgRatio = img.width / Math.max(1, img.height);
              const boxRatio = el.width / Math.max(1, el.height);
              if (Math.abs(imgRatio - boxRatio) / Math.max(imgRatio, boxRatio) > 0.25) {
                warnings.push({
                  code: 'image_cover_fit_letterboxed',
                  severity: 'info',
                  pageNumber: pg.page_number,
                  elementId: el.id,
                  message: `p.${pg.page_number}: "${el.name || 'Image'}" uses cover fit; PDF safely preserves full aspect ratio inside the frame without cropping or stretching.`,
                });
              }
            }
            drawFittedImage(pdfPage, img, x, yBottom, el.width, el.height, s.objectFit ?? 'contain', opacity);
            embeddedImageCount += 1;
          } else {
            skippedImageCount += 1;
          }
        } else if (el.illustration_id) {
          skippedImageCount += 1;
          warnings.push({
            code: 'missing_image_bytes',
            severity: 'warning',
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Linked illustration "${el.name || el.illustration_id}" image file could not be loaded.`,
          });
        }
        continue;
      }

      if (el.element_type === 'shape') {
        const kind = s.shapeKind ?? 'rectangle';
        const lineCol = parseHexColor(s.borderColor ?? s.lineColor ?? '#1F1D1A', '#1F1D1A');
        if (kind === 'line' && lineCol) {
          pdfPage.drawLine({
            start: { x, y: yBottom + el.height / 2 },
            end: { x: x + el.width, y: yBottom + el.height / 2 },
            thickness: Math.max(0.75, borderW || 1.5),
            color: lineCol.color,
            opacity: opacity * lineCol.opacity,
          });
        } else if (kind === 'ellipse') {
          pdfPage.drawEllipse({
            x: x + el.width / 2,
            y: yBottom + el.height / 2,
            xScale: el.width / 2,
            yScale: el.height / 2,
            color: bg?.color,
            opacity: bg ? bg.opacity * opacity : undefined,
            borderColor: borderColor?.color,
            borderWidth: borderW > 0 ? borderW : undefined,
          });
        } else {
          pdfPage.drawRectangle({
            x,
            y: yBottom,
            width: el.width,
            height: el.height,
            color: bg?.color,
            opacity: bg ? bg.opacity * opacity : undefined,
            borderColor: borderColor?.color,
            borderWidth: borderW > 0 ? borderW : undefined,
          });
        }
        continue;
      }

      if (el.element_type === 'writing_lines') {
        const lines = Math.max(1, Math.min(16, Number(c.lines ?? 4)));
        const showMidline = c.showMidline !== false;
        const lc = parseHexColor(s.lineColor ?? '#7A746A', '#7A746A')!.color;
        const step = el.height / lines;
        for (let i = 0; i < lines; i += 1) {
          const topLine = yTop - i * step - step * 0.18;
          const botLine = yTop - i * step - step * 0.82;
          const midLine = (topLine + botLine) / 2;
          pdfPage.drawLine({ start: { x, y: topLine }, end: { x: x + el.width, y: topLine }, thickness: 0.8, color: lc });
          if (showMidline) {
            pdfPage.drawLine({
              start: { x, y: midLine },
              end: { x: x + el.width, y: midLine },
              thickness: 0.6,
              color: lc,
              dashArray: [4, 4],
            });
          }
          pdfPage.drawLine({ start: { x, y: botLine }, end: { x: x + el.width, y: botLine }, thickness: 0.8, color: lc });
        }
        continue;
      }

      if (el.element_type === 'tracing_letters') {
        const rows = Math.max(1, Math.min(6, Number(c.rows ?? 2)));
        const text = normalizeLineBreaks(String(c.text ?? 'A  a  A  a'));
        const lc = parseHexColor(s.lineColor ?? '#B5AFA2', '#B5AFA2')!.color;
        const tc = parseHexColor(s.color ?? '#8A8478', '#8A8478')!.color;
        const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle);
        const fSize = Math.max(10, Math.min(72, Number(s.fontSize ?? 34)));
        const rowH = el.height / rows;
        for (let i = 0; i < rows; i += 1) {
          const rTop = yTop - i * rowH;
          const rBot = rTop - rowH;
          pdfPage.drawLine({ start: { x, y: rTop - 4 }, end: { x: x + el.width, y: rTop - 4 }, thickness: 0.6, color: lc });
          pdfPage.drawLine({ start: { x, y: rBot + 4 }, end: { x: x + el.width, y: rBot + 4 }, thickness: 0.6, color: lc });
          const res = await drawUnicodeTextLine(pdfPage, text, unicodeFonts, {
            x: x + 4,
            y: rBot + (rowH - fSize) / 2 + 4,
            maxWidth: Math.max(8, el.width - 8),
            fontKey,
            fontSize: fSize,
            color: tc,
            opacity: 0.48,
            align: 'center',
            ctx: { pageNumber: pg.page_number, elementId: el.id },
          });
          if (res.direction === 'rtl') hasRtlText = true;
        }
        continue;
      }

      if (el.element_type === 'worksheet_grid') {
        const rows = Math.max(1, Math.min(8, Number(c.rows ?? 3)));
        const cols = Math.max(1, Math.min(8, Number(c.cols ?? 3)));
        const lc = parseHexColor(s.lineColor ?? '#8B8579', '#8B8579')!.color;
        let gridTop = yTop;
        let gridH = el.height;
        if (typeof c.label === 'string' && c.label.trim()) {
          const res = await drawUnicodeTextLine(pdfPage, c.label, unicodeFonts, {
            x: x + 2,
            y: yTop - 10,
            maxWidth: Math.max(8, el.width - 4),
            fontKey: 'sans',
            fontSize: 9,
            color: hexToRgb('#5C574E'),
            align: detectParagraphDirection(c.label) === 'rtl' ? 'right' : 'left',
            ctx: { pageNumber: pg.page_number, elementId: el.id },
          });
          if (res.direction === 'rtl') hasRtlText = true;
          gridTop -= 16;
          gridH = Math.max(20, el.height - 16);
        }
        const cellW = el.width / cols;
        const cellH = gridH / rows;
        for (let r = 0; r <= rows; r += 1) {
          const ly = gridTop - r * cellH;
          pdfPage.drawLine({ start: { x, y: ly }, end: { x: x + el.width, y: ly }, thickness: 0.75, color: lc });
        }
        for (let col = 0; col <= cols; col += 1) {
          const lx = x + col * cellW;
          pdfPage.drawLine({ start: { x: lx, y: gridTop }, end: { x: lx, y: gridTop - gridH }, thickness: 0.75, color: lc });
        }
        continue;
      }

      if (el.element_type === 'answer_area') {
        const res = await drawUnicodeWrappedText(pdfPage, String(c.label ?? 'Answer space'), unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey: 'sans',
          fontSize: 10,
          lineHeight: 1.35,
          color: hexToRgb('#5C574E'),
          align: 'auto',
          padding: Number(s.padding ?? 8),
          ctx: { pageNumber: pg.page_number, elementId: el.id },
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: 'text_overflow',
            severity: 'error',
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Answer area text exceeds its bounding box height.`,
          });
        }
        continue;
      }

      if (el.element_type === 'matching_activity') {
        const left = Array.isArray(c.left_items) ? (c.left_items as string[]) : ['A', 'B', 'C'];
        const right = Array.isArray(c.right_items) ? (c.right_items as string[]) : ['1', '2', '3'];
        const pad = Number(s.padding ?? 14);
        const fSize = Number(s.fontSize ?? 13);
        const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle);
        const textCol = parseHexColor(s.color ?? '#1F1D1A', '#1F1D1A')!.color;
        const count = Math.max(left.length, right.length, 1);
        const rowH = (el.height - pad * 2) / count;
        for (let i = 0; i < count; i += 1) {
          const cy = yTop - pad - i * rowH - rowH / 2;
          if (left[i]) {
            const res = await drawUnicodeTextLine(pdfPage, String(left[i]), unicodeFonts, {
              x: x + pad,
              y: cy - fSize / 3,
              maxWidth: Math.max(12, el.width * 0.36 - pad),
              fontKey,
              fontSize: fSize,
              color: textCol,
              align: 'left',
              ctx: { pageNumber: pg.page_number, elementId: el.id },
            });
            if (res.direction === 'rtl') hasRtlText = true;
            pdfPage.drawCircle({
              x: x + el.width * 0.4,
              y: cy,
              size: 3.5,
              color: hexToRgb('#1F1D1A'),
            });
          }
          if (right[i]) {
            pdfPage.drawCircle({
              x: x + el.width * 0.6,
              y: cy,
              size: 3.5,
              color: hexToRgb('#B87D2F'),
            });
            const res = await drawUnicodeTextLine(pdfPage, String(right[i]), unicodeFonts, {
              x: x + el.width * 0.64,
              y: cy - fSize / 3,
              maxWidth: Math.max(12, el.width * 0.36 - pad),
              fontKey,
              fontSize: fSize,
              color: textCol,
              align: 'right',
              ctx: { pageNumber: pg.page_number, elementId: el.id },
            });
            if (res.direction === 'rtl') hasRtlText = true;
          }
        }
        continue;
      }

      if (el.element_type === 'qa_block') {
        const items = Array.isArray(c.qa_items) ? (c.qa_items as Array<{ q?: string; a?: string }>) : [];
        const pad = Number(s.padding ?? 12);
        const fSize = Number(s.fontSize ?? 12.5);
        const qFontKey = pickBaseFontKey(s.fontFamily, '600', s.fontStyle);
        const aFontKey = pickBaseFontKey(s.fontFamily, '400', s.fontStyle);
        const textCol = parseHexColor(s.color ?? '#1F1D1A', '#1F1D1A')!.color;
        const rowH = (el.height - pad * 2) / Math.max(1, items.length);
        for (let idx = 0; idx < items.length; idx += 1) {
          const item = items[idx];
          const qTop = yTop - pad - idx * rowH;
          const qText = String(item.q ?? '');
          if (qText) {
            const res = await drawUnicodeWrappedText(pdfPage, qText, unicodeFonts, {
              x: x + pad,
              yTop: qTop,
              width: Math.max(16, el.width - pad * 2),
              height: Math.max(fSize * 2, rowH * 0.55),
              fontKey: qFontKey,
              fontSize: fSize,
              lineHeight: 1.25,
              color: textCol,
              align: 'auto',
              padding: 0,
              ctx: { pageNumber: pg.page_number, elementId: el.id },
            });
            if (res.hasRtl) hasRtlText = true;
          }
          if (item.a) {
            const res = await drawUnicodeWrappedText(pdfPage, String(item.a), unicodeFonts, {
              x: x + pad,
              yTop: qTop - fSize * 1.4,
              width: Math.max(16, el.width - pad * 2),
              height: Math.max(fSize * 2, rowH * 0.55),
              fontKey: aFontKey,
              fontSize: fSize,
              lineHeight: 1.25,
              color: textCol,
              align: 'auto',
              padding: 0,
              ctx: { pageNumber: pg.page_number, elementId: el.id },
            });
            if (res.hasRtl) hasRtlText = true;
          } else {
            pdfPage.drawLine({
              start: { x: x + pad, y: qTop - fSize * 2.6 },
              end: { x: x + el.width - pad, y: qTop - fSize * 2.6 },
              thickness: 0.7,
              color: hexToRgb('#B5AFA2'),
            });
          }
        }
        continue;
      }

      if (el.element_type === 'vocabulary_list') {
        const entries = Array.isArray(c.entries) ? (c.entries as Array<{ word?: string; definition?: string }>) : [];
        const text = entries.map((e) => `${e.word ?? ''}: ${e.definition ?? ''}`).join('\n');
        const res = await drawUnicodeWrappedText(pdfPage, text, unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey: pickBaseFontKey(s.fontFamily, s.fontWeight, s.fontStyle),
          fontSize: Number(s.fontSize ?? 12),
          lineHeight: Number(s.lineHeight ?? 1.55),
          color: parseHexColor(s.color ?? '#1F1D1A', '#1F1D1A')!.color,
          align: s.textAlign ?? 'auto',
          padding: Number(s.padding ?? 12),
          opacity,
          ctx: { pageNumber: pg.page_number, elementId: el.id },
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: 'text_overflow',
            severity: 'error',
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Vocabulary list exceeds its bounding box height.`,
          });
        }
        continue;
      }

      // Standard text blocks: heading, text, instruction, caption, page_number, number_label
      const text = String(c.text ?? '');
      if (text) {
        const fontKey = pickBaseFontKey(
          s.fontFamily,
          s.fontWeight ?? (el.element_type === 'heading' ? '600' : '400'),
          s.fontStyle,
        );
        const textCol = parseHexColor(s.color ?? '#1F1D1A', '#1F1D1A')!.color;
        const alignPref =
          s.textAlign ?? (readingDirection === 'rtl' || hasRtlCharacters(text) ? 'auto' : 'left');
        const res = await drawUnicodeWrappedText(pdfPage, text, unicodeFonts, {
          x,
          yTop,
          width: el.width,
          height: el.height,
          fontKey,
          fontSize: Number(s.fontSize ?? (el.element_type === 'heading' ? 22 : 12)),
          lineHeight: Number(s.lineHeight ?? 1.35),
          color: textCol,
          align: alignPref,
          padding: Number(s.padding ?? 4),
          opacity,
          ctx: { pageNumber: pg.page_number, elementId: el.id },
        });
        if (res.hasRtl) hasRtlText = true;
        if (res.overflowed) {
          warnings.push({
            code: 'text_overflow',
            severity: 'error',
            pageNumber: pg.page_number,
            elementId: el.id,
            message: `p.${pg.page_number}: Text in "${el.name || el.element_type}" overflows its box height (${res.lineCount} wrapped lines). Enlarge the box or shorten text.`,
          });
        }
      }
    }

    // Optional proof guide overlay (never included in final upload unless requested)
    if (includeProofGuides) {
      pdfPage.drawRectangle({
        x: geom.bleedPt,
        y: geom.bleedPt,
        width: geom.trimWidthPt,
        height: geom.trimHeightPt,
        borderColor: rgb(0.8, 0.15, 0.15),
        borderWidth: 0.6,
        borderDashArray: [4, 3],
      });
      pdfPage.drawRectangle({
        x: geom.bleedPt + geom.safeRectPt.x,
        y: geom.pdfHeightPt - (geom.bleedPt + geom.safeRectPt.y + geom.safeRectPt.height),
        width: geom.safeRectPt.width,
        height: geom.safeRectPt.height,
        borderColor: rgb(0.1, 0.55, 0.25),
        borderWidth: 0.5,
        borderDashArray: [3, 3],
      });
    }
  }

  // Block export explicitly if ANY character cannot be rendered by embedded Unicode fonts
  if (unicodeFonts.unsupportedGlyphs.length > 0) {
    throw new PdfUnsupportedTextError(unicodeFonts.unsupportedGlyphs);
  }

  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    fileSizeBytes: pdfBytes.length,
    sha256: sha256Hex(pdfBytes),
    pageCount: renderList.length,
    widthIn: ptToIn(firstGeom.pdfWidthPt),
    heightIn: ptToIn(firstGeom.pdfHeightPt),
    embeddedImageCount,
    skippedImageCount,
    embeddedFonts: Array.from(unicodeFonts.embedded.keys()),
    hasRtlText,
    rulesetVersion: KDP_RULESET_METADATA.version,
    warnings,
    expectedWidthPt: firstGeom.pdfWidthPt,
    expectedHeightPt: firstGeom.pdfHeightPt,
    expectedBleedPt: firstGeom.bleedPt,
    blankPageNumbers,
    readingDirection,
  };
}

// =============================================================================
// 2. WRAPAROUND COVER VECTOR PDF GENERATOR
// =============================================================================

export async function generateCoverPdf(input: {
  book: BookForPdf;
  backgroundSpec: CoverBackgroundSpec;
  elements: CoverElement[];
  includeBarcodeZone: boolean;
  pageCountOverride?: number | null;
  imagesById?: Map<string, PdfImageAssetInput>;
  includeProofGuides?: boolean;
  readingDirection?: ReadingDirection;
  creationDate?: Date;
}): Promise<PdfExportResult & { geometry: CoverWrapGeometryPt }> {
  const readingDirection = input.readingDirection ?? 'ltr';
  const spec = extractBookSpec(input.book);
  const geometry = computeCoverWrapGeometry(spec, input.pageCountOverride);
  const coverReport = validateCoverDesign({
    spec,
    elements: input.elements,
    includeBarcodeZone: input.includeBarcodeZone,
    pageCountOverride: input.pageCountOverride,
  });

  const warnings: PdfGenerationWarning[] = coverReport.issues
    .filter((i) => i.severity === 'error' || i.severity === 'warning')
    .map((i) => ({
      code: `cover_${i.category}`,
      severity: i.severity as 'error' | 'warning',
      elementId: i.elementId,
      message: i.message,
    }));

  if (readingDirection === 'rtl') {
    warnings.push({
      code: 'cover_rtl_reading_direction',
      severity: 'info',
      message:
        'Book uses RTL reading direction. Full cover spread dimensions match KDP geometry; verify front/back panel placement against the official RTL cover template.',
    });
  }

  const doc = await PDFDocument.create();
  const pdfTimestamp = input.creationDate ?? new Date('2026-01-01T00:00:00.000Z');
  doc.setTitle(normalizeLineBreaks(`${input.book.title || 'Book'} — Wraparound Cover`));
  doc.setAuthor(normalizeLineBreaks(input.book.author_name || ''));
  doc.setCreator('MyBoo Book Studio (Phase 8 Cover PDF Engine)');
  doc.setProducer(`MyBoo Book Studio / pdf-lib + fontkit / ${KDP_RULESET_METADATA.version}`);
  doc.setCreationDate(pdfTimestamp);
  doc.setModificationDate(pdfTimestamp);

  const unicodeFonts = createUnicodeFontBundle(doc);
  let hasRtlText = false;
  const imageCache = new Map<string, PDFImage>();
  let embeddedImageCount = 0;
  let skippedImageCount = 0;

  const page = doc.addPage([geometry.fullWidthPt, geometry.fullHeightPt]);
  page.setMediaBox(0, 0, geometry.fullWidthPt, geometry.fullHeightPt);
  page.setBleedBox(0, 0, geometry.fullWidthPt, geometry.fullHeightPt);
  page.setTrimBox(
    geometry.edgeAllowancePt,
    geometry.edgeAllowancePt,
    geometry.fullWidthPt - geometry.edgeAllowancePt * 2,
    geometry.trimHeightPt,
  );

  // Zone background fills (bleed-to-bleed)
  const backBg = parseHexColor(input.backgroundSpec.back, '#FAF7F1')!;
  const spineBg = parseHexColor(input.backgroundSpec.spine, '#1F1D1A')!;
  const frontBg = parseHexColor(input.backgroundSpec.front, '#FAF7F1')!;

  const spineStart = geometry.spineRectPt.x;
  const spineEnd = geometry.spineRectPt.x + geometry.spineRectPt.width;

  page.drawRectangle({ x: 0, y: 0, width: spineStart, height: geometry.fullHeightPt, color: backBg.color });
  page.drawRectangle({ x: spineStart, y: 0, width: geometry.spineWidthPt, height: geometry.fullHeightPt, color: spineBg.color });
  page.drawRectangle({ x: spineEnd, y: 0, width: geometry.fullWidthPt - spineEnd, height: geometry.fullHeightPt, color: frontBg.color });

  const sortedEls = [...input.elements]
    .filter((el) => el.visible !== false)
    .sort((a, b) => a.z_index - b.z_index);

  for (const el of sortedEls) {
    const s = el.style ?? {};
    const c = el.content ?? {};
    const x = el.x;
    const yTop = geometry.fullHeightPt - el.y;
    const yBottom = yTop - el.height;
    const opacity = typeof s.opacity === 'number' ? Math.max(0, Math.min(1, s.opacity)) : 1;

    if (el.element_type === 'image') {
      const asset = el.illustration_id ? input.imagesById?.get(el.illustration_id) : undefined;
      if (asset) {
        const img = await embedImageCached(doc, asset, imageCache, warnings, {
          elementId: el.id,
          widthPt: el.width,
          heightPt: el.height,
        });
        if (img) {
          drawFittedImage(page, img, x, yBottom, el.width, el.height, s.objectFit ?? 'contain', opacity);
          embeddedImageCount += 1;
        } else {
          skippedImageCount += 1;
        }
      } else if (el.illustration_id) {
        skippedImageCount += 1;
      }
      continue;
    }

    if (el.element_type === 'shape') {
      const bg = parseHexColor(s.backgroundColor, '#ffffff');
      const bc = parseHexColor(s.borderColor, '#1F1D1A');
      page.drawRectangle({
        x,
        y: yBottom,
        width: el.width,
        height: el.height,
        color: bg?.color,
        opacity: bg ? bg.opacity * opacity : undefined,
        borderColor: bc?.color,
        borderWidth: Number(s.borderWidth ?? 0) || undefined,
      });
      continue;
    }

    // Vertical spine text rotated -90 deg (reads top-to-bottom per US/KDP convention)
    if (el.zone === 'spine') {
      if (!geometry.spineTextAllowed) continue;
      const txt = normalizeLineBreaks(String(c.text ?? '')).trim();
      if (!txt) continue;
      const fontKey = pickBaseFontKey(s.fontFamily, s.fontWeight ?? '600', s.fontStyle);
      const fSize = Math.max(5.5, Number(s.fontSize ?? 9));
      const color = parseHexColor(s.color ?? '#FAF7F1', '#FAF7F1')!.color;
      const centerX = geometry.spineRectPt.x + geometry.spineRectPt.width / 2;
      const res = await drawRotatedUnicodeSpineLine(page, txt, unicodeFonts, {
        centerX,
        yTop,
        height: el.height,
        fontKey,
        fontSize: fSize,
        color,
        opacity,
        ctx: { elementId: el.id },
      });
      if (res.hasRtl) hasRtlText = true;
      continue;
    }

    const txt = String(c.text ?? '');
    if (txt) {
      const fontKey = pickBaseFontKey(
        s.fontFamily,
        s.fontWeight ?? (el.element_type === 'heading' ? '700' : '400'),
        s.fontStyle,
      );
      const alignPref =
        s.textAlign ?? (readingDirection === 'rtl' || hasRtlCharacters(txt) ? 'auto' : 'left');
      const res = await drawUnicodeWrappedText(page, txt, unicodeFonts, {
        x,
        yTop,
        width: el.width,
        height: el.height,
        fontKey,
        fontSize: Number(s.fontSize ?? (el.element_type === 'heading' ? 30 : 13)),
        lineHeight: Number(s.lineHeight ?? 1.3),
        color: parseHexColor(s.color ?? '#1F1D1A', '#1F1D1A')!.color,
        align: alignPref,
        padding: Number(s.padding ?? 4),
        opacity,
        ctx: { elementId: el.id },
      });
      if (res.hasRtl) hasRtlText = true;
      if (res.overflowed) {
        warnings.push({
          code: 'text_overflow',
          severity: 'error',
          elementId: el.id,
          message: `Cover element "${el.name || el.zone}" text overflows its bounding box.`,
        });
      }
    }
  }

  // Optional white barcode clearance box when enabled (no fake barcode lines!)
  if (input.includeBarcodeZone && input.includeProofGuides) {
    const bc = geometry.barcodeSafeRectPt;
    page.drawRectangle({
      x: bc.x,
      y: geometry.fullHeightPt - (bc.y + bc.height),
      width: bc.width,
      height: bc.height,
      color: rgb(1, 1, 1),
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 0.7,
      borderDashArray: [4, 3],
    });
    const monoFont = await unicodeFonts.getFont('mono');
    page.drawText('KDP BARCODE ZONE (2.0" x 1.2")', {
      x: bc.x + 10,
      y: geometry.fullHeightPt - bc.y - bc.height / 2,
      size: 7.5,
      font: monoFont,
      color: rgb(0.3, 0.3, 0.3),
    });
  }

  if (input.includeProofGuides) {
    // Outer trim / fold guides
    page.drawRectangle({
      x: geometry.edgeAllowancePt,
      y: geometry.edgeAllowancePt,
      width: geometry.fullWidthPt - geometry.edgeAllowancePt * 2,
      height: geometry.trimHeightPt,
      borderColor: rgb(0.85, 0.15, 0.15),
      borderWidth: 0.6,
      borderDashArray: [4, 3],
    });
    // Spine fold lines
    for (const foldX of [spineStart, spineEnd]) {
      page.drawLine({
        start: { x: foldX, y: 0 },
        end: { x: foldX, y: geometry.fullHeightPt },
        thickness: 0.6,
        color: rgb(0.1, 0.45, 0.85),
        dashArray: [5, 3],
      });
    }
  }

  // Block export explicitly if ANY character cannot be rendered by embedded Unicode fonts
  if (unicodeFonts.unsupportedGlyphs.length > 0) {
    throw new PdfUnsupportedTextError(unicodeFonts.unsupportedGlyphs);
  }

  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    fileSizeBytes: pdfBytes.length,
    sha256: sha256Hex(pdfBytes),
    pageCount: 1,
    widthIn: geometry.fullWidthIn,
    heightIn: geometry.fullHeightIn,
    embeddedImageCount,
    skippedImageCount,
    embeddedFonts: Array.from(unicodeFonts.embedded.keys()),
    hasRtlText,
    rulesetVersion: KDP_RULESET_METADATA.version,
    warnings,
    expectedWidthPt: geometry.fullWidthPt,
    expectedHeightPt: geometry.fullHeightPt,
    expectedBleedPt: geometry.edgeAllowancePt,
    blankPageNumbers: [],
    readingDirection,
    geometry,
  };
}
