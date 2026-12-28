import { ArrowRight, BookOpen, Plus } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import {
  formatRelativeDate,
  getCategoryLabel,
  getInteriorLabel,
  getStatusLabel,
  getStatusTextClass,
  getTrimLabel,
} from '../lib/formatters.ts';
import type { NavModuleId } from '../types/studio.ts';

const QUICK_TOOLS: { id: NavModuleId; title: string; detail: string; note: string }[] = [
  { id: 'books', title: 'My Books', detail: 'Manage specifications and titles', note: 'Active' },
  { id: 'planner', title: 'Book Planner', detail: 'Learning objectives & page outlines', note: 'Phase 3' },
  { id: 'designer', title: 'Page Designer', detail: 'Deterministic SVG & worksheet editor', note: 'Phase 6' },
  { id: 'settings', title: 'Settings', detail: 'Supabase connection & provider status', note: 'Active' },
];

export function DashboardView() {
  const {
    books,
    booksLoading,
    activity,
    openCreateBookModal,
    loadSampleWorkbook,
    setActiveNav,
    setActiveBookId,
    backendMode,
  } = useStudio();

  const activeBooks = books.filter((b) => !b.is_archived);
  const draftBooks = activeBooks.filter(
    (b) => b.status !== 'completed' && b.status !== 'ready_to_export',
  );
  const completedBooks = activeBooks.filter((b) => b.status === 'completed');
  const totalPlannedPages = activeBooks.reduce((sum, b) => sum + b.target_page_count, 0);
  const recentBooks = [...activeBooks]
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
    .slice(0, 5);

  const openBookInLibrary = (id: string) => {
    setActiveBookId(id);
    setActiveNav('books');
  };

  return (
    <div className="space-y-8">
      {/* Welcome header */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-border-hairline">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-ink tracking-tight leading-tight">
            Editorial publishing workspace
          </h1>
          <p className="mt-2 text-base text-ink-secondary leading-relaxed">
            Plan, write, illustrate, design, and prepare print-ready children’s books for Amazon
            KDP through one structured workflow.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveNav('books')}
            className="px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer whitespace-nowrap"
          >
            View library
          </button>
          <button
            type="button"
            onClick={openCreateBookModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Create New Book</span>
          </button>
        </div>
      </section>

      {/* Metrics row (hairline dividers, single elevation, tabular numerals) */}
      <section
        aria-label="Publishing overview"
        className="grid grid-cols-2 lg:grid-cols-4 bg-paper border border-border-hairline rounded-md divide-y lg:divide-y-0 lg:divide-x divide-border-hairline"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Total books</p>
          <p className="mt-2 font-mono text-3xl font-medium tabular-nums text-ink">
            {booksLoading ? '—' : activeBooks.length}
          </p>
        </div>
        <div className="p-5 border-l lg:border-l-0 border-border-hairline">
          <p className="text-xs font-medium text-ink-muted">In progress</p>
          <p className="mt-2 font-mono text-3xl font-medium tabular-nums text-ink">
            {booksLoading ? '—' : draftBooks.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Completed</p>
          <p className="mt-2 font-mono text-3xl font-medium tabular-nums text-ink">
            {booksLoading ? '—' : completedBooks.length}
          </p>
        </div>
        <div className="p-5 border-l lg:border-l-0 border-border-hairline">
          <p className="text-xs font-medium text-ink-muted">Planned pages</p>
          <p className="mt-2 font-mono text-3xl font-medium tabular-nums text-ink">
            {booksLoading ? '—' : totalPlannedPages}
          </p>
        </div>
      </section>

      {/* Main split: Recent Projects & Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8 items-start">
        <section className="xl:col-span-2 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-xl font-semibold text-ink">Recent projects</h2>
            {recentBooks.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveNav('books')}
                className="inline-flex items-center gap-1 text-sm font-medium text-amber-accent hover:text-amber-accent-hover transition-colors cursor-pointer"
              >
                <span>Open all</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {booksLoading ? (
            <div className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
              <div className="h-5 bg-cream rounded w-2/3" />
              <div className="h-4 bg-cream rounded w-1/2" />
              <div className="h-5 bg-cream rounded w-3/5 mt-4" />
            </div>
          ) : recentBooks.length === 0 ? (
            <div className="bg-paper border border-border-hairline rounded-md p-10 text-center">
              <BookOpen className="w-8 h-8 text-amber-accent mx-auto mb-3" aria-hidden="true" />
              <h3 className="font-display text-xl font-semibold text-ink">
                No books in this workspace yet
              </h3>
              <p className="mt-2 text-sm text-ink-secondary max-w-md mx-auto leading-relaxed">
                {backendMode === 'supabase_signed_out'
                  ? 'Sign in to your Supabase account in Settings to view saved titles or start a new book.'
                  : 'Create your first children’s book project with custom KDP print specifications, or load the starter workbook template to explore Phase 1.'}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={openCreateBookModal}
                  className="px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                >
                  Create New Book
                </button>
                {backendMode !== 'supabase_signed_out' && (
                  <button
                    type="button"
                    onClick={() => void loadSampleWorkbook()}
                    className="px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Load Sample Workbook
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-paper border border-border-hairline rounded-md divide-y divide-border-hairline">
              {recentBooks.map((book) => (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => openBookInLibrary(book.id)}
                  className="w-full text-left px-5 py-4 hover:bg-ivory transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      <h3 className="font-semibold text-ink truncate">{book.title}</h3>
                      {book.is_sample && (
                        <span className="text-xs text-ink-muted">Sample project</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{getCategoryLabel(book.category)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Ages {book.target_age_group}</span>
                      <span aria-hidden="true">·</span>
                      <span>{getInteriorLabel(book.interior_type)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{getTrimLabel(book.trim_size)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{book.target_page_count} pp</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-5 shrink-0">
                    <div className="w-28 hidden sm:block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className={getStatusTextClass(book.status)}>
                          {getStatusLabel(book.status)}
                        </span>
                        <span className="font-mono tabular-nums text-ink-muted">
                          {book.progress_percent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-linen rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-accent"
                          style={{ width: `${Math.min(100, Math.max(0, book.progress_percent))}%` }}
                        />
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-ink-muted w-16 text-right">
                      {formatRelativeDate(book.updated_at)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Right column: Recent Activity */}
        <section className="space-y-4">
          <h2 className="font-display text-xl font-semibold text-ink">Recent activity</h2>
          <div className="bg-paper border border-border-hairline rounded-md">
            {activity.length === 0 ? (
              <div className="p-6 text-sm text-ink-muted leading-relaxed">
                Actions such as creating, updating, duplicating, or archiving books will appear here.
              </div>
            ) : (
              <ul className="divide-y divide-border-hairline">
                {activity.slice(0, 6).map((item) => (
                  <li key={item.id} className="px-5 py-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-ink">{item.action}</span>
                      <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                        {formatRelativeDate(item.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-ink-secondary truncate mt-0.5">{item.bookTitle}</p>
                    <p className="text-xs text-ink-muted mt-0.5">{item.detail}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Quick Access */}
      <section className="space-y-4 pt-2">
        <h2 className="font-display text-xl font-semibold text-ink">Quick access</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {QUICK_TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={() => setActiveNav(tool.id)}
              className="text-left p-5 bg-paper border border-border-hairline rounded-md hover:border-border-strong transition-colors cursor-pointer"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-sm text-ink">{tool.title}</span>
                <span className="text-[11px] font-mono text-ink-muted">{tool.note}</span>
              </div>
              <p className="mt-1.5 text-xs text-ink-secondary leading-relaxed">{tool.detail}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
