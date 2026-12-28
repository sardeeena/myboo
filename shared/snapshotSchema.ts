import { z } from 'zod';

/**
 * Versioned Snapshot Schema (v1 legacy book row, v2 full publishing project snapshot).
 * Prepares MyBoo Book Studio for Phase 4–6 page content, elements, and layouts
 * while remaining backward-compatible with Phase 2 v1 snapshots.
 */

export const SNAPSHOT_SCHEMA_VERSION_CURRENT = 2;

export const snapshotV2Schema = z.object({
  schema_version: z.literal(2),
  captured_at: z.string(),
  book: z.record(z.string(), z.unknown()),
  project: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      status: z.string().optional(),
      is_archived: z.boolean().optional(),
    })
    .optional(),
  pages: z.array(z.record(z.string(), z.unknown())).default([]),
  page_elements: z.array(z.record(z.string(), z.unknown())).default([]),
  plan: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type SnapshotV2 = z.infer<typeof snapshotV2Schema>;

/**
 * Normalizes any legacy v1 (flat book object) or v2 snapshot into a validated
 * book-fields map plus schema version. Throws if corrupted/invalid.
 */
export function parseVersionSnapshot(raw: unknown): {
  schemaVersion: 1 | 2;
  bookFields: Record<string, unknown>;
  pages: Record<string, unknown>[];
  pageElements: Record<string, unknown>[];
  plan: Record<string, unknown> | null;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Snapshot payload is corrupted or empty.');
  }

  const record = raw as Record<string, unknown>;
  if (record.schema_version === 2) {
    const parsed = snapshotV2Schema.safeParse(record);
    if (!parsed.success) {
      throw new Error('Snapshot v2 failed schema validation.');
    }
    const title = parsed.data.book.title;
    if (typeof title !== 'string' || !title.trim()) {
      throw new Error('Snapshot v2 is missing a valid book title.');
    }
    return {
      schemaVersion: 2,
      bookFields: parsed.data.book,
      pages: parsed.data.pages,
      pageElements: parsed.data.page_elements,
      plan: parsed.data.plan ?? null,
    };
  }

  // Legacy Phase 2 v1 flat book snapshot
  if (typeof record.title !== 'string' || !record.title.trim()) {
    throw new Error('Legacy snapshot is missing a valid book title.');
  }
  return {
    schemaVersion: 1,
    bookFields: record,
    pages: [],
    pageElements: [],
    plan: null,
  };
}
