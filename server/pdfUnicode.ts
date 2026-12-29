import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'regenerator-runtime/runtime.js';
import fontkit from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';

const bidi = bidiFactory();

export type UnicodeFontKey =
  | 'sans'
  | 'sansBold'
  | 'sansItalic'
  | 'sansBoldItalic'
  | 'serif'
  | 'serifBold'
  | 'mono'
  | 'monoBold'
  | 'arabic'
  | 'arabicBold'
  | 'hebrew'
  | 'hebrewBold'
  | 'devanagari'
  | 'devanagariBold';

const FONT_FILE_MAP: Record<UnicodeFontKey, string> = {
  sans: 'NotoSans-Regular.ttf',
  sansBold: 'NotoSans-Bold.ttf',
  sansItalic: 'NotoSans-Italic.ttf',
  sansBoldItalic: 'NotoSans-BoldItalic.ttf',
  serif: 'NotoSerif-Regular.ttf',
  serifBold: 'NotoSerif-Bold.ttf',
  mono: 'DejaVuSansMono.ttf',
  monoBold: 'DejaVuSansMono-Bold.ttf',
  arabic: 'NotoSansArabic-Regular.ttf',
  arabicBold: 'NotoSansArabic-Bold.ttf',
  hebrew: 'NotoSansHebrew-Regular.ttf',
  hebrewBold: 'NotoSansHebrew-Bold.ttf',
  devanagari: 'NotoSansDevanagari-Regular.ttf',
  devanagariBold: 'NotoSansDevanagari-Bold.ttf',
};

export interface UnsupportedGlyphInfo {
  char: string;
  codePoint: string;
  count: number;
  pageNumber?: number;
  elementId?: string;
}

export class PdfUnsupportedTextError extends Error {
  readonly code = 'unsupported_glyphs';
  readonly statusCode = 422;
  readonly glyphs: UnsupportedGlyphInfo[];

  constructor(glyphs: UnsupportedGlyphInfo[], message?: string) {
    const sample = glyphs
      .slice(0, 6)
      .map((g) => `"${g.char}" (${g.codePoint})`)
      .join(', ');
    super(
      message ??
        `PDF export blocked: ${glyphs.length} unsupported character${glyphs.length === 1 ? '' : 's'} cannot be rendered with embedded fonts (${sample}). Replace or remove these characters or add a matching Unicode font before exporting.`,
    );
    this.name = 'PdfUnsupportedTextError';
    this.glyphs = glyphs;
  }
}

type FontkitFont = ReturnType<typeof fontkit.create>;

interface RawFontEntry {
  key: UnicodeFontKey;
  bytes: Uint8Array;
  fkFont: FontkitFont;
}

const rawFontCache = new Map<UnicodeFontKey, RawFontEntry>();

function resolveFontsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'assets', 'fonts'),
    path.join(here, 'server', 'assets', 'fonts'),
    path.resolve(process.cwd(), 'server', 'assets', 'fonts'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, FONT_FILE_MAP.sans))) {
      return dir;
    }
  }
  throw new Error(
    `Embedded Unicode font directory not found. Checked: ${candidates.join(', ')}`,
  );
}

