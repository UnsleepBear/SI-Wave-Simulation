import { Component, type ErrorInfo, type ReactNode } from 'react';
import { WaveSIWorkbench } from './components/WaveSIWorkbench';

interface ErrorBoundaryState {
  error: Error | null;
  resetKey: number;
}

class WorkbenchErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    error: null,
    resetKey: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('WaveSI Workbench caught render error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-lg border border-rose-500/40 bg-[#111827] p-6 space-y-4">
            <h1 className="text-base font-semibold text-rose-400">
              WaveSI 运行异常已拦截
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              工作台遇到未预期的前端异常，已自动隔离防止白屏崩溃：
            </p>
            <pre className="rounded border border-slate-800 bg-[#080D1A] p-3 text-[11px] font-mono text-rose-300 overflow-x-auto whitespace-pre-wrap">
              {this.state.error.message}
            </pre>
            <button
              type="button"
              onClick={() =>
                this.setState((prev) => ({ error: null, resetKey: prev.resetKey + 1 }))
              }
              className="rounded bg-cyan-600 hover:bg-cyan-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              重置并恢复工作台
            </button>
          </div>
        </div>
      );
    }

    return <div key={this.state.resetKey}>{this.props.children}</div>;
  }
}

export default function App() {
  return (
    <WorkbenchErrorBoundary>
      <WaveSIWorkbench />
    </WorkbenchErrorBoundary>
  );
}
