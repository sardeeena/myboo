import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { KDP_RULESET_METADATA, type KdpSpecInput } from '../shared/kdpSpecs.ts';
import {
  PT_PER_INCH,
  alignElements,
  computeFitZoom,
  detectTextOverflow,
  diffPageSnapshots,
  distributeElements,
  getPageGeometryPt,
  inToPt,
  ptToIn,
  ptToScreenPx,
  reorderElementLayers,
  screenPxToPt,
  snapPositionToGuides,
  validatePageLayout,
  type DesignerElement,
} from '../shared/pageDesignerSchemas.ts';
import { BUILTIN_PAGE_TEMPLATES } from '../shared/pageTemplates.ts';
import {
  createHistoryStack,
  pushHistory,
  redoHistory,
  resetHistory,
  undoHistory,
} from '../src/lib/historyStack.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const BOOK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOOK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ILL_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ILL_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const SAMPLE_SPEC: KdpSpecInput = {
  book_format: 'paperback',
  interior_type: 'black_and_white',
  paper_type: 'white',
  ink_type: 'black',
  trim_size: '8.5x11',
  target_page_count: 80,
  bleed_config: 'bleed',
};

function makeEl(overrides: Partial<DesignerElement> & Pick<DesignerElement, 'id'>): DesignerElement {
  return {
    element_type: 'text',
    name: 'Element',
    z_index: 0,
    x: 72,
    y: 72,
    width: 144,
    height: 72,
    rotation: 0,
    content: { text: 'Hello young reader!' },
    style: { fontSize: 12, lineHeight: 1.35, padding: 4 },
    locked: false,
    visible: true,
    group_id: null,
    illustration_id: null,
    provenance: 'human_created',
    ...overrides,
  };
}

// =============================================================================
// 1. UNIT TESTS — Coordinate Math, Snapping, Alignment, Layers, Overflow, KDP
// =============================================================================

describe('Phase 6 — Coordinate System & Geometry', () => {
  it('converts inches, PDF points, and screen pixels deterministically', () => {
    assert.equal(PT_PER_INCH, 72);
    assert.equal(inToPt(8.5), 612);
    assert.equal(inToPt(11), 792);
    assert.equal(ptToIn(612), 8.5);
    assert.equal(ptToScreenPx(72, 1), 96);
    assert.equal(ptToScreenPx(72, 0.5), 48);
    assert.equal(screenPxToPt(96, 1), 72);
    assert.equal(screenPxToPt(48, 0.5), 72);
  });

  it('computes odd (recto) vs even (verso) gutter margins and bleed bounds', () => {
    const thickSpec: KdpSpecInput = { ...SAMPLE_SPEC, target_page_count: 200 };
    const odd = getPageGeometryPt(thickSpec, 1);
    const even = getPageGeometryPt(thickSpec, 2);

    assert.equal(odd.isOddPage, true);
    assert.equal(even.isOddPage, false);
    assert.equal(odd.bleedIn, 0.125);
    assert.equal(odd.bleedPt, 9);
    assert.equal(odd.pdfWidthPt, 612 + 18);
    assert.equal(odd.pdfHeightPt, 792 + 18);
    assert.ok(odd.leftMarginPt > odd.rightMarginPt, 'Odd page gutter must be on left');
    assert.ok(even.rightMarginPt > even.leftMarginPt, 'Even page gutter must be on right');
  });

  it('clamps fit zoom sensibly for small and large viewports', () => {
    const geom = getPageGeometryPt(SAMPLE_SPEC, 1);
    const fitSmall = computeFitZoom(geom, 300, 300, 20);
    const fitLarge = computeFitZoom(geom, 3000, 3000, 20);
    assert.ok(fitSmall >= 0.25 && fitSmall <= 2.5);
    assert.ok(fitLarge >= 0.25 && fitLarge <= 2.5);
    assert.ok(fitLarge > fitSmall);
  });
});

