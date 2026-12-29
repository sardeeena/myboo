import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createApiApp } from '../server/app.ts';
import type { AuthenticatedRequest } from '../server/authMiddleware.ts';
import { generateCoverPdf, generateInteriorPdf, PdfUnsupportedTextError } from '../server/pdfEngine.ts';
import { preflightGeneratedPdf } from '../server/pdfPreflight.ts';
import {
  buildDefaultProductionConfigFromBook,
  deriveDeterministicPdfDate,
  evaluateProductionApprovalGate,
  getMirroredPageGeometryPt,
  productionConfigToKdpSpec,
  type ProductionConfig,
} from '../shared/pdfProductionSchemas.ts';
import { computeCoverWrapGeometry, createDefaultCoverElements } from '../shared/coverSchemas.ts';
import type { DesignerElement } from '../shared/pageDesignerSchemas.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeBook(overrides?: Partial<Parameters<typeof generateInteriorPdf>[0]['book']>) {
  return {
    title: 'MyBoo Phase 8 Production Test',
    subtitle: 'Deterministic Print Verification',
    author_name: 'Studio QA',
    publisher_name: 'MyBoo Publishing',
    keywords: ['children', 'print'],
    book_format: 'paperback' as const,
    interior_type: 'black_and_white' as const,
    paper_type: 'white' as const,
    ink_type: 'black' as const,
    trim_size: '8.5x11',
    target_page_count: 80,
    bleed_config: 'no_bleed' as const,
    ...overrides,
  };
}

function makeTextEl(id: string, text: string, x = 60, y = 80, w = 420, h = 100): DesignerElement {
  return {
    id,
    element_type: 'text',
    name: 'Body Text',
    z_index: 1,
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    content: { text },
    style: { fontSize: 14, color: '#1F1D1A', lineHeight: 1.4 },
    locked: false,
    visible: true,
    provenance: 'human_created',
  };
}

describe('Phase 8 — Migration 0009 SQL, RLS & concurrency safety', () => {
  it('defines production_configs, immutable production_approvals, extended exports, and FOR UPDATE RPC', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/0009_phase8_pdf_production.sql'),
      'utf8',
    );
    const norm = sql.toLowerCase();

    assert.match(norm, /create table if not exists public\.production_configs/);
    assert.match(norm, /create table if not exists public\.production_approvals/);
    assert.match(norm, /alter table public\.production_configs enable row level security/);
    assert.match(norm, /alter table public\.production_approvals enable row level security/);

    // Composite owner-scoped FKs
    assert.match(norm, /foreign key \(book_id, user_id\)\s+references public\.books \(id, user_id\)/);

    // Immutable production_approvals: SELECT + INSERT only, NO UPDATE/DELETE policies
    const approvalPolicyMatches = norm.match(/on public\.production_approvals\s+for\s+(select|insert|update|delete)/g) ?? [];
    assert.ok(approvalPolicyMatches.some((m) => m.includes('select')));
    assert.ok(approvalPolicyMatches.some((m) => m.includes('insert')));
    assert.ok(!approvalPolicyMatches.some((m) => m.includes('update')));
    assert.ok(!approvalPolicyMatches.some((m) => m.includes('delete')));

    // Extended exports columns
    assert.match(norm, /add column if not exists production_config jsonb/);
    assert.match(norm, /add column if not exists source_fingerprint text/);
    assert.match(norm, /add column if not exists preflight_report jsonb/);
    assert.match(norm, /add column if not exists is_final boolean/);
    assert.match(norm, /add column if not exists failed_stage text/);

    // Serialized export version allocation RPC
    assert.match(norm, /create or replace function public\.start_production_export/);
    assert.match(norm, /security invoker/);
    assert.match(norm, /set search_path = ''/);
    assert.match(norm, /for update/);

    // Zero forbidden backend / service-role references
    const bannedPattern = new RegExp(['fire' + 'base', 'fire' + 'store', 'service_role'].join('|'), 'i');
    assert.ok(!bannedPattern.test(sql));
  });
});

