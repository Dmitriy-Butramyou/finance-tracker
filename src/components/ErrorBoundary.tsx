import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      let parsedError: Record<string, unknown> | null = null;
      try {
        parsedError = JSON.parse(this.state.errorMessage);
      } catch {
        parsedError = null;
      }

      return (
        <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-[#E5E0D8] p-8">
            <div className="flex items-center gap-3 text-[#B91C1C] mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-xl font-display font-semibold">Security or Ledger Error</h1>
            </div>
            <p className="text-sm text-[#57534E] mb-4">
              The operation was blocked or encountered a permission constraint.
            </p>
            {parsedError ? (
              <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 mb-6 text-xs font-mono overflow-x-auto space-y-1">
                <div>
                  <span className="text-[#57534E]">Operation:</span>{' '}
                  <span>{String(parsedError.operationType || 'unknown')}</span>
                </div>
                <div>
                  <span className="text-[#57534E]">Path:</span>{' '}
                  <span>{String(parsedError.path || 'unknown')}</span>
                </div>
                <div>
                  <span className="text-[#57534E]">Message:</span>{' '}
                  <span>{String(parsedError.error || '')}</span>
                </div>
              </div>
            ) : (
              <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 mb-6 text-xs font-mono break-words">
                {this.state.errorMessage}
              </div>
            )}
            <button
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F5338] text-white text-sm font-medium hover:bg-[#0A3D28] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload Ledger</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