describe('Phase 6 — Snapping, Alignment, Distribution & Layer Ordering', () => {
  const geom = getPageGeometryPt(SAMPLE_SPEC, 1);

  it('snaps element edges/centers to safe margins, page center, and sibling elements', () => {
    const snappedToSafe = snapPositionToGuides(
      geom.safeRectPt.x + 3,
      geom.safeRectPt.y - 2,
      120,
      60,
      geom,
      { thresholdPt: 6 },
    );
    assert.equal(snappedToSafe.x, geom.safeRectPt.x);
    assert.equal(snappedToSafe.y, geom.safeRectPt.y);
    assert.ok(snappedToSafe.guides.length === 2);

    const sibling = { x: 240, y: 200, width: 100, height: 80 };
    const snappedToSibling = snapPositionToGuides(244, 300, 100, 60, geom, {
      otherElements: [sibling],
      thresholdPt: 6,
    });
    assert.equal(snappedToSibling.x, 240);

    const gridSnap = snapPositionToGuides(101, 107, 80, 40, geom, {
      enableGuides: false,
      enableGrid: true,
      gridStepPt: 18,
    });
    assert.equal(gridSnap.x, 108);
    assert.equal(gridSnap.y, 108);
  });

  it('aligns single selection to safe rect and multi-selection to shared bounds while respecting locks', () => {
    const a = makeEl({ id: 'a', x: 100, y: 120, width: 80, height: 40 });
    const b = makeEl({ id: 'b', x: 250, y: 180, width: 100, height: 60 });
    const locked = makeEl({ id: 'l', x: 300, y: 200, width: 50, height: 50, locked: true });

    const single = alignElements([a], ['a'], 'left', geom);
    assert.equal(single[0].x, geom.safeRectPt.x);

    const multi = alignElements([a, b, locked], ['a', 'b', 'l'], 'left', geom);
    assert.equal(multi[0].x, 100);
    assert.equal(multi[1].x, 100);
    assert.equal(multi[2].x, 300, 'Locked element must not move');

    const centered = alignElements([a, b], ['a', 'b'], 'center_h', geom);
    const midA = centered[0].x + centered[0].width / 2;
    const midB = centered[1].x + centered[1].width / 2;
    assert.equal(midA, midB);
  });

  it('distributes three or more elements evenly along horizontal and vertical axes', () => {
    const els = [
      makeEl({ id: 'e1', x: 50, y: 50, width: 40, height: 20 }),
      makeEl({ id: 'e2', x: 100, y: 80, width: 40, height: 20 }),
      makeEl({ id: 'e3', x: 290, y: 210, width: 40, height: 20 }),
    ];
    const h = distributeElements(els, ['e1', 'e2', 'e3'], 'horizontal');
    assert.equal(h[0].x, 50);
    assert.equal(h[1].x, 170);
    assert.equal(h[2].x, 290);

    const v = distributeElements(els, ['e1', 'e2', 'e3'], 'vertical');
    assert.equal(v[0].y, 50);
    assert.equal(v[1].y, 130);
    assert.equal(v[2].y, 210);
  });

  it('reorders layer z-indices accurately', () => {
    const els = [
      makeEl({ id: 'a', z_index: 0 }),
      makeEl({ id: 'b', z_index: 1 }),
      makeEl({ id: 'c', z_index: 2 }),
    ];
    assert.deepEqual(
      reorderElementLayers(els, ['a'], 'bring_forward').map((e) => e.id),
      ['b', 'a', 'c'],
    );
    assert.deepEqual(
      reorderElementLayers(els, ['a'], 'bring_to_front').map((e) => e.id),
      ['b', 'c', 'a'],
    );
    assert.deepEqual(
      reorderElementLayers(els, ['c'], 'send_backward').map((e) => e.id),
      ['a', 'c', 'b'],
    );
    assert.deepEqual(
      reorderElementLayers(els, ['c'], 'send_to_back').map((e) => e.id),
      ['c', 'a', 'b'],
    );
  });
});

