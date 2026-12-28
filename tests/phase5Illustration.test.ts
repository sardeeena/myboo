import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { buildPublicStatus, getServerConfig } from '../server/config.ts';
import {
  GeminiImageProviderAdapter,
  ImageProviderError,
  UnconfiguredImageProviderAdapter,
  type ImageProviderAdapter,
} from '../server/providers.ts';
import {
  buildSafeStorageObjectPath,
  calculateEstimatedImageCostUsd,
  evaluateImageUsageLimits,
  runIllustrationGeneration,
} from '../server/illustrationService.ts';
import {
  composeIllustrationPrompt,
  convertIllustrationToPageElement,
  detectImageMimeFromBytes,
  extractImageDimensions,
  inspectImageBytes,
} from '../shared/illustrationSchemas.ts';
import { validateIllustrationAsset } from '../shared/illustrationQc.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const BOOK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOOK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ILL_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ILL_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const STYLE_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const CHAR_REF_1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const PLAN_PAGE_1 = 'page-1';

/** Builds a minimal valid PNG header with custom dimensions (magic + IHDR + IEND). */
function makeSyntheticPng(width = 1200, height = 1200): Buffer {
  const buf = Buffer.alloc(33);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // RGB
  // Minimal trailing bytes
  buf.write('IEND', 29, 'ascii');
  return buf;
}

/** Builds a minimal valid JPEG header with SOF0 dimensions. */
function makeSyntheticJpeg(width = 800, height = 600): Buffer {
  const buf = Buffer.alloc(20);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4);
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  return buf;
}

/** Builds a minimal valid WebP VP8X header with dimensions. */
function makeSyntheticWebp(width = 1024, height = 768): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

interface MockState {
  books: Record<string, any>[];
  plans: Record<string, any>[];
  styles: Record<string, any>[];
  charRefs: Record<string, any>[];
  illustrations: Record<string, any>[];
  aiGenerations: Record<string, any>[];
  collections: Record<string, any>[];
  storageUploads: string[];
  storageDeletes: string[];
}

function createMockSupabase(state: MockState) {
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
      if (table === 'book_plans') return state.plans;
      if (table === 'illustration_styles') return state.styles;
      if (table === 'character_visual_references') return state.charRefs;
      if (table === 'illustrations') return state.illustrations;
      if (table === 'ai_generations') return state.aiGenerations;
      if (table === 'illustration_collections') return state.collections;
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
            Object.assign(r, pendingUpdate);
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
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') >= val);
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
        return res.data[0]
          ? { data: res.data[0], error: null }
          : { data: null, error: { message: 'Not found' } };
      },
      then: (resolve: (v: any) => void, reject?: (e: any) => void) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  return {
    auth: {
      getUser: async (token: string) => {
        if (token === 'token-a') return { data: { user: { id: USER_A, email: 'a@example.com' } }, error: null };
        if (token === 'token-b') return { data: { user: { id: USER_B, email: 'b@example.com' } }, error: null };
        return { data: { user: null }, error: { message: 'invalid token' } };
      },
    },
    from: (table: string) => makeQuery(table),
    rpc: async (name: string, args: Record<string, any>) => {
      if (name === 'accept_illustration_to_page') {
        const target = state.illustrations.find(
          (i) => i.id === args.p_illustration_id && i.book_id === args.p_book_id,
        );
        if (!target) return { data: null, error: { message: 'not found' } };
        target.approval_status = 'approved';
        target.is_current_approved = true;
        target.plan_page_id = args.p_plan_page_id;
        return { data: { illustration: target, element: args.p_element }, error: null };
      }
      if (name === 'approve_character_reference') {
        const target = state.charRefs.find(
          (r) => r.id === args.p_ref_id && r.book_id === args.p_book_id,
        );
        if (!target) return { data: null, error: { message: 'not found' } };
        for (const r of state.charRefs) {
          if (r.character_key === target.character_key && r.is_current_approved) {
            r.approval_status = 'superseded';
            r.is_current_approved = false;
          }
        }
        target.approval_status = 'approved';
        target.is_current_approved = true;
        return { data: target, error: null };
      }
      return { data: null, error: { message: `Unknown RPC ${name}` } };
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          state.storageUploads.push(path);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          state.storageDeletes.push(...paths);
          return { data: paths, error: null };
        },
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://signed.example.local/${encodeURIComponent(path)}` },
          error: null,
        }),
      }),
    },
  };
}

