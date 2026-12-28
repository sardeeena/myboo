import { ArrowLeft } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { getCategoryLabel, getTrimLabel } from '../lib/formatters.ts';
import type { NavModuleMeta } from '../types/studio.ts';

interface PhaseWorkspaceViewProps {
  module: NavModuleMeta;
}

/**
 * Transparent workspace shell for Phases 3–9.
 * Displays the active book context, the database tables already provisioned in Supabase,
 * and planned capabilities — without fake buttons or fabricated data.
 */
export function PhaseWorkspaceView({ module }: PhaseWorkspaceViewProps) {
  const { activeBook, setActiveNav } = useStudio();

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="pb-6 border-b border-border-hairline">
        <p className="text-xs font-mono text-amber-accent">
          Scheduled for Phase {module.phase} · Database foundation ready
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-ink tracking-tight">
          {module.label}
        </h1>
        <p className="mt-2 text-base text-ink-secondary leading-relaxed max-w-2xl">
          {module.summary}
        </p>
      </div>

      {/* Active book context */}
      <section className="bg-paper border border-border-hairline rounded-md p-6">
        <p className="text-xs font-medium text-ink-muted">Selected book context</p>
        {activeBook ? (
          <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-ink">{activeBook.title}</h2>
              <p className="text-xs text-ink-muted mt-1 font-mono tabular-nums">
                {getCategoryLabel(activeBook.category)} · Ages {activeBook.target_age_group} ·{' '}
                {getTrimLabel(activeBook.trim_size)} · {activeBook.target_page_count} pp
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveNav('books')}
              className="px-3.5 py-2 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              Change book
            </button>
          </div>
        ) : (
          <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-sm text-ink-secondary">
              No book is currently selected. Create or choose a title in My Books first.
            </p>
            <button
              type="button"
              onClick={() => setActiveNav('books')}
              className="px-3.5 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              Go to My Books
            </button>
          </div>
        )}
      </section>

      {module.id === 'writer' && (
        <section className="bg-amber-soft/70 border border-amber-rule rounded-md p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-semibold text-sm text-ink">
              Plan Approval Gate Required Before Writing
            </h2>
            <p className="text-xs text-ink-secondary leading-relaxed max-w-xl">
              Before any Phase 4 AI generation runs, the server checks{' '}
              <span className="font-mono text-ink">GET /api/books/:id/plan/approval-check</span>{' '}
              to confirm your latest Book Planner revision has been explicitly approved with at
              least one outlined page. Structural edits automatically require re-approval.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('planner')}
            className="px-3.5 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            Open Book Planner
          </button>
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="bg-paper border border-border-hairline rounded-md p-6">
          <h2 className="font-semibold text-sm text-ink mb-3">Planned capabilities</h2>
          <ul className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
            {module.capabilities.map((cap) => (
              <li key={cap} className="flex items-start gap-2.5">
                <span className="text-amber-accent font-mono text-xs mt-1" aria-hidden="true">
                  —
                </span>
                <span>{cap}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-paper border border-border-hairline rounded-md p-6">
          <h2 className="font-semibold text-sm text-ink mb-3">
            Provisioned Supabase schema tables
          </h2>
          <p className="text-xs text-ink-muted mb-4 leading-relaxed">
            Defined with owner-scoped Row Level Security inside{' '}
            <span className="font-mono">supabase/migrations/0001_initial_schema.sql</span>.
          </p>
          <ul className="space-y-2">
            {module.tables.map((tbl) => (
              <li
                key={tbl}
                className="font-mono text-xs text-ink bg-ivory border border-border-hairline rounded px-3 py-2"
              >
                public.{tbl}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setActiveNav('dashboard')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Dashboard</span>
        </button>
      </div>
    </div>
  );
}
