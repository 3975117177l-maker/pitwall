import type { CarStandingView, RivalStrategyAnalysis } from '@pitwall/contracts';
import { COMPOUND_META, formatLapTime, THERMAL_DISPLAY_META } from './format.js';

interface RivalAnalysisPanelProps {
  analysis: RivalStrategyAnalysis | null;
  cars: CarStandingView[];
  playerDriverIds: [string, string];
  referencePlayerId: string;
  focusedRivalId: string | null;
  onSelectReferencePlayer: (driverId: string) => void;
  onSelectRival: (driverId: string | null) => void;
}

function getTrendTone(trend: RivalStrategyAnalysis['gapTrend']): string {
  if (trend === 'closing_on_rival' || trend === 'pulling_away') return 'ok';
  if (trend === 'rival_closing' || trend === 'falling_behind') return 'warn';
  return 'muted';
}

export function RivalAnalysisPanel({
  analysis,
  cars,
  playerDriverIds,
  referencePlayerId,
  focusedRivalId,
  onSelectReferencePlayer,
  onSelectRival,
}: RivalAnalysisPanelProps) {
  if (!analysis) {
    return (
      <section className="panel rival-panel" data-testid="rival-analysis-panel" aria-label="对手策略分析">
        <div className="panel-header">
          <h2>对手策略分析</h2>
          <span className="muted-xs">点击计时塔车手切换分析对象</span>
        </div>
        <div className="muted-xs">暂无可分析对手数据。</div>
      </section>
    );
  }

  const tyreMeta = COMPOUND_META[analysis.tyreCompound];
  const thermalMeta = THERMAL_DISPLAY_META[analysis.thermalStatus.state];
  const trendTone = getTrendTone(analysis.gapTrend);
  const playerCars = playerDriverIds
    .map((id) => cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c));
  const quickSelectIds = focusedRivalId && !analysis.nearbyRivalIds.includes(focusedRivalId)
    ? [focusedRivalId, ...analysis.nearbyRivalIds.slice(0, 2)]
    : analysis.nearbyRivalIds;
  const nearbyCars = quickSelectIds
    .map((id) => cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c));

  const drySetsParts = (['S', 'M', 'H'] as const)
    .filter((c) => analysis.availableDrySets[c] !== undefined)
    .map((c) => `${c}:${analysis.availableDrySets[c]}`);

  return (
    <section
      className="panel rival-panel"
      data-testid="rival-analysis-panel"
      data-rival-id={analysis.rivalDriverId}
      aria-label="对手策略分析"
    >
      <div className="rival-head">
        <div className="rival-title-group">
          <h2>对手策略分析</h2>
          <div className="radio-filter-row" role="group" aria-label="对比我方车手">
            {playerCars.map((pCar, idx) => (
              <button
                key={pCar.driverId}
                type="button"
                data-testid={`rival-ref-${idx === 0 ? 'A' : 'B'}`}
                className={`btn-filter ${referencePlayerId === pCar.driverId ? 'active' : ''}`}
                onClick={() => onSelectReferencePlayer(pCar.driverId)}
                title={`以 ${pCar.driverCode} 为基准对比对手`}
              >
                {idx === 0 ? 'A' : 'B'} {pCar.driverCode}
              </button>
            ))}
          </div>
        </div>
        <div className="rival-quick-chips" role="group" aria-label="附近竞争对手快速切换">
          {nearbyCars.map((rCar) => (
            <button
              key={rCar.driverId}
              type="button"
              data-testid={`rival-chip-${rCar.driverId}`}
              className={`btn-filter mono ${analysis.rivalDriverId === rCar.driverId ? 'active' : ''}`}
              onClick={() => onSelectRival(rCar.driverId)}
              title={`切换分析 P${rCar.position} ${rCar.driverCode}`}
            >
              P{rCar.position} {rCar.driverCode}
            </button>
          ))}
          {focusedRivalId !== null && (
            <button
              type="button"
              className="btn-filter"
              data-testid="rival-reset-auto"
              onClick={() => onSelectRival(null)}
              title="恢复自动关注受控赛车附近最近对手"
            >
              就近
            </button>
          )}
        </div>
      </div>

      <div className="rival-identity-bar">
        <div className="rival-id-left">
          <span className="team-bar" style={{ backgroundColor: analysis.rivalTeamColor }} />
          <strong className="mono" data-testid="rival-target-name">
            P{analysis.rivalPosition} {analysis.rivalDriverCode}
          </strong>
          <span className="muted-xs rival-fullname">{analysis.rivalDriverName}</span>
          <span className={`pill pill-${trendTone === 'muted' ? 'info' : trendTone}`} data-testid="rival-trend-badge">
            {analysis.gapTrendLabel}
          </span>
        </div>
        <div className="rival-id-right mono">
          <span
            className="tyre-badge-mini"
            style={{ backgroundColor: tyreMeta.color, color: tyreMeta.textColor }}
            title={tyreMeta.shortLabel}
          >
            {analysis.tyreCompound}
          </span>
          <span className="muted-xs">
            {analysis.tyreAgeLaps}L · 磨损{analysis.tyreWearPct}%
          </span>
          <span className={`thermal-corner-badge is-${thermalMeta.tone}`}>
            {thermalMeta.badge}
          </span>
        </div>
      </div>

      <div className="rival-kpi-grid mono">
        <div className="rival-kpi-box" data-testid="rival-kpi-gap">
          <span className="rival-kpi-label">当前差距</span>
          <strong>{analysis.currentGapLabel}</strong>
        </div>
        <div
          className="rival-kpi-box"
          data-testid="rival-kpi-pace"
          title={`${analysis.paceBasisLabel}：${analysis.referenceDriverCode} ${formatLapTime(analysis.playerRecentLapMs)} vs ${analysis.rivalDriverCode} ${formatLapTime(analysis.rivalRecentLapMs)}`}
        >
          <span className="rival-kpi-label">相对圈速 ({analysis.paceBasisLabel})</span>
          <strong
            className={
              analysis.relativePaceMsPerLap !== null && analysis.relativePaceMsPerLap > 50
                ? 'text-ok'
                : analysis.relativePaceMsPerLap !== null && analysis.relativePaceMsPerLap < -50
                  ? 'text-warn'
                  : ''
            }
          >
            {analysis.relativePaceLabel}
          </strong>
        </div>
        <div className="rival-kpi-box" data-testid="rival-kpi-catch">
          <span className="rival-kpi-label">趋势与预计追上</span>
          <strong className={trendTone === 'ok' ? 'text-ok' : trendTone === 'warn' ? 'text-warn' : ''}>
            {analysis.catchSummary}
          </strong>
        </div>
      </div>

      <div className="rival-strategy-row mono" data-testid="rival-tyre-strategy">
        <span className="rival-strat-meta">
          <span>停站 {analysis.pitStops}次</span>
          {analysis.stintSequence.length > 0 && (
            <span>胎段 {analysis.stintSequence.join('→')}</span>
          )}
          <span>
            {analysis.optimalWindowLaps === 0
              ? '已入衰减区'
              : analysis.optimalWindowLaps !== null
                ? `窗余约${analysis.optimalWindowLaps}圈`
                : '窗口充裕'}
          </span>
          <span className="pill pill-info" data-testid="rival-drs-status">
            {analysis.drsBattleLabel}
          </span>
          {analysis.mandatoryDryCompounds > 0 && (
            <span className={analysis.dryRuleSatisfied ? 'text-ok' : 'text-warn'}>
              干胎 {analysis.usedDryCompounds.length}/{analysis.mandatoryDryCompounds}
              {analysis.dryRuleSatisfied ? '' : '(必再停)'}
            </span>
          )}
          {drySetsParts.length > 0 && (
            <span className="muted-xs">余胎 {drySetsParts.join(' ')}</span>
          )}
        </span>
      </div>

      <div className="rival-note muted-xs" title={analysis.strategyNote}>
        {analysis.strategyNote}
        <span className="rival-click-hint"> · 点击计时塔任意车手切换</span>
      </div>
    </section>
  );
}
