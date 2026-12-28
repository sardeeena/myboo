# MyBoo Book Studio

**MyBoo Book Studio** is a modular, production-oriented children's book publishing workstation built for independent authors and educational imprints preparing print-ready titles for Amazon KDP.

Workflow: **Research → Plan → Write → Illustrate → Design → Validate → Export → Publish**

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4
- **Backend:** Node.js 22+ & Express (`server.ts` / `server/app.ts`)
- **Database, Auth & Storage:** **Supabase** (PostgreSQL with RLS across 26 tables, Supabase Auth, private Storage buckets `book-assets` and `book-exports`)
- **AI Text & Image Adapters:** Server-side `@google/genai` (Interactions API) behind provider-independent interfaces — **zero browser API keys**, **zero Firebase**

## Implemented Phases

- **Phase 1 — Foundation:** Multi-book Dashboard, My Books CRUD, Settings, Supabase Auth + local development fallback mode.
- **Phase 2 — Book Management:** Book Workspace (Overview, KDP Specifications with live cover/spine preview, Version History with v2 full snapshots, Activity log).
- **Phase 3 — Research Lab & Book Planner:** Sourced research records & collections, structured outlines, and server-enforced AI Writer approval gate.
- **Phase 4 — AI Writer:** Provider-independent structured drafting, Continuity Bible, non-destructive versioned drafts, readability/safety checks, and atomic sync to `book_pages` / `page_elements`.
- **Phase 5 — Illustration Lab:**
  - Standalone asset library with search, filters, collections, and side-by-side comparison.
  - 7 curated publishing style presets + book-level style profiles (immutable snapshots on saved assets).
  - Versioned character visual references linked to Phase 4 Continuity Bible.
  - Secure manual upload (PNG/JPEG/WebP, magic-byte inspection, MIME mismatch rejection, dimensions, SHA-256 duplicate detection).
  - Optional paid server-side image generation adapter (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-3`) with honest cost, capability, and licensing notices.
  - Automated technical QC separated from human review checks, approve/attach-to-page (`element_type: 'image'`, never overwriting text layers), and safe delete protections (refuses approved assets).
- **Phase 6 — Page Designer:**
  - Interactive 3-panel layout editor (`Pages` thumbnails & bulk ops, `Design Canvas` in real `72 pt/in` trim geometry with zoom/fit/pan/rulers/grid/snap/bleed/gutter, `Inspector` with Style/Page/Layers/KDP tabs).
  - 16 independently editable structured elements (never flattened) with text overflow warnings.
  - Illustration Lab asset picker preserving provenance, version refs, and private signed URLs.
  - 11 built-in reusable page templates + save/reuse custom layouts, bounded undo/redo, debounced autosave with crash recovery, optimistic concurrency conflict resolution (`409`), and immutable `page_versions` history.
- **Phase 7 — Cover Studio & PDF Production:**
  - Interactive wraparound cover editor (back + left hinge + spine + right hinge + front) using exact KDP cover geometry, spine-width formulas, bleed/fold/safe/barcode overlays, Illustration Lab artwork picker, optimistic concurrency (`409`), and immutable `cover_versions` with `auto_recovery` restore.
  - Pure-TypeScript server-side vector PDF export engine (`pdf-lib`) generating print-ready Interior and Wraparound Cover PDFs with accurate `MediaBox`/`TrimBox`/`BleedBox`, alternating odd/even gutters, embedded PNG/JPEG artwork, optional proof guides, and SHA-256 checksums.
  - Cloud exports upload to private `book-exports` storage with signed URLs; `POST /api/exports/local-pdf` streams real binary PDFs only in unconfigured local dev mode (returns `403` when Supabase is configured).

## Local Development

```bash
npm ci
cp .env.example .env   # Optional: add Supabase & AI keys for cloud mode
npm test               # Run unit & mocked Express API tests
npm run lint           # TypeScript strict check (tsc --noEmit)
npm run build          # Production build (vite build && esbuild server.ts)
npm run dev            # Start Express + Vite dev server on port 3000
```

Without Supabase credentials, the studio runs honestly in **Local Development Mode** using browser `localStorage` (manual image upload works locally; AI image generation requires Supabase sign-in and a paid server-side image provider key).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Supabase Setup & Migrations (`0001`–`0007`)](docs/SUPABASE_SETUP.md)
