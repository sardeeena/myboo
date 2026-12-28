import { useState } from 'react';
import { RefreshCw, Download, Trash2, LogOut } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import { KDP_TRIM_SIZES, LANGUAGES, MARKETPLACES } from '../types/studio.ts';

export function SettingsView() {
  const {
    configStatus,
    configError,
    backendMode,
    user,
    refreshConfig,
    signIn,
    signUp,
    signOut,
    defaults,
    updateDefaults,
    loadSampleWorkbook,
    exportLocalBackup,
    resetLocalData,
  } = useStudio();

  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<{ tone: 'error' | 'info'; text: string } | null>(
    null,
  );

  const [authorName, setAuthorName] = useState(defaults.authorName);
  const [publisherName, setPublisherName] = useState(defaults.publisherName);
  const [language, setLanguage] = useState(defaults.language);
  const [marketplace, setMarketplace] = useState(defaults.marketplace);
  const [trimSize, setTrimSize] = useState(defaults.trimSize);

  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthFeedback(null);
    setAuthBusy(true);

    if (authTab === 'signin') {
      const res = await signIn(email.trim(), password);
      if (res.error) setAuthFeedback({ tone: 'error', text: res.error });
    } else {
      const res = await signUp(email.trim(), password, displayName);
      if (res.error) {
        setAuthFeedback({ tone: 'error', text: res.error });
      } else if (res.message) {
        setAuthFeedback({ tone: 'info', text: res.message });
      }
    }
    setAuthBusy(false);
  };

  const handleSaveDefaults = (e: React.FormEvent) => {
    e.preventDefault();
    updateDefaults({
      authorName: authorName.trim(),
      publisherName: publisherName.trim() || 'MyBoo Publishing',
      language,
      marketplace,
      trimSize,
    });
  };

  const supabaseReady = Boolean(configStatus?.supabase.configured);

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="pb-5 border-b border-border-hairline">
        <h1 className="font-display text-3xl font-semibold text-ink tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Supabase connection status, authentication, server-managed AI providers, and studio
          defaults.
        </p>
      </div>

      {/* 1. Supabase Backend & Auth */}
      <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-ink">
              Supabase Backend &amp; Authentication
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Supabase is the exclusive cloud database, authentication, and private storage layer.
              Firebase is not used in this project.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshConfig()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ink-secondary border border-border-hairline rounded hover:bg-cream transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Recheck</span>
          </button>
        </div>

        {configError && (
          <p className="text-sm text-status-err bg-status-err-bg px-4 py-2.5 rounded">{configError}</p>
        )}

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-4 border-t border-border-hairline text-sm">
          <div>
            <dt className="text-xs text-ink-muted">Active persistence mode</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {backendMode === 'supabase_authenticated'
                ? 'Supabase PostgreSQL (Cloud synced)'
                : backendMode === 'supabase_signed_out'
                  ? 'Supabase connected (Sign in required)'
                  : 'Local Development Mode (Browser storage only)'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Environment</dt>
            <dd className="mt-0.5 font-mono text-xs text-ink">
              {configStatus?.environment ?? 'unknown'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Supabase URL &amp; anon key</dt>
            <dd
              className={`mt-0.5 text-xs font-medium ${
                supabaseReady ? 'text-status-ok' : 'text-status-warn'
              }`}
            >
              {supabaseReady ? 'Configured' : 'Not configured'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Private storage buckets</dt>
            <dd className="mt-0.5 font-mono text-xs text-ink-secondary">
              {configStatus?.supabase.assetsBucket ?? 'book-assets'} ·{' '}
              {configStatus?.supabase.exportsBucket ?? 'book-exports'}
            </dd>
          </div>
        </dl>

        {!supabaseReady ? (
          <div className="pt-4 border-t border-border-hairline space-y-3">
            <p className="text-sm font-medium text-ink">To enable cloud persistence:</p>
            <ol className="list-decimal list-inside text-sm text-ink-secondary space-y-1.5 leading-relaxed">
              <li>Create a dedicated Supabase project for MyBoo Book Studio.</li>
              <li>
                Run migrations <span className="font-mono text-xs">0001</span> through{' '}
                <span className="font-mono text-xs">0005</span> in order inside the Supabase SQL
                Editor to create all tables, RLS policies, and private buckets.
              </li>
              <li>
                Add <span className="font-mono text-xs">VITE_SUPABASE_URL</span>,{' '}
                <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span>,{' '}
                <span className="font-mono text-xs">SUPABASE_URL</span>, and{' '}
                <span className="font-mono text-xs">SUPABASE_ANON_KEY</span> to your environment
                (see <span className="font-mono text-xs">.env.example</span>). All writes run with
                user-scoped JWTs and RLS — no service-role key is required.
              </li>
            </ol>
          </div>
        ) : user ? (
          <div className="pt-4 border-t border-border-hairline flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-ink-muted">Signed in as</p>
              <p className="text-sm font-medium text-ink mt-0.5">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <div className="pt-4 border-t border-border-hairline max-w-md space-y-4">
            <div className="inline-flex gap-1 p-1 bg-cream border border-border-hairline rounded">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signin');
                  setAuthFeedback(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  authTab === 'signin' ? 'bg-paper text-ink border border-border-hairline' : 'text-ink-secondary'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signup');
                  setAuthFeedback(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  authTab === 'signup' ? 'bg-paper text-ink border border-border-hairline' : 'text-ink-secondary'
                }`}
              >
                Create account
              </button>
            </div>

            {authFeedback && (
              <p
                className={`text-sm px-3.5 py-2 rounded ${
                  authFeedback.tone === 'error'
                    ? 'text-status-err bg-status-err-bg'
                    : 'text-status-ok bg-status-ok-bg'
                }`}
              >
                {authFeedback.text}
              </p>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authTab === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-ink mb-1">
                    Display name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                  />
                </div>
              )}
              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-ink mb-1">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-ink mb-1">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? 'Working...' : authTab === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            </form>
          </div>
        )}
      </section>

      {/* 2. AI Provider Abstraction Status (Server-side secrets only) */}
      <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">AI Provider Readiness</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            API keys are stored exclusively on the server and are never entered or exposed in the
            browser. AI generation is never triggered automatically.
          </p>
        </div>

        <div className="divide-y divide-border-hairline border-t border-border-hairline">
          <div className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-ink">
                Text generation ({configStatus?.providers.text.provider ?? 'gemini'} ·{' '}
                <span className="font-mono text-xs font-normal">
                  {configStatus?.providers.text.model ?? 'gemini-helium'}
                </span>
                )
              </p>
              <p className="text-xs text-ink-muted mt-1">
                {configStatus?.providers.text.costNotice ??
                  'Configured via server-side GEMINI_API_KEY.'}
              </p>
            </div>
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                configStatus?.providers.text.configured ? 'text-status-ok' : 'text-ink-muted'
              }`}
            >
              {configStatus?.providers.text.configured ? 'Key present' : 'Not configured'}
            </span>
          </div>

          <div className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-ink">
                Image generation ({configStatus?.providers.image.provider ?? 'unconfigured'}
                {configStatus?.providers.image.model ? (
                  <>
                    {' '}· <span className="font-mono text-xs font-normal">{configStatus.providers.image.model}</span>
                  </>
                ) : null}
                )
              </p>
              <p className="text-xs text-ink-muted mt-1">
                {configStatus?.providers.image.costNotice ??
                  'Configured via server-side AI_IMAGE_PROVIDER and AI_IMAGE_API_KEY (or GEMINI_API_KEY when AI_IMAGE_PROVIDER=gemini).'}
              </p>
            </div>
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                configStatus?.providers.image.configured ? 'text-status-ok' : 'text-ink-muted'
              }`}
            >
              {configStatus?.providers.image.configured ? 'Key present' : 'Not configured'}
            </span>
          </div>
        </div>
      </section>

      {/* 3. Publishing Defaults */}
      <section className="bg-paper border border-border-hairline rounded-md p-6">
        <h2 className="font-display text-xl font-semibold text-ink">Publishing Defaults</h2>
        <p className="mt-1 text-sm text-ink-secondary mb-5">
          Pre-filled when creating new book projects in this studio.
        </p>

        <form onSubmit={handleSaveDefaults} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="def-author" className="block text-xs font-medium text-ink mb-1">
                Default author name
              </label>
              <input
                id="def-author"
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
              />
            </div>
            <div>
              <label htmlFor="def-pub" className="block text-xs font-medium text-ink mb-1">
                Default publisher / imprint
              </label>
              <input
                id="def-pub"
                type="text"
                value={publisherName}
                onChange={(e) => setPublisherName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="def-lang" className="block text-xs font-medium text-ink mb-1">
                Language
              </label>
              <select
                id="def-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="def-market" className="block text-xs font-medium text-ink mb-1">
                Marketplace
              </label>
              <select
                id="def-market"
                value={marketplace}
                onChange={(e) => setMarketplace(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
              >
                {MARKETPLACES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="def-trim" className="block text-xs font-medium text-ink mb-1">
                Default trim size
              </label>
              <select
                id="def-trim"
                value={trimSize}
                onChange={(e) => setTrimSize(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
              >
                {KDP_TRIM_SIZES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer"
            >
              Save defaults
            </button>
          </div>
        </form>
      </section>

      {/* 4. Data & Starter Tools */}
      <section className="bg-paper border border-border-hairline rounded-md p-6 space-y-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">Workspace Data Tools</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Export a local JSON snapshot, load the sample starter workbook, or clear local browser
            development records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void loadSampleWorkbook()}
            className="px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
          >
            Load Sample Workbook
          </button>
          <button
            type="button"
            onClick={exportLocalBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-ink border border-border-strong rounded hover:bg-cream transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export JSON backup</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-status-err border border-border-hairline rounded hover:bg-status-err-bg transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Clear local data</span>
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Clear local browser data?"
        description="This removes books and activity stored only in this browser's local development mode. It never deletes records in Supabase."
        confirmLabel="Clear local data"
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          resetLocalData();
          setConfirmResetOpen(false);
        }}
      />
    </div>
  );
}
