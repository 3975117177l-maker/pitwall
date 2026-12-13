import type { GameDifficulty, ScenarioBundle, ScenarioCatalogEntry } from '@pitwall/contracts';
import { COMPOUND_META } from './format.js';

interface BriefingScreenProps {
  scenarios: ScenarioCatalogEntry[];
  selectedScenarioId: string;
  loadWarning: string | null;
  bundle: ScenarioBundle;
  difficulty: GameDifficulty;
  onSelectScenario: (scenarioId: string) => void;
  onSelectDifficulty: (mode: GameDifficulty) => void;
  onStartRace: () => void;
}

export function BriefingScreen({
  scenarios,
  selectedScenarioId,
  loadWarning,
  bundle,
  difficulty,
  onSelectScenario,
  onSelectDifficulty,
  onStartRace,
}: BriefingScreenProps) {
  const { scenario, circuit, drivers, ruleset } = bundle;
  const driverMap = new Map(drivers.drivers.map((d) => [d.id, d]));
  const playerCars = scenario.initialCars.filter((c) =>
    scenario.playerDriverIds.includes(c.driverId),
  );
  const avgWetness = Math.round(
    ((scenario.initialWeather.sectorWetness[0] +
      scenario.initialWeather.sectorWetness[1] +
      scenario.initialWeather.sectorWetness[2]) /
      3) *
      100,
  );

  const takeoverLapDisplay = scenario.takeoverLap ?? 2;
  const remainingLapsDisplay = Math.max(1, scenario.scheduledLaps - takeoverLapDisplay + 1);

  return (
    <main className="briefing-shell">
      <section className="briefing-card">
        {loadWarning && (
          <div className="action-feedback" role="alert">
            {loadWarning}
          </div>
        )}

        <div className="scenario-selector" role="tablist" aria-label="选择比赛场景">
          {scenarios.map((entry) => {
            const active = entry.id === selectedScenarioId;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`scenario-tab-${entry.id}`}
                className={`scenario-tab ${active ? 'active' : ''}`}
                onClick={() => onSelectScenario(entry.id)}
              >
                <div className="scenario-tab-top">
                  <strong>{entry.title}</strong>
                  <span className={`pill ${entry.synthetic ? 'pill-synthetic-compact' : 'pill-info'}`}>
                    {entry.synthetic ? '合成' : '历史原型'}
                  </span>
                </div>
                <span className="muted-sm">
                  {entry.circuitName} · {entry.driverCount} 车 · 至第 {entry.scheduledLaps} 圈
                </span>
              </button>
            );
          })}
        </div>

        <div className="badge-row">
          <span
            className={`pill ${scenario.synthetic ? 'pill-synthetic' : 'pill-warn'}`}
            data-testid="synthetic-badge"
          >
            {scenario.synthetic
              ? '合成验证场景 · SYNTHETIC（非真实历史数据）'
              : `历史原型 (${scenario.provenance.licenseStatus}) · 圈速/磨损/湿度为估算参数`}
          </span>
          <span className="pill pill-info">{scenario.difficultyLabel}</span>
          {ruleset.mandatoryDryCompounds > 0 && (
            <span className="pill pill-warn" data-testid="mandatory-dry-badge">
              规则：至少使用 {ruleset.mandatoryDryCompounds} 种干地胎
            </span>
          )}
          <span className="pill pill-muted">场景 v{scenario.version}</span>
        </div>

        <h1 className="briefing-title">{scenario.title}</h1>
        <p className="briefing-subtitle">
          {circuit.name} · 全长 {(circuit.lengthM / 1000).toFixed(3)} km · {drivers.drivers.length} 台车同场竞技
        </p>

        <p className="briefing-copy">{scenario.briefing}</p>

        <div className="briefing-grid">
          <div className="briefing-panel">
            <h2>接管时初始局势</h2>
            <ul className="kv-list">
              <li>
                <span>当前赛道状态</span>
                <strong className="mono">
                  平均积水 {avgWetness}% · 赛温 {scenario.initialWeather.trackTempC}°C
                </strong>
              </li>
              <li>
                <span>接管窗口</span>
                <strong className="mono">
                  第 {takeoverLapDisplay} 圈接管（约剩余 {remainingLapsDisplay} 圈）
                </strong>
              </li>
              <li>
                <span>维修区预计损失</span>
                <strong className="mono">
                  ~{((circuit.pitLane.baseTransitMs + circuit.pitLane.baseServiceMs) / 1000).toFixed(1)}s 通道+换胎
                </strong>
              </li>
            </ul>
          </div>

          <div className="briefing-panel">
            <h2>我方双车状态</h2>
            <div className="player-briefing-cars">
              {playerCars.map((car) => {
                const profile = driverMap.get(car.driverId);
                const tyreMeta = COMPOUND_META[car.currentTyre.compound];
                return (
                  <div key={car.driverId} className="briefing-car-row">
                    <div>
                      <strong>
                        #{profile?.number} {profile?.name} ({profile?.code})
                      </strong>
                      <div className="muted-sm">
                        已完成 {car.completedLaps} 圈 · 磨损 {Math.round(car.currentTyre.wear * 100)}%
                      </div>
                    </div>
                    <span
                      className="tyre-chip"
                      style={{ backgroundColor: tyreMeta.color, color: tyreMeta.textColor }}
                    >
                      {tyreMeta.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="briefing-panel">
          <h2>挑战目标与模式</h2>
          <div className="objectives-row">
            {scenario.objectives.map((obj) => (
              <div key={obj.id} className="objective-chip">
                <strong>{obj.label}</strong>
                <span>{obj.description}</span>
              </div>
            ))}
          </div>

          <div className="mode-selector" role="radiogroup" aria-label="辅助模式选择">
            <button
              type="button"
              className={`mode-btn ${difficulty === 'casual' ? 'active' : ''}`}
              onClick={() => onSelectDifficulty('casual')}
            >
              <strong>休闲模式（推荐首次体验）</strong>
              <span>保留战略建议与进站预测解释，同一物理内核</span>
            </button>
            <button
              type="button"
              className={`mode-btn ${difficulty === 'pro' ? 'active' : ''}`}
              onClick={() => onSelectDifficulty('pro')}
            >
              <strong>专业模式</strong>
              <span>精简主观提示，纯粹依据实时计时、曲线与模型预测区间决策</span>
            </button>
          </div>
        </div>

        <div className="briefing-actions">
          <button
            type="button"
            className="btn-primary btn-lg"
            data-testid="start-race-btn"
            onClick={onStartRace}
          >
            开始接管比赛
          </button>
        </div>
      </section>
    </main>
  );
}
