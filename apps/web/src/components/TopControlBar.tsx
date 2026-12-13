import type { PlayerObservation } from '@pitwall/contracts';
import type { PlaybackSpeed } from '../app/gameController.js';
import { FLAG_LABELS, formatRaceClock } from './format.js';

interface TopControlBarProps {
  observation: PlayerObservation;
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
  const playerCars = observation.cars.filter((c) => c.isPlayer);

  return (
    <header className="top-bar">
      <div className="top-bar-main">
        <div className="top-title-group">
          <span className="pill pill-synthetic-compact">合成验证</span>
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
            <span className="metric-label">赛时</span>
            <strong className="mono">{formatRaceClock(observation.simulationTimeMs)}</strong>
          </div>
          <div className={`flag-pill flag-${flagInfo.tone}`} data-testid="flag-badge">
            {flagInfo.label}
          </div>
          <div className="player-rank-mini">
            {playerCars.map((c) => (
              <span key={c.driverId} className="mono rank-chip">
                {c.driverCode} P{c.position}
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
