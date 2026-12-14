import type { SaveSlotSummary, ScenarioCatalogEntry } from '@pitwall/contracts';
import type { SaveCompatibilityResult } from '../app/saveManager.js';

interface ScenarioSelectScreenProps {
  scenarios: ScenarioCatalogEntry[];
  selectedScenarioId: string;
  loadWarning: string | null;
  savedSlot: { summary: SaveSlotSummary; compatibility: SaveCompatibilityResult } | null;
  onSelectScenario: (scenarioId: string) => void;
  onBackHome: () => void;
  onOpenSettings: () => void;
  onResumeSave: () => void;
  onDeleteSave: () => void;
}

export function ScenarioSelectScreen({
  scenarios,
  selectedScenarioId,
  loadWarning,
  savedSlot,
  onSelectScenario,
  onBackHome,
  onOpenSettings,
  onResumeSave,
  onDeleteSave,
}: ScenarioSelectScreenProps) {
  return (
    <main className="briefing-shell" data-testid="scenario-select-screen">
      <section className="briefing-card scenario-select-card">
        <header className="screen-nav-bar">
          <div className="screen-nav-left">
            <button
              type="button"
              className="btn-control btn-sm"
              data-testid="scenarios-back-home-btn"
              onClick={onBackHome}
            >
              ← 返回首页
            </button>
            <div className="screen-breadcrumb mono muted-xs">
              <span>PITWALL</span>
              <span>/</span>
              <strong>关卡选择</strong>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost-xs"
            data-testid="scenarios-settings-btn"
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

        {savedSlot && (
          <div
            className={`save-resume-banner ${savedSlot.compatibility.compatible ? '' : 'is-incompatible'}`}
            data-testid="resume-save-card"
          >
            <div className="save-resume-info">
              <div className="save-resume-head">
                <span className={`pill ${savedSlot.compatibility.compatible ? 'pill-ok' : 'pill-warn'}`}>
                  {savedSlot.compatibility.compatible ? '有进行中的比赛' : '旧版存档不兼容'}
                </span>
                <strong>{savedSlot.summary.scenarioTitle}</strong>
                <span className="mono muted-sm">
                  第 {savedSlot.summary.leaderLap}/{savedSlot.summary.scheduledLaps} 圈 ·{' '}
                  {savedSlot.summary.playerPosSummary}
                </span>
              </div>
              {!savedSlot.compatibility.compatible && (
                <div className="save-incompat-reason" data-testid="save-incompatible-notice">
                  {savedSlot.compatibility.reason}
                </div>
              )}
            </div>
            <div className="save-resume-actions">
              {savedSlot.compatibility.compatible && (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-testid="resume-save-btn"
                  onClick={onResumeSave}
                >
                  继续上次比赛
                </button>
              )}
              <button
                type="button"
                className="btn-control btn-sm"
                data-testid="delete-save-btn"
                onClick={onDeleteSave}
              >
                {savedSlot.compatibility.compatible ? '删除存档' : '清除旧存档'}
              </button>
            </div>
          </div>
        )}

        <div className="scenario-select-header">
          <h1 className="briefing-title">选择历史策略关卡</h1>
          <p className="briefing-subtitle">
            对比赛事背景、接管窗口、赛道特点与挑战目标，进入赛前简报查看完整胎套与车手状态。
          </p>
        </div>

        <div className="scenario-catalog-grid" role="list" aria-label="可玩关卡列表">
          {scenarios.map((entry) => {
            const remainingLaps = Math.max(1, entry.scheduledLaps - entry.takeoverLap + 1);
            const isSelected = entry.id === selectedScenarioId;
            return (
              <article
                key={entry.id}
                role="listitem"
                data-testid={`scenario-card-${entry.id}`}
                className={`scenario-catalog-card ${isSelected ? 'is-selected' : ''}`}
              >
                <div className="scenario-card-top">
                  <div className="badge-row">
                    <span
                      className={`pill ${
                        entry.synthetic
                          ? 'pill-synthetic-compact'
                          : entry.licenseStatus === 'licensed'
                            ? 'pill-info'
                            : 'pill-warn'
                      }`}
                    >
                      {entry.synthetic
                        ? '原创赛事'
                        : entry.licenseStatus === 'licensed'
                          ? '历史赛事'
                          : '历史待审'}
                    </span>
                    <span className="pill pill-muted">{entry.difficultyLabel}</span>
                    {entry.mandatoryDryCompounds > 0 && (
                      <span className="pill pill-warn">强制 {entry.mandatoryDryCompounds} 种干胎</span>
                    )}
                  </div>
                  <span className="mono muted-xs">v{entry.version}</span>
                </div>

                <h2 className="scenario-card-title">{entry.title}</h2>
                <p className="scenario-card-subtitle">{entry.subtitle}</p>

                <p className="scenario-card-bg">{entry.briefing}</p>

                <div className="scenario-card-metrics">
                  <div className="scenario-metric-cell">
                    <span className="metric-label">接管圈数</span>
                    <strong className="mono">
                      第 {entry.takeoverLap} / {entry.scheduledLaps} 圈（剩 {remainingLaps} 圈）
                    </strong>
                  </div>
                  <div className="scenario-metric-cell">
                    <span className="metric-label">赛道与进站</span>
                    <strong className="mono">
                      {(entry.circuitLengthM / 1000).toFixed(2)} km · 进站约 {entry.pitLossApproxSec}s
                    </strong>
                  </div>
                  <div className="scenario-metric-cell">
                    <span className="metric-label">初始赛道状态</span>
                    <strong className="mono">
                      {entry.initialAvgWetnessPct > 15
                        ? `湿地（积水 ${entry.initialAvgWetnessPct}%）`
                        : '干地赛道'} · {entry.driverCount} 车
                    </strong>
                  </div>
                </div>

                <div className="scenario-card-objectives">
                  <span className="metric-label">挑战目标</span>
                  <ul>
                    {entry.objectives.map((obj) => (
                      <li key={obj.id}>
                        <strong>{obj.label}</strong>
                        <span className="muted-xs"> — {obj.description}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="scenario-card-tags">
                  {entry.tags.map((tag) => (
                    <span key={tag} className="scenario-tag-chip">
                      #{tag}
                    </span>
                  ))}
                </div>

                <div className="scenario-card-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    data-testid={`select-scenario-${entry.id}`}
                    onClick={() => onSelectScenario(entry.id)}
                  >
                    进入赛前简报 →
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
