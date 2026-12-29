import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PDFDocument } from 'pdf-lib';
import { createApiApp } from '../server/app.ts';
import { generateCoverPdf, generateInteriorPdf, type BookForPdf } from '../server/pdfEngine.ts';
import {
  computeCoverWrapGeometry,
  createDefaultCoverElements,
  diffCoverSnapshots,
  validateCoverDesign,
  type CoverElement,
} from '../shared/coverSchemas.ts';
import { KDP_RULESET_METADATA, type KdpSpecInput } from '../shared/kdpSpecs.ts';
import type { DesignerElement } from '../shared/pageDesignerSchemas.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const BOOK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOOK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ILL_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ILL_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

// Valid 1x1 opaque RGB PNG
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const PAPERBACK_120: KdpSpecInput = {
  book_format: 'paperback',
  interior_type: 'black_and_white',
  paper_type: 'white',
  ink_type: 'black',
  trim_size: '8.5x11',
  target_page_count: 120,
  bleed_config: 'bleed',
};

const HARDCOVER_120: KdpSpecInput = {
  ...PAPERBACK_120,
  book_format: 'hardcover',
};

const BOOK_PDF_120: BookForPdf = {
  title: 'Sunny Meadow Counting Book',
  subtitle: 'Trace, Count & Play',
  author_name: 'Clara Vance',
  publisher_name: 'MyBoo Press',
  keywords: ['counting', 'preschool', 'workbook'],
  ...PAPERBACK_120,
};

function makeDesignerEl(
  overrides: Partial<DesignerElement> & Pick<DesignerElement, 'id'>,
): DesignerElement {
  return {
    element_type: 'text',
    name: 'Element',
    z_index: 0,
    x: 72,
    y: 72,
    width: 240,
    height: 72,
    rotation: 0,
    content: { text: 'Count the friendly bees!' },
    style: { fontSize: 16, fontFamily: 'sans', color: '#1F1D1A' },
    locked: false,
    visible: true,
    group_id: null,
    illustration_id: null,
    provenance: 'human_created',
    ...overrides,
  };
}

// =============================================================================
// 1. UNIT TESTS — Cover Geometry, Validation, Defaults, Diff
// =============================================================================

