import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface BoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { hasError: true, message: error?.message || 'Lỗi hiển thị không xác định' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[VietnamLife] Uncaught UI error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#0e151d] p-6 text-center text-slate-100">
          <div className="max-w-md rounded-2xl border border-white/15 bg-[#141e29] p-6 shadow-2xl">
            <p className="text-xs font-semibold tracking-wider text-[#e5a93c] uppercase">
              VIETNAM LIFE ONLINE V0.4.5.1
            </p>
            <h1 className="mt-2 text-lg font-bold text-white">Đã xảy ra gián đoạn khi hiển thị</h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-xl bg-[#e5a93c] px-4 py-2 text-xs font-semibold text-[#101820] hover:bg-[#f0ba53]"
            >
              Tải lại trò chơi
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
