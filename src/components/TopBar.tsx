import { Menu, Plus } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { NAV_MODULES } from '../types/studio.ts';

interface TopBarProps {
  onOpenMobileMenu: () => void;
}

export function TopBar({ onOpenMobileMenu }: TopBarProps) {
  const { activeNav, activeBook, openCreateBookModal } = useStudio();
  const meta = NAV_MODULES.find((m) => m.id === activeNav);

  return (
    <header className="sticky top-0 z-30 h-16 bg-ivory/95 backdrop-blur-sm border-b border-border-hairline px-4 sm:px-8 flex items-center justify-between gap-6">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 text-ink-secondary hover:text-ink rounded cursor-pointer"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
          <span className="text-ink-muted hidden sm:inline">MyBoo Book Studio</span>
          <span className="text-border-strong hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-medium text-ink">
            {activeNav === 'book_workspace' ? 'Book Workspace' : (meta?.label ?? 'Studio')}
          </span>
          {activeBook && activeNav !== 'dashboard' && activeNav !== 'settings' && (
            <>
              <span className="text-border-strong hidden md:inline" aria-hidden="true">
                /
              </span>
              <span className="text-ink-secondary truncate max-w-[260px] hidden md:inline">
                {activeBook.title}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={openCreateBookModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>New Book</span>
        </button>
      </div>
    </header>
  );
}