describe('Phase 8 — Determinism, RTL mirrored gutters & real PDF boxes', () => {
  it('produces byte-identical PDFs and identical SHA-256 across repeated interior & cover exports', async () => {
    const fixedDate = deriveDeterministicPdfDate(['2026-12-20T10:00:00.000Z']);
    const book = makeBook();
    const pages = [
      { id: 'p1', page_number: 1, title: 'Page 1', background_spec: { backgroundColor: '#FFFFFF' } },
      { id: 'p2', page_number: 2, title: 'Page 2', background_spec: { backgroundColor: '#FAF8F4' } },
    ];
    const els = {
      p1: [makeTextEl('el-1', 'Hello World — Deterministic Export Check')],
      p2: [makeTextEl('el-2', 'مرحبا بالعالم — نص عربي تجريبي')],
    };

    const run1 = await generateInteriorPdf({ book, pages, elementsByPage: els, creationDate: fixedDate });
    const run2 = await generateInteriorPdf({ book, pages, elementsByPage: els, creationDate: fixedDate });
    assert.equal(run1.sha256, run2.sha256);
    assert.deepEqual(Buffer.from(run1.pdfBytes), Buffer.from(run2.pdfBytes));
    assert.equal(run1.hasRtlText, true);

    const geom = computeCoverWrapGeometry(book, 80);
    const covEls = createDefaultCoverElements(book, geom);
    const bg = { front: '#FAF7F1', spine: '#1F1D1A', back: '#FAF7F1' };
    const c1 = await generateCoverPdf({
      book,
      backgroundSpec: bg,
      elements: covEls,
      includeBarcodeZone: true,
      creationDate: fixedDate,
    });
    const c2 = await generateCoverPdf({
      book,
      backgroundSpec: bg,
      elements: covEls,
      includeBarcodeZone: true,
      creationDate: fixedDate,
    });
    assert.equal(c1.sha256, c2.sha256);
    assert.deepEqual(Buffer.from(c1.pdfBytes), Buffer.from(c2.pdfBytes));
  });

  it('mirrors inside/outside gutter margins properly for RTL books', () => {
    const spec = productionConfigToKdpSpec(
      { ...buildDefaultProductionConfigFromBook(makeBook({ target_page_count: 200 })), reading_direction: 'rtl' },
      200,
    );
    const ltrOdd = getMirroredPageGeometryPt(spec, 1, null, 'ltr');
    const rtlOdd = getMirroredPageGeometryPt(spec, 1, null, 'rtl');
    const rtlEven = getMirroredPageGeometryPt(spec, 2, null, 'rtl');

    assert.equal(ltrOdd.gutterSide, 'left');
    assert.ok(ltrOdd.leftMarginPt > ltrOdd.rightMarginPt);

    assert.equal(rtlOdd.gutterSide, 'right');
    assert.ok(rtlOdd.rightMarginPt > rtlOdd.leftMarginPt);
    assert.equal(rtlOdd.rightMarginPt, ltrOdd.leftMarginPt);

    assert.equal(rtlEven.gutterSide, 'left');
    assert.ok(rtlEven.leftMarginPt > rtlEven.rightMarginPt);
  });

  it('generates exact MediaBox, TrimBox, and BleedBox for bleed and hardcover estimate covers', async () => {
    const bleedBook = makeBook({ bleed_config: 'bleed', trim_size: '8.5x11' });
    const interior = await generateInteriorPdf({
      book: bleedBook,
      pages: [{ id: 'p1', page_number: 1, title: 'Bleed Page', bleed_enabled: true }],
      elementsByPage: { p1: [makeTextEl('el-1', 'Full bleed test page')] },
      readingDirection: 'rtl',
    });
    const parsed = await PDFDocument.load(interior.pdfBytes);
    assert.equal(parsed.getPageCount(), 1);
    const p0 = parsed.getPage(0);
    // 8.5 + 0.25 = 8.75" (630pt), 11 + 0.25 = 11.25" (810pt)
    assert.ok(Math.abs(p0.getMediaBox().width - 630) < 1);
    assert.ok(Math.abs(p0.getMediaBox().height - 810) < 1);
    assert.ok(Math.abs(p0.getTrimBox().width - 612) < 1);
    assert.ok(Math.abs(p0.getTrimBox().height - 792) < 1);

    // Hardcover estimate cover
    const hcBook = makeBook({
      book_format: 'hardcover',
      trim_size: '6x9',
      target_page_count: 120,
      interior_type: 'premium_color',
      ink_type: 'color',
    });
    const geom = computeCoverWrapGeometry(hcBook, 120);
    assert.equal(geom.isHardcoverEstimate, true);
    const coverRes = await generateCoverPdf({
      book: hcBook,
      backgroundSpec: { front: '#FAF7F1', spine: '#1F1D1A', back: '#FAF7F1' },
      elements: createDefaultCoverElements(hcBook, geom),
      includeBarcodeZone: true,
    });
    const parsedCover = await PDFDocument.load(coverRes.pdfBytes);
    assert.equal(parsedCover.getPageCount(), 1);
    assert.ok(Math.abs(parsedCover.getPage(0).getMediaBox().width - geom.fullWidthPt) < 1.5);
  });

  it('blocks unsupported Unicode glyphs explicitly instead of stripping text', async () => {
    await assert.rejects(
      () =>
        generateInteriorPdf({
          book: makeBook(),
          pages: [{ id: 'p1', page_number: 1, title: 'Emoji Page' }],
          elementsByPage: { p1: [makeTextEl('el-1', 'Hello 🌍 Rocket 🚀')] },
        }),
      PdfUnsupportedTextError,
    );
  });
});