describe('Phase 7 — Cover Geometry & Validation', () => {
  it('computes exact paperback vs hardcover wraparound cover dimensions and spine width', () => {
    const pb = computeCoverWrapGeometry(PAPERBACK_120);
    const hc = computeCoverWrapGeometry(HARDCOVER_120);

    assert.equal(pb.pageCountUsed, 120);
    assert.equal(pb.isHardcoverEstimate, false);
    assert.equal(pb.spineTextAllowed, true);
    assert.ok(pb.spineWidthIn > 0.25 && pb.spineWidthIn < 0.35);
    assert.ok(pb.fullWidthIn > 17.4 && pb.fullWidthIn < 17.7);
    assert.ok(Math.abs(pb.fullHeightIn - 11.25) < 0.001);

    assert.equal(hc.isHardcoverEstimate, true);
    assert.ok(hc.fullWidthIn > pb.fullWidthIn, 'Hardcover wrap should be wider than paperback');
    assert.ok(hc.fullHeightIn > pb.fullHeightIn, 'Hardcover wrap should be taller than paperback');
    assert.ok(hc.barcodeSafeRectPt.width > 0 && hc.barcodeSafeRectPt.height > 0);
  });

  it('blocks spine text when page count is below KDP minimum threshold', () => {
    const shortSpec: KdpSpecInput = { ...PAPERBACK_120, target_page_count: 60 };
    const geom = computeCoverWrapGeometry(shortSpec);
    assert.equal(geom.spineTextAllowed, false);

    const spineEl: CoverElement = {
      id: 'spine-1',
      zone: 'spine',
      element_type: 'heading',
      name: 'Spine Title',
      z_index: 1,
      x: geom.spineRectPt.x,
      y: geom.spineRectPt.y + 80,
      width: geom.spineRectPt.width,
      height: 200,
      rotation: 0,
      content: { text: 'Too Short For Spine Text' },
      style: { fontSize: 10 },
      locked: false,
      visible: true,
      provenance: 'human_created',
    };

    const report = validateCoverDesign({
      spec: shortSpec,
      elements: [spineEl],
      includeBarcodeZone: true,
    });
    assert.equal(report.rulesetVersion, KDP_RULESET_METADATA.version);
    assert.ok(/Previewer/i.test(report.disclaimer));
    assert.ok(
      report.issues.some((i) => i.category === 'spine_text' && i.severity === 'error'),
      'Expected spine text error for 60-page book',
    );
  });

  it('flags barcode zone collisions and out-of-bleed elements', () => {
    const geom = computeCoverWrapGeometry(PAPERBACK_120);
    const collidingEl: CoverElement = {
      id: 'bad-bc',
      zone: 'back',
      element_type: 'text',
      name: 'Over Barcode',
      z_index: 1,
      x: geom.barcodeSafeRectPt.x + 10,
      y: geom.barcodeSafeRectPt.y + 10,
      width: 100,
      height: 40,
      rotation: 0,
      content: { text: 'Do not place here' },
      style: { fontSize: 10 },
      locked: false,
      visible: true,
      provenance: 'human_created',
    };
    const outOfBleedEl: CoverElement = {
      id: 'bad-bleed',
      zone: 'front',
      element_type: 'shape',
      name: 'Outside Wrap',
      z_index: 0,
      x: -50,
      y: 20,
      width: 100,
      height: 100,
      rotation: 0,
      content: { shape: 'rect' },
      style: { backgroundColor: '#112233' },
      locked: false,
      visible: true,
      provenance: 'human_created',
    };

    const report = validateCoverDesign({
      spec: PAPERBACK_120,
      elements: [collidingEl, outOfBleedEl],
      includeBarcodeZone: true,
    });
    assert.ok(report.issues.some((i) => i.category === 'barcode_zone' && i.severity !== 'pass'));
    assert.ok(report.issues.some((i) => i.category === 'bleed_bounds' && i.severity !== 'pass'));
  });

  it('creates default cover elements and computes snapshot diffs', () => {
    const geom = computeCoverWrapGeometry(PAPERBACK_120);
    const defaults = createDefaultCoverElements(
      {
        title: 'Little Bear Counts',
        subtitle: 'Numbers 1–20',
        description: 'Fun preschool counting pages.',
        author_name: 'Clara Vance',
        publisher_name: 'MyBoo Press',
      },
      geom,
    );
    assert.ok(defaults.length >= 3);
    const modified = defaults.map((d, i) =>
      i === 0 ? { ...d, content: { ...d.content, text: 'Updated Title' } } : d,
    );
    const diff = diffCoverSnapshots(
      { title: 'A', finish: 'matte', elements: defaults },
      { title: 'B', finish: 'glossy', elements: modified },
    );
    assert.equal(diff.modifiedCount, 1);
    assert.ok(diff.summary.includes('1 modified'));
    assert.ok(diff.summary.includes('finish changed'));
    assert.ok(diff.summary.includes('title changed'));
  });
});

// =============================================================================
// 2. UNIT TESTS — Real Pure-TS Vector PDF Engine (pdf-lib)
// =============================================================================

