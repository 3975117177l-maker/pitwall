import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import { formatRaceClock } from './format.js';

interface WeatherAndRadioProps {
  observation: PlayerObservation;
  difficulty: GameDifficulty;
}

export function WeatherAndRadio({ observation, difficulty }: WeatherAndRadioProps) {
  const avgWet = observation.track.avgWetness;
  let recommendedHint = '当前处于全雨胎 (W) 区间。';
  if (avgWet < 0.17) {
    recommendedHint =
      observation.mandatoryDryCompounds >= 2
        ? `干地路面建议留意磨损与双干胎规则（需使用至少 ${observation.mandatoryDryCompounds} 种干地胎）。`
        : '赛道已接近干线条件，软胎 (S) / 中性胎 (M) 明显占优。';
  } else if (avgWet < 0.48) {
    recommendedHint = '积水已降至半雨胎 (I) 窗口，比全雨胎单圈更快且不易过热。';
  }

  return (
    <section className="panel intel-panel" aria-label="天气与赛事电台">
      <div className="panel-header">
        <h2>赛道情报与无线电</h2>
        <span className="muted-sm">仅显示当前已知观测</span>
      </div>

      <div className="intel-cards">
        <div className="intel-box">
          <div className="intel-row">
            <span>当前气候</span>
            <strong>{observation.weather.trendLabel}</strong>
          </div>
          <div className="intel-row">
            <span>降雨强度 / 赛温</span>
            <strong className="mono">
              {Math.round(observation.weather.rainIntensity * 100)}% · {observation.weather.trackTempC.toFixed(1)}°C
            </strong>
          </div>
          <div className="intel-row">
            <span>维修区工位</span>
            <strong className="mono">
              {observation.pitBoxStatus.occupiedByDriverId
                ? `占用中 (${observation.pitBoxStatus.occupiedByDriverId})`
                : '空闲 READY'}
              {observation.pitBoxStatus.queueDriverIds.length > 0 &&
                ` · 排队 ${observation.pitBoxStatus.queueDriverIds.length}`}
            </strong>
          </div>
          {difficulty === 'casual' && (
            <div className="casual-hint" data-testid="casual-hint">
              <strong>工程师提示：</strong>
              {recommendedHint}
            </div>
          )}
        </div>

        <div className="radio-feed">
          <h3>赛事与车队无线电</h3>
          <ul className="radio-list" data-testid="radio-list">
            {[...observation.recentEvents].reverse().slice(0, 12).map((evt) => (
              <li key={evt.id} className="radio-item">
                <span className="mono radio-time">{formatRaceClock(evt.simulationTimeMs)}</span>
                <span className="radio-msg">{evt.message}</span>
              </li>
            ))}
            {observation.recentEvents.length === 0 && (
              <li className="radio-item muted-sm">等待车手回传首个赛段信息…</li>
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