describe('Phase 8 — Binary PDF Preflight Validator', () => {
  it('passes valid PDF, blocks corrupt/mismatched PDFs and proof guides in final export, warns blank pages', async () => {
    const book = makeBook();
    const cfg: ProductionConfig = buildDefaultProductionConfigFromBook(book);
    const res = await generateInteriorPdf({
      book,
      pages: [
        { id: 'p1', page_number: 1, title: 'Content' },
        { id: 'p2', page_number: 2, title: 'Intentional Blank' },
      ],
      elementsByPage: { p1: [makeTextEl('el-1', 'Hello print world')], p2: [] },
    });

    // Clean check with blank page warning
    const report = await preflightGeneratedPdf({
      pdfBytes: res.pdfBytes,
      exportType: 'interior_pdf',
      config: cfg,
      expectedPageCount: 2,
      expectedWidthPt: res.expectedWidthPt!,
      expectedHeightPt: res.expectedHeightPt!,
      expectedBleedPt: res.expectedBleedPt,
      embeddedFonts: res.embeddedFonts,
      skippedImageCount: 0,
      generationWarnings: res.warnings,
      blankPageNumbers: res.blankPageNumbers,
      hasRtlText: false,
      includeProofGuides: false,
      isFinalExport: true,
    });
    assert.equal(report.pdfOpensCleanly, true);
    assert.equal(report.pageCount, 2);
    assert.equal(report.hasEmbeddedFonts, true);
    assert.equal(report.status, 'passed_with_warnings');
    assert.ok(report.warnings.some((w) => w.code === 'blank_interior_pages'));
    assert.ok(report.humanReview.some((h) => h.code === 'kdp_previewer_required'));

    // Proof guides left on during final export must block
    const proofInFinal = await preflightGeneratedPdf({
      pdfBytes: res.pdfBytes,
      exportType: 'interior_pdf',
      config: cfg,
      expectedPageCount: 2,
      expectedWidthPt: res.expectedWidthPt!,
      expectedHeightPt: res.expectedHeightPt!,
      embeddedFonts: res.embeddedFonts,
      skippedImageCount: 0,
      generationWarnings: [],
      includeProofGuides: true,
      isFinalExport: true,
    });
    assert.equal(proofInFinal.status, 'blocked');
    assert.ok(proofInFinal.errors.some((e) => e.code === 'proof_guides_in_final'));

    // Dimension mismatch must block
    const dimMismatch = await preflightGeneratedPdf({
      pdfBytes: res.pdfBytes,
      exportType: 'interior_pdf',
      config: cfg,
      expectedPageCount: 2,
      expectedWidthPt: 900,
      expectedHeightPt: 900,
      embeddedFonts: res.embeddedFonts,
      skippedImageCount: 0,
      generationWarnings: [],
      isFinalExport: true,
    });
    assert.equal(dimMismatch.status, 'blocked');
    assert.ok(dimMismatch.errors.some((e) => e.code === 'media_box_mismatch'));

    // Skipped image blocks final export
    const skippedImgFinal = await preflightGeneratedPdf({
      pdfBytes: res.pdfBytes,
      exportType: 'interior_pdf',
      config: cfg,
      expectedPageCount: 2,
      expectedWidthPt: res.expectedWidthPt!,
      expectedHeightPt: res.expectedHeightPt!,
      embeddedFonts: res.embeddedFonts,
      skippedImageCount: 1,
      generationWarnings: [],
      isFinalExport: true,
    });
    assert.equal(skippedImgFinal.status, 'blocked');
    assert.ok(skippedImgFinal.errors.some((e) => e.code === 'skipped_images'));

    // Corrupt PDF bytes must block
    const corrupt = await preflightGeneratedPdf({
      pdfBytes: new TextEncoder().encode('%PDF-1.7 broken corrupt bytes'),
      exportType: 'interior_pdf',
      config: cfg,
      expectedPageCount: 1,
      expectedWidthPt: 612,
      expectedHeightPt: 792,
      embeddedFonts: [],
      skippedImageCount: 0,
      generationWarnings: [],
      isFinalExport: true,
    });
    assert.equal(corrupt.pdfOpensCleanly, false);
    assert.equal(corrupt.status, 'blocked');
  });
});

