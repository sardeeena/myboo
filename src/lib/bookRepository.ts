import type { SupabaseClient } from '@supabase/supabase-js';
import { bookCreateSchema, bookUpdateSchema, createVersionSchema } from '../../shared/bookSchemas.ts';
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

/** Pure helper shared with automated tests for archive status preservation. */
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

/** Pure helper shared with automated tests for restoring previous book status. */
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

/** Pure snapshot builder for creating version records deterministically. */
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

  return {
    id: generateId('ver'),
    book_id: book.id,
    version_number: nextNumber,
    version_kind: kind,
    version_label: label.trim() || `Snapshot v${nextNumber}`,
    summary: summary.trim(),
    snapshot: {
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
    },
    created_at: new Date().toISOString(),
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
// BOOKS CRUD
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
  client: SupabaseClient | null,
  userId: string | null,
  draft: BookDraftInput,
): Promise<BookRecord> {
  const parsed = bookCreateSchema.safeParse(draft);
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(firstErr || 'Please check book fields and try again.');
  }

  if (client && userId) {
    // Atomic RPC creates project + book + initial project_activity in one DB transaction
    const { data, error } = await client.rpc('create_book_with_project', {
      p_book: parsed.data,
    });

    if (error || !data) {
      throw new Error(error?.message || 'Unable to create book atomically in Supabase.');
    }

    return data as BookRecord;
  }

  const created = createLocalBookRecord(parsed.data as BookDraftInput);
  const next = [created, ...loadLocalBooks()];
  saveLocalBooks(next);
  appendLocalProjectActivity(
    created.id,
    'Book created',
    `${created.trim_size} · ${created.target_page_count} pages`,
    { category: created.category, format: created.book_format },
  );
  return created;
}

export async function updateBook(
  client: SupabaseClient | null,
  userId: string | null,
  id: string,
  patch: Partial<BookDraftInput>,
): Promise<BookRecord> {
  const parsed = bookUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(firstErr || 'Invalid book update fields.');
  }

  if (client && userId) {
    const { data, error } = await client
      .from('books')
      .update(parsed.data)
      .eq('id', id)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to update book record in Supabase.');
    }

    const updated = data as BookRecord;
    if (parsed.data.title || parsed.data.description !== undefined || parsed.data.status) {
      await client
        .from('projects')
        .update({
          ...(parsed.data.title ? { name: parsed.data.title } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
        })
        .eq('id', updated.project_id)
        .eq('user_id', userId);
    }

    return updated;
  }

  const existing = loadLocalBooks();
  const now = new Date().toISOString();
  let updatedRecord: BookRecord | null = null;
  const next = existing.map((b) => {
    if (b.id !== id) return b;
    updatedRecord = { ...b, ...parsed.data, updated_at: now } as BookRecord;
    return updatedRecord;
  });

  if (!updatedRecord) {
    throw new Error('Book not found in local workspace.');
  }

  saveLocalBooks(next);
  return updatedRecord;
}

export async function archiveBookRecord(
  client: SupabaseClient | null,
  userId: string | null,
  book: BookRecord,
): Promise<BookRecord> {
  if (client && userId) {
    const { data, error } = await client.rpc('archive_book', { p_book_id: book.id });
    if (error || !data) {
      throw new Error(error?.message || 'Unable to archive book.');
    }
    return data as BookRecord;
  }

  const patch = computeArchivePatch(book);
  const updated = await updateBook(null, null, book.id, patch);
  appendLocalProjectActivity(
    book.id,
    'Book archived',
    `Previous status preserved: ${patch.previous_status}`,
    { previous_status: patch.previous_status },
  );
  return updated;
}

export async function restoreBookFromArchiveRecord(
  client: SupabaseClient | null,
  userId: string | null,
  book: BookRecord,
): Promise<BookRecord> {
  if (client && userId) {
    const { data, error } = await client.rpc('restore_book_from_archive', { p_book_id: book.id });
    if (error || !data) {
      throw new Error(error?.message || 'Unable to restore book.');
    }
    return data as BookRecord;
  }

  const patch = computeRestoreFromArchivePatch(book);
  const updated = await updateBook(null, null, book.id, patch);
  appendLocalProjectActivity(
    book.id,
    'Book restored',
    `Restored to status: ${patch.status}`,
    { restored_status: patch.status },
  );
  return updated;
}

