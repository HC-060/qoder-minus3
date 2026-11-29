import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // 根级兜底已经可见；不把异常重新抛到 window。
  }

  private resetSession = (): void => {
    try {
      localStorage.removeItem('minus3.session.v1');
      localStorage.removeItem('minus3.guide.seen');
    } finally {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="modal-backdrop" role="alert">
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="fatal-error-title">
          <header>
            <h2 id="fatal-error-title">页面遇到未捕获异常</h2>
          </header>
          <div className="modal-body">
            <p>当前页面已安全停止，未变成空白页。你可以清空本地会话后重试。</p>
            <pre className="ack-pre">{this.state.error.message || String(this.state.error)}</pre>
            <div className="modal-actions">
              <button type="button" className="primary" onClick={this.resetSession}>
                清空本地会话并重试
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