describe('Phase 6 — Text Overflow, KDP Validation, Templates & Diffs', () => {
  it('detects text overflow accurately for text blocks and ignores non-text layers', () => {
    const shortText = makeEl({
      id: 's1',
      width: 300,
      height: 100,
      content: { text: 'Short playful line.' },
      style: { fontSize: 12, lineHeight: 1.35 },
    });
    assert.equal(detectTextOverflow(shortText).overflows, false);

    const longText = makeEl({
      id: 's2',
      width: 120,
      height: 28,
      content: {
        text: 'This is a very long paragraph for young learners that definitely does not fit inside a tiny 28pt box.',
      },
      style: { fontSize: 14, lineHeight: 1.4 },
    });
    const ov = detectTextOverflow(longText);
    assert.equal(ov.overflows, true);
    assert.ok(ov.estimatedHeightPt > ov.availableHeightPt);

    const imageEl = makeEl({
      id: 'img',
      element_type: 'image',
      width: 40,
      height: 40,
      content: { text: 'ignored on image elements' },
    });
    assert.equal(detectTextOverflow(imageEl).overflows, false);
  });

  it('runs KDP-aware validation preserving ruleset metadata and official Previewer disclaimer', () => {
    const geom = getPageGeometryPt(SAMPLE_SPEC, 1);
    const badEls: DesignerElement[] = [
      makeEl({ id: 'out', x: 580, y: 40, width: 100, height: 50, name: 'Clipped Box' }),
      makeEl({ id: 'gut', x: 4, y: 120, width: 180, height: 40, name: 'Gutter Text' }),
      makeEl({
        id: 'ovf',
        x: geom.safeRectPt.x,
        y: 220,
        width: 100,
        height: 24,
        name: 'Tiny Text',
        content: { text: 'Way too much text to fit inside a single 24pt tall text box on this page.' },
        style: { fontSize: 13 },
      }),
      makeEl({
        id: 'lowdpi',
        element_type: 'image',
        name: 'Blurry Art',
        x: geom.safeRectPt.x,
        y: 300,
        width: 288, // 4 in
        height: 288, // 4 in
        content: { natural_width_px: 400, natural_height_px: 400 }, // 100 DPI
      }),
    ];

    const report = validatePageLayout({
      spec: SAMPLE_SPEC,
      pageNumber: 1,
      storedWidthPt: 500, // intentional mismatch vs 612
      storedHeightPt: 792,
      elements: badEls,
    });

    assert.equal(report.rulesetVersion, KDP_RULESET_METADATA.version);
    assert.match(report.disclaimer, /does NOT replace the official Amazon KDP Print Previewer/i);
    assert.equal(report.status, 'error');
    assert.ok(report.issues.some((i) => i.category === 'printable_area'));
    assert.ok(report.issues.some((i) => i.category === 'gutter'));
    assert.ok(report.issues.some((i) => i.category === 'text_overflow'));
    assert.ok(report.issues.some((i) => i.category === 'image_resolution'));
    assert.ok(report.issues.some((i) => i.category === 'page_dimensions'));
  });

  it('ships all 11 structured reusable page templates with valid element coordinates', () => {
    assert.equal(BUILTIN_PAGE_TEMPLATES.length, 11);
    const keys = new Set(BUILTIN_PAGE_TEMPLATES.map((t) => t.key));
    assert.equal(keys.size, 11);

    const geom = getPageGeometryPt(SAMPLE_SPEC, 1);
    for (const tpl of BUILTIN_PAGE_TEMPLATES) {
      const els = tpl.buildElements(geom, 1);
      assert.ok(els.length >= 1, `Template ${tpl.key} must include elements`);
      for (const el of els) {
        assert.ok(el.width >= 4 && el.height >= 4);
      }
    }
  });

  it('diffs page version snapshots cleanly', () => {
    const older = {
      page: { title: 'Old Title', approval_status: 'draft' },
      elements: [
        makeEl({ id: '1', x: 72, y: 72 }),
        makeEl({ id: '2', x: 72, y: 200 }),
      ],
    };
    const newer = {
      page: { title: 'New Title', approval_status: 'approved' },
      elements: [
        makeEl({ id: '1', x: 90, y: 72 }),
        makeEl({ id: '3', x: 72, y: 300 }),
      ],
    };
    const diff = diffPageSnapshots(older, newer);
    assert.equal(diff.addedCount, 1);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.modifiedCount, 1);
    assert.deepEqual(diff.pageFieldsChanged, ['title', 'approval_status']);
  });
});

