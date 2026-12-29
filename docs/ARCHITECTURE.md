# MyBoo Book Studio — Architecture

## Overview

MyBoo Book Studio is a modular children's book publishing workstation built for independent authors and educational imprints preparing print-ready titles for Amazon KDP.

Workflow stages: **Research → Plan → Write → Illustrate → Design → Validate → Export → Publish**.

## Core Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4.
- **Backend**: Node.js 22+ & Express (`server.ts` / `server/app.ts`), serving API routes under `/api/*` and Vite middleware in development (or compiled static assets in production).
- **Cloud Database, Auth & Storage**: Supabase (PostgreSQL with RLS, Supabase Auth, private Supabase Storage buckets `book-assets` and `book-exports`). Zero Firebase dependencies.
- **Validation & Safety**: Shared `zod` schemas (`shared/bookSchemas.ts`, `shared/snapshotSchema.ts`), `express-rate-limit` on Express write routes, owner-scoped RLS + composite FKs on every user table, Bearer JWT verification on all authenticated cloud writes.
- **KDP Specification Engine**: Versioned ruleset in `shared/kdpSpecs.ts` recording ruleset version, verification date, official KDP reference URLs, exact per-trim/per-format/per-ink-paper limits, gutter margins, bleed, and cover/spine geometry.

## Key Modules

- **Phase 1 — Foundation**: Dashboard, My Books CRUD, Settings, Supabase client/server integration, local development fallback mode.
- **Phase 2 — Book Management**: Book Workspace (Overview, Specifications with live cover/spine preview, Version History with v2 full snapshots & auto-recovery restore, Activity log), unsaved-change guards.
- **Phase 3 — Research Lab & Book Planner**:
  - `src/modules/ResearchLabView.tsx`: 8 categories, explicit provenance (`sourced_fact`, `user_provided`, `ai_estimate`, `ai_suggestion`), collections, structured competitor comparison table, citation URL validation, honest AI assist trigger, Markdown/JSON export.
  - `src/modules/BookPlannerView.tsx`: Concept, Learning Objectives, Sections with page allocations, Activity Mix & KDP consistency summary, Page-by-Page Outline (CRUD, reorder, duplicate, bulk edit, auto-renumbering), and server-enforced **AI Writer Approval Gate** (`GET /api/books/:id/plan/approval-check`).
- **Phase 4 — AI Writer**:
  - `server/providers.ts`: Provider-independent `TextProviderAdapter` with `GeminiTextProviderAdapter` using `@google/genai` `ai.interactions.create` (`store: false`, structured JSON schema, default `gemini-helium` with deprecated-model guard).
  - `shared/writerSchemas.ts` & `shared/contentSafety.ts`: Shared Zod schemas, Flesch-Kincaid reading metrics, children's content safety validator (hard errors block acceptance; honest human-review / fact-check disclaimers), and deterministic KDP-margin-aware `convertWriterContentToPageElements`.
  - `server/writerService.ts` & `src/modules/AIWriterView.tsx`: Server-enforced approval gate, page/section membership verification, Continuity Bible prompt injection, immutable versioned drafts (`writer_drafts`), controlled sequential section batching (max 5 pages), usage/spending/rate limits, and atomic `accept_writer_draft_to_page` sync into `book_pages` + `page_elements`.
- **Phase 5 — Illustration Lab**:
  - `server/providers.ts`: Provider-independent `ImageProviderAdapter` with `GeminiImageProviderAdapter` (Interactions API, `store: false`, bounded retries, binary response verification) and `UnconfiguredImageProviderAdapter`.
  - `shared/illustrationSchemas.ts` & `shared/illustrationQc.ts`: Zod schemas, 7 curated style presets, structured prompt composer, pure binary PNG/JPEG/WebP magic-byte & dimension inspector, automated technical QC separated from subjective human review, and deterministic KDP bleed/margin-aware `convertIllustrationToPageElement` (`z_index: 0` behind text).
  - `server/illustrationService.ts` & `src/modules/IllustrationLabView.tsx`: Safe UUID-scoped Storage paths, SHA-256 duplicate checks, daily image/cost limits, non-destructive asset versioning with frozen `style_snapshot`, versioned character visual references linked to the Continuity Bible, side-by-side comparison, private signed URLs, and safe delete protections (refuses approved assets).
