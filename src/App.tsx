import { useState } from 'react';
import { X } from 'lucide-react';
import { BookFormModal } from './components/BookFormModal.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SetupBanner } from './components/SetupBanner.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { StudioProvider, useStudio } from './context/StudioContext.tsx';
import { AIWriterView } from './modules/AIWriterView.tsx';
import { BookPlannerView } from './modules/BookPlannerView.tsx';
import { BookWorkspaceView } from './modules/BookWorkspaceView.tsx';
import { CoverStudioView } from './modules/CoverStudioView.tsx';
import { DashboardView } from './modules/DashboardView.tsx';
import { IllustrationLabView } from './modules/IllustrationLabView.tsx';
import { MyBooksView } from './modules/MyBooksView.tsx';
import { PageDesignerView } from './modules/PageDesignerView.tsx';
import { PdfProductionView } from './modules/PdfProductionView.tsx';
import { PhaseWorkspaceView } from './modules/PhaseWorkspaceView.tsx';
import { PublishingManagerView } from './modules/PublishingManagerView.tsx';
import { QualityControlView } from './modules/QualityControlView.tsx';
import { ResearchLabView } from './modules/ResearchLabView.tsx';
import { SettingsView } from './modules/SettingsView.tsx';
import { NAV_MODULES } from './types/studio.ts';

function StudioShell() {
  const {
    activeNav,
    notice,
    dismissNotice,
    pendingNavPromptOpen,
    confirmPendingNav,
    cancelPendingNav,
  } = useStudio();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const currentModule = NAV_MODULES.find((m) => m.id === activeNav);

  const renderMainContent = () => {
    if (activeNav === 'dashboard') return <DashboardView />;
    if (activeNav === 'books') return <MyBooksView />;
    if (activeNav === 'book_workspace') return <BookWorkspaceView />;
    if (activeNav === 'research') return <ResearchLabView />;
    if (activeNav === 'planner') return <BookPlannerView />;
    if (activeNav === 'writer') return <AIWriterView />;
    if (activeNav === 'illustrations') return <IllustrationLabView />;
    if (activeNav === 'designer') return <PageDesignerView />;
    if (activeNav === 'cover') return <CoverStudioView />;
    if (activeNav === 'qc') return <QualityControlView />;
    if (activeNav === 'pdf') return <PdfProductionView />;
    if (activeNav === 'publishing') return <PublishingManagerView />;
    if (activeNav === 'settings') return <SettingsView />;
    if (currentModule) return <PhaseWorkspaceView module={currentModule} />;
    return <DashboardView />;
  };

  return (
    <div className="min-h-screen bg-ivory text-ink flex">
      <Sidebar mobileOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar onOpenMobileMenu={() => setMobileMenuOpen(true)} />

        <main
          className={`flex-1 w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 ${
            activeNav === 'designer' || activeNav === 'cover' ? 'max-w-[1600px]' : 'max-w-[1280px]'
          }`}
        >
          <SetupBanner />
          {renderMainContent()}
        </main>
      </div>

      <BookFormModal />

      <ConfirmDialog
        open={pendingNavPromptOpen}
        title="Discard unsaved changes?"
        description="You have unsaved changes in the Book Workspace. Leaving now will discard those edits."
        confirmLabel="Discard and leave"
        cancelLabel="Stay here"
        destructive
        onConfirm={confirmPendingNav}
        onCancel={cancelPendingNav}
      />

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm flex items-start gap-3 px-4 py-3 rounded-md border shadow-sm text-sm ${
            notice.tone === 'error'
              ? 'bg-status-err-bg border-status-err/30 text-status-err'
              : notice.tone === 'warning'
                ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                : notice.tone === 'success'
                  ? 'bg-status-ok-bg border-status-ok/30 text-status-ok'
                  : 'bg-paper border-border-strong text-ink'
          }`}
        >
          <span className="leading-snug">{notice.text}</span>
          <button
            type="button"
            onClick={dismissNotice}
            aria-label="Dismiss notification"
            className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudioProvider>
        <StudioShell />
      </StudioProvider>
    </ErrorBoundary>
  );
}
