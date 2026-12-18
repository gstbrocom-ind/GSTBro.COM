import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  isChunkError: boolean;
}

const CHUNK_RELOAD_KEY = 'gstbro_chunk_reload_at';

function looksLikeChunkError(error: Error): boolean {
  const msg = (error?.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module')
  );
}

/**
 * Recovers gracefully from stale-deploy dynamic import failures and unexpected render errors.
 */
export class ChunkErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      isChunkError: looksLikeChunkError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (looksLikeChunkError(error) && typeof window !== 'undefined') {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
        const now = Date.now();
        // Auto-reload once per 30 seconds to pick up fresh Vercel chunk hashes seamlessly
        if (now - lastReload > 30_000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
          window.location.reload();
          return;
        }
      } catch {
        // Ignore sessionStorage restrictions
      }
    }
    console.error('Route boundary caught error:', error, info);
  }

  handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center shadow-lg space-y-4">
          <div className="w-12 h-12 mx-auto rounded-full bg-blue-50 dark:bg-blue-950/60 flex items-center justify-center text-2xl">
            {this.state.isChunkError ? '🔄' : '⚠️'}
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            {this.state.isChunkError ? 'New Version Available' : 'Something Went Wrong'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {this.state.isChunkError
              ? 'GSTBro was just updated. Tap below to load the latest version cleanly.'
              : 'We hit an unexpected display glitch. Reloading the page usually fixes this right away.'}
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition cursor-pointer"
          >
            Reload Page
          </button>
        </div>
      </div>
    );
  }
}
