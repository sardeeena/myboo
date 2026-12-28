import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityEntry, BookDraftInput, BookRecord, StudioDefaults } from '../types/studio.ts';
import { createLocalBookRecord } from './sampleData.ts';

const LOCAL_BOOKS_KEY = 'myboo_studio_local_books_v1';
const LOCAL_ACTIVITY_KEY = 'myboo_studio_local_activity_v1';
const LOCAL_DEFAULTS_KEY = 'myboo_studio_defaults_v1';

export const DEFAULT_STUDIO_PREFERENCES: StudioDefaults = {
  authorName: '',
  publisherName: 'MyBoo Publishing',
  language: 'English',
  marketplace: 'Amazon.com',
  trimSize: '8.5x11',
};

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
  safeWriteJson(LOCAL_ACTIVITY_KEY, entries.slice(0, 40));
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
  } catch {
    // Ignore
  }
}

/**
 * Isolated repository operations so database queries are never scattered in UI components.
 */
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
  if (client && userId) {
    const { data: project, error: projectErr } = await client
      .from('projects')
      .insert({
        user_id: userId,
        name: draft.title,
        description: draft.description,
        status: draft.status,
        is_archived: draft.is_archived,
      })
      .select('id')
      .single();

    if (projectErr || !project) {
      throw new Error(projectErr?.message || 'Unable to create project record in Supabase.');
    }

    const { data, error } = await client
      .from('books')
      .insert({
        ...draft,
        project_id: project.id,
        user_id: userId,
      })
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to create book record in Supabase.');
    }

    return data as BookRecord;
  }

  const created = createLocalBookRecord(draft);
  const next = [created, ...loadLocalBooks()];
  saveLocalBooks(next);
  return created;
}

export async function updateBook(
  client: SupabaseClient | null,
  userId: string | null,
  id: string,
  patch: Partial<BookDraftInput>,
): Promise<BookRecord> {
  if (client && userId) {
    const { data, error } = await client
      .from('books')
      .update(patch)
      .eq('id', id)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to update book record in Supabase.');
    }

    return data as BookRecord;
  }

  const existing = loadLocalBooks();
  const now = new Date().toISOString();
  let updatedRecord: BookRecord | null = null;
  const next = existing.map((b) => {
    if (b.id !== id) return b;
    updatedRecord = { ...b, ...patch, updated_at: now };
    return updatedRecord;
  });

  if (!updatedRecord) {
    throw new Error('Book not found in local workspace.');
  }

  saveLocalBooks(next);
  return updatedRecord;
}

export async function deleteBook(
  client: SupabaseClient | null,
  userId: string | null,
  id: string,
): Promise<void> {
  if (client && userId) {
    const { error } = await client.from('books').delete().eq('id', id).eq('user_id', userId);
    if (error) {
      throw new Error(error.message);
    }
    return;
  }

  const next = loadLocalBooks().filter((b) => b.id !== id);
  saveLocalBooks(next);
}
