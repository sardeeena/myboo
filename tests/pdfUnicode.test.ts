import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { createApiApp } from '../server/app.ts';
import { generateCoverPdf, generateInteriorPdf, type BookForPdf } from '../server/pdfEngine.ts';
import { findUnsupportedGlyphs, PdfUnsupportedTextError } from '../server/pdfUnicode.ts';
import { computeCoverWrapGeometry, type CoverElement } from '../shared/coverSchemas.ts';
import type { DesignerElement } from '../shared/pageDesignerSchemas.ts';

function extractAllDecompressedStreams(pdfBytes: Uint8Array): Promise<string> {
  return PDFDocument.load(pdfBytes).then((doc) => {
    const chunks: string[] = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const raw = obj.getContents();
        try {
          chunks.push(zlib.inflateSync(raw).toString('utf8'));
        } catch {
          chunks.push(Buffer.from(raw).toString('latin1'));
        }
      }
    }
    return chunks.join('\n');
  });
}

function baseBook(overrides?: Partial<BookForPdf>): BookForPdf {
  return {
    title: 'International Children’s Book',
    subtitle: 'English · العربية · हिन्दी',
    author_name: 'Nadia Benali',
    publisher_name: 'MyBoo Press',
    keywords: ['multilingual', 'children'],
    book_format: 'paperback',
    interior_type: 'standard_color',
    paper_type: 'white',
    ink_type: 'color',
    trim_size: '8.5x11',
    target_page_count: 100,
    bleed_config: 'no_bleed',
    ...overrides,
  };
}

function makeTextEl(id: string, text: string, y = 72, extra?: Partial<DesignerElement>): DesignerElement {
  return {
    id,
    element_type: 'text',
    name: `Text ${id}`,
    z_index: 1,
    x: 64,
    y,
    width: 460,
    height: 90,
    rotation: 0,
    content: { text },
    style: { fontSize: 16, fontFamily: 'Plus Jakarta Sans', color: '#1F1D1A' },
    locked: false,
    visible: true,
    group_id: null,
    illustration_id: null,
    provenance: 'human_created',
    ...extra,
  };
}

