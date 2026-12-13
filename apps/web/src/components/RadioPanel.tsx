import type { PlayerObservation } from '@pitwall/contracts';
import { useState } from 'react';
import type { CuratedRadioMessage } from '../app/radioFeed.js';
import { formatRaceClock } from './format.js';

interface RadioPanelProps {
  observation: PlayerObservation;
  curatedRadio: CuratedRadioMessage[];
}

export function RadioPanel({ observation, curatedRadio }: RadioPanelProps) {
  const [radioFilter, setRadioFilter] = useState<'all' | 'race_control' | 'player' | 'rival'>('all');

  const filteredRadio = [...curatedRadio]
    .reverse()
    .filter((msg) => radioFilter === 'all' || msg.category === radioFilter)
    .slice(0, 16);

  const occupyingCar = observation.pitBoxStatus.occupiedByDriverId
    ? observation.cars.find((c) => c.driverId === observation.pitBoxStatus.occupiedByDriverId)
    : undefined;

  return (
    <section className="panel radio-panel" aria-label="车队无线电与赛控广播">
      <div className="panel-header">
        <div className="radio-title-group">
          <h2>车队无线电</h2>
          <span
            className={`pill ${occupyingCar ? 'pill-warn' : 'pill-ok'}`}
            title="我方维修区工位当前使用状态"
          >
            {occupyingCar ? `工位占用 (${occupyingCar.driverCode})` : '工位空闲'}
          </span>
        </div>

        <div className="radio-filter-row" role="group" aria-label="无线电分类筛选">
          {(
            [
              ['all', '全部'],
              ['race_control', '赛控'],
              ['player', '我方'],
              ['rival', '对手'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-testid={`radio-filter-${key}`}
              className={`btn-filter ${radioFilter === key ? 'active' : ''}`}
              onClick={() => setRadioFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="pit-box-inline mono">
        <span>
          实时降雨 {Math.round(observation.weather.rainIntensity * 100)}% · 赛道温度{' '}
          {observation.weather.trackTempC.toFixed(1)}°C
        </span>
        <span>
          平均湿度 {Math.round(observation.track.avgWetness * 100)}%
        </span>
      </div>

      <ul className="radio-list" data-testid="radio-list">
        {filteredRadio.length === 0 ? (
          <li className="radio-empty muted-xs">
            暂无重要无线电播报，出现进站、天气或旗帜变化时将自动提醒。
          </li>
        ) : (
          filteredRadio.map((evt) => (
            <li key={evt.id} className={`radio-item sev-${evt.severity}`}>
              <span className="mono radio-time">{formatRaceClock(evt.simulationTimeMs)}</span>
              <span className={`radio-tag tag-${evt.category}`}>{evt.tag}</span>
              <span className="radio-msg">{evt.message}</span>
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
