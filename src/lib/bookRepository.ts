import type { SupabaseClient } from '@supabase/supabase-js';
import { bookCreateSchema, bookUpdateSchema, createVersionSchema } from '../../shared/bookSchemas.ts';
import { parseVersionSnapshot, SNAPSHOT_SCHEMA_VERSION_CURRENT } from '../../shared/snapshotSchema.ts';
import { apiRequest } from './apiClient.ts';
import type {
  ActivityEntry,
  BookDraftInput,
  BookRecord,
  ProjectActivityRecord,
  ProjectStatus,
  ProjectVersionRecord,
  StudioDefaults,
  VersionKind,
} from '../types/studio.ts';
import { createLocalBookRecord } from './sampleData.ts';

const LOCAL_BOOKS_KEY = 'myboo_studio_local_books_v1';
const LOCAL_ACTIVITY_KEY = 'myboo_studio_local_activity_v1';
const LOCAL_VERSIONS_KEY = 'myboo_studio_local_versions_v1';
const LOCAL_PROJECT_ACTIVITIES_KEY = 'myboo_studio_local_project_activities_v1';
const LOCAL_DEFAULTS_KEY = 'myboo_studio_defaults_v1';

export const DEFAULT_STUDIO_PREFERENCES: StudioDefaults = {
  authorName: '',
  publisherName: 'MyBoo Publishing',
  language: 'English',
  marketplace: 'Amazon.com',
  trimSize: '8.5x11',
};

