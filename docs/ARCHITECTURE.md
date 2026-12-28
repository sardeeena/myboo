# MyBoo Book Studio — Architecture

## Overview

MyBoo Book Studio is a modular children's book publishing workstation built for independent authors and educational imprints preparing print-ready titles for Amazon KDP.

Workflow stages: **Research → Plan → Write → Illustrate → Design → Validate → Export → Publish**.

## Core Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4.
- **Backend**: Node.js + Express (`server.ts`), serving API routes under `/api/*` and Vite middleware in development (or compiled static assets in production).
- **Cloud Database, Auth & Storage**: Supabase (PostgreSQL with RLS, Supabase Auth, private Supabase Storage buckets `book-assets` and `book-exports`). Zero Firebase dependencies.
- **Validation & Safety**: `zod` schemas on server routes and forms, `express-rate-limit` on API routes, owner-scoped RLS on every user table, no secrets in client bundles.
- **AI Provider Abstraction**: Server-side provider status and adapters (`server/providers.ts`) so text (Gemini) and image generation providers can be swapped without changing UI modules.

## Directory Structure

```
/server.ts                         Express entry point, security headers, API routes, Vite integration
/server/
  config.ts                        Typed env loading & status projection (never leaks secrets)
  supabase.ts                      Server-side Supabase clients (anon & optional service-role)
  authMiddleware.ts                Bearer JWT verification via Supabase Auth
  providers.ts                     AI text & image provider abstraction (Phase 4/5 ready)
  validation.ts                    Shared Zod schemas for server routes
/supabase/
  migrations/0001_initial_schema.sql  14 normalized tables, enums, triggers, RLS, storage buckets
  seed.sql                         Optional commented reference seed
/src/
  types/studio.ts                  Domain types, KDP trim sizes, statuses, nav module metadata
  lib/
    supabaseClient.ts              Isolated browser Supabase client (anon key only)
    apiClient.ts                   Typed fetch helper attaching Bearer token when signed in
    bookRepository.ts              Repository layer switching transparently between Supabase & local dev store
    sampleData.ts                  Optional sample starter project definition
    formatters.ts                  Date, label, progress, and KDP dimension helpers
  context/
    StudioContext.tsx              Auth session, backend mode, books CRUD, activity log, settings
  components/
    ErrorBoundary.tsx              React error boundary
    Sidebar.tsx                    Primary 13-module studio navigation
    TopBar.tsx                     Contextual breadcrumb header & mode indicator
    BookFormModal.tsx              Guided create/edit book modal with KDP specifications
    ConfirmDialog.tsx              Accessible confirmation modal (no browser alert/confirm)
    SetupBanner.tsx                Honest local-dev vs Supabase connection banner
  modules/
    DashboardView.tsx              Overview KPIs, recent books, activity, quick actions
    MyBooksView.tsx                Searchable, filterable book library with CRUD actions
    SettingsView.tsx               Supabase status/auth, AI provider status, defaults, local data tools
    PhaseWorkspaceView.tsx         Structured roadmap shell for Phases 2–9 modules
/docs/
  ARCHITECTURE.md
  SUPABASE_SETUP.md
```

## Security Model

1. **Secrets**: `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, and `AI_IMAGE_API_KEY` stay strictly on the server via `process.env`. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are safe for browser usage.
2. **Row Level Security**: Every exposed table in `0001_initial_schema.sql` enforces `auth.uid()` ownership policies. Private storage buckets restrict reads/writes to `{auth.uid()}/...` prefixes.
3. **Server Verification**: Protected server routes verify the caller's Supabase Bearer token via `supabase.auth.getUser(token)` before performing operations.
4. **Honest Local Development Mode**: When Supabase credentials are absent, the studio clearly labels itself as running in **Local Development Mode** and persists records only in browser `localStorage` so users never mistake local testing for cloud sync.

## Deployment (Google Cloud Run)

1. Run `npm run build` (builds client bundle into `dist/` and server bundle into `server.js`).
2. Start command: `npm run start` (`node server.js`), listening on `PORT` (default `3000`).
3. Configure environment variables listed in `.env.example` as runtime secrets in Cloud Run.
