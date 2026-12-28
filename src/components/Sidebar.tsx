import {
  LayoutDashboard,
  BookOpen,
  Search,
  ListChecks,
  PenTool,
  Image as ImageIcon,
  LayoutGrid,
  BookMarked,
  ShieldCheck,
  FileDown,
  Send,
  FolderArchive,
  Settings,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { NAV_MODULES, type NavModuleId } from '../types/studio.ts';

const ICON_MAP: Record<NavModuleId, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  books: BookOpen,
  book_workspace: BookOpen,
  research: Search,
  planner: ListChecks,
  writer: PenTool,
  illustrations: ImageIcon,
  designer: LayoutGrid,
  cover: BookMarked,
  qc: ShieldCheck,
  pdf: FileDown,
  publishing: Send,
  assets: FolderArchive,
  settings: Settings,
};

const GROUPS: { id: 'studio' | 'workflow' | 'production' | 'system'; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'workflow', label: 'Editorial Workflow' },
  { id: 'production', label: 'Production & Release' },
  { id: 'system', label: 'Workspace' },
];

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const { activeNav, setActiveNav, backendMode, user } = useStudio();

  const handleSelect = (id: NavModuleId) => {
    setActiveNav(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-cream border-r border-border-hairline w-[252px] select-none">
      <div className="flex items-center justify-between px-5 h-16 border-b border-border-hairline shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="text-left cursor-pointer"
        >
          <span className="font-display text-xl font-semibold tracking-tight text-ink whitespace-nowrap">
            MyBoo
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-ink-muted hover:text-ink rounded cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary">
        {GROUPS.map((group) => {
          const items = NAV_MODULES.filter((m) => m.group === group.id);
          return (
            <div key={group.id}>
              <p className="px-2.5 mb-1.5 text-xs font-medium text-ink-muted">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = ICON_MAP[item.id];
                  const isActive = activeNav === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(item.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded transition-colors cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-paper text-ink font-semibold border border-border-hairline'
                            : 'text-ink-secondary hover:bg-linen/70 hover:text-ink border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-amber-accent' : 'text-ink-muted'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.status === 'planned' && (
                          <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                            P{item.phase}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-border-hairline shrink-0">
        <p className="text-xs font-medium text-ink">
          {backendMode === 'supabase_authenticated'
            ? 'Supabase connected'
            : backendMode === 'supabase_signed_out'
              ? 'Sign-in required'
              : backendMode === 'loading'
                ? 'Checking backend'
                : 'Local dev mode'}
        </p>
        <p className="text-xs text-ink-muted truncate mt-0.5">
          {user?.email ?? (backendMode === 'local_dev' ? 'Browser storage only' : 'Not authenticated')}
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-ink/35"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 h-full">{navContent}</aside>
        </div>
      )}
    </>
  );
}