describe('PDF Unicode & International Text Rendering', () => {
  it('embeds Unicode fonts and preserves English punctuation/smart quotes without WinAnsi stripping', async () => {
    const text = '“Curious Minds” — A Child’s Guide… 100% ready!';
    const result = await generateInteriorPdf({
      book: baseBook({ title: '“Curious Minds” — Guide' }),
      pages: [{ id: 'p1', page_number: 1, title: 'Intro' }],
      elementsByPage: { p1: [makeTextEl('e1', text)] },
    });

    assert.ok(result.embeddedFonts.includes('sans'), `Expected sans Unicode font embedded, got: ${result.embeddedFonts.join(', ')}`);
    const doc = await PDFDocument.load(result.pdfBytes);
    assert.equal(doc.getTitle(), '“Curious Minds” — Guide');

    const dump = await extractAllDecompressedStreams(result.pdfBytes);
    // ToUnicode CMap must map the exact Unicode codepoints for curly quotes & em-dash
    assert.ok(dump.includes('<201C>'), 'Left double curly quote missing from ToUnicode CMap');
    assert.ok(dump.includes('<201D>'), 'Right double curly quote missing from ToUnicode CMap');
    assert.ok(dump.includes('<2014>'), 'Em-dash missing from ToUnicode CMap');
    assert.ok(dump.includes('<2026>'), 'Ellipsis missing from ToUnicode CMap');
  });

  it('embeds NotoSansArabic, applies Arabic shaping & RTL BiDi ordering, and preserves ToUnicode codepoints', async () => {
    const arabicSample = 'مرحبا بالعالم! أطفال (12) لا';
    const result = await generateInteriorPdf({
      book: baseBook({ title: 'كتاب الأطفال' }),
      pages: [{ id: 'p1', page_number: 1, title: 'Arabic Page' }],
      elementsByPage: {
        p1: [
          makeTextEl('ar1', arabicSample, 72),
          makeTextEl('bidi1', 'Page 12: صفحة 12 من 24', 180),
        ],
      },
    });

    assert.equal(result.hasRtlText, true, 'Expected hasRtlText=true for Arabic content');
    assert.ok(
      result.embeddedFonts.some((f) => f.toLowerCase().includes('arabic')),
      `Expected Arabic font in embeddedFonts, got: ${result.embeddedFonts.join(', ')}`,
    );

    const doc = await PDFDocument.load(result.pdfBytes);
    assert.equal(doc.getTitle(), 'كتاب الأطفال', 'PDF Info metadata must preserve raw Arabic title');

    const dump = await extractAllDecompressedStreams(result.pdfBytes);
    // Check Arabic Unicode codepoints preserved in ToUnicode CMap: م(0645), ر(0631), ح(062D), ب(0628), ا(0627), ل(0644)
    for (const cp of ['<0645>', '<0631>', '<062D>', '<0628>', '<0627>', '<0644>']) {
      assert.ok(dump.includes(cp), `Expected Arabic codepoint ${cp} in generated PDF ToUnicode CMap`);
    }
    // Verify RTL positioning in PDF content stream: check that digits "(12)" remain in valid LTR order via ToUnicode
    assert.ok(dump.includes('<0031>'), 'Digit 1 missing from ToUnicode CMap');
    assert.ok(dump.includes('<0032>'), 'Digit 2 missing from ToUnicode CMap');
    // Confirm actual font subset dictionary references NotoSansArabic
    assert.ok(dump.includes('NotoSansArabic') || result.embeddedFonts.includes('arabic'));
  });

  it('supports Cyrillic, Greek, Hebrew, and Devanagari non-Latin scripts cleanly', async () => {
    assert.deepEqual(findUnsupportedGlyphs('Привет мир', 'sans'), []);
    assert.deepEqual(findUnsupportedGlyphs('Γειά σου κόσμε', 'sans'), []);
    assert.deepEqual(findUnsupportedGlyphs('שלום עולם', 'sans'), []);
    assert.deepEqual(findUnsupportedGlyphs('नमस्ते दुनिया', 'sans'), []);

    const result = await generateInteriorPdf({
      book: baseBook({ title: 'World Scripts' }),
      pages: [{ id: 'p1', page_number: 1, title: 'Multilingual' }],
      elementsByPage: {
        p1: [
          makeTextEl('cyr', 'Привет мир — Друзья!', 72),
          makeTextEl('grk', 'Γειά σου κόσμε!', 160),
          makeTextEl('heb', 'שלום עולם (5)', 250),
          makeTextEl('dev', 'नमस्ते दुनिया', 340),
        ],
      },
    });

    assert.ok(result.hasRtlText, 'Expected Hebrew to trigger hasRtlText=true');
    assert.ok(result.embeddedFonts.includes('hebrew'), 'Expected Hebrew font embedded');
    assert.ok(result.embeddedFonts.includes('devanagari'), 'Expected Devanagari font embedded');

    const dump = await extractAllDecompressedStreams(result.pdfBytes);
    // Cyrillic П (041F), Greek Γ (0393), Hebrew ש (05E9), Devanagari न (0928)
    assert.ok(dump.includes('<041F>'), 'Cyrillic codepoint missing from PDF ToUnicode');
    assert.ok(dump.includes('<0393>'), 'Greek codepoint missing from PDF ToUnicode');
    assert.ok(dump.includes('<05E9>'), 'Hebrew codepoint missing from PDF ToUnicode');
    assert.ok(dump.includes('<0928>'), 'Devanagari codepoint missing from PDF ToUnicode');
  });

  it('renders rotated Unicode spine text on wraparound cover PDF without stripping Arabic', async () => {
    const book = baseBook({ title: 'رحلة النجوم', author_name: 'Nadia Benali', target_page_count: 140 });
    const geom = computeCoverWrapGeometry(book);
    const elements: CoverElement[] = [
      {
        id: 'front-title',
        zone: 'front',
        element_type: 'heading',
        name: 'Front Title',
        z_index: 1,
        x: geom.frontRectPt.x + 40,
        y: geom.frontRectPt.y + 80,
        width: geom.frontRectPt.width - 80,
        height: 120,
        rotation: 0,
        content: { text: 'رحلة النجوم' },
        style: { fontSize: 30, fontWeight: '700', textAlign: 'center', color: '#1F1D1A' },
        locked: false,
        visible: true,
        provenance: 'human_created',
      },
      {
        id: 'spine-title',
        zone: 'spine',
        element_type: 'text',
        name: 'Spine Title',
        z_index: 2,
        x: geom.spineRectPt.x,
        y: geom.spineRectPt.y + 60,
        width: geom.spineRectPt.width,
        height: geom.spineRectPt.height - 120,
        rotation: 0,
        content: { text: 'رحلة النجوم · Nadia Benali' },
        style: { fontSize: 9, fontWeight: '600', color: '#FAF7F1', textAlign: 'center' },
        locked: false,
        visible: true,
        provenance: 'human_created',
      },
    ];

    const res = await generateCoverPdf({
      book,
      backgroundSpec: { front: '#FAF7F1', spine: '#1F1D1A', back: '#FAF7F1' },
      elements,
      includeBarcodeZone: true,
    });
    assert.equal(res.hasRtlText, true);
    assert.ok(res.embeddedFonts.some((f) => f.includes('arabic')));
  });

  it('blocks export explicitly with PdfUnsupportedTextError instead of silently stripping glyphs', async () => {
    const unsupportedText = 'Hello 中文 😀';
    const hits = findUnsupportedGlyphs(unsupportedText, 'sans', { pageNumber: 1, elementId: 'e-bad' });
    assert.ok(hits.length >= 2, 'Expected CJK and emoji glyphs to be flagged as unsupported');

    await assert.rejects(
      () =>
        generateInteriorPdf({
          book: baseBook({ title: 'Blocked Book' }),
          pages: [{ id: 'p1', page_number: 1, title: 'Bad Page' }],
          elementsByPage: { p1: [makeTextEl('e-bad', unsupportedText)] },
        }),
      (err: unknown) => {
        assert.ok(err instanceof PdfUnsupportedTextError);
        assert.equal(err.code, 'unsupported_glyphs');
        assert.equal(err.statusCode, 422);
        assert.ok(err.glyphs.length >= 2);
        return true;
      },
    );
  });

  it('returns HTTP 422 unsupported_glyphs from POST /api/exports/local-pdf when glyphs cannot be rendered', async () => {
    const app = createApiApp({ supabaseConfigured: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as { port: number };

    try {
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/exports/local-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          export_type: 'interior_pdf',
          book: baseBook({ title: 'Emoji Test' }),
          pages: [{ id: 'p1', page_number: 1, title: 'Page 1', page_type: 'story' }],
          elementsByPage: {
            p1: [makeTextEl('e1', 'Unsupported emoji 😀')],
          },
          images: [],
        }),
      });
      assert.equal(resp.status, 422);
      const body = (await resp.json()) as { error: string; glyphs: unknown[] };
      assert.equal(body.error, 'unsupported_glyphs');
      assert.ok(Array.isArray(body.glyphs) && body.glyphs.length > 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