- **Phase 6 — Page Designer**:
  - `shared/pageDesignerSchemas.ts` & `shared/pageTemplates.ts`: Deterministic PDF-point coordinate system (`72 pt/in`, origin at trim box top-left, bleed in negative coords), odd/recto vs even/verso gutter geometry, snapping, alignment/distribution, layer ordering, text overflow estimation, KDP-aware layout validation (preserving `KDP_RULESET_METADATA` and official Previewer disclaimer), snapshot diffing, and 11 built-in reusable structured page templates.
  - `src/modules/PageDesignerView.tsx`, `ElementRenderer.tsx`, `InspectorPanel.tsx`: 3-panel interactive studio (Pages thumbnails + multi-select/bulk ops, Canvas with zoom/fit/pan/rulers/grid/bleed/margins/drag/resize/rotate/inline edit, Properties Inspector with Style/Page/Layers/KDP tabs), 16 independently editable structured elements (never flattened), Illustration Lab asset picker preserving provenance via signed URLs, bounded undo/redo (`src/lib/historyStack.ts`), debounced autosave with local crash recovery, optimistic concurrency conflict resolution (`409 revision_conflict`), and immutable `page_versions` drawer.
- **Cover Studio (Pre-Flight Production Workflow)**:
  - `shared/coverSchemas.ts` & `src/modules/CoverStudioView.tsx`: Deterministic wraparound cover spread coordinate system (`72 pt/in`, origin top-left of full spread), formula-driven spine width & min-page spine-text rules from `shared/kdpSpecs.ts`, bleed/fold/hinge/safe/barcode safety overlays, editable text/shape/image layers (never flattened), Illustration Lab picker, optimistic concurrency (`409 revision_conflict`), and immutable `cover_versions` with `auto_recovery` restore.
- **Phase 7 — Quality Control**:
  - `shared/qcSchemas.ts` & `shared/qcEngine.ts`: Composes all existing authoritative validators (`evaluateKdpSpecs`, `validateChildrenContent`, `validateIllustrationAsset`, `validatePageLayout`, `validateCoverDesign`, and `findUnsupportedGlyphs`) into a single deterministic quality evaluation producing `ready` / `ready_with_warnings` / `blocked` status with explicit blocking reasons.
  - `src/modules/QualityControlView.tsx` & `src/lib/qcRepository.ts`: Book-wide dashboard, configurable validation profiles, review/dismiss (with reason)/resolve/reopen workflows, immutable sequential `validation_reports` history, and server-side AI improvement proposals (`qc_suggestions`) requiring explicit human approval (never auto-applied).
- **Phase 8 — PDF Production**:
  - `shared/pdfProductionSchemas.ts`, `server/productionService.ts`, `server/pdfEngine.ts`, `server/pdfUnicode.ts`, `server/pdfPreflight.ts`, & `src/modules/PdfProductionView.tsx`: Deterministic server-side vector PDF production workflow (`Quality Control → Production Config → Interior PDF → Cover PDF → Preflight → Final Export`). Uses `pdf-lib` + `@pdf-lib/fontkit` + `bidi-js` with bundled Unicode TTF fonts (`server/assets/fonts/`), supports `ltr`/`rtl` mirrored interior gutters, deterministic timestamps for byte-identical repeated exports, and explicitly throws `PdfUnsupportedTextError` (HTTP `422`) instead of stripping glyphs.
  - Binary preflight inspects actual generated PDF bytes (`MediaBox`/`TrimBox`/`BleedBox`, page count, embedded fonts, blank pages, skipped images, config consistency) and classifies findings into `error`, `warning`, `info`, and `human_review`.
  - Server-enforced approval gate (`GET /overview`, `PUT /config`, `POST /approve`, `POST /exports` with `mode: 'proof' | 'final'`, `GET /exports/:exportId/download`) requires valid KDP specs, fresh clean QC, and explicit human approval matching the canonical SHA-256 `source_fingerprint`. Stale approvals and outdated historical exports are detected automatically. Cloud mode uses private `book-exports` storage; `POST /api/exports/local-pdf` streams real PDFs only when Supabase is NOT configured (`403` otherwise).

## Migrations

