import {
  researchCollectionCreateSchema,
  researchRecordCreateSchema,
  researchRecordUpdateSchema,
} from '../../shared/bookSchemas.ts';
import { apiRequest } from './apiClient.ts';
import type {
  ResearchCollectionRecord,
  ResearchRecord,
} from '../types/phase3.ts';

const LOCAL_RESEARCH_KEY = 'myboo_studio_local_research_v1';
const LOCAL_COLLECTIONS_KEY = 'myboo_studio_local_research_collections_v1';

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export async function listResearchCollections(
  accessToken: string | null,
  bookId: string,
): Promise<ResearchCollectionRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ collections: ResearchCollectionRecord[] }>(
      `/api/books/${encodeURIComponent(bookId)}/research/collections`,
      { accessToken },
    );
    return res.collections;
  }
  return readJson<ResearchCollectionRecord[]>(LOCAL_COLLECTIONS_KEY, []).filter(
    (c) => c.book_id === bookId,
  );
}

export async function createResearchCollection(
  accessToken: string | null,
  bookId: string,
  input: { name: string; description: string },
): Promise<ResearchCollectionRecord> {
  const parsed = researchCollectionCreateSchema.safeParse({ ...input, book_id: bookId });
  if (!parsed.success) {
    throw new Error('Collection name is required.');
  }

  if (accessToken) {
    const res = await apiRequest<{ collection: ResearchCollectionRecord }>(
      `/api/books/${encodeURIComponent(bookId)}/research/collections`,
      { method: 'POST', accessToken, body: parsed.data },
    );
    return res.collection;
  }

  const now = new Date().toISOString();
  const created: ResearchCollectionRecord = {
    id: uid('col'),
    book_id: bookId,
    name: parsed.data.name,
    description: parsed.data.description,
    created_at: now,
    updated_at: now,
  };
  writeJson(LOCAL_COLLECTIONS_KEY, [created, ...readJson<ResearchCollectionRecord[]>(LOCAL_COLLECTIONS_KEY, [])]);
  return created;
}

export async function listResearchRecords(
  accessToken: string | null,
  bookId: string,
): Promise<ResearchRecord[]> {
  if (accessToken) {
    const res = await apiRequest<{ records: ResearchRecord[] }>(
      `/api/books/${encodeURIComponent(bookId)}/research`,
      { accessToken },
    );
    return res.records;
  }
  return readJson<ResearchRecord[]>(LOCAL_RESEARCH_KEY, [])
    .filter((r) => r.book_id === bookId)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
}

export async function createResearchRecord(
  accessToken: string | null,
  bookId: string,
  input: Omit<ResearchRecord, 'id' | 'user_id' | 'created_at' | 'updated_at'>,
): Promise<ResearchRecord> {
  const parsed = researchRecordCreateSchema.safeParse({ ...input, book_id: bookId });
  if (!parsed.success) {
    const msg = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(msg || 'Invalid research record.');
  }

  if (accessToken) {
    const res = await apiRequest<{ record: ResearchRecord }>(
      `/api/books/${encodeURIComponent(bookId)}/research`,
      { method: 'POST', accessToken, body: parsed.data },
    );
    return res.record;
  }

  const now = new Date().toISOString();
  const created: ResearchRecord = {
    id: uid('res'),
    book_id: bookId,
    collection_id: parsed.data.collection_id ?? null,
    topic: parsed.data.topic,
    record_type: parsed.data.record_type,
    source_kind: parsed.data.source_kind,
    source_title: parsed.data.source_title,
    source_url: parsed.data.source_url ?? null,
    source_author: parsed.data.source_author,
    retrieved_at: parsed.data.retrieved_at ?? null,
    confidence: parsed.data.confidence,
    notes: parsed.data.notes,
    content: parsed.data.content,
    created_at: now,
    updated_at: now,
  };
  writeJson(LOCAL_RESEARCH_KEY, [created, ...readJson<ResearchRecord[]>(LOCAL_RESEARCH_KEY, [])]);
  return created;
}

export async function updateResearchRecord(
  accessToken: string | null,
  bookId: string,
  recordId: string,
  patch: Partial<Omit<ResearchRecord, 'id' | 'book_id' | 'user_id' | 'created_at' | 'updated_at'>>,
): Promise<ResearchRecord> {
  const parsed = researchRecordUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    const msg = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    throw new Error(msg || 'Invalid research update.');
  }

  if (accessToken) {
    const res = await apiRequest<{ record: ResearchRecord }>(
      `/api/books/${encodeURIComponent(bookId)}/research/${encodeURIComponent(recordId)}`,
      { method: 'PATCH', accessToken, body: parsed.data },
    );
    return res.record;
  }

  const now = new Date().toISOString();
  const existing = readJson<ResearchRecord[]>(LOCAL_RESEARCH_KEY, []);
  let updated: ResearchRecord | null = null;
  const next = existing.map((r) => {
    if (r.id !== recordId || r.book_id !== bookId) return r;
    updated = { ...r, ...parsed.data, updated_at: now } as ResearchRecord;
    return updated;
  });
  if (!updated) throw new Error('Research record not found.');
  writeJson(LOCAL_RESEARCH_KEY, next);
  return updated;
}

export async function deleteResearchRecord(
  accessToken: string | null,
  bookId: string,
  recordId: string,
): Promise<void> {
  if (accessToken) {
    await apiRequest(
      `/api/books/${encodeURIComponent(bookId)}/research/${encodeURIComponent(recordId)}`,
      { method: 'DELETE', accessToken },
    );
    return;
  }
  const next = readJson<ResearchRecord[]>(LOCAL_RESEARCH_KEY, []).filter(
    (r) => !(r.id === recordId && r.book_id === bookId),
  );
  writeJson(LOCAL_RESEARCH_KEY, next);
}

export async function requestResearchAssistance(
  accessToken: string | null,
  bookId: string,
): Promise<never> {
  if (!accessToken) {
    throw new Error(
      'AI research assistance requires a configured server-side AI provider (GEMINI_API_KEY) and signed-in Supabase session. Manual research works fully offline without any paid API.',
    );
  }
  await apiRequest(`/api/books/${encodeURIComponent(bookId)}/research/assist`, {
    method: 'POST',
    accessToken,
  });
  throw new Error('AI research assistance is not enabled yet.');
}
