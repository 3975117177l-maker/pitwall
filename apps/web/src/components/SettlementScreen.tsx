import type { PlayerObservation } from '@pitwall/contracts';
import { COMPOUND_META, formatGap, formatLapTime, formatRaceClock } from './format.js';

interface SettlementScreenProps {
  observation: PlayerObservation;
  seed: number;
  onRestartSameSeed: () => void;
  onBackToBriefing: () => void;
}

export function SettlementScreen({
  observation,
  seed,
  onRestartSameSeed,
  onBackToBriefing,
}: SettlementScreenProps) {
  const summary = observation.summary;

  return (
    <main className="settlement-shell" data-testid="settlement-screen">
      <section className="settlement-card">
        <div className="badge-row">
          <span className="pill pill-synthetic">合成验证短局结算 · 非真实历史成绩</span>
          <span className="pill pill-muted mono">Seed #{seed}</span>
          <span className="pill pill-muted mono">
            完赛用时 {formatRaceClock(observation.simulationTimeMs)}
          </span>
        </div>

        <h1>{observation.scenarioTitle} · 比赛结束</h1>
        {summary && (
          <p className="briefing-subtitle">
            分站冠军：<strong>{summary.winnerName}</strong> · 我方车队总积分：{' '}
            <strong className="mono">{summary.playerPoints} 分</strong>
          </p>
        )}

        {summary && (
          <div className="settlement-grid">
            <div className="briefing-panel">
              <h2>我方双车成绩</h2>
              <div className="player-briefing-cars">
                {summary.playerResults.map((res) => (
                  <div key={res.driverId} className="briefing-car-row">
                    <div>
                      <strong>
                        P{res.position} · {res.driverName} ({res.driverCode})
                      </strong>
                      <div className="muted-sm mono">
                        停站 {res.pitStops} 次 · 进站损失 {(res.totalPitLossMs / 1000).toFixed(1)}s · 超车{' '}
                        {res.overtakesCompleted} 次 · 交通损失{' '}
                        {(res.trafficTimeLostMs / 1000).toFixed(1)}s
                        {observation.mandatoryDryCompounds > 0 &&
                          ` · 干胎规则 ${res.dryCompoundRuleMet ? '✓' : '✗'}`}
                      </div>
                    </div>
                    <strong className="mono">+{res.points} pts</strong>
                  </div>
                ))}
              </div>
            </div>

            <div className="briefing-panel">
              <h2>策略目标评估</h2>
              <div className="player-briefing-cars">
                {summary.objectivesMet.map((obj) => (
                  <div key={obj.id} className="briefing-car-row">
                    <div>
                      <strong>{obj.label}</strong>
                      <div className="muted-sm">{obj.detail}</div>
                    </div>
                    <span className={`pill ${obj.met ? 'pill-ok' : 'pill-warn'}`}>
                      {obj.met ? '已达成' : '未达成'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="briefing-panel">
          <h2>最终排名（一致模拟状态输出）</h2>
          <div className="timing-table-wrap">
            <table className="timing-table">
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>车手</th>
                  <th>车队</th>
                  <th>最终胎种</th>
                  <th>停站</th>
                  <th>最佳圈速</th>
                  <th>总差距</th>
                </tr>
              </thead>
              <tbody>
                {observation.cars.map((car) => {
                  const tyre = COMPOUND_META[car.tyreCompound];
                  return (
                    <tr key={car.driverId} className={car.isPlayer ? 'is-player' : ''}>
                      <td className="mono">{car.position}</td>
                      <td>
                        <strong>{car.driverCode}</strong> {car.driverName}
                      </td>
                      <td className="muted-sm">{car.teamShortName}</td>
                      <td>
                        <span
                          className="tyre-badge-sm"
                          style={{ backgroundColor: tyre.color, color: tyre.textColor }}
                        >
                          {tyre.shortLabel}
                        </span>
                      </td>
                      <td className="mono">{car.pitStops}</td>
                      <td className="mono">{formatLapTime(car.bestLapMs)}</td>
                      <td className="mono">
                        {formatGap(car.gapToLeaderMs, car.lapsBehindLeader, car.position === 1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="briefing-panel">
          <h2>关键指令与赛事回顾</h2>
          <ul className="radio-list">
            {observation.playerCommands.slice(0, 10).map((cmd) => (
              <li key={cmd.commandId} className="radio-item">
                <span className="mono radio-time">{formatRaceClock(cmd.updatedAtMs)}</span>
                <span className="radio-msg">
                  [{cmd.driverId}] {cmd.type} ({cmd.status}) — {cmd.reason ?? ''}
                </span>
              </li>
            ))}
            {observation.playerCommands.length === 0 && (
              <li className="radio-item muted-sm">本局未下达玩家策略指令。</li>
            )}
          </ul>
        </div>

        <div className="briefing-actions">
          <button
            type="button"
            className="btn-primary"
            data-testid="restart-same-seed-btn"
            onClick={onRestartSameSeed}
          >
            同种子重新挑战
          </button>
          <button type="button" className="btn-control" onClick={onBackToBriefing}>
            返回简报
          </button>
        </div>
      </section>
    </main>
  );
}