describe('Phase 6 — Undo/Redo History Stack', () => {
  it('supports push, undo, redo, branch truncation, bounded history, and reset', () => {
    let stack = createHistoryStack<string[]>(['v0'], 5);
    stack = pushHistory(stack, ['v1']);
    stack = pushHistory(stack, ['v2']);
    assert.deepEqual(stack.present, ['v2']);

    stack = undoHistory(stack);
    assert.deepEqual(stack.present, ['v1']);
    stack = redoHistory(stack);
    assert.deepEqual(stack.present, ['v2']);

    // Branch truncation after undo
    stack = undoHistory(stack);
    stack = pushHistory(stack, ['v1b']);
    assert.equal(stack.future.length, 0);
    assert.deepEqual(stack.present, ['v1b']);

    // Bounded maxSize = 5
    for (let i = 0; i < 10; i += 1) {
      stack = pushHistory(stack, [`step-${i}`]);
    }
    assert.equal(stack.past.length, 5);

    stack = resetHistory(stack, ['fresh']);
    assert.equal(stack.past.length, 0);
    assert.equal(stack.future.length, 0);
    assert.deepEqual(stack.present, ['fresh']);
  });
});

// =============================================================================
// 2. MOCKED EXPRESS API INTEGRATION TESTS — Security, Concurrency & Versions
// =============================================================================

interface MockDbState {
  books: Record<string, any>[];
  bookPages: Record<string, any>[];
  pageElements: Record<string, any>[];
  pageVersions: Record<string, any>[];
  illustrations: Record<string, any>[];
  templates: Record<string, any>[];
}

