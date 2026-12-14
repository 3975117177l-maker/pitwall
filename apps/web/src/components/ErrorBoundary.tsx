import { Component, type ErrorInfo, type ReactNode } from 'react';
import { deleteSaveSlot, PRIMARY_SAVE_SLOT_ID } from '../app/saveManager.js';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || '页面渲染发生未知异常',
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Keep recovery UI self-contained without leaking user data externally
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleClearAndReset = async () => {
    await deleteSaveSlot(PRIMARY_SAVE_SLOT_ID);
    window.location.href = window.location.pathname;
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="briefing-shell" role="alert" data-testid="error-boundary-fallback">
        <section className="briefing-card">
          <div className="badge-row">
            <span className="pill pill-warn">安全回退保护</span>
          </div>
          <h1 className="briefing-title">策略工作台遇到渲染异常</h1>
          <p className="briefing-copy">
            系统已拦截异常以防止白屏（{this.state.errorMessage}）。您可以尝试刷新页面，或清理本地临时缓存后返回简报重新开始。
          </p>
          <div className="briefing-actions">
            <button type="button" className="btn-primary" onClick={this.handleReload}>
              刷新恢复
            </button>
            <button type="button" className="btn-control" onClick={this.handleClearAndReset}>
              清理存档缓存并返回简报
            </button>
          </div>
        </section>
      </main>
    );
  }
}
