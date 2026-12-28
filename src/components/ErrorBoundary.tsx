import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error handled gracefully by fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-[#FAFAF7] dark:bg-[#111214] text-[#141413] dark:text-[#EAE8E3] flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-[#D4D1C7] dark:border-[#2E333C] p-8 text-center">
            <h1 className="font-serif text-2xl font-semibold">
              Something interrupted this edition
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#52514C] dark:text-[#B4B2AA]">
              We could not render the page right now. Refresh the browser to return to the sample
              edition.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 px-5 py-2 text-xs font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#141413] dark:bg-[#EAE8E3] rounded-sm cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
