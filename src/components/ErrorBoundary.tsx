import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  scopeLabel?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Unexpected rendering exception.',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MERIDIAN ErrorBoundary]', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="w-full h-full flex items-center justify-center p-6"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
      >
        <div
          className="w-full max-w-[440px] border p-5 flex flex-col gap-3"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-strong)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} style={{ color: 'var(--status-fault)' }} />
            <span className="micro-label" style={{ color: 'var(--status-fault)' }}>
              {this.props.scopeLabel ?? 'RENDER ENGINE INTERRUPTED'}
            </span>
          </div>
          <h2 className="heading-lg m-0">Telemetry Surface Recovery</h2>
          <p
            className="mono-data text-[12px] p-2.5 border m-0 break-words"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            {this.state.message}
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="mono-data text-[11px] px-3 py-2 border inline-flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--accent-signal-dim)',
                borderColor: 'var(--accent-signal-border)',
                color: 'var(--text-primary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <RotateCcw size={12} /> REINITIALIZE
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mono-data text-[11px] px-3 py-2 border"
              style={{
                backgroundColor: 'var(--bg-surface-2)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              RELOAD OBSERVATORY
            </button>
          </div>
        </div>
      </div>
    );
  }
}