function getRawFont(key: UnicodeFontKey): RawFontEntry {
  const cached = rawFontCache.get(key);
  if (cached) return cached;
  const dir = resolveFontsDir();
  const filePath = path.join(dir, FONT_FILE_MAP[key]);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required embedded Unicode font file missing: ${filePath}`);
  }
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const fkFont = fontkit.create(Buffer.from(bytes));
  const entry: RawFontEntry = { key, bytes, fkFont };
  rawFontCache.set(key, entry);
  return entry;
}

function isArabicCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) || // Arabic
    (cp >= 0x0750 && cp <= 0x077f) || // Arabic Supplement
    (cp >= 0x08a0 && cp <= 0x08ff) || // Arabic Extended-A
    (cp >= 0xfb50 && cp <= 0xfdff) || // Arabic Presentation Forms-A
    (cp >= 0xfe70 && cp <= 0xfeff) // Arabic Presentation Forms-B
  );
}

function isHebrewCodePoint(cp: number): boolean {
  return (cp >= 0x0590 && cp <= 0x05ff) || (cp >= 0xfb1d && cp <= 0xfb4f);
}

function isDevanagariCodePoint(cp: number): boolean {
  return (cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff);
}

function isIgnorableFormatControl(cp: number): boolean {
  return (
    cp === 0x000d || // CR
    cp === 0x200b || // ZWSP
    cp === 0x200c || // ZWNJ
    cp === 0x200d || // ZWJ
    cp === 0x200e || // LRM
    cp === 0x200f || // RLM
    cp === 0x202a || // LRE
    cp === 0x202b || // RLE
    cp === 0x202c || // PDF
    cp === 0x202d || // LRO
    cp === 0x202e || // RLO
    cp === 0x2066 || // LRI
    cp === 0x2067 || // RLI
    cp === 0x2068 || // FSI
    cp === 0x2069 || // PDI
    cp === 0xfeff // BOM
  );
}

export function isPreferredBold(weight?: string | number): boolean {
  return (
    weight === 'bold' ||
    weight === '700' ||
    weight === '600' ||
    (typeof weight === 'number' && weight >= 600)
  );
}

export function pickBaseFontKey(
  family?: string,
  weight?: string | number,
  style?: string,
): UnicodeFontKey {
  const fam = (family ?? '').toLowerCase();
  const isBold = isPreferredBold(weight);
  const isItalic = style === 'italic';

  if (fam.includes('arabic') || fam.includes('naskh') || fam.includes('kufi') || fam.includes('amiri') || fam.includes('cairo')) {
    return isBold ? 'arabicBold' : 'arabic';
  }
  if (fam.includes('hebrew')) {
    return isBold ? 'hebrewBold' : 'hebrew';
  }
  if (fam.includes('devanagari') || fam.includes('hindi')) {
    return isBold ? 'devanagariBold' : 'devanagari';
  }
  if (fam.includes('mono') || fam.includes('courier')) {
    return isBold ? 'monoBold' : 'mono';
  }
  if (fam.includes('fraunces') || fam.includes('georgia') || fam.includes('serif') || fam.includes('times')) {
    return isBold ? 'serifBold' : 'serif';
  }
  if (isBold && isItalic) return 'sansBoldItalic';
  if (isBold) return 'sansBold';
  if (isItalic) return 'sansItalic';
  return 'sans';
}

function chooseFontKeyForCodePoint(cp: number, preferredKey: UnicodeFontKey): UnicodeFontKey | null {
  const bold =
    preferredKey === 'sansBold' ||
    preferredKey === 'sansBoldItalic' ||
    preferredKey === 'serifBold' ||
    preferredKey === 'monoBold' ||
    preferredKey === 'arabicBold' ||
    preferredKey === 'hebrewBold' ||
    preferredKey === 'devanagariBold';

  const candidates: UnicodeFontKey[] = [];

  if (isArabicCodePoint(cp)) {
    candidates.push(bold ? 'arabicBold' : 'arabic', 'arabic');
  } else if (isHebrewCodePoint(cp)) {
    candidates.push(bold ? 'hebrewBold' : 'hebrew', 'hebrew');
  } else if (isDevanagariCodePoint(cp)) {
    candidates.push(bold ? 'devanagariBold' : 'devanagari', 'devanagari');
  } else {
    candidates.push(preferredKey);
  }

  // Always check broad fallback order before declaring unsupported
  const fallbacks: UnicodeFontKey[] = [
    bold ? 'sansBold' : 'sans',
    'sans',
    bold ? 'serifBold' : 'serif',
    'serif',
    bold ? 'monoBold' : 'mono',
    'mono',
    'arabic',
    'hebrew',
    'devanagari',
  ];

  for (const key of [...candidates, ...fallbacks]) {
    if (candidates.indexOf(key) !== -1 || fallbacks.indexOf(key) !== -1) {
      const entry = getRawFont(key);
      if (entry.fkFont.hasGlyphForCodePoint(cp)) {
        return key;
      }
    }
  }
  return null;
}

/**
 * Checks whether all printable codepoints in `text` are supported by the embedded
 * Unicode font suite. Never silently strips unsupported characters.
 */
export function findUnsupportedGlyphs(
  text: string,
  preferredKey: UnicodeFontKey = 'sans',
  ctx?: { pageNumber?: number; elementId?: string },
): UnsupportedGlyphInfo[] {
  const missing = new Map<string, UnsupportedGlyphInfo>();
  for (const ch of text) {
    if (ch === '\n' || ch === '\t' || ch === ' ') continue;
    const cp = ch.codePointAt(0);
    if (cp === undefined || isIgnorableFormatControl(cp)) continue;
    if (!chooseFontKeyForCodePoint(cp, preferredKey)) {
      const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
      const existing = missing.get(hex);
      if (existing) {
        existing.count += 1;
      } else {
        missing.set(hex, {
          char: ch,
          codePoint: hex,
          count: 1,
          pageNumber: ctx?.pageNumber,
          elementId: ctx?.elementId,
        });
      }
    }
  }
  return Array.from(missing.values());
}

/**
 * Detects whether text contains right-to-left characters (Arabic or Hebrew).
 */
export function hasRtlCharacters(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (isArabicCodePoint(cp) || isHebrewCodePoint(cp)) return true;
  }
  return false;
}

export function detectParagraphDirection(text: string): 'ltr' | 'rtl' {
  const clean = text.replace(/\r/g, '');
  if (!clean.trim()) return 'ltr';
  const info = bidi.getEmbeddingLevels(clean, 'auto');
  return info.paragraphs.length > 0 && info.paragraphs[0].level % 2 === 1 ? 'rtl' : 'ltr';
}

export interface UnicodeFontBundle {
  readonly doc: PDFDocument;
  readonly embedded: Map<UnicodeFontKey, PDFFont>;
  readonly unsupportedGlyphs: UnsupportedGlyphInfo[];
  getFont(key: UnicodeFontKey): Promise<PDFFont>;
  recordUnsupported(glyphs: UnsupportedGlyphInfo[]): void;
  measureText(text: string, preferredKey: UnicodeFontKey, fontSize: number): number;
  shapeAndReorderLine(
    line: string,
    baseDir: 'ltr' | 'rtl',
    preferredKey: UnicodeFontKey,
  ): VisualTextRun[];
}

export interface VisualTextRun {
  text: string;
  fontKey: UnicodeFontKey;
  direction: 'ltr' | 'rtl';
  widthAt1pt: number;
  isSpace: boolean;
}

function measureRunAt1pt(text: string, fontKey: UnicodeFontKey): number {
  if (!text) return 0;
  const fk = getRawFont(fontKey).fkFont;
  const layout = fk.layout(text);
  const scale = 1 / fk.unitsPerEm;
  let total = 0;
  for (const pos of layout.positions) {
    total += pos.xAdvance * scale;
  }
  return total;
}

/**
 * Normalizes line breaks only (strips `\r`). Preserves ALL printable Unicode characters.
 */
export function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\t/g, '  ');
}

/**
 * Creates a Unicode font manager registered with `@pdf-lib/fontkit`.
 * Fonts are embedded lazily with subsetting so English-only PDFs stay small
 * while Arabic, Hebrew, Devanagari, Cyrillic, Greek, and mixed BiDi books
 * embed exactly the fonts they use.
 */
export function createUnicodeFontBundle(doc: PDFDocument): UnicodeFontBundle {
  doc.registerFontkit(fontkit);
  const embedded = new Map<UnicodeFontKey, PDFFont>();
  const unsupportedMap = new Map<string, UnsupportedGlyphInfo>();

  const recordUnsupported = (glyphs: UnsupportedGlyphInfo[]) => {
    for (const g of glyphs) {
      const key = `${g.codePoint}|${g.pageNumber ?? ''}|${g.elementId ?? ''}`;
      const prev = unsupportedMap.get(key);
      if (prev) {
        prev.count += g.count;
      } else {
        unsupportedMap.set(key, { ...g });
      }
    }
  };

  const getFont = async (key: UnicodeFontKey): Promise<PDFFont> => {
    const existing = embedded.get(key);
    if (existing) return existing;
    const raw = getRawFont(key);
    const font = await doc.embedFont(raw.bytes, { subset: true });
    embedded.set(key, font);
    return font;
  };

  const splitIntoFontRuns = (
    text: string,
    preferredKey: UnicodeFontKey,
    direction: 'ltr' | 'rtl',
    allowWhitespaceOverride: boolean,
  ): VisualTextRun[] => {
    const runs: VisualTextRun[] = [];
    let currentFont: UnicodeFontKey | null = null;
    let currentBuf = '';

    const flush = () => {
      if (!currentBuf || !currentFont) return;
      runs.push({
        text: currentBuf,
        fontKey: currentFont,
        direction,
        widthAt1pt: measureRunAt1pt(currentBuf, currentFont),
        isSpace: /^\s+$/.test(currentBuf),
      });
      currentBuf = '';
    };

    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || isIgnorableFormatControl(cp)) continue;

      let chosen: UnicodeFontKey | null;
      if (ch === ' ') {
        if (allowWhitespaceOverride && currentFont) {
          chosen = currentFont;
        } else {
          chosen = chooseFontKeyForCodePoint(cp, preferredKey) ?? 'sans';
        }
      } else {
        chosen = chooseFontKeyForCodePoint(cp, preferredKey);
      }

      if (!chosen) {
        const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
        recordUnsupported([{ char: ch, codePoint: hex, count: 1 }]);
        continue;
      }

      if (currentFont === null) {
        currentFont = chosen;
        currentBuf = ch;
      } else if (currentFont === chosen) {
        currentBuf += ch;
      } else {
        flush();
        currentFont = chosen;
        currentBuf = ch;
      }
    }
    flush();
    return runs;
  };

  const shapeAndReorderLine = (
    line: string,
    baseDir: 'ltr' | 'rtl',
    preferredKey: UnicodeFontKey,
  ): VisualTextRun[] => {
    if (!line) return [];
    const embedding = bidi.getEmbeddingLevels(line, baseDir);
    const levels = embedding.levels;

    // Group code-unit indices into contiguous embedding-level runs.
    // Apply UAX #9 segment reversal so runs sit in visual left-to-right order.
    const chars = Array.from(line);
    // Map each char index to UTF-16 offset so bidi-js level indices align cleanly even for astral chars
    const charMeta: Array<{ ch: string; level: number; cp: number; origIdx: number }> = [];
    let utf16Offset = 0;
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      const cp = ch.codePointAt(0) ?? 0x20;
      const lvl = levels[utf16Offset] ?? 0;
      const mirrored =
        lvl % 2 === 1 ? bidi.getMirroredCharacter(ch) ?? ch : ch;
      charMeta.push({ ch: mirrored, level: lvl, cp, origIdx: i });
      utf16Offset += ch.length;
    }

    // Build visual order of UTF-16 indices via bidi-js reorder segments
    const reorderSegments = bidi.getReorderSegments(line, embedding);
    const charOrder = charMeta.map((_, i) => i);
    // Reverse segments in-place using UTF-16-to-char index mapping
    const offsetToCharIdx = new Map<number, number>();
    let off = 0;
    for (let i = 0; i < chars.length; i += 1) {
      offsetToCharIdx.set(off, i);
      off += chars[i].length;
    }
    for (const [startU16, endU16] of reorderSegments) {
      const s = offsetToCharIdx.get(startU16);
      const e = offsetToCharIdx.get(endU16);
      if (s !== undefined && e !== undefined && s < e) {
        let left = s;
        let right = e;
        while (left < right) {
          const tmp = charOrder[left];
          charOrder[left] = charOrder[right];
          charOrder[right] = tmp;
          left += 1;
          right -= 1;
        }
      }
    }

    // Reconstruct visual directional segments, keeping RTL (Arabic/Hebrew) characters
    // in LOGICAL order inside each segment so `@pdf-lib/fontkit`'s internal OpenType
    // shaper + BiDi pass produces properly shaped AND properly ordered glyphs (no double-reverse!).
    interface DirSegment {
      level: number;
      direction: 'ltr' | 'rtl';
      items: Array<{ ch: string; origIdx: number; cp: number }>;
    }
    const segments: DirSegment[] = [];
    for (const idx of charOrder) {
      const m = charMeta[idx];
      const dir: 'ltr' | 'rtl' = m.level % 2 === 1 ? 'rtl' : 'ltr';
      const prev = segments[segments.length - 1];
      if (prev && prev.level === m.level) {
        prev.items.push({ ch: m.ch, origIdx: m.origIdx, cp: m.cp });
      } else {
        segments.push({
          level: m.level,
          direction: dir,
          items: [{ ch: m.ch, origIdx: m.origIdx, cp: m.cp }],
        });
      }
    }

    const visualRuns: VisualTextRun[] = [];
    for (const seg of segments) {
      if (seg.direction === 'rtl') {
        const hasStrongRtl = seg.items.some(
          (it) => isArabicCodePoint(it.cp) || isHebrewCodePoint(it.cp),
        );
        if (hasStrongRtl) {
          // Preserve exact UAX #9 visual order from `seg.items` for punctuation and spaces.
          // Group contiguous Arabic/Hebrew letters (and internal spaces strictly between them)
          // and sort ONLY those contiguous RTL script groups back to logical order so
          // `@pdf-lib/fontkit` shapes ligatures and reverses them once (never double-reversing!).
          const isRtlCharFont = (fk: UnicodeFontKey) =>
            fk === 'arabic' || fk === 'arabicBold' || fk === 'hebrew' || fk === 'hebrewBold';

          type ResolvedItem = { ch: string; origIdx: number; cp: number; fontKey: UnicodeFontKey; isRtlFont: boolean };
          const resolved: ResolvedItem[] = [];
          for (const it of seg.items) {
            if (isIgnorableFormatControl(it.cp)) continue;
            const useFont =
              it.ch === ' '
                ? chooseFontKeyForCodePoint(it.cp, 'sans') ?? 'sans'
                : chooseFontKeyForCodePoint(it.cp, preferredKey);
            if (!useFont) {
              const hex = `U+${it.cp.toString(16).toUpperCase().padStart(4, '0')}`;
              recordUnsupported([{ char: it.ch, codePoint: hex, count: 1 }]);
              continue;
            }
            resolved.push({
              ch: it.ch,
              origIdx: it.origIdx,
              cp: it.cp,
              fontKey: useFont,
              isRtlFont: isRtlCharFont(useFont),
            });
          }

          // Upgrade spaces sitting strictly BETWEEN two characters of the same RTL font
          for (let i = 1; i < resolved.length - 1; i += 1) {
            if (
              resolved[i].ch === ' ' &&
              resolved[i - 1].isRtlFont &&
              resolved[i + 1].isRtlFont &&
              resolved[i - 1].fontKey === resolved[i + 1].fontKey
            ) {
              resolved[i].fontKey = resolved[i - 1].fontKey;
              resolved[i].isRtlFont = true;
            }
          }

          // Emit contiguous runs in exact visual order; sort only RTL-script runs to logical order
          let idx = 0;
          while (idx < resolved.length) {
            const start = resolved[idx];
            let end = idx + 1;
            while (end < resolved.length && resolved[end].fontKey === start.fontKey) {
              end += 1;
            }
            const slice = resolved.slice(idx, end);
            const runText = start.isRtlFont
              ? slice
                  .sort((a, b) => a.origIdx - b.origIdx)
                  .map((x) => x.ch)
                  .join('')
              : slice.map((x) => x.ch).join('');
            visualRuns.push({
              text: runText,
              fontKey: start.fontKey,
              direction: start.isRtlFont ? 'rtl' : 'ltr',
              widthAt1pt: measureRunAt1pt(runText, start.fontKey),
              isSpace: /^\s+$/.test(runText),
            });
            idx = end;
          }
        } else {
          const text = seg.items.map((it) => it.ch).join('');
          visualRuns.push(...splitIntoFontRuns(text, preferredKey, 'ltr', false));
        }
      } else {
        const text = seg.items.map((it) => it.ch).join('');
        visualRuns.push(...splitIntoFontRuns(text, preferredKey, 'ltr', false));
      }
    }

    return visualRuns;
  };

  const measureText = (text: string, preferredKey: UnicodeFontKey, fontSize: number): number => {
    if (!text) return 0;
    const clean = normalizeLineBreaks(text);
    const dir = detectParagraphDirection(clean);
    const runs = shapeAndReorderLine(clean, dir, preferredKey);
    return runs.reduce((sum, r) => sum + r.widthAt1pt * fontSize, 0);
  };

  return {
    doc,
    embedded,
    get unsupportedGlyphs() {
      return Array.from(unsupportedMap.values());
    },
    getFont,
    recordUnsupported,
    measureText,
    shapeAndReorderLine,
  };
}

/**
 * Wraps a logical paragraph into lines preserving EVERY word and character.
 * Handles long words without spaces by wrapping at grapheme/codepoint boundaries.
 */
export function wrapUnicodeTextLines(
  text: string,
  bundle: UnicodeFontBundle,
  preferredKey: UnicodeFontKey,
  fontSize: number,
  maxWidth: number,
): Array<{ text: string; direction: 'ltr' | 'rtl' }> {
  const safeW = Math.max(12, maxWidth);
  const out: Array<{ text: string; direction: 'ltr' | 'rtl' }> = [];
  const paragraphs = normalizeLineBreaks(text).split('\n');

  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push({ text: '', direction: 'ltr' });
      continue;
    }
    const baseDir = detectParagraphDirection(para);
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';

    const pushWrappedWord = (word: string) => {
      if (bundle.measureText(word, preferredKey, fontSize) <= safeW) {
        line = word;
        return;
      }
      // Break an oversized token cleanly at codepoint boundaries without losing characters
      let chunk = '';
      for (const ch of word) {
        const candidate = chunk + ch;
        if (chunk && bundle.measureText(candidate, preferredKey, fontSize) > safeW) {
          out.push({ text: chunk, direction: baseDir });
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      line = chunk;
    };

    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (bundle.measureText(candidate, preferredKey, fontSize) <= safeW) {
        line = candidate;
      } else {
        if (line) out.push({ text: line, direction: baseDir });
        pushWrappedWord(word);
      }
    }
    if (line) out.push({ text: line, direction: baseDir });
  }

  return out;
}

export async function drawUnicodeTextLine(
  page: PDFPage,
  text: string,
  bundle: UnicodeFontBundle,
  opts: {
    x: number;
    y: number;
    fontKey: UnicodeFontKey;
    fontSize: number;
    color: RGB;
    opacity?: number;
    align?: 'left' | 'center' | 'right' | 'justify';
    maxWidth?: number;
    baseDirection?: 'ltr' | 'rtl';
    ctx?: { pageNumber?: number; elementId?: string };
  },
): Promise<{ widthPt: number; direction: 'ltr' | 'rtl' }> {
  const clean = normalizeLineBreaks(text);
  const missing = findUnsupportedGlyphs(clean, opts.fontKey, opts.ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return { widthPt: 0, direction: opts.baseDirection ?? 'ltr' };
  }

  const direction = opts.baseDirection ?? detectParagraphDirection(clean);
  const runs = bundle.shapeAndReorderLine(clean, direction, opts.fontKey);
  const totalWidth = runs.reduce((sum, r) => sum + r.widthAt1pt * opts.fontSize, 0);

  let cursorX = opts.x;
  if (opts.maxWidth !== undefined) {
    if (opts.align === 'center') {
      cursorX = opts.x + (opts.maxWidth - totalWidth) / 2;
    } else if (opts.align === 'right') {
      cursorX = opts.x + opts.maxWidth - totalWidth;
    }
  }

  for (const run of runs) {
    const runW = run.widthAt1pt * opts.fontSize;
    if (run.text.length > 0) {
      const pdfFont = await bundle.getFont(run.fontKey);
      page.drawText(run.text, {
        x: cursorX,
        y: opts.y,
        size: opts.fontSize,
        font: pdfFont,
        color: opts.color,
        opacity: opts.opacity ?? 1,
      });
    }
    cursorX += runW;
  }

  return { widthPt: totalWidth, direction };
}

export async function drawUnicodeWrappedText(
  page: PDFPage,
  text: string,
  bundle: UnicodeFontBundle,
  opts: {
    x: number;
    yTop: number;
    width: number;
    height: number;
    fontKey: UnicodeFontKey;
    fontSize: number;
    lineHeight: number;
    color: RGB;
    align?: 'left' | 'center' | 'right' | 'justify' | 'auto';
    padding: number;
    opacity?: number;
    ctx?: { pageNumber?: number; elementId?: string };
  },
): Promise<{ lineCount: number; overflowed: boolean; hasRtl: boolean }> {
  const clean = normalizeLineBreaks(text);
  const missing = findUnsupportedGlyphs(clean, opts.fontKey, opts.ctx);
  if (missing.length > 0) {
    bundle.recordUnsupported(missing);
    return { lineCount: 0, overflowed: false, hasRtl: hasRtlCharacters(clean) };
  }

  const innerW = Math.max(8, opts.width - opts.padding * 2);
  const lines = wrapUnicodeTextLines(clean, bundle, opts.fontKey, opts.fontSize, innerW);
  const lineBoxH = opts.fontSize * opts.lineHeight;
  let cursorY = opts.yTop - opts.padding - opts.fontSize;
  const bottomLimit = opts.yTop - opts.height + opts.padding - opts.fontSize * 0.25;
  let overflowed = false;
  let hasRtl = false;

  for (let i = 0; i < lines.length; i += 1) {
    const lineObj = lines[i];
    if (lineObj.direction === 'rtl') hasRtl = true;

    if (cursorY < bottomLimit) {
      overflowed = true;
      break;
    }

    if (lineObj.text) {
      let resolvedAlign: 'left' | 'center' | 'right' = 'left';
      if (opts.align === 'center') resolvedAlign = 'center';
      else if (opts.align === 'right') resolvedAlign = 'right';
      else if (opts.align === 'auto' || !opts.align) {
        resolvedAlign = lineObj.direction === 'rtl' ? 'right' : 'left';
      } else if (opts.align === 'justify') {
        resolvedAlign = lineObj.direction === 'rtl' ? 'right' : 'left';
      } else if (opts.align === 'left') {
        // Explicit left stays left unless auto
        resolvedAlign = 'left';
      }

      await drawUnicodeTextLine(page, lineObj.text, bundle, {
        x: opts.x + opts.padding,
        y: cursorY,
        maxWidth: innerW,
        fontKey: opts.fontKey,
        fontSize: opts.fontSize,
        color: opts.color,
        opacity: opts.opacity,
        align: resolvedAlign,
        baseDirection: lineObj.direction,
        ctx: opts.ctx,
      });
    }
    cursorY -= lineBoxH;
  }

  return { lineCount: lines.length, overflowed, hasRtl };
}