function createMockSupabase(state: MockDbState) {
  function makeQuery(table: string) {
    const filters: Array<(row: Record<string, any>) => boolean> = [];
    let pendingInsert: Record<string, any> | null = null;
    let pendingUpdate: Record<string, any> | null = null;
    let isDelete = false;
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;

    const getTable = (): Record<string, any>[] => {
      if (table === 'books') return state.books;
      if (table === 'book_pages') return state.bookPages;
      if (table === 'page_elements') return state.pageElements;
      if (table === 'page_versions') return state.pageVersions;
      if (table === 'illustrations') return state.illustrations;
      if (table === 'templates') return state.templates;
      return [];
    };

    const run = () => {
      const rows = getTable();
      if (pendingInsert) {
        const cloned = structuredClone(pendingInsert);
        const rec = {
          id: cloned.id ?? globalThis.crypto.randomUUID(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...cloned,
        };
        rows.push(rec);
        return { data: [rec], error: null };
      }
      if (pendingUpdate) {
        const matched: Record<string, any>[] = [];
        for (const r of rows) {
          if (filters.every((fn) => fn(r))) {
            Object.assign(r, pendingUpdate, { updated_at: new Date().toISOString() });
            matched.push(r);
          }
        }
        return { data: matched, error: null };
      }
      if (isDelete) {
        const keep: Record<string, any>[] = [];
        const removed: Record<string, any>[] = [];
        for (const r of rows) {
          if (filters.every((fn) => fn(r))) removed.push(r);
          else keep.push(r);
        }
        rows.length = 0;
        rows.push(...keep);
        return { data: removed, error: null };
      }
      let out = rows.filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        out = [...out].sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === bv) return 0;
          return (av < bv ? -1 : 1) * (orderAsc ? 1 : -1);
        });
      }
      if (limitN !== null) out = out.slice(0, limitN);
      return { data: out, error: null };
    };

    const builder: any = {
      select: () => builder,
      insert: (row: Record<string, any>) => {
        pendingInsert = row;
        return builder;
      },
      update: (patch: Record<string, any>) => {
        pendingUpdate = patch;
        return builder;
      },
      delete: () => {
        isDelete = true;
        return builder;
      },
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
        limitN = n;
        return builder;
      },
      maybeSingle: async () => {
        const res = run();
        return { data: res.data[0] ?? null, error: res.error };
      },
      single: async () => {
        const res = run();
        if (!res.data[0]) return { data: null, error: { message: 'Not found' } };
        return { data: res.data[0], error: null };
      },
      then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  return {
    from: (table: string) => makeQuery(table),
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.local/${path}` }, error: null }),
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((p) => ({ path: p, signedUrl: `https://signed.local/${p}`, error: null })),
          error: null,
        }),
      }),
    },
    rpc: async (name: string, args: Record<string, any>) => {
      if (name === 'save_page_layout') {
        const page = state.bookPages.find((p) => p.id === args.p_page_id && p.book_id === args.p_book_id);
        if (!page) return { data: null, error: { message: 'Page not found' } };
        if (
          args.p_expected_revision !== null &&
          args.p_expected_revision !== undefined &&
          page.revision_number !== args.p_expected_revision
        ) {
          return { data: null, error: { code: '40001', message: 'Revision conflict detected' } };
        }
        Object.assign(page, args.p_page_patch ?? {}, {
          revision_number: page.revision_number + 1,
          updated_at: new Date().toISOString(),
        });
        state.pageElements = state.pageElements.filter((e) => e.page_id !== page.id);
        const inserted = (args.p_elements ?? []).map((el: Record<string, any>) => ({
          ...structuredClone(el),
          id: el.id ?? globalThis.crypto.randomUUID(),
          page_id: page.id,
          book_id: page.book_id,
          user_id: page.user_id,
        }));
        state.pageElements.push(...inserted);
        return { data: { page: structuredClone(page), elements: structuredClone(inserted) }, error: null };
      }

      if (name === 'reorder_book_pages') {
        const ids: string[] = args.p_page_ids;
        const owned = state.bookPages.filter((p) => p.book_id === args.p_book_id);
        ids.forEach((id, idx) => {
          const found = owned.find((p) => p.id === id);
          if (found) found.page_number = idx + 1;
        });
        const sorted = owned.sort((a, b) => a.page_number - b.page_number);
        return { data: { pages: structuredClone(sorted) }, error: null };
      }

      if (name === 'duplicate_book_page') {
        const src = state.bookPages.find((p) => p.id === args.p_page_id && p.book_id === args.p_book_id);
        if (!src) return { data: null, error: { message: 'Page not found' } };
        const copyId = globalThis.crypto.randomUUID();
        const nextNum = state.bookPages.filter((p) => p.book_id === args.p_book_id).length + 1;
        const copy = {
          ...structuredClone(src),
          id: copyId,
          page_number: nextNum,
          title: `${src.title} (Copy)`,
          revision_number: 1,
        };
        state.bookPages.push(copy);
        const copyEls = state.pageElements
          .filter((e) => e.page_id === src.id)
          .map((e) => ({ ...structuredClone(e), id: globalThis.crypto.randomUUID(), page_id: copyId }));
        state.pageElements.push(...copyEls);
        return { data: { page: copy, elements: copyEls }, error: null };
      }

      if (name === 'create_page_version') {
        const page = state.bookPages.find((p) => p.id === args.p_page_id && p.book_id === args.p_book_id);
        if (!page) return { data: null, error: { message: 'Page not found' } };
        const els = state.pageElements.filter((e) => e.page_id === page.id);
        const existing = state.pageVersions.filter((v) => v.page_id === page.id);
        const verNum = existing.length + 1;
        const rec = {
          id: globalThis.crypto.randomUUID(),
          page_id: page.id,
          book_id: page.book_id,
          user_id: page.user_id,
          version_number: verNum,
          version_kind: args.p_version_kind ?? 'manual',
          label: args.p_label,
          summary: args.p_summary ?? '',
          page_revision: page.revision_number,
          element_count: els.length,
          snapshot: { page: structuredClone(page), elements: structuredClone(els) },
          created_at: new Date().toISOString(),
        };
        state.pageVersions.push(rec);
        return { data: structuredClone(rec), error: null };
      }

      if (name === 'restore_page_version') {
        const target = state.pageVersions.find(
          (v) => v.id === args.p_version_id && v.page_id === args.p_page_id && v.book_id === args.p_book_id,
        );
        const page = state.bookPages.find((p) => p.id === args.p_page_id && p.book_id === args.p_book_id);
        if (!target || !page) return { data: null, error: { message: 'Version not found' } };

        const currentEls = state.pageElements.filter((e) => e.page_id === page.id);
        const existingCount = state.pageVersions.filter((v) => v.page_id === page.id).length;
        const recovery = {
          id: globalThis.crypto.randomUUID(),
          page_id: page.id,
          book_id: page.book_id,
          user_id: page.user_id,
          version_number: existingCount + 1,
          version_kind: 'auto_recovery',
          label: `Auto-recovery before restoring v${target.version_number}`,
          summary: 'Safety snapshot',
          page_revision: page.revision_number,
          element_count: currentEls.length,
          snapshot: { page: structuredClone(page), elements: structuredClone(currentEls) },
          created_at: new Date().toISOString(),
        };
        state.pageVersions.push(recovery);

        page.title = target.snapshot.page.title;
        page.revision_number += 1;
        state.pageElements = state.pageElements.filter((e) => e.page_id !== page.id);
        const restoredEls = structuredClone(target.snapshot.elements);
        state.pageElements.push(...restoredEls);

        const restoredVer = {
          id: globalThis.crypto.randomUUID(),
          page_id: page.id,
          book_id: page.book_id,
          user_id: page.user_id,
          version_number: existingCount + 2,
          version_kind: 'restored',
          label: `Restored from v${target.version_number}`,
          summary: '',
          page_revision: page.revision_number,
          element_count: restoredEls.length,
          snapshot: { page: structuredClone(page), elements: structuredClone(restoredEls) },
          created_at: new Date().toISOString(),
        };
        state.pageVersions.push(restoredVer);

        return {
          data: {
            page: structuredClone(page),
            elements: structuredClone(restoredEls),
            recovery_version: recovery,
            restored_version: restoredVer,
          },
          error: null,
        };
      }

      return { data: null, error: { message: `Unknown RPC ${name}` } };
    },
  };
}