describe('Phase 8 — Approval gate unit logic', () => {
  it('enforces KDP validity, fresh QC, zero blocking errors, and matching fingerprint/QC ID', () => {
    const cfg = buildDefaultProductionConfigFromBook(makeBook());
    const baseQc = {
      id: '11111111-1111-4111-8111-111111111111',
      run_number: 2,
      readiness_status: 'ready',
      error_count: 0,
      warning_count: 0,
      created_at: '2026-12-28T12:00:00.000Z',
    };

    // Missing QC
    const g1 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'abc12345',
      latestSourceChangeAt: '2026-12-28T11:00:00.000Z',
      latestQcReport: null,
      latestApproval: null,
    });
    assert.equal(g1.state, 'qc_missing');
    assert.equal(g1.canApprove, false);
    assert.equal(g1.canExportFinal, false);

    // Blocking QC errors
    const g2 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'abc12345',
      latestSourceChangeAt: '2026-12-28T11:00:00.000Z',
      latestQcReport: { ...baseQc, error_count: 1, readiness_status: 'blocked' },
      latestApproval: null,
    });
    assert.equal(g2.state, 'qc_blocked');
    assert.equal(g2.canApprove, false);

    // Stale QC
    const g3 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'abc12345',
      latestSourceChangeAt: '2026-12-28T13:00:00.000Z',
      latestQcReport: baseQc,
      latestApproval: null,
    });
    assert.equal(g3.state, 'qc_stale');
    assert.equal(g3.canApprove, false);

    // Fresh clean QC -> awaiting approval
    const g4 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'abc12345',
      latestSourceChangeAt: '2026-12-28T11:00:00.000Z',
      latestQcReport: baseQc,
      latestApproval: null,
    });
    assert.equal(g4.state, 'awaiting_approval');
    assert.equal(g4.canApprove, true);
    assert.equal(g4.canExportFinal, false);

    // Matching approval -> ready!
    const g5 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'abc12345',
      latestSourceChangeAt: '2026-12-28T11:00:00.000Z',
      latestQcReport: baseQc,
      latestApproval: {
        id: '22222222-2222-4222-8222-222222222222',
        qc_report_id: baseQc.id,
        source_fingerprint: 'abc12345',
        created_at: '2026-12-28T12:05:00.000Z',
      },
    });
    assert.equal(g5.state, 'ready_for_final_export');
    assert.equal(g5.canExportFinal, true);

    // Changed fingerprint -> approval stale!
    const g6 = evaluateProductionApprovalGate({
      config: cfg,
      targetPageCount: 80,
      sourceFingerprint: 'changed9999',
      latestSourceChangeAt: '2026-12-28T11:00:00.000Z',
      latestQcReport: baseQc,
      latestApproval: {
        id: '22222222-2222-4222-8222-222222222222',
        qc_report_id: baseQc.id,
        source_fingerprint: 'abc12345',
        created_at: '2026-12-28T12:05:00.000Z',
      },
    });
    assert.equal(g6.state, 'approval_stale');
    assert.equal(g6.isApprovalStale, true);
    assert.equal(g6.canExportFinal, false);
  });
});

// =============================================================================
// HTTP API Integration Tests (approval gate, history, failure recovery, isolation)
// =============================================================================