describe('Phase 7 — Pure-TS Vector PDF Engine', () => {
  it('generates valid multi-page interior PDF with exact MediaBox/TrimBox, embedded PNG, and WebP warning', async () => {
    const imagesById = new Map([
      [
        ILL_A,
        {
          id: ILL_A,
          mimeType: 'image/png',
          bytes: new Uint8Array(TINY_PNG_BYTES),
          widthPx: 300,
          heightPx: 300,
          title: 'Bee Sticker',
        },
      ],
      [
        ILL_B,
        {
          id: ILL_B,
          mimeType: 'image/webp',
          bytes: new Uint8Array([82, 73, 70, 70]),
          widthPx: 400,
          heightPx: 400,
          title: 'WebP Asset',
        },
      ],
    ]);

    const res = await generateInteriorPdf({
      book: BOOK_PDF_120,
      pages: [
        { id: 'p1', page_number: 1, title: 'Page 1', bleed_enabled: true },
        { id: 'p2', page_number: 2, title: 'Page 2', bleed_enabled: true },
      ],
      elementsByPage: {
        p1: [
          makeDesignerEl({ id: 'e1', element_type: 'heading', content: { text: 'Hello Bees!' } }),
          makeDesignerEl({
            id: 'e2',
            element_type: 'image',
            y: 180,
            width: 144,
            height: 144,
            illustration_id: ILL_A,
            content: { illustration_id: ILL_A, fit: 'contain' },
          }),
        ],
        p2: [
          makeDesignerEl({
            id: 'e3',
            element_type: 'image',
            illustration_id: ILL_B,
            content: { illustration_id: ILL_B, fit: 'contain' },
          }),
          makeDesignerEl({
            id: 'e4',
            element_type: 'tracing_letters',
            y: 300,
            width: 300,
            height: 60,
            content: { text: 'A B C', repeatCount: 2 },
          }),
        ],
      },
      imagesById,
      includeProofGuides: true,
    });

    assert.equal(Buffer.from(res.pdfBytes.subarray(0, 5)).toString('ascii'), '%PDF-');
    assert.equal(res.pageCount, 2);
    assert.equal(res.embeddedImageCount, 1);
    assert.equal(res.skippedImageCount, 1);
    assert.equal(res.sha256.length, 64);
    assert.ok(res.warnings.some((w) => /webp/i.test(w.message)));

    const parsed = await PDFDocument.load(res.pdfBytes);
    assert.equal(parsed.getPageCount(), 2);
    const p1 = parsed.getPage(0);
    // 8.5x11 with symmetric 9pt (0.125") bleed => 8.75" x 11.25" => 630 x 810 pt
    assert.ok(Math.abs(p1.getWidth() - 630) < 0.5);
    assert.ok(Math.abs(p1.getHeight() - 810) < 0.5);
  });

  it('generates valid wraparound cover PDF matching computed spine + trim dimensions', async () => {
    const geom = computeCoverWrapGeometry(PAPERBACK_120);
    const elements = createDefaultCoverElements(
      {
        title: BOOK_PDF_120.title,
        subtitle: BOOK_PDF_120.subtitle,
        description: 'A playful counting workbook.',
        author_name: BOOK_PDF_120.author_name,
        publisher_name: BOOK_PDF_120.publisher_name,
      },
      geom,
    );

    const res = await generateCoverPdf({
      book: BOOK_PDF_120,
      backgroundSpec: { front: '#FAF7F1', spine: '#1F1D1A', back: '#EFE7D8' },
      elements,
      includeBarcodeZone: true,
      includeProofGuides: true,
    });

    assert.equal(Buffer.from(res.pdfBytes.subarray(0, 5)).toString('ascii'), '%PDF-');
    assert.equal(res.pageCount, 1);
    assert.equal(res.sha256.length, 64);

    const parsed = await PDFDocument.load(res.pdfBytes);
    assert.equal(parsed.getPageCount(), 1);
    const page = parsed.getPage(0);
    assert.ok(Math.abs(page.getWidth() - geom.fullWidthPt) < 1);
    assert.ok(Math.abs(page.getHeight() - geom.fullHeightPt) < 1);
  });
});

// =============================================================================
// 3. MOCKED EXPRESS API INTEGRATION TESTS
// =============================================================================

