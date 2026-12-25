import { Component, type ErrorInfo, type ReactNode } from 'react';
import { OctagonX, RotateCcw } from 'lucide-react';

/**
 * Returns true only when Vite HMR is active and the error matches a known
 * preview/proxy HMR WebSocket disconnect failure.
 */
export function isViteHmrDisconnectError(input: unknown, source?: string): boolean {
  if (!import.meta.hot) return false;

  const parts: string[] = [];
  if (source) parts.push(source);

  if (typeof input === 'string') {
    parts.push(input);
  } else if (input instanceof Error) {
    parts.push(input.message || '', input.stack || '');
  } else if (input && typeof input === 'object') {
    const record = input as { message?: unknown; stack?: unknown; filename?: unknown };
    if (typeof record.message === 'string') parts.push(record.message);
    if (typeof record.stack === 'string') parts.push(record.stack);
    if (typeof record.filename === 'string') parts.push(record.filename);
  }

  const combined = parts.join('\n');
  if (!combined) return false;

  const isClosedWithoutOpened = /WebSocket closed without opened/i.test(combined);
  const isViteClientSocket =
    combined.includes('@vite/client') &&
    /(websocket|hmr|failed to connect|connection (lost|closed)|socket)/i.test(combined);

  return isClosedWithoutOpened || isViteClientSocket;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  detail: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    detail: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    if (isViteHmrDisconnectError(error)) {
      return { hasError: false, message: '', detail: '' };
    }
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
      detail: '',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isViteHmrDisconnectError(error)) {
      return;
    }
    console.error(`[RigGate:${this.props.scope ?? 'app'}] Render failure:`, error, info);
    if (info.componentStack) {
      this.setState({ detail: info.componentStack.trim() });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '', detail: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="bench-panel mx-auto my-6 flex max-w-xl flex-col items-center justify-center rounded-[4px] p-8 text-center"
        >
          <OctagonX className="mb-3 h-6 w-6 text-verdict-block" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink-primary">
            {this.props.scope ? `${this.props.scope} encountered an error` : 'RigGate encountered an error'}
          </h2>
          <p className="mt-1.5 font-mono text-xs text-ink-secondary break-words max-w-md">
            {this.state.message}
          </p>
          {this.state.detail && (
            <details className="mt-3 w-full max-w-md text-left">
              <summary className="cursor-pointer font-mono text-xs text-ink-muted hover:text-ink-secondary">
                Diagnostic stack
              </summary>
              <pre className="mt-1.5 max-h-40 overflow-auto rounded-[3px] border border-bench-line bg-[#05070a] p-2 font-mono text-xs text-ink-muted whitespace-pre-wrap">
                {this.state.detail}
              </pre>
            </details>
          )}
          <div className="mt-4 flex items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="bench-field flex h-8 cursor-pointer items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-ink-primary hover:border-bench-line-strong"
            >
              <RotateCcw className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>Retry Pane</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex h-8 cursor-pointer items-center rounded-[3px] bg-accent px-3 text-xs font-semibold text-[#031014] hover:bg-accent-hover"
            >
              Reload Bench
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
