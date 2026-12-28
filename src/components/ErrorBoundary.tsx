import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected interface error occurred.' };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MyBoo ErrorBoundary]', error, info.componentStack);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-ivory text-ink flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-paper border border-border-hairline rounded-md p-8">
            <h1 className="font-display text-2xl font-semibold text-ink mb-2">
              Something went wrong
            </h1>
            <p className="text-sm text-ink-secondary mb-6 leading-relaxed">
              MyBoo Book Studio encountered an unexpected error while rendering this view. Your saved
              data has not been modified.
            </p>
            <p className="font-mono text-xs text-ink-muted bg-cream border border-border-hairline rounded px-3 py-2 mb-6 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
