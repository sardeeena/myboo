import { validateIllustrationAsset } from '../../shared/illustrationQc.ts';
import {
  inspectImageBytes,
  type AllowedImageMimeType,
  type IllustrationPlacementMode,
  type IllustrationStyleInput,
  type CharacterVisualRefInput,
} from '../../shared/illustrationSchemas.ts';
import { apiRequest } from './apiClient.ts';
import { loadBookPlan } from './planRepository.ts';
import { loadWriterOverview } from './writerRepository.ts';
import type {
  CharacterVisualRefRecord,
  GenerateIllustrationPayload,
  IllustrationCollectionRecord,
  IllustrationOverviewResponse,
  IllustrationRecord,
  IllustrationStyleRecord,
  IllustrationUsageResponse,
  ImageProviderInfo,
  UploadIllustrationPayload,
} from '../types/phase5.ts';
import type { BookRecord } from '../types/studio.ts';

const LOCAL_ILLUSTRATIONS_KEY = 'myboo_studio_local_illustrations_v1';
const LOCAL_STYLES_KEY = 'myboo_studio_local_styles_v1';
const LOCAL_CHAR_REFS_KEY = 'myboo_studio_local_char_refs_v1';
const LOCAL_COLLECTIONS_KEY = 'myboo_studio_local_ill_collections_v1';

const LOCAL_IMAGE_PROVIDER_FALLBACK: ImageProviderInfo = {
  provider: 'unconfigured',
  model: 'none',
  configured: false,
  costNotice:
    'Local dev mode: AI image generation requires Supabase sign-in and a paid server-side image provider key (no browser keys or fake images).',
  pricingConfigured: false,
  licensingNotice:
    'Automated checks cannot guarantee copyright originality, commercial licensing, or legal clearance. Verify provider terms and KDP AI disclosure rules before publishing.',
  capabilities: {
    generate: false,
    editFromReference: false,
    aspectRatios: ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9'],
    sizes: ['1K'],
    supportsNegativeInstructions: true,
    supportsTransparentBackground: false,
    supportsStyleProfile: true,
    supportsSeed: false,
  },
};

function readJsonMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonMap<T>(key: string, data: Record<string, T>): void {
  localStorage.setItem(key, JSON.stringify(data));
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function decodeBase64ToBytes(rawBase64: string): Uint8Array {
  const cleaned = rawBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeBrowserSha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

function getLocalList<T>(key: string, bookId: string): T[] {
  const map = readJsonMap<T[]>(key);
  return Array.isArray(map[bookId]) ? map[bookId] : [];
}

function saveLocalList<T>(key: string, bookId: string, list: T[]): void {
  const map = readJsonMap<T[]>(key);
  map[bookId] = list;
  writeJsonMap(key, map);
}

export async function loadIllustrationOverview(
  accessToken: string | null,
  book: BookRecord,
): Promise<IllustrationOverviewResponse> {
  if (accessToken) {
    return apiRequest<IllustrationOverviewResponse>(
      `/api/books/${book.id}/illustrations/overview`,
      { accessToken },
    );
  }

  const [planResult, writerOverview] = await Promise.all([
    loadBookPlan(null, book.id),
    loadWriterOverview(null, book),
  ]);

  const acceptedDrafts = (writerOverview.drafts ?? [])
    .filter((d) => d.is_current_accepted)
    .map((d) => ({
      id: d.id,
      plan_page_id: d.plan_page_id,
      version_number: d.version_number,
      status: d.status,
      is_current_accepted: d.is_current_accepted,
      structured_content: null,
      plain_text_summary: null,
    }));

  return {
    book,
    plan: planResult.plan,
    continuity: writerOverview.continuity
      ? {
          id: 'local-continuity',
          ...writerOverview.continuity,
          book_id: book.id,
          updated_at: new Date().toISOString(),
        }
      : null,
    acceptedDrafts,
    collections: getLocalList<IllustrationCollectionRecord>(LOCAL_COLLECTIONS_KEY, book.id),
    styles: getLocalList<IllustrationStyleRecord>(LOCAL_STYLES_KEY, book.id),
    characterReferences: getLocalList<CharacterVisualRefRecord>(LOCAL_CHAR_REFS_KEY, book.id),
    illustrations: getLocalList<IllustrationRecord>(LOCAL_ILLUSTRATIONS_KEY, book.id),
    provider: LOCAL_IMAGE_PROVIDER_FALLBACK,
    usage: {
      userCountToday: 0,
      bookCountToday: 0,
      estimatedCostTodayUsd: 0,
      maxImagesPerUserDay: 60,
      maxImagesPerBookDay: 30,
      maxDailyImageCostUsd: 10,
    },
  };
}

export async function createIllustrationCollection(
  accessToken: string | null,
  bookId: string,
  payload: { name: string; description?: string },
): Promise<IllustrationCollectionRecord> {
  if (accessToken) {
    const res = await apiRequest<{ collection: IllustrationCollectionRecord }>(
      `/api/books/${bookId}/illustrations/collections`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.collection;
  }

  const now = new Date().toISOString();
  const created: IllustrationCollectionRecord = {
    id: makeId('ill-col'),
    book_id: bookId,
    name: payload.name.trim(),
    description: (payload.description ?? '').trim(),
    created_at: now,
    updated_at: now,
  };
  const existing = getLocalList<IllustrationCollectionRecord>(LOCAL_COLLECTIONS_KEY, bookId);
  saveLocalList(LOCAL_COLLECTIONS_KEY, bookId, [created, ...existing]);
  return created;
}

export async function createIllustrationStyle(
  accessToken: string | null,
  bookId: string,
  payload: IllustrationStyleInput,
): Promise<IllustrationStyleRecord> {
  if (accessToken) {
    const res = await apiRequest<{ style: IllustrationStyleRecord }>(
      `/api/books/${bookId}/illustrations/styles`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.style;
  }

  const now = new Date().toISOString();
  const existing = getLocalList<IllustrationStyleRecord>(LOCAL_STYLES_KEY, bookId);
  const nextExisting = payload.is_default
    ? existing.map((s) => ({ ...s, is_default: false }))
    : existing;
  const created: IllustrationStyleRecord = {
    ...payload,
    id: makeId('ill-style'),
    book_id: bookId,
    created_at: now,
    updated_at: now,
  };
  saveLocalList(LOCAL_STYLES_KEY, bookId, [created, ...nextExisting]);
  return created;
}

export async function updateIllustrationStyle(
  accessToken: string | null,
  bookId: string,
  styleId: string,
  payload: Partial<IllustrationStyleInput>,
): Promise<IllustrationStyleRecord> {
  if (accessToken) {
    const res = await apiRequest<{ style: IllustrationStyleRecord }>(
      `/api/books/${bookId}/illustrations/styles/${styleId}`,
      { method: 'PATCH', accessToken, body: payload },
    );
    return res.style;
  }

  const existing = getLocalList<IllustrationStyleRecord>(LOCAL_STYLES_KEY, bookId);
  let updated: IllustrationStyleRecord | null = null;
  const next = existing.map((s) => {
    if (s.id === styleId) {
      updated = { ...s, ...payload, updated_at: new Date().toISOString() };
      return updated;
    }
    return payload.is_default ? { ...s, is_default: false } : s;
  });
  if (!updated) throw new Error('Style profile not found.');
  saveLocalList(LOCAL_STYLES_KEY, bookId, next);
  return updated;
}

export async function createCharacterVisualRef(
  accessToken: string | null,
  bookId: string,
  payload: CharacterVisualRefInput,
): Promise<CharacterVisualRefRecord> {
  if (accessToken) {
    const res = await apiRequest<{ characterReference: CharacterVisualRefRecord }>(
      `/api/books/${bookId}/illustrations/character-references`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.characterReference;
  }

  const now = new Date().toISOString();
  const existing = getLocalList<CharacterVisualRefRecord>(LOCAL_CHAR_REFS_KEY, bookId);
  const sameKey = existing.filter((r) => r.character_key === payload.character_key);
  const latest = sameKey.sort((a, b) => b.version_number - a.version_number)[0] ?? null;
  const created: CharacterVisualRefRecord = {
    id: makeId('char-ref'),
    book_id: bookId,
    character_id: payload.character_id ?? null,
    character_key: payload.character_key,
    version_number: latest ? latest.version_number + 1 : 1,
    parent_ref_id: payload.parent_ref_id ?? latest?.id ?? null,
    name: payload.name,
    description: payload.description ?? '',
    physical_appearance: payload.physical_appearance ?? '',
    clothing: payload.clothing ?? '',
    colors: payload.colors ?? '',
    accessories: payload.accessories ?? '',
    personality: payload.personality ?? '',
    visual_prompt: payload.visual_prompt ?? '',
    reference_storage_path: payload.reference_storage_path ?? null,
    reference_illustration_id: payload.reference_illustration_id ?? null,
    approval_status: 'draft',
    is_current_approved: false,
    created_at: now,
    updated_at: now,
  };
  saveLocalList(LOCAL_CHAR_REFS_KEY, bookId, [created, ...existing]);
  return created;
}

export async function approveCharacterVisualRef(
  accessToken: string | null,
  bookId: string,
  refId: string,
): Promise<CharacterVisualRefRecord> {
  if (accessToken) {
    const res = await apiRequest<{ characterReference: CharacterVisualRefRecord }>(
      `/api/books/${bookId}/illustrations/character-references/${refId}/approve`,
      { method: 'POST', accessToken },
    );
    return res.characterReference;
  }

  const existing = getLocalList<CharacterVisualRefRecord>(LOCAL_CHAR_REFS_KEY, bookId);
  const target = existing.find((r) => r.id === refId);
  if (!target) throw new Error('Character reference not found.');

  let approved: CharacterVisualRefRecord | null = null;
  const next = existing.map((r) => {
    if (r.id === refId) {
      approved = {
        ...r,
        approval_status: 'approved',
        is_current_approved: true,
        updated_at: new Date().toISOString(),
      };
      return approved;
    }
    if (r.character_key === target.character_key && r.is_current_approved) {
      return {
        ...r,
        approval_status: 'superseded' as const,
        is_current_approved: false,
        updated_at: new Date().toISOString(),
      };
    }
    return r;
  });
  saveLocalList(LOCAL_CHAR_REFS_KEY, bookId, next);
  return approved!;
}

export async function uploadIllustrationAsset(
  accessToken: string | null,
  book: BookRecord,
  payload: UploadIllustrationPayload,
): Promise<IllustrationRecord> {
  if (accessToken) {
    const res = await apiRequest<{ illustration: IllustrationRecord }>(
      `/api/books/${book.id}/illustrations/upload`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.illustration;
  }

  const bytes = decodeBase64ToBytes(payload.base64_data);
  const inspected = inspectImageBytes(bytes, payload.mime_type);
  if (!inspected.valid || !inspected.detectedMimeType) {
    throw new Error(inspected.error || 'Invalid image file.');
  }

  const existing = getLocalList<IllustrationRecord>(LOCAL_ILLUSTRATIONS_KEY, book.id);
  const styles = getLocalList<IllustrationStyleRecord>(LOCAL_STYLES_KEY, book.id);
  const sha256 = await computeBrowserSha256Hex(bytes);
  const parent = payload.parent_illustration_id
    ? existing.find((i) => i.id === payload.parent_illustration_id) ?? null
    : null;
  const versionGroupId = parent?.version_group_id ?? makeId('ill-grp');
  const groupVersions = existing.filter((i) => i.version_group_id === versionGroupId);
  const nextVersion =
    groupVersions.length > 0
      ? Math.max(...groupVersions.map((v) => v.version_number)) + 1
      : 1;

  const chosenStyle = payload.style_id
    ? styles.find((s) => s.id === payload.style_id) ?? null
    : null;

  const validationReport = validateIllustrationAsset({
    mimeType: inspected.detectedMimeType,
    widthPx: inspected.widthPx,
    heightPx: inspected.heightPx,
    fileSizeBytes: inspected.fileSizeBytes,
    sha256Hash: sha256,
    existingHashesInBook: existing.map((e) => e.sha256_hash).filter(Boolean) as string[],
    placementMode: payload.placement_mode,
    trimSize: book.trim_size,
    interiorType: book.interior_type,
    hasCharacterRef: Boolean(payload.character_ref_id),
    hasStyleProfile: Boolean(chosenStyle),
    isAiGenerated: false,
  });

  const dataUrl = payload.base64_data.startsWith('data:')
    ? payload.base64_data
    : `data:${inspected.detectedMimeType};base64,${payload.base64_data}`;

  const now = new Date().toISOString();
  const created: IllustrationRecord = {
    id: makeId('ill'),
    book_id: book.id,
    plan_page_id: payload.plan_page_id ?? null,
    collection_id: payload.collection_id ?? null,
    style_id: chosenStyle?.id ?? null,
    style_snapshot: chosenStyle ? { ...chosenStyle } : null,
    character_ref_id: payload.character_ref_id ?? null,
    character_key: payload.character_key ?? null,
    title: payload.title,
    asset_kind: payload.asset_kind,
    placement_mode: payload.placement_mode,
    resolution_dpi: validationReport.estimatedPrintDpi,
    version_group_id: versionGroupId,
    version_number: nextVersion,
    parent_illustration_id: parent?.id ?? null,
    action_type: 'upload',
    prompt: payload.prompt ?? '',
    negative_prompt: payload.negative_prompt ?? '',
    storage_path: `local/${book.id}/${makeId('file')}`,
    mime_type: inspected.detectedMimeType as AllowedImageMimeType,
    file_size_bytes: inspected.fileSizeBytes,
    width_px: inspected.widthPx,
    height_px: inspected.heightPx,
    provenance: 'uploaded',
    provider: 'manual_upload',
    model: null,
    approval_status: 'draft',
    is_current_approved: false,
    validation_report: validationReport,
    sha256_hash: sha256,
    tags: payload.tags ?? [],
    local_preview_url: dataUrl,
    created_at: now,
    updated_at: now,
  };

  saveLocalList(LOCAL_ILLUSTRATIONS_KEY, book.id, [created, ...existing]);
  return created;
}

export async function generateIllustrationAsset(
  accessToken: string | null,
  bookId: string,
  payload: GenerateIllustrationPayload,
): Promise<IllustrationRecord> {
  if (!accessToken) {
    throw new Error(
      'AI image generation requires Supabase authentication and a configured server-side image provider. In local dev mode you can upload PNG/JPEG/WebP artwork manually.',
    );
  }
  const res = await apiRequest<{ illustration: IllustrationRecord }>(
    `/api/books/${bookId}/illustrations/generate`,
    { method: 'POST', accessToken, body: payload },
  );
  return res.illustration;
}

export async function updateIllustrationStatus(
  accessToken: string | null,
  bookId: string,
  illustrationId: string,
  payload: {
    action: 'approve' | 'reject' | 'in_review' | 'attach_to_page';
    plan_page_id?: string | null;
    placement_mode?: IllustrationPlacementMode;
  },
): Promise<IllustrationRecord> {
  if (accessToken) {
    const res = await apiRequest<{ illustration: IllustrationRecord }>(
      `/api/books/${bookId}/illustrations/${illustrationId}/status`,
      { method: 'POST', accessToken, body: payload },
    );
    return res.illustration;
  }

  const existing = getLocalList<IllustrationRecord>(LOCAL_ILLUSTRATIONS_KEY, bookId);
  const target = existing.find((i) => i.id === illustrationId);
  if (!target) throw new Error('Illustration not found.');

  if (
    (payload.action === 'approve' || payload.action === 'attach_to_page') &&
    (target.validation_report?.errorCount ?? 0) > 0
  ) {
    throw new Error(
      'This illustration has unresolved technical QC errors and cannot be approved.',
    );
  }

  const targetPageId =
    payload.plan_page_id !== undefined ? payload.plan_page_id : target.plan_page_id ?? null;
  const targetPlacement = payload.placement_mode ?? target.placement_mode;

  let updated: IllustrationRecord | null = null;
  const next = existing.map((item) => {
    if (item.id === illustrationId) {
      const nextStatus =
        payload.action === 'reject'
          ? 'rejected'
          : payload.action === 'in_review'
            ? 'in_review'
            : 'approved';
      updated = {
        ...item,
        approval_status: nextStatus,
        is_current_approved: nextStatus === 'approved',
        plan_page_id: targetPageId,
        placement_mode: targetPlacement,
        updated_at: new Date().toISOString(),
      };
      return updated;
    }
    if (
      (payload.action === 'approve' || payload.action === 'attach_to_page') &&
      targetPageId &&
      item.plan_page_id === targetPageId &&
      item.asset_kind === target.asset_kind &&
      item.is_current_approved
    ) {
      return {
        ...item,
        is_current_approved: false,
        updated_at: new Date().toISOString(),
      };
    }
    return item;
  });

  saveLocalList(LOCAL_ILLUSTRATIONS_KEY, bookId, next);
  return updated!;
}

export async function deleteIllustrationAsset(
  accessToken: string | null,
  bookId: string,
  illustrationId: string,
): Promise<void> {
  if (accessToken) {
    await apiRequest<{ ok: boolean }>(
      `/api/books/${bookId}/illustrations/${illustrationId}`,
      { method: 'DELETE', accessToken },
    );
    return;
  }

  const existing = getLocalList<IllustrationRecord>(LOCAL_ILLUSTRATIONS_KEY, bookId);
  const target = existing.find((i) => i.id === illustrationId);
  if (!target) throw new Error('Illustration not found.');
  if (target.approval_status === 'approved' || target.is_current_approved) {
    throw new Error(
      'Approved illustrations cannot be deleted directly. Reject or supersede with a new version first.',
    );
  }
  saveLocalList(
    LOCAL_ILLUSTRATIONS_KEY,
    bookId,
    existing.filter((i) => i.id !== illustrationId),
  );
}

export async function loadIllustrationUsage(
  accessToken: string | null,
  bookId: string,
): Promise<IllustrationUsageResponse> {
  if (accessToken) {
    return apiRequest<IllustrationUsageResponse>(
      `/api/books/${bookId}/illustrations/usage`,
      { accessToken },
    );
  }
  return {
    usage: {
      userCountToday: 0,
      bookCountToday: 0,
      estimatedCostTodayUsd: 0,
      maxImagesPerUserDay: 60,
      maxImagesPerBookDay: 30,
      maxDailyImageCostUsd: 10,
    },
    provider: LOCAL_IMAGE_PROVIDER_FALLBACK,
    history: [],
  };
}