function createMockSupabase(initialOwnerMap: Record<string, string>) {
  const books = new Map<string, Record<string, unknown>>();
  const covers = new Map<string, Record<string, unknown>>();
  const coverVersions: Record<string, unknown>[] = [];
  const illustrations = new Map<string, Record<string, unknown>>();
  const exportsRows: Record<string, unknown>[] = [];
  const uploadedFiles = new Map<string, { contentType: string; bytes: Uint8Array }>();

  books.set(BOOK_A, {
    id: BOOK_A,
    user_id: USER_A,
    title: 'Sunny Meadow',
    subtitle: 'Counting 1-20',
    description: 'Fun workbook',
    author_name: 'Clara',
    publisher_name: 'MyBoo',
    ...PAPERBACK_120,
  });
  books.set(BOOK_B, {
    id: BOOK_B,
    user_id: USER_B,
    title: 'Other User Book',
    ...PAPERBACK_120,
  });

  illustrations.set(ILL_A, {
    id: ILL_A,
    book_id: BOOK_A,
    user_id: USER_A,
    title: 'Bee',
    mime_type: 'image/png',
    storage_path: `${USER_A}/${BOOK_A}/bee.png`,
    width_px: 300,
    height_px: 300,
    version_number: 1,
    provenance: 'human_created',
  });
  illustrations.set(ILL_B, {
    id: ILL_B,
    book_id: BOOK_B,
    user_id: USER_B,
    title: 'Foreign Ill',
    mime_type: 'image/png',
    storage_path: `${USER_B}/${BOOK_B}/foreign.png`,
    width_px: 300,
    height_px: 300,
    version_number: 1,
    provenance: 'human_created',
  });

  function makeQuery(table: string, uid: string) {
    const filters: Array<{ op: 'eq' | 'in'; col: string; val: unknown }> = [];
    let isHeadCount = false;

    const getRows = (): Record<string, unknown>[] => {
      if (table === 'books') return Array.from(books.values());
      if (table === 'book_covers') return Array.from(covers.values());
      if (table === 'cover_versions') return coverVersions;
      if (table === 'illustrations') return Array.from(illustrations.values());
      if (table === 'exports') return exportsRows;
      if (table === 'pages' || table === 'page_elements' || table === 'project_activities') return [];
      return [];
    };

    const applyFilters = () =>
      getRows().filter((row) =>
        filters.every((f) => {
          if (f.op === 'eq') return row[f.col] === f.val;
          return Array.isArray(f.val) && f.val.includes(row[f.col]);
        }),
      );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {
      select(_cols: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) isHeadCount = true;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push({ op: 'in', col, val: vals });
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      insert(payload: Record<string, unknown>) {
        const rec: Record<string, unknown> = {
          id: `${table}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          user_id: uid,
          created_at: new Date().toISOString(),
          ...payload,
        };
        if (table === 'exports') exportsRows.push(rec);
        return {
          select: () => ({
            single: async () => ({ data: rec, error: null }),
          }),
          then: (resolve: (v: unknown) => void) => resolve({ data: rec, error: null }),
        };
      },
      update(payload: Record<string, unknown>) {
        const updateFilters: Array<{ op: 'eq'; col: string; val: unknown }> = [];
        const ub: Record<string, unknown> = {
          eq(col: string, val: unknown) {
            updateFilters.push({ op: 'eq', col, val });
            return ub;
          },
          select() {
            return ub;
          },
          async single() {
            const matched = getRows().filter(
              (r) =>
                filters.every((f) =>
                  f.op === 'eq' ? r[f.col] === f.val : Array.isArray(f.val) && f.val.includes(r[f.col]),
                ) && updateFilters.every((f) => r[f.col] === f.val),
            );
            if (matched[0]) Object.assign(matched[0], payload);
            return { data: matched[0] ?? null, error: matched[0] ? null : { message: 'Not found' } };
          },
          then(resolve: (v: unknown) => void) {
            const matched = getRows().filter(
              (r) =>
                filters.every((f) =>
                  f.op === 'eq' ? r[f.col] === f.val : Array.isArray(f.val) && f.val.includes(r[f.col]),
                ) && updateFilters.every((f) => r[f.col] === f.val),
            );
            matched.forEach((r) => Object.assign(r, payload));
            resolve({ data: matched, error: null });
          },
        };
        return ub;
      },
      delete() {
        return {
          eq(col: string, val: unknown) {
            filters.push({ op: 'eq', col, val });
            return this;
          },
          then(resolve: (v: unknown) => void) {
            if (table === 'exports') {
              const target = applyFilters()[0];
              if (target) {
                const idx = exportsRows.indexOf(target);
                if (idx >= 0) exportsRows.splice(idx, 1);
              }
            }
            resolve({ error: null });
          },
        };
      },
      async maybeSingle() {
        const rows = applyFilters();
        return { data: rows[0] ?? null, error: null };
      },
      then(resolve: (v: unknown) => void) {
        const rows = applyFilters();
        if (isHeadCount) return resolve({ count: rows.length, data: null, error: null });
        return resolve({ data: rows, error: null });
      },
    };
    return builder;
  }

  return {
    uploadedFiles,
    exportsRows,
    clientFor(token: string) {
      const uid = initialOwnerMap[token] ?? '';
      return {
        from: (table: string) => makeQuery(table, uid),
        storage: {
          from: (bucket: string) => ({
            async upload(path: string, bytes: Uint8Array, opts: { contentType: string }) {
              uploadedFiles.set(`${bucket}:${path}`, { contentType: opts.contentType, bytes });
              return { data: { path }, error: null };
            },
            async download(path: string) {
              if (bucket === 'book-assets' && path.endsWith('bee.png')) {
                return {
                  data: { arrayBuffer: async () => TINY_PNG_BYTES.buffer.slice(TINY_PNG_BYTES.byteOffset, TINY_PNG_BYTES.byteOffset + TINY_PNG_BYTES.byteLength) },
                  error: null,
                };
              }
              return { data: null, error: { message: 'Not found' } };
            },
            async createSignedUrl(path: string) {
              return { data: { signedUrl: `https://signed.example/${bucket}/${path}` }, error: null };
            },
            async remove() {
              return { data: [], error: null };
            },
          }),
        },
        async rpc(name: string, args: Record<string, unknown>) {
          if (name === 'save_book_cover') {
            const bookId = String(args.p_book_id);
            const expected = args.p_expected_revision as number | null;
            const payload = args.p_payload as Record<string, unknown>;
            const existing = covers.get(bookId);
            if (existing && expected !== null && existing.revision_number !== expected) {
              return {
                data: null,
                error: { code: '40001', message: `Cover revision conflict: expected ${expected}, current ${existing.revision_number}` },
              };
            }
            const saved: Record<string, unknown> = {
              id: existing?.id ?? 'cover-1111',
              book_id: bookId,
              user_id: uid,
              title: payload.title ?? existing?.title ?? 'Primary Cover',
              finish: payload.finish ?? existing?.finish ?? 'matte',
              background_spec: payload.background_spec ?? existing?.background_spec ?? { front: '#FAF7F1', spine: '#1F1D1A', back: '#FAF7F1' },
              elements: payload.elements ?? existing?.elements ?? [],
              page_count_override: payload.page_count_override !== undefined ? payload.page_count_override : (existing?.page_count_override ?? null),
              include_barcode_zone: payload.include_barcode_zone ?? existing?.include_barcode_zone ?? true,
              validation_report: payload.validation_report ?? {},
              revision_number: existing ? Number(existing.revision_number) + 1 : 1,
              created_at: existing?.created_at ?? new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            covers.set(bookId, saved);
            return { data: saved, error: null };
          }
          if (name === 'create_cover_version') {
            const bookId = String(args.p_book_id);
            const cover = covers.get(bookId);
            if (!cover) return { data: null, error: { code: 'P0002', message: 'Cover not found' } };
            const ver: Record<string, unknown> = {
              id: `00000000-0000-4000-8000-${String(coverVersions.length + 1).padStart(12, '0')}`,
              cover_id: cover.id,
              book_id: bookId,
              user_id: uid,
              version_number: coverVersions.length + 1,
              version_kind: args.p_version_kind ?? 'manual',
              label: args.p_label,
              summary: args.p_summary ?? '',
              cover_revision: cover.revision_number,
              snapshot: structuredClone(cover),
              created_at: new Date().toISOString(),
            };
            coverVersions.push(ver);
            return { data: ver, error: null };
          }
          if (name === 'restore_cover_version') {
            const bookId = String(args.p_book_id);
            const versionId = String(args.p_version_id);
            const target = coverVersions.find((v) => v.id === versionId && v.book_id === bookId && v.user_id === uid);
            if (!target) return { data: null, error: { code: 'P0002', message: 'Version not found' } };
            const current = covers.get(bookId)!;
            const recovery = {
              id: `00000000-0000-4000-8000-${String(coverVersions.length + 101).padStart(12, '0')}`,
              cover_id: current.id,
              book_id: bookId,
              user_id: uid,
              version_number: coverVersions.length + 1,
              version_kind: 'auto_recovery',
              label: `Auto-recovery before restoring v${target.version_number}`,
              summary: 'Safety snapshot',
              cover_revision: current.revision_number,
              snapshot: structuredClone(current),
              created_at: new Date().toISOString(),
            };
            coverVersions.push(recovery);
            const restoredCover = {
              ...(target.snapshot as Record<string, unknown>),
              revision_number: Number(current.revision_number) + 1,
              updated_at: new Date().toISOString(),
            };
            covers.set(bookId, restoredCover);
            const restoredVer = {
              id: `00000000-0000-4000-8000-${String(coverVersions.length + 201).padStart(12, '0')}`,
              cover_id: current.id,
              book_id: bookId,
              user_id: uid,
              version_number: coverVersions.length + 1,
              version_kind: 'restored',
              label: `Restored from v${target.version_number}`,
              summary: 'Restored cleanly',
              cover_revision: restoredCover.revision_number,
              snapshot: structuredClone(restoredCover),
              created_at: new Date().toISOString(),
            };
            coverVersions.push(restoredVer);
            return {
              data: { cover: restoredCover, recovery_version: recovery, restored_version: restoredVer },
              error: null,
            };
          }
          if (name === 'start_production_export') {
            const bookId = String(args.p_book_id);
            const book = books.get(bookId);
            if (!book || book.user_id !== uid) {
              return { data: null, error: { code: 'P0002', message: 'Book not found' } };
            }
            const prev = exportsRows.filter(
              (e) =>
                e.book_id === bookId &&
                e.user_id === uid &&
                e.export_type === args.p_export_type,
            );
            const nextVer = prev.reduce((m, e) => Math.max(m, Number(e.version_number ?? 0)), 0) + 1;
            const row: Record<string, unknown> = {
              id: `00000000-0000-4000-8000-${String(exportsRows.length + 501).padStart(12, '0')}`,
              book_id: bookId,
              user_id: uid,
              export_type: args.p_export_type,
              version_number: nextVer,
              file_name: '',
              storage_path: `${uid}/${bookId}/exports/${args.p_export_type}-v${nextVer}.pdf`,
              trim_size: args.p_trim_size,
              status: 'generating',
              production_config: args.p_production_config,
              source_fingerprint: args.p_source_fingerprint,
              source_refs: args.p_source_refs,
              qc_report_id: args.p_qc_report_id,
              approval_id: args.p_approval_id,
              is_final: Boolean(args.p_is_final),
              ruleset_version: args.p_ruleset_version,
              created_from_revision: args.p_created_from_revision,
              created_at: new Date().toISOString(),
            };
            exportsRows.push(row);
            return { data: row, error: null };
          }
          return { data: null, error: { message: `Unknown RPC ${name}` } };
        },
      };
    },
  };
}