function startServer(app: ReturnType<typeof createApiApp>) {
  const server = http.createServer(app);
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

describe('Phase 6 — Page Designer API Integration (mocked Supabase)', () => {
  function setup() {
    const state: MockDbState = {
      books: [
        { id: BOOK_A, user_id: USER_A, title: 'Book A', ...SAMPLE_SPEC },
        { id: BOOK_B, user_id: USER_B, title: 'Book B', ...SAMPLE_SPEC },
      ],
      bookPages: [],
      pageElements: [],
      pageVersions: [],
      illustrations: [
        {
          id: ILL_A,
          book_id: BOOK_A,
          user_id: USER_A,
          title: 'Bear A',
          storage_path: `${USER_A}/${BOOK_A}/bear.png`,
          approval_status: 'approved',
          version_number: 1,
          provenance: 'uploaded',
          width_px: 1200,
          height_px: 1200,
          tags: [],
        },
        {
          id: ILL_B,
          book_id: BOOK_B,
          user_id: USER_B,
          title: 'Bear B',
          storage_path: `${USER_B}/${BOOK_B}/bear.png`,
          approval_status: 'approved',
          version_number: 1,
          provenance: 'uploaded',
          width_px: 1200,
          height_px: 1200,
          tags: [],
        },
      ],
      templates: [],
    };
    const db = createMockSupabase(state);
    const app = createApiApp({
      authMiddleware: (req: any, res: any, next: any) => {
        const auth = req.headers.authorization;
        if (auth === 'Bearer token-a') {
          req.user = { id: USER_A };
          req.accessToken = 'token-a';
          return next();
        }
        if (auth === 'Bearer token-b') {
          req.user = { id: USER_B };
          req.accessToken = 'token-b';
          return next();
        }
        res.status(401).json({ error: 'unauthorized' });
      },
      createClient: () => db as any,
    });
    return { app, state };
  }

  it('requires authentication and enforces cross-user isolation', async () => {
    const { app } = setup();
    const srv = await startServer(app);
    try {
      const unauth = await fetch(`${srv.url}/api/books/${BOOK_A}/designer/overview`);
      assert.equal(unauth.status, 401);

      const crossUser = await fetch(`${srv.url}/api/books/${BOOK_B}/designer/overview`, {
        headers: { Authorization: 'Bearer token-a' },
      });
      assert.equal(crossUser.status, 404);
    } finally {
      await srv.close();
    }
  });

  it('supports create, cross-book illustration guard, save with revision conflict (409), duplicate, reorder, bulk, delete', async () => {
    const { app, state } = setup();
    const srv = await startServer(app);
    const headers = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };

    try {
      // Cross-book illustration reference rejected on create
      const badCreate = await fetch(`${srv.url}/api/books/${BOOK_A}/pages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Bad Ref Page',
          elements: [
            { element_type: 'image', z_index: 0, x: 72, y: 72, width: 100, height: 100, illustration_id: ILL_B },
          ],
        }),
      });
      assert.equal(badCreate.status, 404);

      // Valid page create with owned illustration
      const createRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Page One',
          elements: [
            {
              element_type: 'image',
              name: 'Hero Bear',
              z_index: 0,
              x: 72,
              y: 72,
              width: 180,
              height: 180,
              illustration_id: ILL_A,
              content: { natural_width_px: 1200, natural_height_px: 1200 },
            },
          ],
        }),
      });
      assert.equal(createRes.status, 201);
      const { page: page1, elements: els1 } = (await createRes.json()) as any;
      assert.equal(page1.page_number, 1);
      assert.equal(els1.length, 1);

      // Save layout increments revision_number to 2 and computes server KDP validation report
      const saveRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page1.id}/layout`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          expected_revision: 1,
          page_patch: { title: 'Page One Revised' },
          elements: [
            {
              element_type: 'heading',
              name: 'Title',
              z_index: 0,
              x: 72,
              y: 72,
              width: 400,
              height: 44,
              content: { text: 'Hello!' },
            },
          ],
        }),
      });
      assert.equal(saveRes.status, 200);
      const saved = (await saveRes.json()) as any;
      assert.equal(saved.page.revision_number, 2);
      assert.ok(saved.validationReport.rulesetVersion);

      // Stale expected_revision triggers 409 revision_conflict
      const conflictRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page1.id}/layout`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          expected_revision: 1,
          page_patch: { title: 'Stale Write' },
          elements: [],
        }),
      });
      assert.equal(conflictRes.status, 409);
      const conflictBody = (await conflictRes.json()) as any;
      assert.equal(conflictBody.error, 'revision_conflict');
      assert.equal(conflictBody.currentPage.title, 'Page One Revised');

      // Cross-book illustration rejected on layout save
      const badIllSave = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page1.id}/layout`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          expected_revision: 2,
          elements: [{ element_type: 'image', z_index: 0, x: 72, y: 72, width: 100, height: 100, illustration_id: ILL_B }],
        }),
      });
      assert.equal(badIllSave.status, 404);

      // Invalid layout schema rejected with 400
      const badSchema = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page1.id}/layout`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ elements: [{ element_type: 'unknown_type', x: 0, y: 0, width: 10, height: 10 }] }),
      });
      assert.equal(badSchema.status, 400);

      // Duplicate page
      const dupRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page1.id}/duplicate`, {
        method: 'POST',
        headers,
      });
      assert.equal(dupRes.status, 201);
      const { page: page2 } = (await dupRes.json()) as any;
      assert.equal(page2.page_number, 2);

      // Reorder rejects duplicate IDs
      const badReorder = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/reorder`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ page_ids: [page1.id, page1.id] }),
      });
      assert.equal(badReorder.status, 400);

      // Valid reorder swaps page1 & page2
      const okReorder = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/reorder`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ page_ids: [page2.id, page1.id] }),
      });
      assert.equal(okReorder.status, 200);
      const reordered = (await okReorder.json()) as any;
      assert.equal(reordered.pages[0].id, page2.id);

      // Bulk set_status requires approval_status
      const badBulk = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/bulk`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'set_status', page_ids: [page1.id] }),
      });
      assert.equal(badBulk.status, 400);

      const okBulk = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/bulk`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'set_status', page_ids: [page1.id, page2.id], approval_status: 'approved' }),
      });
      assert.equal(okBulk.status, 200);
      assert.equal(state.bookPages.every((p) => p.approval_status === 'approved'), true);

      // Delete first page renumbers remaining to 1
      const delRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page2.id}`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(delRes.status, 200);
      assert.equal(state.bookPages.length, 1);
      assert.equal(state.bookPages[0].page_number, 1);
    } finally {
      await srv.close();
    }
  });

  it('creates immutable page versions, restores with auto_recovery first, and manages custom templates', async () => {
    const { app, state } = setup();
    const srv = await startServer(app);
    const headers = { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' };

    try {
      const createRes = await fetch(`${srv.url}/api/books/${BOOK_A}/pages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'Original Title', elements: [] }),
      });
      const { page } = (await createRes.json()) as any;

      const v1Res = await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page.id}/versions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ label: 'Initial Milestone', summary: 'Before edits' }),
      });
      assert.equal(v1Res.status, 201);
      const { version: v1 } = (await v1Res.json()) as any;
      assert.equal(v1.version_number, 1);

      // Mutate page title
      await fetch(`${srv.url}/api/books/${BOOK_A}/pages/${page.id}/layout`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          expected_revision: 1,
          page_patch: { title: 'Changed Title' },
          elements: [],
        }),
      });

      // Restore v1 — must create auto_recovery snapshot first
      const restoreRes = await fetch(
        `${srv.url}/api/books/${BOOK_A}/pages/${page.id}/versions/${v1.id}/restore`,
        { method: 'POST', headers },
      );
      assert.equal(restoreRes.status, 200);
      const restored = (await restoreRes.json()) as any;
      assert.equal(restored.page.title, 'Original Title');
      assert.equal(restored.recovery_version.version_kind, 'auto_recovery');
      assert.equal(restored.recovery_version.snapshot.page.title, 'Changed Title');
      assert.equal(restored.restored_version.version_kind, 'restored');
      assert.equal(state.pageVersions.length, 3);

      // Custom templates CRUD
      const tplCreate = await fetch(`${srv.url}/api/templates`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'My Activity Grid',
          category: 'workbook',
          trim_size: '8.5x11',
          layout_schema: {
            elements: [{ element_type: 'worksheet_grid', z_index: 0, x: 72, y: 72, width: 300, height: 240 }],
          },
        }),
      });
      assert.equal(tplCreate.status, 201);
      const { template } = (await tplCreate.json()) as any;

      const tplList = await fetch(`${srv.url}/api/templates`, { headers });
      assert.equal(tplList.status, 200);
      const listBody = (await tplList.json()) as any;
      assert.equal(listBody.templates.length, 1);

      const tplDel = await fetch(`${srv.url}/api/templates/${template.id}`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(tplDel.status, 200);
      assert.equal(state.templates.length, 0);
    } finally {
      await srv.close();
    }
  });
});
