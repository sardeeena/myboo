import { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Pencil,
  Copy,
  Archive,
  ArchiveRestore,
  Trash2,
  BookOpen,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import {
  formatRelativeDate,
  getCategoryLabel,
  getInteriorLabel,
  getStatusLabel,
  getStatusTextClass,
  getTrimLabel,
} from '../lib/formatters.ts';
import type { BookRecord } from '../types/studio.ts';

type LibraryFilter = 'active' | 'archived' | 'all';

export function MyBooksView() {
  const {
    books,
    booksLoading,
    booksError,
    activeBookId,
    setActiveBookId,
    openBookWorkspace,
    openCreateBookModal,
    openEditBookModal,
    duplicateBook,
    toggleArchiveBook,
    removeBook,
    loadSampleWorkbook,
    backendMode,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('active');
  const [bookToDelete, setBookToDelete] = useState<BookRecord | null>(null);

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((b) => {
      if (filter === 'active' && b.is_archived) return false;
      if (filter === 'archived' && !b.is_archived) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.subtitle.toLowerCase().includes(q) ||
        b.keywords.some((k) => k.toLowerCase().includes(q)) ||
        getCategoryLabel(b.category).toLowerCase().includes(q)
      );
    });
  }, [books, query, filter]);

  const selectedBook =
    filteredBooks.find((b) => b.id === activeBookId) ?? filteredBooks[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-border-hairline">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink tracking-tight">My Books</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage each title’s editorial metadata, KDP specifications, and publishing status.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateBookModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Create Book</span>
        </button>
      </div>

      {/* Toolbar: Search + interactive segmented filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title, category, or keyword..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-paper border border-border-hairline rounded text-ink placeholder:text-ink-muted"
          />
        </div>

        <div
          className="inline-flex items-center gap-1 p-1 bg-cream border border-border-hairline rounded self-start"
          role="group"
          aria-label="Filter books"
        >
          {(
            [
              { id: 'active', label: 'Active' },
              { id: 'archived', label: 'Archived' },
              { id: 'all', label: 'All' },
            ] as { id: LibraryFilter; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-paper text-ink border border-border-hairline'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {booksError && (
        <div
          className="px-4 py-3 text-sm text-status-err bg-status-err-bg border border-status-err/20 rounded"
          role="alert"
        >
          {booksError}
        </div>
      )}

      {booksLoading ? (
        <div className="bg-paper border border-border-hairline rounded-md p-8 space-y-3">
          <div className="h-5 bg-cream rounded w-1/3" />
          <div className="h-4 bg-cream rounded w-2/3" />
          <div className="h-4 bg-cream rounded w-1/2" />
        </div>
      ) : filteredBooks.length === 0 ? (
        <div className="bg-paper border border-border-hairline rounded-md p-10 text-center">
          <BookOpen className="w-8 h-8 text-amber-accent mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-xl font-semibold text-ink">
            {query.trim() ? 'No matching books found' : 'Your book library is empty'}
          </h2>
          <p className="mt-2 text-sm text-ink-secondary max-w-md mx-auto">
            {query.trim()
              ? 'Try clearing your search or switching the archive filter.'
              : 'Create your first title or load the starter pencil-skills workbook to test the full project schema.'}
          </p>
          {!query.trim() && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={openCreateBookModal}
                className="px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer"
              >
                Create Book
              </button>
              {backendMode !== 'supabase_signed_out' && filter !== 'archived' && (
                <button
                  type="button"
                  onClick={() => void loadSampleWorkbook()}
                  className="px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
                >
                  Load Sample Workbook
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* Table list */}
          <div className="xl:col-span-2 bg-paper border border-border-hairline rounded-md overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[560px]">
              <thead>
                <tr className="border-b border-border-hairline text-left text-xs font-medium text-ink-muted bg-ivory">
                  <th className="py-3 px-4">Title</th>
                  <th className="py-3 px-4">Format</th>
                  <th className="py-3 px-4 text-right">Pages</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {filteredBooks.map((book) => {
                  const isSelected = selectedBook?.id === book.id;
                  return (
                    <tr
                      key={book.id}
                      onClick={() => setActiveBookId(book.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-amber-soft/70' : 'hover:bg-ivory'
                      }`}
                    >
                      <td className="py-3.5 px-4 max-w-[260px]">
                        <p className="font-semibold text-ink truncate">{book.title}</p>
                        <p className="text-xs text-ink-muted truncate mt-0.5">
                          {getCategoryLabel(book.category)} · Ages {book.target_age_group}
                          {book.is_sample ? ' · Sample' : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-xs text-ink-secondary font-mono tabular-nums">
                        {getTrimLabel(book.trim_size)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-ink-secondary">
                        {book.target_page_count}
                      </td>
                      <td className={`py-3.5 px-4 whitespace-nowrap text-xs font-medium ${getStatusTextClass(book.status)}`}>
                        {getStatusLabel(book.status)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap text-xs font-mono tabular-nums text-ink-muted">
                        {formatRelativeDate(book.updated_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Detail inspector panel */}
          {selectedBook && (
            <aside className="bg-paper border border-border-hairline rounded-md p-6 space-y-5">
              <div>
                <p className="text-xs text-ink-muted">
                  {getCategoryLabel(selectedBook.category)} · {selectedBook.language}
                  {selectedBook.is_sample ? ' · Sample starter' : ''}
                </p>
                <h2 className="mt-1 font-display text-xl font-semibold text-ink leading-snug">
                  {selectedBook.title}
                </h2>
                {selectedBook.subtitle && (
                  <p className="mt-1 text-sm text-ink-secondary">{selectedBook.subtitle}</p>
                )}
              </div>

              {selectedBook.description && (
                <p className="text-sm text-ink-secondary leading-relaxed">
                  {selectedBook.description}
                </p>
              )}

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 pt-4 border-t border-border-hairline text-xs">
                <div>
                  <dt className="text-ink-muted">Age group</dt>
                  <dd className="mt-0.5 font-medium text-ink">{selectedBook.target_age_group}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Format</dt>
                  <dd className="mt-0.5 font-medium text-ink capitalize">{selectedBook.book_format}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Interior</dt>
                  <dd className="mt-0.5 font-medium text-ink">{getInteriorLabel(selectedBook.interior_type)}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Trim &amp; length</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-ink">
                    {getTrimLabel(selectedBook.trim_size)} · {selectedBook.target_page_count} pp
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Paper / bleed</dt>
                  <dd className="mt-0.5 font-medium text-ink capitalize">
                    {selectedBook.paper_type} · {selectedBook.bleed_config === 'bleed' ? 'Bleed' : 'No bleed'}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Marketplace</dt>
                  <dd className="mt-0.5 font-medium text-ink">{selectedBook.target_marketplace}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Author</dt>
                  <dd className="mt-0.5 font-medium text-ink">{selectedBook.author_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Imprint</dt>
                  <dd className="mt-0.5 font-medium text-ink">{selectedBook.publisher_name || '—'}</dd>
                </div>
              </dl>

              {selectedBook.keywords.length > 0 && (
                <div className="pt-4 border-t border-border-hairline">
                  <p className="text-xs text-ink-muted mb-1">Keywords</p>
                  <p className="text-xs text-ink-secondary leading-relaxed">
                    {selectedBook.keywords.join(' · ')}
                  </p>
                </div>
              )}

              {selectedBook.is_archived && selectedBook.previous_status && (
                <p className="text-xs text-ink-muted bg-ivory border border-border-hairline rounded px-3 py-2">
                  Archived from status:{' '}
                  <span className="font-medium text-ink">
                    {getStatusLabel(selectedBook.previous_status)}
                  </span>
                  . Restoring returns the book to this stage.
                </p>
              )}

              <div className="pt-4 border-t border-border-hairline space-y-2">
                <button
                  type="button"
                  onClick={() => openBookWorkspace(selectedBook.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover transition-colors cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Book Workspace</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openEditBookModal(selectedBook)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                <button
                  type="button"
                  onClick={() => void duplicateBook(selectedBook)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  onClick={() => void toggleArchiveBook(selectedBook)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-ink-secondary border border-border-hairline rounded hover:bg-cream transition-colors cursor-pointer"
                >
                  {selectedBook.is_archived ? (
                    <>
                      <ArchiveRestore className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Restore</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Archive</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBookToDelete(selectedBook)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-status-err border border-border-hairline rounded hover:bg-status-err-bg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(bookToDelete)}
        title="Delete book project?"
        description={`"${bookToDelete?.title ?? ''}" will be permanently removed from ${
          backendMode === 'supabase_authenticated' ? 'your Supabase database' : 'local browser storage'
        }. This action cannot be undone.`}
        confirmLabel="Delete book"
        destructive
        onCancel={() => setBookToDelete(null)}
        onConfirm={() => {
          if (bookToDelete) {
            void removeBook(bookToDelete);
          }
          setBookToDelete(null);
        }}
      />
    </div>
  );
}