async function withServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 7 — Cover Studio & PDF Exports Express API', () => {
  it('enforces auth, cross-user isolation, cross-book illustration guard, 409 conflicts, versions, and cloud PDF export', async () => {
    const mock = createMockSupabase({ 'tok-a': USER_A, 'tok-b': USER_B });
    const app = createApiApp({
      supabaseConfigured: true,
      authMiddleware: (req, res, next) => {
        const header = req.headers.authorization;
        if (!header?.startsWith('Bearer ')) {
          res.status(401).json({ error: 'unauthorized' });
          return;
        }
        const token = header.slice('Bearer '.length);
        const uid = token === 'tok-a' ? USER_A : USER_B;
        (req as unknown as { user: { id: string }; accessToken: string }).user = { id: uid };
        (req as unknown as { user: { id: string }; accessToken: string }).accessToken = token;
        next();
      },
      createClient: (token) => mock.clientFor(token),
    });

    await withServer(app, async (base) => {
      // 1. Unauthenticated returns 401
      const unauth = await fetch(`${base}/api/books/${BOOK_A}/cover`);
      assert.equal(unauth.status, 401);

      // 2. Cross-user isolation returns 404
      const cross = await fetch(`${base}/api/books/${BOOK_A}/cover`, {
        headers: { Authorization: 'Bearer tok-b' },
      });
      assert.equal(cross.status, 404);

      // 3. Cross-book illustration reference rejected (404)
      const foreignIll = await fetch(`${base}/api/books/${BOOK_A}/cover`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Bad Cover',
          elements: [
            {
              id: 'img-foreign',
              zone: 'front',
              element_type: 'image',
              x: 40,
              y: 40,
              width: 100,
              height: 100,
              illustration_id: ILL_B,
            },
          ],
        }),
      });
      assert.equal(foreignIll.status, 404);

      // 4. Initial save succeeds (rev 1) with own illustration
      const save1 = await fetch(`${base}/api/books/${BOOK_A}/cover`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Meadow Cover v1',
          finish: 'matte',
          elements: [
            {
              id: 'img-own',
              zone: 'front',
              element_type: 'image',
              x: 700,
              y: 100,
              width: 120,
              height: 120,
              illustration_id: ILL_A,
              content: { natural_width_px: 300, natural_height_px: 300 },
            },
          ],
        }),
      });
      assert.equal(save1.status, 200);
      const s1Body = (await save1.json()) as { cover: { revision_number: number } };
      assert.equal(s1Body.cover.revision_number, 1);

      // 5. Stale revision returns 409 conflict
      const conflict = await fetch(`${base}/api/books/${BOOK_A}/cover`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_revision: 99, title: 'Stale' }),
      });
      assert.equal(conflict.status, 409);

      // 6. Create cover snapshot & restore creates auto_recovery
      const verRes = await fetch(`${base}/api/books/${BOOK_A}/cover/versions`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Initial cover', summary: 'Before edits' }),
      });
      assert.equal(verRes.status, 201);
      const verBody = (await verRes.json()) as { version: { id: string } };

      const restoreRes = await fetch(
        `${base}/api/books/${BOOK_A}/cover/versions/${verBody.version.id}/restore`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-a' },
        },
      );
      assert.equal(restoreRes.status, 200);
      const restoreBody = (await restoreRes.json()) as {
        recovery_version: { version_kind: string };
        restored_version: { version_kind: string };
      };
      assert.equal(restoreBody.recovery_version.version_kind, 'auto_recovery');
      assert.equal(restoreBody.restored_version.version_kind, 'restored');

      // 7. Authenticated cloud cover PDF export uploads to private book-exports bucket
      const expRes = await fetch(`${base}/api/books/${BOOK_A}/exports`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ export_type: 'cover_pdf', include_proof_guides: false }),
      });
      assert.equal(expRes.status, 201);
      const expBody = (await expRes.json()) as {
        exportRecord: { file_name: string; checksum_sha256: string; status: string };
        signedUrl: string;
      };
      assert.equal(expBody.exportRecord.status, 'completed');
      assert.equal(expBody.exportRecord.checksum_sha256.length, 64);
      assert.ok(expBody.signedUrl.includes('book-exports'));
      assert.equal(mock.uploadedFiles.size, 1);

      // 8. Local PDF endpoint MUST return 403 when Supabase is configured
      const localBlocked = await fetch(`${base}/api/exports/local-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ export_type: 'interior_pdf', book: BOOK_PDF_120 }),
      });
      assert.equal(localBlocked.status, 403);
    });
  });

  it('allows POST /api/exports/local-pdf binary stream ONLY when Supabase is NOT configured', async () => {
    const app = createApiApp({ supabaseConfigured: false });
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/exports/local-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          export_type: 'cover_pdf',
          include_proof_guides: true,
          book: BOOK_PDF_120,
          images: [
            {
              id: ILL_A,
              mimeType: 'image/png',
              base64: TINY_PNG_BYTES.toString('base64'),
              widthPx: 300,
              heightPx: 300,
            },
          ],
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.equal(res.headers.get('x-myboo-export-sha256')?.length, 64);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
    });
  });
});