function generateId(prefix = 'local'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadLocalBooks(): BookRecord[] {
  return safeReadJson<BookRecord[]>(LOCAL_BOOKS_KEY, []);
}

export function saveLocalBooks(books: BookRecord[]): void {
  safeWriteJson(LOCAL_BOOKS_KEY, books);
}

export function loadLocalActivity(): ActivityEntry[] {
  return safeReadJson<ActivityEntry[]>(LOCAL_ACTIVITY_KEY, []);
}

export function saveLocalActivity(entries: ActivityEntry[]): void {
  safeWriteJson(LOCAL_ACTIVITY_KEY, entries.slice(0, 60));
}

export function loadLocalVersions(): ProjectVersionRecord[] {
  return safeReadJson<ProjectVersionRecord[]>(LOCAL_VERSIONS_KEY, []);
}

export function saveLocalVersions(versions: ProjectVersionRecord[]): void {
  safeWriteJson(LOCAL_VERSIONS_KEY, versions);
}

export function loadLocalProjectActivities(): ProjectActivityRecord[] {
  return safeReadJson<ProjectActivityRecord[]>(LOCAL_PROJECT_ACTIVITIES_KEY, []);
}

export function saveLocalProjectActivities(entries: ProjectActivityRecord[]): void {
  safeWriteJson(LOCAL_PROJECT_ACTIVITIES_KEY, entries.slice(0, 300));
}

export function loadStudioDefaults(): StudioDefaults {
  return {
    ...DEFAULT_STUDIO_PREFERENCES,
    ...safeReadJson<Partial<StudioDefaults>>(LOCAL_DEFAULTS_KEY, {}),
  };
}

export function saveStudioDefaults(defaults: StudioDefaults): void {
  safeWriteJson(LOCAL_DEFAULTS_KEY, defaults);
}

export function clearLocalWorkspaceData(): void {
  try {
    localStorage.removeItem(LOCAL_BOOKS_KEY);
    localStorage.removeItem(LOCAL_ACTIVITY_KEY);
    localStorage.removeItem(LOCAL_VERSIONS_KEY);
    localStorage.removeItem(LOCAL_PROJECT_ACTIVITIES_KEY);
  } catch {
    // Ignore
  }
}

export function computeArchivePatch(book: BookRecord): {
  status: ProjectStatus;
  previous_status: Exclude<ProjectStatus, 'archived'>;
  is_archived: true;
} {
  const previousStatus: Exclude<ProjectStatus, 'archived'> =
    book.status === 'archived'
      ? (book.previous_status ?? 'planning')
      : book.status;

  return {
    status: 'archived',
    previous_status: previousStatus,
    is_archived: true,
  };
}

export function computeRestoreFromArchivePatch(book: BookRecord): {
  status: Exclude<ProjectStatus, 'archived'>;
  previous_status: null;
  is_archived: false;
} {
  const restoredStatus: Exclude<ProjectStatus, 'archived'> =
    book.previous_status
      ? book.previous_status
      : book.status !== 'archived'
        ? book.status
        : 'planning';

  return {
    status: restoredStatus,
    previous_status: null,
    is_archived: false,
  };
}

/**
 * Pure versioned snapshot builder (v2 envelope: book + project + pages + elements + plan).
 * Backward compatible with legacy v1 flat snapshots via parseVersionSnapshot().
 */
export function buildBookSnapshot(
  book: BookRecord,
  existingVersions: ProjectVersionRecord[],
  label: string,
  summary: string,
  kind: VersionKind = 'manual',
): ProjectVersionRecord {
  const maxVersion = existingVersions
    .filter((v) => v.book_id === book.id)
    .reduce((max, v) => Math.max(max, v.version_number), 0);
  const nextNumber = maxVersion + 1;
  const capturedAt = new Date().toISOString();

  const bookCopy: Record<string, unknown> = {
    title: book.title,
    subtitle: book.subtitle,
    description: book.description,
    target_age_group: book.target_age_group,
    language: book.language,
    category: book.category,
    book_format: book.book_format,
    interior_type: book.interior_type,
    trim_size: book.trim_size,
    target_page_count: book.target_page_count,
    paper_type: book.paper_type,
    ink_type: book.ink_type,
    bleed_config: book.bleed_config,
    target_marketplace: book.target_marketplace,
    keywords: [...book.keywords],
    author_name: book.author_name,
    publisher_name: book.publisher_name,
    isbn: book.isbn ?? null,
    status: book.status,
    previous_status: book.previous_status ?? null,
    progress_percent: book.progress_percent,
    is_archived: book.is_archived,
  };

  return {
    id: generateId('ver'),
    book_id: book.id,
    version_number: nextNumber,
    version_kind: kind,
    version_label: label.trim() || `Snapshot v${nextNumber}`,
    summary: summary.trim(),
    snapshot: {
      schema_version: SNAPSHOT_SCHEMA_VERSION_CURRENT,
      captured_at: capturedAt,
      book: bookCopy,
      project: {
        id: book.project_id ?? book.id,
        name: book.title,
        description: book.description,
        status: book.status,
        is_archived: book.is_archived,
      },
      pages: [],
      page_elements: [],
      plan: null,
    } as unknown as Partial<BookRecord>,
    created_at: capturedAt,
  };
}

function appendLocalProjectActivity(
  bookId: string,
  action: string,
  summary: string,
  metadata: Record<string, unknown> = {},
): ProjectActivityRecord {
  const entry: ProjectActivityRecord = {
    id: generateId('act'),
    book_id: bookId,
    action,
    summary,
    metadata,
    created_at: new Date().toISOString(),
  };
  const next = [entry, ...loadLocalProjectActivities()];
  saveLocalProjectActivities(next);
  return entry;
}

// =============================================================================
// BOOKS CRUD — All cloud WRITES route through Express API (Zod + rate limits)
// =============================================================================

export async function listBooks(
  client: SupabaseClient | null,
  userId: string | null,
): Promise<BookRecord[]> {
  if (client && userId) {
    const { data, error } = await client
      .from('books')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Supabase query failed: ${error.message}`);
    }
    return (data ?? []) as BookRecord[];
  }

  return loadLocalBooks();
}

export async function createBook(
  accessToken: string | null,
  draft: BookDraftInput,
): Promise<BookRecord> {
  const parsed = bookCreateSchema.safeParse(draft);
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(firstErr || 'Please check book fields and try again.');
  }

  if (accessToken) {
    const res = await apiRequest<{ book: BookRecord }>('/api/books', {
      method: 'POST',
      accessToken,
      body: parsed.data,
    });
    return res.book;
  }

  const created = createLocalBookRecord(parsed.data as BookDraftInput);
  saveLocalBooks([created, ...loadLocalBooks()]);
  appendLocalProjectActivity(
    created.id,
    'Book created',
    `${created.trim_size} · ${created.target_page_count} pages`,
    { category: created.category, format: created.book_format },
  );
  return created;
}

export async function updateBook(
  accessToken: string | null,
  id: string,
  patch: Partial<BookDraftInput>,
): Promise<BookRecord> {
  const parsed = bookUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(firstErr || 'Invalid book update fields.');
  }

  if (accessToken) {
    const res = await apiRequest<{ book: BookRecord }>(`/api/books/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      accessToken,
      body: parsed.data,
    });
    return res.book;
  }

  const existing = loadLocalBooks();
  const now = new Date().toISOString();
  let updatedRecord: BookRecord | null = null;
  const next = existing.map((b) => {
    if (b.id !== id) return b;
    updatedRecord = { ...b, ...parsed.data, updated_at: now } as BookRecord;
    return updatedRecord;
  });
  if (!updatedRecord) throw new Error('Book not found in local workspace.');
  saveLocalBooks(next);
  return updatedRecord;
}

