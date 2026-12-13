import type { PlayerObservation } from '@pitwall/contracts';
import type { PlaybackSpeed } from '../app/gameController.js';
import { FLAG_LABELS, formatRaceClock } from './format.js';

interface TopControlBarProps {
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  paused: boolean;
  speed: PlaybackSpeed;
  alertBanner: string | null;
  onTogglePause: () => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onBackToBriefing: () => void;
}

const SPEEDS: PlaybackSpeed[] = [1, 2, 5, 10];

export function TopControlBar({
  observation,
  playerDriverIds,
  paused,
  speed,
  alertBanner,
  onTogglePause,
  onSetSpeed,
  onBackToBriefing,
}: TopControlBarProps) {
  const flagInfo = FLAG_LABELS[observation.globalFlag] ?? {
    label: observation.globalFlag.toUpperCase(),
    tone: 'info',
  };
  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  return (
    <header className="top-bar">
      <div className="top-bar-main">
        <div className="top-title-group">
          <span
            className={`pill ${
              observation.synthetic ? 'pill-synthetic-compact' : 'pill-warn'
            }`}
          >
            {observation.synthetic ? '合成验证' : '历史原型·估算'}
          </span>
          <strong className="top-scenario-name">{observation.scenarioTitle}</strong>
          <button type="button" className="btn-ghost-xs" onClick={onBackToBriefing}>
            简报
          </button>
        </div>

        <div className="top-telemetry-strip">
          <div className="metric-box">
            <span className="metric-label">圈数</span>
            <strong className="mono" data-testid="lap-counter">
              {observation.leaderLap}/{observation.scheduledLaps}
            </strong>
          </div>
          <div className="metric-box">
            <span className="metric-label">净赛时</span>
            <strong className="mono">{formatRaceClock(observation.raceClock.elapsedMs)}</strong>
          </div>
          {observation.raceClock.totalRemainingMs !== null &&
            observation.raceClock.totalRemainingMs < 1_800_000 && (
              <div className="metric-box" data-testid="total-clock-countdown">
                <span className="metric-label">总窗口</span>
                <strong className="mono text-warn">
                  {formatRaceClock(observation.raceClock.totalRemainingMs)}
                </strong>
              </div>
            )}
          <div className={`flag-pill flag-${flagInfo.tone}`} data-testid="flag-badge">
            {flagInfo.label}
          </div>
          <div className="player-rank-mini">
            {playerCars.map((c, idx) => (
              <span key={c.driverId} data-testid={`top-slot-${idx === 0 ? 'A' : 'B'}`} className="mono rank-chip">
                {idx === 0 ? 'A' : 'B'} {c.driverCode} P{c.position}
              </span>
            ))}
          </div>
        </div>

        <div className="playback-controls">
          <button
            type="button"
            className={`btn-control ${paused ? 'btn-resume' : ''}`}
            data-testid="pause-toggle-btn"
            onClick={onTogglePause}
          >
            {paused ? '继续' : '暂停'}
          </button>
          <div className="speed-group" role="group" aria-label="时间倍速">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                data-testid={`speed-${s}x`}
                className={`btn-speed ${speed === s ? 'active' : ''}`}
                onClick={() => onSetSpeed(s)}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="alert-strip" role="status" aria-live="polite">
        <span className="alert-tag">RACE CONTROL</span>
        <span className="alert-text">{alertBanner ?? '比赛正常推进中'}</span>
      </div>
    </header>
  );
}