export async function deleteBook(
  client: SupabaseClient | null,
  userId: string | null,
  id: string,
): Promise<void> {
  if (client && userId) {
    const { data: deleted, error } = await client
      .from('books')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
      .select('id, project_id')
      .single();
    if (error) {
      throw new Error(error.message);
    }
    if (deleted?.project_id) {
      const { count } = await client
        .from('books')
        .select('id', { count: 'exact', head: true })
        .eq('project_id', deleted.project_id)
        .eq('user_id', userId);
      if (count === 0) {
        await client.from('projects').delete().eq('id', deleted.project_id).eq('user_id', userId);
      }
    }
    return;
  }

  saveLocalBooks(loadLocalBooks().filter((b) => b.id !== id));
  saveLocalVersions(loadLocalVersions().filter((v) => v.book_id !== id));
  saveLocalProjectActivities(loadLocalProjectActivities().filter((a) => a.book_id !== id));
}

// =============================================================================
// PROJECT VERSIONS / SNAPSHOTS
// =============================================================================

export async function listBookVersions(
  client: SupabaseClient | null,
  userId: string | null,
  bookId: string,
): Promise<ProjectVersionRecord[]> {
  if (client && userId) {
    const { data, error } = await client
      .from('project_versions')
      .select('*')
      .eq('book_id', bookId)
      .eq('user_id', userId)
      .order('version_number', { ascending: false });

    if (error) {
      throw new Error(error.message);
    }
    return (data ?? []) as ProjectVersionRecord[];
  }

  return loadLocalVersions()
    .filter((v) => v.book_id === bookId)
    .sort((a, b) => b.version_number - a.version_number);
}

export async function createBookVersion(
  client: SupabaseClient | null,
  userId: string | null,
  book: BookRecord,
  label: string,
  summary: string,
): Promise<ProjectVersionRecord> {
  const parsed = createVersionSchema.safeParse({ version_label: label, summary });
  if (!parsed.success) {
    throw new Error('Snapshot label is required.');
  }

  if (client && userId) {
    const { data, error } = await client.rpc('create_book_version', {
      p_book_id: book.id,
      p_version_label: parsed.data.version_label,
      p_summary: parsed.data.summary,
      p_version_kind: 'manual',
    });

    if (error || !data) {
      throw new Error(error?.message || 'Could not create snapshot.');
    }
    return data as ProjectVersionRecord;
  }

  const all = loadLocalVersions();
  const created = buildBookSnapshot(book, all, parsed.data.version_label, parsed.data.summary, 'manual');
  saveLocalVersions([created, ...all]);
  appendLocalProjectActivity(
    book.id,
    'Snapshot created',
    `v${created.version_number} · ${created.version_label}`,
    { version_id: created.id, version_number: created.version_number },
  );
  return created;
}

export async function restoreBookVersion(
  client: SupabaseClient | null,
  userId: string | null,
  book: BookRecord,
  version: ProjectVersionRecord,
): Promise<{ book: BookRecord; recoveryVersion: ProjectVersionRecord }> {
  if (client && userId) {
    const { data, error } = await client.rpc('restore_book_version', {
      p_book_id: book.id,
      p_version_id: version.id,
    });
    if (error || !data) {
      throw new Error(error?.message || 'Could not restore snapshot.');
    }
    return {
      book: data.book as BookRecord,
      recoveryVersion: data.recovery_version as ProjectVersionRecord,
    };
  }

  // Save automatic recovery snapshot of the current state before restoring
  const existingVersions = loadLocalVersions();
  const recoveryVersion = buildBookSnapshot(
    book,
    existingVersions,
    `Pre-restore recovery (before v${version.version_number})`,
    'Automatically saved before restoring an earlier snapshot.',
    'auto_recovery',
  );
  saveLocalVersions([recoveryVersion, ...existingVersions]);

  const snap = version.snapshot;
  const restored = await updateBook(null, null, book.id, {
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
    keywords: snap.keywords ? [...snap.keywords] : [...book.keywords],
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
    },
  );

  return { book: restored, recoveryVersion };
}

// =============================================================================
// PROJECT ACTIVITIES
// =============================================================================

export async function listBookActivities(
  client: SupabaseClient | null,
  userId: string | null,
  bookId: string,
): Promise<ProjectActivityRecord[]> {
  if (client && userId) {
    const { data, error } = await client
      .from('project_activities')
      .select('*')
      .eq('book_id', bookId)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      throw new Error(error.message);
    }
    return (data ?? []) as ProjectActivityRecord[];
  }

  return loadLocalProjectActivities()
    .filter((a) => a.book_id === bookId)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export async function recordBookActivity(
  client: SupabaseClient | null,
  userId: string | null,
  bookId: string,
  action: string,
  summary: string,
  metadata: Record<string, unknown> = {},
): Promise<ProjectActivityRecord | null> {
  if (client && userId) {
    const { data, error } = await client
      .from('project_activities')
      .insert({
        book_id: bookId,
        user_id: userId,
        action,
        summary,
        metadata,
      })
      .select('*')
      .single();
    if (error) return null;
    return data as ProjectActivityRecord;
  }

  return appendLocalProjectActivity(bookId, action, summary, metadata);
}