1. `supabase/migrations/0001_initial_schema.sql` — initial normalized schema, triggers, RLS, storage buckets.
2. `supabase/migrations/0002_hardening_and_phase2.sql` — cross-user FKs, archive status preservation, atomic RPCs, activities.
3. `supabase/migrations/0003_integrity_storage_and_phase3.sql` — cross-book composite FKs, `owns_book_storage_path`, atomic `update_book_with_project`, immutable v2 `project_versions`, `research_collections`, extended `research_records`, `book_plans`, `book_plan_approvals`, and `transition_book_plan_approval`.
4. `supabase/migrations/0004_phase4_ai_writer.sql` — `book_pages.plan_page_id`, extended append-only `ai_generations` ledger, `book_continuity`, immutable `writer_drafts`, and atomic `accept_writer_draft_to_page` RPC.
5. `supabase/migrations/0005_phase5_illustration_lab.sql` — `illustration_collections`, `illustration_styles`, immutable versioned `character_visual_references`, extended `illustrations` with safe DELETE policy, and atomic `approve_character_reference` / `accept_illustration_to_page` RPCs.
6. `supabase/migrations/0006_phase6_page_designer.sql` — extends `book_pages` (`revision_number`, dimensions, bleed, validation report), `page_elements` (16 element types, `visible`, `group_id`, `name`, composite `illustration_id` FK), `templates`, adds immutable `page_versions` (SELECT/INSERT own only), and adds 5 `SECURITY INVOKER` RPCs (`save_page_layout` raising `40001` on conflict, `reorder_book_pages`, `duplicate_book_page`, `create_page_version`, `restore_page_version`).
7. `supabase/migrations/0007_phase7_cover_and_pdf.sql` — adds `book_covers` (one wraparound cover per book, RLS owner-scoped, composite FK, `revision_number`), immutable `cover_versions` (SELECT/INSERT own only), extends `exports` (`file_name`, `checksum_sha256`, `ruleset_version`, `validation_report`, `error_message`, `created_from_revision`), and adds 3 `SECURITY INVOKER` RPCs (`save_book_cover` raising `40001` on conflict, `create_cover_version`, `restore_cover_version` with `auto_recovery`).
8. `supabase/migrations/0008_phase7_qc_and_cover_concurrency.sql` — replaces `create_cover_version` with `FOR UPDATE` row-level locking on `public.book_covers` plus bounded `unique_violation` retry, adds `run_number` safely via nullable column → deterministic `ROW_NUMBER()` backfill → `DEFAULT 1` → `NOT NULL` → unique index `(book_id, run_number)`, extends immutable `validation_reports`, adds `qc_profiles`, `qc_finding_states`, and `qc_suggestions`, and adds atomic `record_validation_report` RPC.
9. `supabase/migrations/0009_phase8_pdf_production.sql` — adds owner-scoped `production_configs` and immutable `production_approvals` (SELECT/INSERT only, composite owner FKs), extends `exports` (`production_config`, `source_fingerprint`, `qc_report_id`, `approval_id`, `source_refs`, `preflight_report`, `is_final`, `paired_export_id`, `failed_stage`, `completed_at`), and adds atomic `SECURITY INVOKER` `start_production_export` RPC locking `public.books` `FOR UPDATE` to serialize export version numbering.

## Security Model

1. **Secrets & Auth Model**: MyBoo authenticates strictly via user-scoped Supabase JWTs + PostgreSQL RLS (`authModel: 'user_jwt_rls'`); unused service-role credentials have been removed. `GEMINI_API_KEY` and `AI_IMAGE_API_KEY` stay strictly server-side via `process.env`. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are exposed to the browser.
2. **Express-Routed Cloud Writes**: Authenticated cloud mutations route through `/api/*` with Bearer JWT verification, shared Zod validation, origin-scoped CORS, scoped body limits (`2mb` global, `22mb` only on `/api/books/:id/illustrations/upload`), and rate limiting before invoking `SECURITY INVOKER` Postgres RPCs.
3. **Database & Storage Isolation**: All 31 public tables enforce owner-scoped RLS and composite FKs. Private Storage buckets (`book-assets`, `book-exports`) validate both `{auth.uid()}` and `{book_id}` ownership via `public.owns_book_storage_path(name)`.
4. **Honest Local Development Mode**: When Supabase credentials are absent, data stays in browser `localStorage` with clear labeling so users never mistake local testing for cloud sync. AI image generation is never faked.