function makeFreshState(): MockState {
  return {
    books: [
      {
        id: BOOK_A,
        user_id: USER_A,
        title: 'Forest Counting Workbook',
        trim_size: '8.5x11',
        interior_type: 'standard_color',
        target_age_group: '4-6 years',
        target_page_count: 48,
        bleed_config: 'bleed',
      },
      {
        id: BOOK_B,
        user_id: USER_B,
        title: 'Other Author Book',
        trim_size: '6x9',
        interior_type: 'black_and_white',
        target_age_group: '6-8 years',
        target_page_count: 32,
        bleed_config: 'no_bleed',
      },
    ],
    plans: [
      {
        book_id: BOOK_A,
        user_id: USER_A,
        pages: [
          {
            id: PLAN_PAGE_1,
            page_number: 1,
            title: 'Counting Pinecones',
            instructions: 'Draw three friendly pinecones.',
          },
        ],
      },
    ],
    styles: [
      {
        id: STYLE_1,
        book_id: BOOK_A,
        user_id: USER_A,
        name: 'Warm Watercolor',
        preset_key: 'watercolor',
        color_palette: 'sage and ochre',
        line_weight: 'soft brown ink',
        texture: 'cold-press paper',
        shading: 'light wash',
        background_treatment: 'airy white',
        complexity: 'balanced',
        intended_age_group: '4-6 years',
        consistency_instructions: 'Keep rounded friendly shapes.',
        is_default: true,
      },
    ],
    charRefs: [
      {
        id: CHAR_REF_1,
        book_id: BOOK_A,
        user_id: USER_A,
        character_key: 'benny_bear',
        version_number: 1,
        name: 'Benny Bear',
        description: 'Curious young bear',
        physical_appearance: 'small round ears, fluffy brown fur',
        clothing: 'yellow raincoat',
        colors: 'warm brown, butter yellow',
        accessories: 'wooden magnifying glass',
        personality: 'cheerful and kind',
        visual_prompt: 'friendly storybook cub',
        approval_status: 'approved',
        is_current_approved: true,
      },
    ],
    illustrations: [
      {
        id: ILL_1,
        book_id: BOOK_A,
        user_id: USER_A,
        plan_page_id: PLAN_PAGE_1,
        title: 'Benny counting pinecones',
        asset_kind: 'page_illustration',
        placement_mode: 'half_page',
        version_group_id: 'grp-1',
        version_number: 1,
        action_type: 'upload',
        prompt: 'Benny with pinecones',
        storage_path: `${USER_A}/${BOOK_A}/illustrations/grp-1_v1.png`,
        mime_type: 'image/png',
        file_size_bytes: 2048,
        width_px: 1500,
        height_px: 1500,
        provenance: 'uploaded',
        approval_status: 'approved',
        is_current_approved: true,
        validation_report: { errorCount: 0, warningCount: 0, passedCount: 3, findings: [] },
        tags: ['forest'],
      },
      {
        id: ILL_2,
        book_id: BOOK_A,
        user_id: USER_A,
        plan_page_id: PLAN_PAGE_1,
        title: 'Corrupt draft asset',
        asset_kind: 'page_illustration',
        placement_mode: 'half_page',
        version_group_id: 'grp-2',
        version_number: 1,
        action_type: 'upload',
        prompt: 'Broken file',
        storage_path: `${USER_A}/${BOOK_A}/illustrations/grp-2_v1.png`,
        mime_type: 'image/png',
        file_size_bytes: 0,
        width_px: null,
        height_px: null,
        provenance: 'uploaded',
        approval_status: 'draft',
        is_current_approved: false,
        validation_report: {
          errorCount: 2,
          warningCount: 0,
          passedCount: 0,
          findings: [{ id: 'empty_file', severity: 'error', kind: 'automated_technical', category: 'integrity', label: 'Empty file', message: '0 bytes' }],
        },
        tags: [],
      },
    ],
    aiGenerations: [],
    collections: [],
    storageUploads: [],
    storageDeletes: [],
  };
}