export async function archiveBookRecord(
  accessToken: string | null,
  book: BookRecord,
): Promise<BookRecord> {
  if (accessToken) {
    const res = await apiRequest<{ book: BookRecord }>(
      `/api/books/${encodeURIComponent(book.id)}/archive`,
      { method: 'POST', accessToken },
    );
    return res.book;
  }

  const patch = computeArchivePatch(book);
  const updated = await updateBook(null, book.id, patch);
  appendLocalProjectActivity(
    book.id,
    'Book archived',
    `Previous status preserved: ${patch.previous_status}`,
    { previous_status: patch.previous_status },
  );
  return updated;
}

export async function restoreBookFromArchiveRecord(
  accessToken: string | null,
  book: BookRecord,
): Promise<BookRecord> {
  if (accessToken) {
    const res = await apiRequest<{ book: BookRecord }>(
      `/api/books/${encodeURIComponent(book.id)}/restore`,
      { method: 'POST', accessToken },
    );
    return res.book;
  }

  const patch = computeRestoreFromArchivePatch(book);
  const updated = await updateBook(null, book.id, patch);
  appendLocalProjectActivity(
    book.id,
    'Book restored',
    `Restored to status: ${patch.status}`,
    { restored_status: patch.status },
  );
  return updated;
}

export async function deleteBook(accessToken: string | null, id: string): Promise<void> {
  if (accessToken) {
    await apiRequest(`/api/books/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      accessToken,
    });
    return;
  }

  saveLocalBooks(loadLocalBooks().filter((b) => b.id !== id));
  saveLocalVersions(loadLocalVersions().filter((v) => v.book_id !== id));
  saveLocalProjectActivities(loadLocalProjectActivities().filter((a) => a.book_id !== id));
}

// =============================================================================
// PROJECT VERSIONS / SNAPSHOTS (v1 + v2 compatible)
// =============================================================================

export async function listBookVersions(
  accessToken: string | null,
  bookId: string,
): Promise<ProjectVersionRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ versions: ProjectVersionRecord[] }>(
      `/api/books/${encodeURIComponent(bookId)}/versions`,
      { accessToken },
    );
    return res.versions;
  }

  return loadLocalVersions()
    .filter((v) => v.book_id === bookId)
    .sort((a, b) => b.version_number - a.version_number);
}

export async function createBookVersion(
  accessToken: string | null,
  book: BookRecord,
  label: string,
  summary: string,
): Promise<ProjectVersionRecord> {
  const parsed = createVersionSchema.safeParse({ version_label: label, summary });
  if (!parsed.success) {
    throw new Error('Snapshot label is required.');
  }

  if (accessToken) {
    const res = await apiRequest<{ version: ProjectVersionRecord }>(
      `/api/books/${encodeURIComponent(book.id)}/versions`,
      { method: 'POST', accessToken, body: parsed.data },
    );
    return res.version;
  }

  const all = loadLocalVersions();
  const created = buildBookSnapshot(book, all, parsed.data.version_label, parsed.data.summary, 'manual');
  saveLocalVersions([created, ...all]);
  appendLocalProjectActivity(
    book.id,
    'Snapshot created',
    `v${created.version_number} · ${created.version_label}`,
    { version_id: created.id, version_number: created.version_number, schema_version: 2 },
  );
  return created;
}

export async function restoreBookVersion(
  accessToken: string | null,
  book: BookRecord,
  version: ProjectVersionRecord,
): Promise<{ book: BookRecord; recoveryVersion: ProjectVersionRecord }> {
  // Validate snapshot integrity client-side before sending/restoring
  const parsedSnap = parseVersionSnapshot(version.snapshot);

  if (accessToken) {
    const res = await apiRequest<{ book: BookRecord; recovery_version: ProjectVersionRecord }>(
      `/api/books/${encodeURIComponent(book.id)}/versions/${encodeURIComponent(version.id)}/restore`,
      { method: 'POST', accessToken },
    );
    return {
      book: res.book,
      recoveryVersion: res.recovery_version,
    };
  }

  const existingVersions = loadLocalVersions();
  const recoveryVersion = buildBookSnapshot(
    book,
    existingVersions,
    `Pre-restore recovery (before v${version.version_number})`,
    'Automatically saved before restoring an earlier snapshot.',
    'auto_recovery',
  );
  saveLocalVersions([recoveryVersion, ...existingVersions]);

  const snap = parsedSnap.bookFields as Partial<BookRecord>;
  const restored = await updateBook(null, book.id, {
    title: snap.title ?? book.title,
    subtitle: snap.subtitle ?? book.subtitle,
    description: snap.description ?? book.description,
    target_age_group: snap.target_age_group ?? book.target_age_group,
    language: snap.language ?? book.language,
    category: snap.category ?? book.category,
    book_format: snap.book_format ?? book.book_format,
    interior_type: snap.interior_type ?? book.interior_type,
    trim_size: snap.trim_size ?? book.trim_size,
    target_page_count: snap.target_page_count ?? book.target_page_count,
    paper_type: snap.paper_type ?? book.paper_type,
    ink_type: snap.ink_type ?? book.ink_type,
    bleed_config: snap.bleed_config ?? book.bleed_config,
    target_marketplace: snap.target_marketplace ?? book.target_marketplace,
    keywords: Array.isArray(snap.keywords) ? [...snap.keywords] : [...book.keywords],
    author_name: snap.author_name ?? book.author_name,
    publisher_name: snap.publisher_name ?? book.publisher_name,
    isbn: snap.isbn !== undefined ? snap.isbn : book.isbn,
    status: snap.status ?? book.status,
    previous_status: snap.previous_status ?? null,
    progress_percent: snap.progress_percent ?? book.progress_percent,
    is_archived: snap.is_archived ?? book.is_archived,
  });

  appendLocalProjectActivity(
    book.id,
    'Snapshot restored',
    `Restored v${version.version_number} (${version.version_label}) · Recovery saved as v${recoveryVersion.version_number}`,
    {
      restored_version_id: version.id,
      recovery_version_id: recoveryVersion.id,
      schema_version: parsedSnap.schemaVersion,
    },
  );

  return { book: restored, recoveryVersion };
}

// =============================================================================
// PROJECT ACTIVITIES
// =============================================================================

export async function listBookActivities(
  accessToken: string | null,
  bookId: string,
): Promise<ProjectActivityRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ activities: ProjectActivityRecord[] }>(
      `/api/books/${encodeURIComponent(bookId)}/activities`,
      { accessToken },
    );
    return res.activities;
  }

  return loadLocalProjectActivities()
    .filter((a) => a.book_id === bookId)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export async function recordBookActivity(
  accessToken: string | null,
  bookId: string,
  action: string,
  summary: string,
  metadata: Record<string, unknown> = {},
): Promise<ProjectActivityRecord | null> {
  if (accessToken) {
    try {
      const res = await apiRequest<{ activity: ProjectActivityRecord }>(
        `/api/books/${encodeURIComponent(bookId)}/activities`,
        { method: 'POST', accessToken, body: { action, summary, metadata } },
      );
      return res.activity;
    } catch {
      return null;
    }
  }

  return appendLocalProjectActivity(bookId, action, summary, metadata);
}
