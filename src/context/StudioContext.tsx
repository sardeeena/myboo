import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { fetchServerConfigStatus } from '../lib/apiClient.ts';
import {
  archiveBookRecord,
  clearLocalWorkspaceData,
  createBook as repoCreateBook,
  deleteBook as repoDeleteBook,
  listBooks as repoListBooks,
  loadLocalActivity,
  loadStudioDefaults,
  recordBookActivity,
  restoreBookFromArchiveRecord,
  saveLocalActivity,
  saveStudioDefaults,
  updateBook as repoUpdateBook,
} from '../lib/bookRepository.ts';
import { buildSampleWorkbookDraft } from '../lib/sampleData.ts';
import { getSupabaseClient } from '../lib/supabaseClient.ts';
import type {
  ActivityEntry,
  BookDraftInput,
  BookRecord,
  NavModuleId,
  ServerConfigStatus,
  StudioDefaults,
} from '../types/studio.ts';

export type BackendMode = 'loading' | 'supabase_authenticated' | 'supabase_signed_out' | 'local_dev';

export interface NoticeMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

interface PendingNavAction {
  kind: 'nav' | 'workspace';
  navId?: NavModuleId;
  bookId?: string;
}

interface StudioContextValue {
  activeNav: NavModuleId;
  setActiveNav: (id: NavModuleId) => void;
  openBookWorkspace: (bookId: string) => void;
  hasUnsavedChanges: boolean;
  setHasUnsavedChanges: (dirty: boolean) => void;
  pendingNavPromptOpen: boolean;
  confirmPendingNav: () => void;
  cancelPendingNav: () => void;
  configStatus: ServerConfigStatus | null;
  configError: string | null;
  backendMode: BackendMode;
  supabaseClient: SupabaseClient | null;
  user: User | null;
  session: Session | null;
  books: BookRecord[];
  booksLoading: boolean;
  booksError: string | null;
  activeBookId: string | null;
  activeBook: BookRecord | null;
  setActiveBookId: (id: string | null) => void;
  activity: ActivityEntry[];
  defaults: StudioDefaults;
  updateDefaults: (next: StudioDefaults) => void;
  notice: NoticeMessage | null;
  dismissNotice: () => void;
  showNotice: (tone: NoticeMessage['tone'], text: string) => void;
  refreshConfig: () => Promise<void>;
  refreshBooks: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, displayName: string) => Promise<{ error: string | null; message?: string }>;
  signOut: () => Promise<void>;
  addBook: (draft: BookDraftInput) => Promise<BookRecord | null>;
  editBook: (id: string, patch: Partial<BookDraftInput>) => Promise<BookRecord | null>;
  applyRestoredBook: (book: BookRecord) => void;
  duplicateBook: (book: BookRecord) => Promise<BookRecord | null>;
  toggleArchiveBook: (book: BookRecord) => Promise<void>;
  removeBook: (book: BookRecord) => Promise<void>;
  loadSampleWorkbook: () => Promise<void>;
  resetLocalData: () => void;
  exportLocalBackup: () => void;
  isBookModalOpen: boolean;
  editingBook: BookRecord | null;
  openCreateBookModal: () => void;
  openEditBookModal: (book: BookRecord) => void;
  closeBookModal: () => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const [activeNav, setActiveNavState] = useState<NavModuleId>('dashboard');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNavAction | null>(null);

  const [configStatus, setConfigStatus] = useState<ServerConfigStatus | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [supabaseClient, setSupabaseClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [booksLoading, setBooksLoading] = useState(true);
  const [booksError, setBooksError] = useState<string | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>(() => loadLocalActivity());
  const [defaults, setDefaults] = useState<StudioDefaults>(() => loadStudioDefaults());
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  const [isBookModalOpen, setIsBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);

  const showNotice = useCallback((tone: NoticeMessage['tone'], text: string) => {
    setNotice({ id: `${Date.now()}-${Math.random()}`, tone, text });
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const setActiveNav = useCallback(
    (id: NavModuleId) => {
      if (id === activeNav) return;
      if (hasUnsavedChanges) {
        setPendingNav({ kind: 'nav', navId: id });
        return;
      }
      setActiveNavState(id);
    },
    [activeNav, hasUnsavedChanges],
  );

  const openBookWorkspace = useCallback(
    (bookId: string) => {
      if (activeNav === 'book_workspace' && activeBookId === bookId) return;
      if (hasUnsavedChanges) {
        setPendingNav({ kind: 'workspace', bookId });
        return;
      }
      setActiveBookId(bookId);
      setActiveNavState('book_workspace');
    },
    [activeNav, activeBookId, hasUnsavedChanges],
  );

  const confirmPendingNav = useCallback(() => {
    const action = pendingNav;
    setPendingNav(null);
    setHasUnsavedChanges(false);
    if (!action) return;
    if (action.kind === 'workspace' && action.bookId) {
      setActiveBookId(action.bookId);
      setActiveNavState('book_workspace');
    } else if (action.kind === 'nav' && action.navId) {
      setActiveNavState(action.navId);
    }
  }, [pendingNav]);

  const cancelPendingNav = useCallback(() => setPendingNav(null), []);

  const recordActivity = useCallback((action: string, bookTitle: string, detail: string, bookId?: string) => {
    setActivity((prev) => {
      const next: ActivityEntry[] = [
        {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          bookId,
          action,
          bookTitle,
          detail,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ].slice(0, 60);
      saveLocalActivity(next);
      return next;
    });
  }, []);

  const refreshConfig = useCallback(async () => {
    setConfigError(null);
    try {
      const status = await fetchServerConfigStatus();
      setConfigStatus(status);
      if (status.supabase.configured) {
        const client = getSupabaseClient(status.supabase.publicUrl, status.supabase.publicAnonKey);
        setSupabaseClient(client);
      } else {
        setSupabaseClient(null);
        setSession(null);
        setAuthReady(true);
      }
    } catch {
      setConfigError('Could not reach the local backend status endpoint.');
      setSupabaseClient(null);
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  useEffect(() => {
    if (!supabaseClient) return;

    let mounted = true;
    supabaseClient.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setSession(data.session ?? null);
        setAuthReady(true);
      })
      .catch(() => {
        if (!mounted) return;
        setSession(null);
        setAuthReady(true);
      });

    const { data: sub } = supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession ?? null);
      setAuthReady(true);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [supabaseClient]);

  const backendMode: BackendMode = useMemo(() => {
    if (!configStatus && !configError) return 'loading';
    if (!supabaseClient) return 'local_dev';
    if (!authReady) return 'loading';
    return session?.user ? 'supabase_authenticated' : 'supabase_signed_out';
  }, [configStatus, configError, supabaseClient, authReady, session]);

  const user = session?.user ?? null;

  const refreshBooks = useCallback(async () => {
    if (backendMode === 'loading') return;
    setBooksLoading(true);
    setBooksError(null);
    try {
      if (backendMode === 'supabase_signed_out') {
        setBooks([]);
        setActiveBookId(null);
        setBooksLoading(false);
        return;
      }
      const list = await repoListBooks(
        backendMode === 'supabase_authenticated' ? supabaseClient : null,
        backendMode === 'supabase_authenticated' ? user?.id ?? null : null,
      );
      setBooks(list);
      setActiveBookId((current) => {
        if (current && list.some((b) => b.id === current)) return current;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setBooksError(err instanceof Error ? err.message : 'Unable to load books.');
    } finally {
      setBooksLoading(false);
    }
  }, [backendMode, supabaseClient, user]);

  useEffect(() => {
    void refreshBooks();
  }, [refreshBooks]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabaseClient) {
        return { error: 'Supabase is not configured in this environment.' };
      }
      const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) return { error: error.message };
      showNotice('success', 'Signed in to your MyBoo Supabase workspace.');
      return { error: null };
    },
    [supabaseClient, showNotice],
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (!supabaseClient) {
        return { error: 'Supabase is not configured in this environment.' };
      }
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: displayName.trim() || undefined },
        },
      });
      if (error) return { error: error.message };
      if (!data.session) {
        return {
          error: null,
          message: 'Account created. Check your email inbox to confirm your address before signing in.',
        };
      }
      showNotice('success', 'Account created and signed in.');
      return { error: null };
    },
    [supabaseClient, showNotice],
  );

  const signOut = useCallback(async () => {
    if (!supabaseClient) return;
    await supabaseClient.auth.signOut();
    setBooks([]);
    setActiveBookId(null);
    setHasUnsavedChanges(false);
    setActiveNavState('dashboard');
    showNotice('info', 'Signed out.');
  }, [supabaseClient, showNotice]);

  const activeClient = backendMode === 'supabase_authenticated' ? supabaseClient : null;
  const activeUserId = backendMode === 'supabase_authenticated' ? user?.id ?? null : null;

  const ensureCanMutate = useCallback((): boolean => {
    if (backendMode === 'supabase_signed_out') {
      showNotice('warning', 'Please sign in to your Supabase account in Settings before making changes.');
      setActiveNavState('settings');
      return false;
    }
    return true;
  }, [backendMode, showNotice]);

  const addBook = useCallback(
    async (draft: BookDraftInput): Promise<BookRecord | null> => {
      if (!ensureCanMutate()) return null;
      try {
        const created = await repoCreateBook(activeClient, activeUserId, draft);
        setBooks((prev) => [created, ...prev]);
        setActiveBookId(created.id);
        recordActivity(
          'Created book',
          created.title,
          `${created.trim_size} · ${created.target_page_count} pages`,
          created.id,
        );
        showNotice(
          'success',
          activeClient
            ? `Saved "${created.title}" to Supabase.`
            : `Saved "${created.title}" in local development mode.`,
        );
        return created;
      } catch (err) {
        showNotice('error', err instanceof Error ? err.message : 'Failed to create book.');
        return null;
      }
    },
    [ensureCanMutate, activeClient, activeUserId, recordActivity, showNotice],
  );

  const editBook = useCallback(
    async (id: string, patch: Partial<BookDraftInput>): Promise<BookRecord | null> => {
      if (!ensureCanMutate()) return null;
      try {
        const updated = await repoUpdateBook(activeClient, activeUserId, id, patch);
        setBooks((prev) => prev.map((b) => (b.id === id ? updated : b)));
        void recordBookActivity(
          activeClient,
          activeUserId,
          updated.id,
          'Book updated',
          `Status: ${updated.status} · ${updated.trim_size} · ${updated.target_page_count} pp`,
        );
        recordActivity('Updated book', updated.title, 'Saved specifications and metadata', updated.id);
        showNotice('success', `Updated "${updated.title}".`);
        return updated;
      } catch (err) {
        showNotice('error', err instanceof Error ? err.message : 'Failed to update book.');
        return null;
      }
    },
    [ensureCanMutate, activeClient, activeUserId, recordActivity, showNotice],
  );

  const applyRestoredBook = useCallback((restored: BookRecord) => {
    setBooks((prev) => prev.map((b) => (b.id === restored.id ? restored : b)));
    recordActivity('Restored snapshot', restored.title, 'Reverted book to an earlier snapshot', restored.id);
  }, [recordActivity]);

  const duplicateBook = useCallback(
    async (book: BookRecord): Promise<BookRecord | null> => {
      const draft: BookDraftInput = {
        title: `${book.title} (Copy)`,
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
        isbn: null,
        status: 'planning',
        previous_status: null,
        progress_percent: book.progress_percent,
        is_archived: false,
        is_sample: book.is_sample,
      };
      const created = await addBook(draft);
      if (created) {
        recordActivity('Duplicated book', created.title, `Copied from "${book.title}"`, created.id);
      }
      return created;
    },
    [addBook, recordActivity],
  );

  const toggleArchiveBook = useCallback(
    async (book: BookRecord) => {
      if (!ensureCanMutate()) return;
      try {
        const updated = book.is_archived
          ? await restoreBookFromArchiveRecord(activeClient, activeUserId, book)
          : await archiveBookRecord(activeClient, activeUserId, book);
        setBooks((prev) => prev.map((b) => (b.id === book.id ? updated : b)));
        recordActivity(
          updated.is_archived ? 'Archived book' : 'Restored book',
          updated.title,
          updated.is_archived
            ? `Saved previous status: ${updated.previous_status ?? 'planning'}`
            : `Restored status: ${updated.status}`,
          updated.id,
        );
        showNotice(
          'info',
          updated.is_archived
            ? `Archived "${book.title}" (previous status preserved: ${updated.previous_status ?? 'planning'}).`
            : `Restored "${book.title}" to status "${updated.status}".`,
        );
      } catch (err) {
        showNotice('error', err instanceof Error ? err.message : 'Unable to update archive status.');
      }
    },
    [ensureCanMutate, activeClient, activeUserId, recordActivity, showNotice],
  );

  const removeBook = useCallback(
    async (book: BookRecord) => {
      if (!ensureCanMutate()) return;
      try {
        await repoDeleteBook(activeClient, activeUserId, book.id);
        setBooks((prev) => {
          const next = prev.filter((b) => b.id !== book.id);
          setActiveBookId((curr) => (curr === book.id ? next[0]?.id ?? null : curr));
          return next;
        });
        if (activeNav === 'book_workspace' && activeBookId === book.id) {
          setActiveNavState('books');
        }
        recordActivity('Deleted book', book.title, 'Removed from workspace', book.id);
        showNotice('info', `Deleted "${book.title}".`);
      } catch (err) {
        showNotice('error', err instanceof Error ? err.message : 'Unable to delete book.');
      }
    },
    [ensureCanMutate, activeClient, activeUserId, activeNav, activeBookId, recordActivity, showNotice],
  );

  const loadSampleWorkbook = useCallback(async () => {
    const exists = books.some(
      (b) => b.title === 'My First Pencil & Writing Skills Workbook' && !b.is_archived,
    );
    if (exists) {
      showNotice('info', 'The sample workbook is already in your workspace.');
      return;
    }
    const created = await addBook(buildSampleWorkbookDraft());
    if (created) {
      recordActivity(
        'Loaded sample project',
        created.title,
        'Starter test project (not cloud-synced unless signed in)',
        created.id,
      );
    }
  }, [books, addBook, recordActivity, showNotice]);

  const updateDefaults = useCallback(
    (next: StudioDefaults) => {
      setDefaults(next);
      saveStudioDefaults(next);
      showNotice('success', 'Saved publishing defaults.');
    },
    [showNotice],
  );

  const resetLocalData = useCallback(() => {
    clearLocalWorkspaceData();
    if (backendMode === 'local_dev') {
      setBooks([]);
      setActiveBookId(null);
      setHasUnsavedChanges(false);
    }
    setActivity([]);
    showNotice('info', 'Cleared local development workspace data.');
  }, [backendMode, showNotice]);

  const exportLocalBackup = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      source: backendMode,
      books,
      activity,
      defaults,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `myboo-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showNotice('success', 'Downloaded JSON workspace backup.');
  }, [backendMode, books, activity, defaults, showNotice]);

  const openCreateBookModal = useCallback(() => {
    if (!ensureCanMutate()) return;
    setEditingBook(null);
    setIsBookModalOpen(true);
  }, [ensureCanMutate]);

  const openEditBookModal = useCallback(
    (book: BookRecord) => {
      if (!ensureCanMutate()) return;
      setEditingBook(book);
      setIsBookModalOpen(true);
    },
    [ensureCanMutate],
  );

  const closeBookModal = useCallback(() => {
    setIsBookModalOpen(false);
    setEditingBook(null);
  }, []);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? null,
    [books, activeBookId],
  );

  const value: StudioContextValue = {
    activeNav,
    setActiveNav,
    openBookWorkspace,
    hasUnsavedChanges,
    setHasUnsavedChanges,
    pendingNavPromptOpen: Boolean(pendingNav),
    confirmPendingNav,
    cancelPendingNav,
    configStatus,
    configError,
    backendMode,
    supabaseClient,
    user,
    session,
    books,
    booksLoading,
    booksError,
    activeBookId,
    activeBook,
    setActiveBookId,
    activity,
    defaults,
    updateDefaults,
    notice,
    dismissNotice,
    showNotice,
    refreshConfig,
    refreshBooks,
    signIn,
    signUp,
    signOut,
    addBook,
    editBook,
    applyRestoredBook,
    duplicateBook,
    toggleArchiveBook,
    removeBook,
    loadSampleWorkbook,
    resetLocalData,
    exportLocalBackup,
    isBookModalOpen,
    editingBook,
    openCreateBookModal,
    openEditBookModal,
    closeBookModal,
  };

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used inside StudioProvider');
  }
  return ctx;
}
