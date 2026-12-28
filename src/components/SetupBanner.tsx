import { AlertCircle, Cloud, ArrowRight } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';

export function SetupBanner() {
  const { backendMode, setActiveNav, activeNav } = useStudio();

  if (backendMode === 'loading' || backendMode === 'supabase_authenticated') {
    return null;
  }

  const isSignedOut = backendMode === 'supabase_signed_out';

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 bg-status-warn-bg border border-amber-rule rounded-md mb-6"
      role="status"
    >
      <div className="flex items-start gap-3 min-w-0">
        {isSignedOut ? (
          <Cloud className="w-4 h-4 text-status-warn shrink-0 mt-0.5" aria-hidden="true" />
        ) : (
          <AlertCircle className="w-4 h-4 text-status-warn shrink-0 mt-0.5" aria-hidden="true" />
        )}
        <p className="text-sm text-ink leading-snug">
          {isSignedOut ? (
            <>
              <span className="font-semibold">Supabase connected — sign in required.</span>{' '}
              Authenticate with your MyBoo account to access and save cloud-synced books.
            </>
          ) : (
            <>
              <span className="font-semibold">Local Development Mode.</span> Supabase credentials
              are not configured yet, so projects are stored only in this browser. Cloud sync, auth,
              and private storage activate once your dedicated Supabase project is connected.
            </>
          )}
        </p>
      </div>
      {activeNav !== 'settings' && (
        <button
          type="button"
          onClick={() => setActiveNav('settings')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-accent hover:text-amber-accent-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>{isSignedOut ? 'Sign in' : 'Setup guide'}</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
