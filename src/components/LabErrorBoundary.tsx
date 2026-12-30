import React from 'react';

interface LabErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  onResetAutosave?: () => void;
  onRetry?: () => void;
}

interface LabErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class LabErrorBoundary extends React.Component<
  LabErrorBoundaryProps,
  LabErrorBoundaryState
> {
  public override state: LabErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): LabErrorBoundaryState {
    return { hasError: true, error };
  }

  public override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      '[LabErrorBoundary]',
      this.props.title ?? 'Laboratory View',
      error,
      info.componentStack
    );
  }

  private readonly handleRetry = (): void => {
    this.setState({ hasError: false, error: null });
    this.props.onRetry?.();
  };

  private readonly handleReloadPage = (): void => {
    window.location.reload();
  };

  private readonly handleResetAutosave = (): void => {
    this.props.onResetAutosave?.();
    this.setState({ hasError: false, error: null });
  };

  public override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.title ?? 'Laboratory View Interrupted';
    const message =
      this.state.error?.message || 'An unexpected rendering error interrupted this module.';

    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-obsidian-950 text-stone-100 p-6">
        <section
          role="alert"
          aria-live="assertive"
          className="w-full max-w-md rounded-2xl bg-obsidian-900/95 border border-amber-500/30 shadow-2xl p-6 flex flex-col gap-4"
        >
          <header className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <span
                className="material-symbols-outlined text-[22px] text-amber-400"
                aria-hidden="true"
              >
                warning
              </span>
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-semibold text-stone-100 leading-tight">
                {title}
              </h1>
              <p className="text-xs text-stone-400 mt-1">
                The darkroom module encountered a runtime fault. You can retry without losing
                session state, reload the page, or clear saved data.
              </p>
            </div>
          </header>

          <div className="rounded-lg bg-obsidian-950/90 border border-white/10 px-3 py-2 font-mono text-[11px] text-amber-200/90 break-words max-h-28 overflow-y-auto lab-scroller">
            {message}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-obsidian-950 text-xs font-label font-semibold transition-colors flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                refresh
              </span>
              Retry
            </button>

            <button
              type="button"
              onClick={this.handleReloadPage}
              className="px-3.5 py-2 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/15 text-stone-100 text-xs font-label font-medium transition-colors flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                restart_alt
              </span>
              Reload Page
            </button>

            {this.props.onResetAutosave && (
              <button
                type="button"
                onClick={this.handleResetAutosave}
                className="px-3.5 py-2 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/35 text-rose-200 text-xs font-label font-medium transition-colors flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  delete_sweep
                </span>
                Reset Autosave
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }
}
