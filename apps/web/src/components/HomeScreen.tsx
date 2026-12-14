import { ENGINE_VERSION, type SaveSlotSummary, type ScenarioCatalogEntry } from '@pitwall/contracts';
import type { SaveCompatibilityResult } from '../app/saveManager.js';

interface HomeScreenProps {
  scenarios: ScenarioCatalogEntry[];
  savedSlot: { summary: SaveSlotSummary; compatibility: SaveCompatibilityResult } | null;
  enableSaveLoad: boolean;
  loadWarning: string | null;
  onStartGame: () => void;
  onContinueGame: () => void;
  onDeleteSave: () => void;
  onOpenSettings: () => void;
  onQuickSelectScenario: (scenarioId: string) => void;
}

function formatSavedTime(iso: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export function HomeScreen({
  scenarios,
  savedSlot,
  enableSaveLoad,
  loadWarning,
  onStartGame,
  onContinueGame,
  onDeleteSave,
  onOpenSettings,
  onQuickSelectScenario,
}: HomeScreenProps) {
  const canContinue = Boolean(enableSaveLoad && savedSlot?.compatibility.compatible);
  const incompatibleReason =
    enableSaveLoad && savedSlot && !savedSlot.compatibility.compatible
      ? savedSlot.compatibility.reason
      : null;

  return (
    <main className="home-shell" data-testid="home-screen">
      <section className="home-console">
        <header className="home-topbar">
          <div className="home-brand">
            <span className="home-brand-dot" aria-hidden="true" />
            <span className="home-brand-name mono">PITWALL</span>
            <span className="pill pill-info">策略控制台 v{ENGINE_VERSION}</span>
          </div>
          <button
            type="button"
            className="btn-control btn-sm"
            data-testid="home-settings-btn"
            onClick={onOpenSettings}
          >
            设置
          </button>
        </header>

        {loadWarning && (
          <div className="action-feedback" role="alert">
            {loadWarning}
          </div>
        )}

        <div className="home-hero">
          <div className="home-hero-copy">
            <span className="home-kicker mono">RACE STRATEGY SIMULATOR · DUAL-CAR PITWALL</span>
            <h1 className="home-title">接管维修墙，改写经典战役策略</h1>
            <p className="home-lead">
              在真实历史转折点接手双车策略指挥。实时读取 20 车计时、赛道积水演变、轮胎衰减与进站出站预测，在安全车、双车排布与轮胎窗口间做出决断。
            </p>

            <div className="home-primary-actions">
              <button
                type="button"
                className="btn-primary home-cta-btn"
                data-testid="home-start-btn"
                onClick={onStartGame}
              >
                开始游戏 · 选择关卡
              </button>
              <button
                type="button"
                className="btn-control home-secondary-btn"
                data-testid="home-continue-btn"
                disabled={!canContinue}
                onClick={onContinueGame}
              >
                {canContinue ? '继续比赛' : '继续比赛（暂无存档）'}
              </button>
              <button
                type="button"
                className="btn-ghost home-secondary-btn"
                data-testid="home-settings-inline-btn"
                onClick={onOpenSettings}
              >
                游戏设置
              </button>
            </div>
          </div>

          <aside className="home-telemetry-panel" aria-label="控制台状态与本地存档">
            <div className="home-panel-title">本地存档状态</div>
            {canContinue && savedSlot ? (
              <div className="home-save-box" data-testid="home-save-card">
                <div className="home-save-head">
                  <span className="pill pill-ok">可恢复进度</span>
                  <span className="mono muted-xs">{formatSavedTime(savedSlot.summary.savedAtIso)}</span>
                </div>
                <strong className="home-save-title">{savedSlot.summary.scenarioTitle}</strong>
                <div className="home-save-meta mono">
                  <span>
                    第 {savedSlot.summary.leaderLap}/{savedSlot.summary.scheduledLaps} 圈
                  </span>
                  <span>{savedSlot.summary.playerPosSummary}</span>
                  <span>{savedSlot.summary.difficulty === 'pro' ? '专业' : '休闲'}</span>
                  <span>Seed #{savedSlot.summary.seed}</span>
                </div>
                <div className="home-save-actions">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    data-testid="home-resume-card-btn"
                    onClick={onContinueGame}
                  >
                    立即恢复比赛
                  </button>
                  <button
                    type="button"
                    className="btn-control btn-sm"
                    data-testid="home-delete-save-btn"
                    onClick={onDeleteSave}
                  >
                    删除存档
                  </button>
                </div>
              </div>
            ) : incompatibleReason && savedSlot ? (
              <div className="home-save-box is-incompatible" data-testid="home-save-incompatible">
                <div className="home-save-head">
                  <span className="pill pill-warn">旧版存档不兼容</span>
                </div>
                <strong className="home-save-title">{savedSlot.summary.scenarioTitle}</strong>
                <p className="save-incompat-reason" data-testid="save-incompatible-notice">
                  {incompatibleReason}
                </p>
                <div className="home-save-actions">
                  <button
                    type="button"
                    className="btn-control btn-sm"
                    data-testid="delete-save-btn"
                    onClick={onDeleteSave}
                  >
                    清除旧存档
                  </button>
                </div>
              </div>
            ) : (
              <div className="home-save-empty">
                <p>当前浏览器暂无进行中的比赛存档。</p>
                <span className="muted-xs">
                  开赛后每完一圈会自动保存进度，也可在暂停菜单随时手动保存并退出。
                </span>
              </div>
            )}

            <div className="home-stat-strip">
              <div className="home-stat-cell">
                <span className="metric-label">开放关卡</span>
                <strong className="mono">{scenarios.length} 站经典赛事</strong>
              </div>
              <div className="home-stat-cell">
                <span className="metric-label">数据隐私</span>
                <strong className="mono">纯本地 · 零追踪</strong>
              </div>
            </div>
          </aside>
        </div>

        <section className="home-featured-section" aria-label="已开放赛事快览">
          <div className="home-section-head">
            <h2>已开放历史策略关卡</h2>
            <button
              type="button"
              className="btn-ghost-xs"
              data-testid="home-view-all-scenarios-btn"
              onClick={onStartGame}
            >
              查看完整关卡详情 →
            </button>
          </div>
          <div className="home-scenario-strip">
            {scenarios.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="home-scenario-chip"
                data-testid={`home-quick-scenario-${entry.id}`}
                onClick={() => onQuickSelectScenario(entry.id)}
              >
                <div className="home-scenario-chip-top">
                  <strong>{entry.title}</strong>
                  <span className={`pill ${entry.synthetic ? 'pill-synthetic-compact' : 'pill-info'}`}>
                    {entry.synthetic ? '原创' : entry.licenseStatus === 'licensed' ? '历史赛事' : '历史待审'}
                  </span>
                </div>
                <span className="muted-sm">{entry.circuitName} · 第 {entry.takeoverLap} 圈接管 · 至第 {entry.scheduledLaps} 圈</span>
                <span className="muted-xs">{entry.difficultyLabel} · {entry.objectives[0]?.label ?? '策略挑战'}</span>
              </button>
            ))}
          </div>
        </section>

        <footer className="home-footer muted-xs">
          <span>桌面端维修墙体验优先 · 同步支持移动端基础游玩 · 策略物理与圈速由统一模拟内核推演</span>
        </footer>
      </section>
    </main>
  );
}