function createMockSupabase(options?: {
  failStorageUpload?: boolean;
  rpcBehavior?: 'ok' | 'error' | 'missing' | 'null';
}) {
  const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const bookA = '10000000-0000-4000-8000-000000000001';
  const page1 = '20000000-0000-4000-8000-000000000001';
  let uploadCount = 0;

  const state = {
    books: [
      {
        id: bookA,
        user_id: userA,
        title: 'Cloud Production Book',
        subtitle: 'Phase 8 Test',
        author_name: 'Author A',
        publisher_name: 'MyBoo',
        description: 'Desc',
        keywords: [],
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'white',
        ink_type: 'black',
        trim_size: '8.5x11',
        target_page_count: 80,
        bleed_config: 'no_bleed',
        language: 'en',
        updated_at: '2026-12-28T10:00:00.000Z',
      },
    ] as Array<Record<string, unknown>>,
    production_configs: [] as Array<Record<string, unknown>>,
    production_approvals: [] as Array<Record<string, unknown>>,
    validation_reports: [] as Array<Record<string, unknown>>,
    book_pages: [
      {
        id: page1,
        book_id: bookA,
        user_id: userA,
        page_number: 1,
        title: 'Page 1',
        revision_number: 1,
        background_spec: { backgroundColor: '#ffffff' },
        updated_at: '2026-12-28T10:00:00.000Z',
      },
    ] as Array<Record<string, unknown>>,
    page_elements: [
      {
        id: '30000000-0000-4000-8000-000000000001',
        page_id: page1,
        book_id: bookA,
        user_id: userA,
        element_type: 'text',
        z_index: 1,
        x: 60,
        y: 80,
        width: 400,
        height: 80,
        rotation: 0,
        visible: true,
        content: { text: 'Hello server-gated PDF export!' },
        style: { fontSize: 14, color: '#1F1D1A' },
        updated_at: '2026-12-28T10:00:00.000Z',
      },
    ] as Array<Record<string, unknown>>,
    book_covers: [] as Array<Record<string, unknown>>,
    illustrations: [] as Array<Record<string, unknown>>,
    exports: [] as Array<Record<string, unknown>>,
    project_activities: [] as Array<Record<string, unknown>>,
  };

  let idSeq = 1;
  const nextUuid = () => `90000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;

  function buildClient(userId: string) {
    const getRows = (table: string) =>
      ((state as Record<string, Array<Record<string, unknown>>>)[table] ?? []);

    function query(table: string) {
      let filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitNum: number | null = null;
      let pendingOp: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
      let pendingPayload: Record<string, unknown> | null = null;

      const execute = () => {
        const list = getRows(table);
        if (pendingOp === 'insert' && pendingPayload) {
          const row = {
            id: pendingPayload.id ?? nextUuid(),
            created_at: pendingPayload.created_at ?? new Date().toISOString(),
            ...pendingPayload,
          };
          list.push(row);
          return { data: [row], error: null };
        }
        if (pendingOp === 'upsert' && pendingPayload) {
          const idx = list.findIndex(
            (r) => r.book_id === pendingPayload!.book_id && r.user_id === userId,
          );
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...pendingPayload, updated_at: new Date().toISOString() };
            return { data: [list[idx]], error: null };
          }
          const row = {
            id: nextUuid(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...pendingPayload,
          };
          list.push(row);
          return { data: [row], error: null };
        }
        let matched = list.filter((r) => filters.every((f) => f(r)));
        if (pendingOp === 'update' && pendingPayload) {
          matched.forEach((r) => Object.assign(r, pendingPayload));
          return { data: matched, error: null };
        }
        if (pendingOp === 'delete') {
          const keep = list.filter((r) => !filters.every((f) => f(r)));
          (state as Record<string, Array<Record<string, unknown>>>)[table] = keep;
          return { data: matched, error: null };
        }
        if (orderCol) {
          matched = [...matched].sort((a, b) => {
            const av = a[orderCol!];
            const bv = b[orderCol!];
            const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitNum !== null) matched = matched.slice(0, limitNum);
        return { data: matched, error: null };
      };

      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in: (col: string, vals: unknown[]) => {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        order: (col: string, opts?: { ascending?: boolean }) => {
          orderCol = col;
          orderAsc = opts?.ascending !== false;
          return builder;
        },
        limit: (n: number) => {
          limitNum = n;
          return builder;
        },
        insert: (payload: Record<string, unknown>) => {
          pendingOp = 'insert';
          pendingPayload = payload;
          return builder;
        },
        upsert: (payload: Record<string, unknown>) => {
          pendingOp = 'upsert';
          pendingPayload = payload;
          return builder;
        },
        update: (payload: Record<string, unknown>) => {
          pendingOp = 'update';
          pendingPayload = payload;
          return builder;
        },
        delete: () => {
          pendingOp = 'delete';
          return builder;
        },
        maybeSingle: async () => {
          const res = execute();
          return { data: res.data[0] ?? null, error: null };
        },
        single: async () => {
          const res = execute();
          return { data: res.data[0] ?? null, error: res.data[0] ? null : { message: 'Not found' } };
        },
        then: (resolve: (v: unknown) => void) => resolve(execute()),
      };
      return builder;
    }

    return {
      from: (table: string) => query(table),
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'start_production_export') {
          if (options?.rpcBehavior === 'missing') {
            return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.start_production_export' } };
          }
          if (options?.rpcBehavior === 'error') {
            return { data: null, error: { code: '53300', message: 'Simulated RPC outage' } };
          }
          if (options?.rpcBehavior === 'null') {
            return { data: null, error: null };
          }
          const book = state.books.find((b) => b.id === args.p_book_id && b.user_id === userId);
          if (!book) return { data: null, error: { code: 'P0002', message: 'Book not found' } };
          const prev = state.exports.filter(
            (e) =>
              e.book_id === args.p_book_id &&
              e.user_id === userId &&
              e.export_type === args.p_export_type,
          );
          const nextVer = prev.reduce((m, e) => Math.max(m, Number(e.version_number ?? 0)), 0) + 1;
          const row = {
            id: nextUuid(),
            book_id: args.p_book_id,
            user_id: userId,
            export_type: args.p_export_type,
            version_number: nextVer,
            file_name: '',
            storage_path: `${userId}/${args.p_book_id}/exports/${args.p_export_type}-v${nextVer}.pdf`,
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
          state.exports.push(row);
          return { data: row, error: null };
        }
        return { data: null, error: { message: 'Unknown RPC' } };
      },
      storage: {
        from: () => ({
          upload: async (objectPath: string) => {
            uploadCount += 1;
            if (options?.failStorageUpload) {
              return { data: null, error: { message: 'Simulated storage outage' } };
            }
            return { data: { path: objectPath }, error: null };
          },
          createSignedUrl: async (objectPath: string) => ({
            data: { signedUrl: `https://signed.example.test/${objectPath}?token=ok` },
            error: null,
          }),
          download: async () => ({ data: null, error: { message: 'not found' } }),
          remove: async () => ({ data: null, error: null }),
        }),
      },
    };
  }

  return { state, userA, userB, bookA, buildClient, getUploadCount: () => uploadCount };
}

