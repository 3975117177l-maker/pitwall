import { Component, type ErrorInfo, type ReactNode } from 'react';
import { resetAllLazyWithRetry } from '../app/lazyWithRetry.js';
import { clearAllSaveSlots } from '../app/saveManager.js';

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
    try {
      await clearAllSaveSlots();
    } finally {
      window.location.href = window.location.pathname;
    }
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

export interface FuiOverlayErrorBoundaryProps {
  layerKey: string;
  children: ReactNode;
  onRetry?: () => void;
  onReload?: () => void;
  onClose: () => void;
}

interface FuiOverlayErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  prevLayerKey: string;
}

export class FuiOverlayErrorBoundary extends Component<
  FuiOverlayErrorBoundaryProps,
  FuiOverlayErrorBoundaryState
> {
  override state: FuiOverlayErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    prevLayerKey: this.props.layerKey,
  };

  static getDerivedStateFromProps(
    props: FuiOverlayErrorBoundaryProps,
    state: FuiOverlayErrorBoundaryState,
  ): Partial<FuiOverlayErrorBoundaryState> | null {
    if (props.layerKey !== state.prevLayerKey) {
      return {
        hasError: false,
        errorMessage: '',
        prevLayerKey: props.layerKey,
      };
    }
    return null;
  }

  static getDerivedStateFromError(error: Error): Partial<FuiOverlayErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || '浮层模块加载失败',
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Keep overlay failure isolated inside the docked FUI panel
  }

  private handleRetry = () => {
    resetAllLazyWithRetry();
    this.props.onRetry?.();
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <aside className="fui-dock-host" role="alert" data-testid="fui-layer-error">
        <div className="fui-overlay-panel">
          <div className="fui-overlay-rail">
            <div className="fui-rail-left">
              <span className="fui-rail-tag is-critical">MODULE LOAD ERROR</span>
            </div>
            <div className="fui-rail-right">
              <span>FUI LAYER RECOVERY</span>
            </div>
          </div>
          <header className="fui-overlay-header">
            <div className="fui-overlay-title-wrap">
              <h2>战术浮层加载失败</h2>
              <span className="fui-overlay-subtitle">{this.state.errorMessage}</span>
            </div>
            <div className="fui-overlay-actions">
              <button
                type="button"
                className="fui-close-btn"
                data-testid="fui-layer-close-btn"
                onClick={this.props.onClose}
              >
                关闭面板
              </button>
            </div>
          </header>
          <div className="fui-overlay-body">
            <p className="briefing-copy">
              可能是网络连接波动，或站点刚发布新版本导致资源哈希过期。您可以尝试重新加载该浮层、刷新获取新版，或关闭面板继续指挥比赛。
            </p>
            <div className="briefing-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="fui-layer-retry-btn"
                onClick={this.handleRetry}
              >
                重试加载
              </button>
              <button
                type="button"
                className="btn-control"
                data-testid="fui-layer-reload-btn"
                onClick={this.handleReload}
              >
                刷新获取新版
              </button>
              <button
                type="button"
                className="btn-control"
                onClick={this.props.onClose}
              >
                关闭面板
              </button>
            </div>
          </div>
        </div>
      </aside>
    );
  }
}