async function withMockApp<T>(
  state: MockState,
  imageProviderFactory: () => ImageProviderAdapter,
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const mockClient = createMockSupabase(state);
  const app = createApiApp({
    authMiddleware: (req, res, next) => {
      const header = req.headers.authorization || '';
      const token = header.replace(/^Bearer\s+/i, '');
      if (token === 'token-a') {
        (req as any).user = { id: USER_A, email: 'a@example.com' };
        (req as any).accessToken = token;
        next();
        return;
      }
      if (token === 'token-b') {
        (req as any).user = { id: USER_B, email: 'b@example.com' };
        (req as any).accessToken = token;
        next();
        return;
      }
      res.status(401).json({ error: 'unauthorized' });
    },
    createClient: () => mockClient as any,
    imageProviderFactory,
    imageRateLimitMax: 50,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 5 — Illustration Lab Unit Tests', () => {
  it('enforces honest config without service-role key and exposes SDK 2.x capabilities', () => {
    const status = buildPublicStatus(getServerConfig());
    const raw = JSON.stringify(status);
    assert.equal(status.supabase.authModel, 'user_jwt_rls');
    assert.equal(raw.includes('service_role'), false);
    assert.equal(raw.includes('hasServiceRoleKey'), false);
    assert.equal(status.providers.image.capabilities?.supportsTransparentBackground, false);
    assert.ok(status.providers.image.licensingNotice?.length);
  });

  it('rejects unconfigured image adapter and unsupported model capabilities honestly', async () => {
    const unconfigured = new UnconfiguredImageProviderAdapter();
    assert.equal(unconfigured.isConfigured(), false);
    await assert.rejects(
      () => unconfigured.generate(),
      (err: unknown) => err instanceof ImageProviderError && err.statusCode === 503,
    );

    const liteAdapter = new GeminiImageProviderAdapter('fake-key', 'gemini-3.1-flash-lite-image');
    await assert.rejects(
      () =>
        liteAdapter.generate({
          prompt: 'A friendly squirrel',
          aspectRatio: '1:1',
          imageSize: '4K',
        }),
      (err: unknown) =>
        err instanceof ImageProviderError && err.code === 'unsupported_capability' && err.statusCode === 400,
    );
  });

  it('inspects PNG, JPEG, and WebP headers accurately and rejects corrupt/mismatched bytes', () => {
    const png = makeSyntheticPng(1024, 768);
    assert.equal(detectImageMimeFromBytes(png), 'image/png');
    assert.deepEqual(extractImageDimensions(png, 'image/png'), { width: 1024, height: 768 });
    assert.equal(inspectImageBytes(png, 'image/png').valid, true);

    const jpg = makeSyntheticJpeg(800, 600);
    assert.equal(detectImageMimeFromBytes(jpg), 'image/jpeg');
    assert.deepEqual(extractImageDimensions(jpg, 'image/jpeg'), { width: 800, height: 600 });
    assert.equal(inspectImageBytes(jpg, 'image/jpeg').valid, true);

    const webp = makeSyntheticWebp(1200, 900);
    assert.equal(detectImageMimeFromBytes(webp), 'image/webp');
    assert.deepEqual(extractImageDimensions(webp, 'image/webp'), { width: 1200, height: 900 });
    assert.equal(inspectImageBytes(webp, 'image/webp').valid, true);

    // MIME mismatch rejected
    const mismatch = inspectImageBytes(png, 'image/jpeg');
    assert.equal(mismatch.valid, false);
    assert.match(mismatch.error ?? '', /does not match/i);

    // Random garbage rejected
    assert.equal(inspectImageBytes(Buffer.from('not an image at all!!'), 'image/png').valid, false);
  });

  it('composes focused illustration prompts with style, character reference, and B&W constraints', () => {
    const composed = composeIllustrationPrompt({
      action: 'generate',
      spec: {
        subject: 'Benny Bear holding three acorns',
        scene: 'sunny clearing',
        action: 'smiling',
        composition: 'centered',
        camera_angle: 'eye-level',
        environment: 'oak trees',
        palette: '',
        lighting: 'warm morning light',
        background: 'clean white',
        placement_notes: '',
        extra_instructions: '',
      },
      style: { name: 'Educational Line Art', line_weight: 'bold black ink' },
      characterRef: { name: 'Benny Bear', clothing: 'yellow raincoat' },
      interiorType: 'black_and_white',
      targetAgeGroup: '4-6 years',
      negativePrompt: 'extra hats',
    });

    assert.match(composed.prompt, /Benny Bear holding three acorns/);
    assert.match(composed.prompt, /yellow raincoat/);
    assert.match(composed.prompt, /Educational Line Art/);
    assert.match(composed.prompt, /monochrome black-and-white/i);
    assert.match(composed.negativePrompt, /no text/);
    assert.match(composed.negativePrompt, /extra hats/);
  });

  it('separates automated technical QC from subjective human review and flags duplicates', () => {
    const report = validateIllustrationAsset({
      mimeType: 'image/png',
      widthPx: 600,
      heightPx: 600,
      fileSizeBytes: 50000,
      sha256Hash: 'abc123',
      existingHashesInBook: ['abc123'],
      placementMode: 'full_page',
      trimSize: '8.5x11',
      interiorType: 'black_and_white',
      hasCharacterRef: true,
      hasStyleProfile: true,
      isAiGenerated: true,
    });

    assert.equal(report.errorCount, 0);
    assert.ok(report.findings.some((f) => f.id === 'resolution_low' && f.kind === 'automated_technical'));
    assert.ok(report.findings.some((f) => f.id === 'duplicate_asset' && f.kind === 'automated_technical'));
    assert.ok(report.findings.some((f) => f.id === 'bw_interior_check' && f.kind === 'human_review'));
    assert.ok(report.findings.some((f) => f.id === 'character_consistency_review' && f.kind === 'human_review'));
    assert.ok(report.findings.some((f) => f.id === 'licensing_verification' && f.kind === 'human_review'));
    assert.match(report.licensingDisclaimer, /cannot guarantee copyright/i);
  });

  it('converts illustrations to deterministic bleed-aware Page Designer elements behind text', () => {
    const fullPage = convertIllustrationToPageElement({
      title: 'Forest BG',
      trimSize: '8.5x11',
      bleedConfig: 'bleed',
      marginIn: 0.5,
      placementMode: 'full_page',
      widthPx: 2550,
      heightPx: 3300,
    });
    assert.equal(fullPage.element_type, 'image');
    assert.equal(fullPage.z_index, 0);
    assert.equal(fullPage.x, -9); // -0.125 in * 72 pt
    assert.equal(fullPage.y, -9);
    assert.equal(fullPage.width, Math.round((8.5 + 0.25) * 72 * 100) / 100);
    assert.equal(fullPage.height, Math.round((11 + 0.25) * 72 * 100) / 100);

    const halfPage = convertIllustrationToPageElement({
      title: 'Spot Art',
      trimSize: '8.5x11',
      bleedConfig: 'no_bleed',
      marginIn: 0.5,
      placementMode: 'half_page',
      widthPx: 1200,
      heightPx: 1200,
    });
    assert.equal(halfPage.element_type, 'image');
    assert.ok(halfPage.x >= 36);
    assert.ok(halfPage.y >= 36);
  });

  it('evaluates image daily limits, spending caps, unconfigured pricing, and safe storage paths', () => {
    assert.equal(calculateEstimatedImageCostUsd(null), null);
    assert.equal(calculateEstimatedImageCostUsd(0.04), 0.04);

    assert.equal(
      evaluateImageUsageLimits({ userImagesToday: 5, bookImagesToday: 2, userImageCostTodayUsd: 1 }, { maxImagesPerUserDay: 5 }).allowed,
      false,
    );
    assert.equal(
      evaluateImageUsageLimits({ userImagesToday: 2, bookImagesToday: 3, userImageCostTodayUsd: 1 }, { maxImagesPerBookDay: 3 }).allowed,
      false,
    );
    assert.equal(
      evaluateImageUsageLimits({ userImagesToday: 2, bookImagesToday: 2, userImageCostTodayUsd: 10 }, { maxDailyImageCostUsd: 10 }).allowed,
      false,
    );

    const safePath = buildSafeStorageObjectPath(USER_A, BOOK_A, '../evil/group', 2, 'image/webp');
    assert.ok(safePath.startsWith(`${USER_A}/${BOOK_A}/illustrations/`));
    assert.equal(safePath.includes('..'), false);
    assert.ok(safePath.endsWith('.webp'));
  });
});

describe('Phase 5 — Illustration Lab Express API Integration (Mocked Provider & DB)', () => {
  it('blocks cross-user book access and rejects spoofed MIME uploads', async () => {
    const state = makeFreshState();
    await withMockApp(state, () => new UnconfiguredImageProviderAdapter(), async (baseUrl) => {
      // User B tries to access User A's book
      const crossUser = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/overview`, {
        headers: { Authorization: 'Bearer token-b' },
      });
      assert.equal(crossUser.status, 404);

      // Spoofed MIME upload (PNG bytes declared as image/jpeg)
      const spoofed = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/upload`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Spoofed upload',
          mime_type: 'image/jpeg',
          base64_data: makeSyntheticPng(800, 800).toString('base64'),
        }),
      });
      assert.equal(spoofed.status, 400);

      // Valid PNG upload succeeds
      const okUpload = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/upload`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Valid PNG artwork',
          mime_type: 'image/png',
          base64_data: makeSyntheticPng(1400, 1400).toString('base64'),
          plan_page_id: PLAN_PAGE_1,
        }),
      });
      assert.equal(okUpload.status, 201);
      const uploadedJson = (await okUpload.json()) as { illustration: { width_px: number; signed_url: string } };
      assert.equal(uploadedJson.illustration.width_px, 1400);
      assert.ok(uploadedJson.illustration.signed_url.startsWith('https://signed.example.local/'));
      assert.equal(state.storageUploads.length, 1);
    });
  });

  it('generates versioned illustrations with frozen style snapshot and handles safe delete / QC gates', async () => {
    const state = makeFreshState();
    const fakeProvider: ImageProviderAdapter = {
      name: 'mock-gemini',
      model: 'mock-image-v1',
      capabilities: {
        generate: true,
        editFromReference: true,
        aspectRatios: ['1:1', '3:4'],
        sizes: ['1K'],
        supportsNegativeInstructions: true,
        supportsTransparentBackground: false,
        supportsStyleProfile: true,
        supportsSeed: false,
      },
      isConfigured: () => true,
      generate: async () => ({
        bytes: makeSyntheticPng(1600, 1600),
        mimeType: 'image/png',
        widthPx: 1600,
        heightPx: 1600,
        provider: 'mock-gemini',
        model: 'mock-image-v1',
        durationMs: 120,
        attempts: 1,
      }),
    };

    await withMockApp(state, () => fakeProvider, async (baseUrl) => {
      // Generate v2 as child of ILL_1
      const genRes = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/generate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Benny waving',
          action: 'regenerate',
          parent_illustration_id: ILL_1,
          plan_page_id: PLAN_PAGE_1,
          style_id: STYLE_1,
          character_ref_id: CHAR_REF_1,
          aspect_ratio: '1:1',
          image_size: '1K',
          prompt_spec: { subject: 'Benny waving in clearing' },
        }),
      });
      assert.equal(genRes.status, 201);
      const genJson = (await genRes.json()) as {
        illustration: { id: string; version_number: number; version_group_id: string; style_snapshot: { name: string } };
      };
      assert.equal(genJson.illustration.version_number, 2);
      assert.equal(genJson.illustration.version_group_id, 'grp-1');
      assert.equal(genJson.illustration.style_snapshot.name, 'Warm Watercolor');

      // Mutating the style profile does not alter the saved snapshot
      const patchStyle = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/styles/${STYLE_1}`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed Style' }),
      });
      assert.equal(patchStyle.status, 200);
      const storedGen = state.illustrations.find((i) => i.id === genJson.illustration.id);
      assert.equal(storedGen?.style_snapshot?.name, 'Warm Watercolor');

      // Approving asset with QC errors is blocked (422)
      const qcBlock = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/${ILL_2}/status`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
      assert.equal(qcBlock.status, 422);

      // Safe delete refuses approved asset (409)
      const delApproved = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/${ILL_1}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-a' },
      });
      assert.equal(delApproved.status, 409);

      // Safe delete allows draft asset (200)
      const delDraft = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/${ILL_2}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-a' },
      });
      assert.equal(delDraft.status, 200);
    });
  });

  it('versions character visual references and supersedes previously approved version', async () => {
    const state = makeFreshState();
    await withMockApp(state, () => new UnconfiguredImageProviderAdapter(), async (baseUrl) => {
      const createRes = await fetch(
        `${baseUrl}/api/books/${BOOK_A}/illustrations/character-references`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            character_key: 'benny_bear',
            name: 'Benny Bear',
            physical_appearance: 'fluffy brown fur, cozy scarf',
          }),
        },
      );
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        characterReference: { id: string; version_number: number; approval_status: string };
      };
      assert.equal(createdJson.characterReference.version_number, 2);
      assert.equal(createdJson.characterReference.approval_status, 'draft');

      const approveRes = await fetch(
        `${baseUrl}/api/books/${BOOK_A}/illustrations/character-references/${createdJson.characterReference.id}/approve`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer token-a' },
        },
      );
      assert.equal(approveRes.status, 200);
      const oldRef = state.charRefs.find((r) => r.id === CHAR_REF_1);
      assert.equal(oldRef?.approval_status, 'superseded');
      assert.equal(oldRef?.is_current_approved, false);
    });
  });

  it('logs generation failures without overwriting existing assets', async () => {
    const state = makeFreshState();
    const failingAdapter: ImageProviderAdapter = {
      name: 'mock-gemini',
      model: 'mock-image-v1',
      capabilities: {
        generate: true,
        editFromReference: false,
        aspectRatios: ['1:1'],
        sizes: ['1K'],
        supportsNegativeInstructions: true,
        supportsTransparentBackground: false,
        supportsStyleProfile: true,
        supportsSeed: false,
      },
      isConfigured: () => true,
      generate: async () => {
        throw new ImageProviderError('provider_rate_limited', 'Quota reached.', 429);
      },
    };

    const initialCount = state.illustrations.length;
    await withMockApp(state, () => failingAdapter, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/books/${BOOK_A}/illustrations/generate`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Rate limited attempt',
          action: 'generate',
          aspect_ratio: '1:1',
          image_size: '1K',
          prompt_spec: { subject: 'A bluebird' },
        }),
      });
      assert.equal(res.status, 429);
      assert.equal(state.illustrations.length, initialCount);
      assert.equal(state.aiGenerations.length, 1);
      assert.equal(state.aiGenerations[0].error_code, 'provider_rate_limited');
    });
  });

  it('runs generation helper end-to-end returning SHA-256 and validation report', async () => {
    const png = makeSyntheticPng(1500, 1500);
    const out = await runIllustrationGeneration({
      adapter: {
        name: 'mock',
        model: 'mock-1',
        capabilities: {
          generate: true,
          editFromReference: false,
          aspectRatios: ['1:1'],
          sizes: ['1K'],
          supportsNegativeInstructions: true,
          supportsTransparentBackground: false,
          supportsStyleProfile: true,
          supportsSeed: false,
        },
        isConfigured: () => true,
        generate: async () => ({
          bytes: png,
          mimeType: 'image/png',
          widthPx: 1500,
          heightPx: 1500,
          provider: 'mock',
          model: 'mock-1',
          durationMs: 42,
          attempts: 1,
        }),
      },
      book: { trim_size: '8.5x11', interior_type: 'standard_color', target_age_group: '3-5 years' },
      action: 'generate',
      placementMode: 'half_page',
      aspectRatio: '1:1',
      imageSize: '1K',
      promptSpec: {
        subject: 'Smiling ladybug',
        scene: '',
        action: '',
        composition: '',
        camera_angle: '',
        environment: '',
        palette: '',
        lighting: '',
        background: 'white',
        placement_notes: '',
        extra_instructions: '',
      },
    });
    assert.equal(out.mimeType, 'image/png');
    assert.equal(out.sha256Hash.length, 64);
    assert.equal(out.validationReport.errorCount, 0);
  });
});