async function withServer(
  mock: ReturnType<typeof createMockSupabase>,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApiApp({
    supabaseConfigured: true,
    authMiddleware: (req, res, next) => {
      const authHeader = req.headers.authorization;
      if (authHeader === 'Bearer token-a') {
        (req as AuthenticatedRequest).user = {
          id: mock.userA,
          email: 'owner@myboo.test',
          app_metadata: {},
          user_metadata: {},
          aud: 'authenticated',
          created_at: '2026-12-28T00:00:00.000Z',
        };
        (req as AuthenticatedRequest).accessToken = 'token-a';
        next();
        return;
      }
      if (authHeader === 'Bearer token-b') {
        (req as AuthenticatedRequest).user = {
          id: mock.userB,
          email: 'other@myboo.test',
          app_metadata: {},
          user_metadata: {},
          aud: 'authenticated',
          created_at: '2026-12-28T00:00:00.000Z',
        };
        (req as AuthenticatedRequest).accessToken = 'token-b';
        next();
        return;
      }
      res.status(401).json({ error: 'unauthorized', message: 'Authentication required.' });
    },
    createClient: (token: string) => {
      if (token === 'token-a') return mock.buildClient(mock.userA) as never;
      if (token === 'token-b') return mock.buildClient(mock.userB) as never;
      return null;
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 8 — Express API Approval Gate, Exports, Isolation & Recovery', () => {
  it('enforces auth, cross-user isolation, KDP rejection, approval gate, versioning, staleness & authorized downloads', async () => {
    const mock = createMockSupabase();
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };
      const authB = { Authorization: 'Bearer token-b', 'Content-Type': 'application/json' };

      // Unauthenticated blocked
      const unauth = await fetch(`${base}/api/books/${mock.bookA}/production/overview`);
      assert.equal(unauth.status, 401);

      // Local unauthenticated PDF export disabled when Supabase is configured
      const localDisabled = await fetch(`${base}/api/exports/local-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ export_type: 'interior_pdf', book: makeBook() }),
      });
      assert.equal(localDisabled.status, 403);

      // Cross-user isolation
      const crossUser = await fetch(`${base}/api/books/${mock.bookA}/production/overview`, {
        headers: authB,
      });
      assert.equal(crossUser.status, 404);

      // Reject invalid KDP config (hardcover + standard_color) — never silently substitute
      const badCfg = await fetch(`${base}/api/books/${mock.bookA}/production/config`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({
          ...buildDefaultProductionConfigFromBook(makeBook()),
          book_format: 'hardcover',
          interior_type: 'standard_color',
          ink_type: 'color',
        }),
      });
      assert.equal(badCfg.status, 422);

      // Final export blocked when no QC report exists
      const finalNoQc = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'final' }),
      });
      assert.equal(finalNoQc.status, 409);
      const finalNoQcBody = (await finalNoQc.json()) as { error: string };
      assert.equal(finalNoQcBody.error, 'qc_report_required');

      // Proof export allowed even before approval
      const proof1 = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'proof', include_proof_guides: true }),
      });
      assert.equal(proof1.status, 201);
      const proof1Body = (await proof1.json()) as {
        exportRecord: { id: string; version_number: number; is_final: boolean; checksum_sha256: string };
        preflight: { status: string; pdfOpensCleanly: boolean };
      };
      assert.equal(proof1Body.exportRecord.version_number, 1);
      assert.equal(proof1Body.exportRecord.is_final, false);
      assert.equal(proof1Body.preflight.pdfOpensCleanly, true);

      // Seed fresh clean QC report
      mock.state.validation_reports.push({
        id: '44444444-4444-4444-8444-444444444444',
        book_id: mock.bookA,
        user_id: mock.userA,
        run_number: 1,
        readiness_status: 'ready',
        error_count: 0,
        warning_count: 0,
        blocking_reasons: [],
        created_at: '2026-12-28T12:00:00.000Z',
      });

      // Reject approval without explicit acknowledgments
      const badApprove = await fetch(`${base}/api/books/${mock.bookA}/production/approve`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ acknowledged_human_review: false, acknowledged_kdp_previewer: true }),
      });
      assert.equal(badApprove.status, 400);

      // Record valid human approval
      const approveOk = await fetch(`${base}/api/books/${mock.bookA}/production/approve`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          acknowledged_human_review: true,
          acknowledged_kdp_previewer: true,
          approval_note: 'Reviewed all pages and KDP specs.',
        }),
      });
      assert.equal(approveOk.status, 201);

      // Final export now succeeds with proof guides OFF (creates v2, preserves v1)
      const finalOk = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'final', include_proof_guides: false }),
      });
      assert.equal(finalOk.status, 201);
      const finalBody = (await finalOk.json()) as {
        exportRecord: { id: string; version_number: number; is_final: boolean; checksum_sha256: string };
        preflight: { status: string };
      };
      assert.equal(finalBody.exportRecord.version_number, 2);
      assert.equal(finalBody.exportRecord.is_final, true);
      // 1-page mock interior produces an honest odd_page_count warning while passing binary preflight
      assert.equal(finalBody.preflight.status, 'passed_with_warnings');

      // Authorized download works for owner, blocked for other user
      const dlOk = await fetch(
        `${base}/api/books/${mock.bookA}/exports/${finalBody.exportRecord.id}/download`,
        { headers: authA },
      );
      assert.equal(dlOk.status, 200);
      const dlBody = (await dlOk.json()) as { signedUrl: string };
      assert.match(dlBody.signedUrl, /^https:\/\/signed\.example\.test\//);

      const dlOther = await fetch(
        `${base}/api/books/${mock.bookA}/exports/${finalBody.exportRecord.id}/download`,
        { headers: authB },
      );
      assert.equal(dlOther.status, 404);

      // Modify book content -> prior approval & exports become stale/outdated!
      mock.state.page_elements[0].content = { text: 'Updated text after approval!' };
      mock.state.page_elements[0].updated_at = '2026-12-28T11:30:00.000Z';

      const finalStale = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'final' }),
      });
      assert.equal(finalStale.status, 409);
      const finalStaleBody = (await finalStale.json()) as { error: string };
      assert.equal(finalStaleBody.error, 'approval_stale');

      const overviewAfter = (await (
        await fetch(`${base}/api/books/${mock.bookA}/production/overview`, { headers: authA })
      ).json()) as { exports: Array<{ version_number: number; is_outdated: boolean }> };
      assert.equal(overviewAfter.exports.length, 2);
      assert.ok(overviewAfter.exports.every((e) => e.is_outdated === true));
    });
  });

  it('records inspectable failed export rows on storage outage without losing history', async () => {
    const mock = createMockSupabase({ failStorageUpload: true });
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };
      const failedRes = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'proof' }),
      });
      assert.equal(failedRes.status, 502);

      const listRes = (await (
        await fetch(`${base}/api/books/${mock.bookA}/exports`, { headers: authA })
      ).json()) as { exports: Array<{ id: string; status: string; failed_stage: string }> };
      assert.equal(listRes.exports.length, 1);
      assert.equal(listRes.exports[0].status, 'failed');
      assert.equal(listRes.exports[0].failed_stage, 'storage_upload');

      // Downloading a failed export is explicitly rejected
      const dlFail = await fetch(
        `${base}/api/books/${mock.bookA}/exports/${listRes.exports[0].id}/download`,
        { headers: authA },
      );
      assert.equal(dlFail.status, 409);
    });
  });

  it('rejects unapproved per-export overrides on final exports and recomputes fingerprint for proof overrides', async () => {
    const mock = createMockSupabase();
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };

      // Capture baseline saved config & fingerprint
      const ov1 = (await (
        await fetch(`${base}/api/books/${mock.bookA}/production/overview`, { headers: authA })
      ).json()) as {
        config: { reading_direction: string; page_count_override: number | null };
        sourceFingerprint: string;
      };
      assert.equal(ov1.config.reading_direction, 'ltr');

      // Seed fresh clean QC + approve baseline
      mock.state.validation_reports.push({
        id: '44444444-4444-4444-8444-444444444444',
        book_id: mock.bookA,
        user_id: mock.userA,
        run_number: 1,
        readiness_status: 'ready',
        error_count: 0,
        warning_count: 0,
        blocking_reasons: [],
        created_at: '2026-12-28T12:00:00.000Z',
      });
      const appRes = await fetch(`${base}/api/books/${mock.bookA}/production/approve`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          acknowledged_human_review: true,
          acknowledged_kdp_previewer: true,
        }),
      });
      assert.equal(appRes.status, 201);

      const uploadsBefore = mock.getUploadCount();

      // Final export with differing reading_direction MUST be rejected without upload
      const badFinalDir = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          export_type: 'interior_pdf',
          mode: 'final',
          reading_direction: 'rtl',
        }),
      });
      assert.equal(badFinalDir.status, 422);
      const badFinalDirBody = (await badFinalDir.json()) as { error: string };
      assert.equal(badFinalDirBody.error, 'unapproved_export_override');
      assert.equal(mock.getUploadCount(), uploadsBefore);

      // Final export with differing page_count_override MUST be rejected without upload
      const badFinalPages = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          export_type: 'interior_pdf',
          mode: 'final',
          page_count_override: 120,
        }),
      });
      assert.equal(badFinalPages.status, 422);
      const badFinalPagesBody = (await badFinalPages.json()) as { error: string };
      assert.equal(badFinalPagesBody.error, 'unapproved_export_override');
      assert.equal(mock.getUploadCount(), uploadsBefore);

      // Proof export with temporary override MUST record the overridden config and recomputed fingerprint
      const proofOverride = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          export_type: 'interior_pdf',
          mode: 'proof',
          reading_direction: 'rtl',
          page_count_override: 100,
        }),
      });
      assert.equal(proofOverride.status, 201);
      const proofBody = (await proofOverride.json()) as {
        exportRecord: {
          production_config: { reading_direction: string; page_count_override: number | null };
          source_fingerprint: string;
          is_final: boolean;
        };
      };
      assert.equal(proofBody.exportRecord.is_final, false);
      assert.equal(proofBody.exportRecord.production_config.reading_direction, 'rtl');
      assert.equal(proofBody.exportRecord.production_config.page_count_override, 100);
      assert.notEqual(proofBody.exportRecord.source_fingerprint, ov1.sourceFingerprint);

      // Final export with matching saved config (no overrides) still succeeds cleanly
      const finalOk = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ export_type: 'interior_pdf', mode: 'final' }),
      });
      assert.equal(finalOk.status, 201);
      const finalBody = (await finalOk.json()) as {
        exportRecord: {
          production_config: { reading_direction: string; page_count_override: number | null };
          source_fingerprint: string;
          is_final: boolean;
        };
      };
      assert.equal(finalBody.exportRecord.is_final, true);
      assert.equal(finalBody.exportRecord.production_config.reading_direction, 'ltr');
      assert.equal(finalBody.exportRecord.source_fingerprint, ov1.sourceFingerprint);
    });
  });

  it('fails closed without generating or uploading PDFs when start_production_export RPC errors, is missing, or returns null', async () => {
    for (const behavior of ['error', 'missing', 'null'] as const) {
      const mock = createMockSupabase({ rpcBehavior: behavior });
      await withServer(mock, async (base) => {
        const authA = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };
        const res = await fetch(`${base}/api/books/${mock.bookA}/exports`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({ export_type: 'interior_pdf', mode: 'proof' }),
        });
        assert.equal(res.status, 503, `Expected 503 for rpcBehavior=${behavior}`);
        const body = (await res.json()) as { error: string };
        assert.equal(body.error, 'export_reservation_failed');
        assert.equal(mock.getUploadCount(), 0, `Expected zero uploads for rpcBehavior=${behavior}`);
        assert.equal(mock.state.exports.length, 0, `Expected zero export rows for rpcBehavior=${behavior}`);
      });
    }
  });

  it('assigns unique sequential version numbers across concurrent export reservations', async () => {
    const mock = createMockSupabase();
    await withServer(mock, async (base) => {
      const authA = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };
      const results = await Promise.all(
        [1, 2, 3, 4].map(() =>
          fetch(`${base}/api/books/${mock.bookA}/exports`, {
            method: 'POST',
            headers: authA,
            body: JSON.stringify({ export_type: 'interior_pdf', mode: 'proof' }),
          }).then(async (r) => ({ status: r.status, body: (await r.json()) as { exportRecord?: { version_number: number } } })),
        ),
      );
      assert.ok(results.every((r) => r.status === 201));
      const versions = results
        .map((r) => r.body.exportRecord?.version_number ?? -1)
        .sort((a, b) => a - b);
      assert.deepEqual(versions, [1, 2, 3, 4]);
    });
  });
});
