import type { CarStandingView } from '@pitwall/contracts';
import { Fragment, useState } from 'react';
import {
  CLIFF_RISK_META,
  COMPOUND_META,
  formatDelta,
  formatGap,
  formatInterval,
  formatLapTime,
  formatSectorTime,
  formatThermalZoneLabel,
  SEGMENT_COLORS,
} from './format.js';

interface TimingTowerProps {
  cars: CarStandingView[];
  selectedDriverId: string;
  focusedRivalId?: string | null;
  playerDriverIds: [string, string];
  onSelectDriver: (driverId: string) => void;
  onSelectRival?: (driverId: string) => void;
}

function getTrafficPriorityBadge(car: CarStandingView): { text: string; cls: string } {
  if (car.path !== 'track') return { text: '进站', cls: 'in-pit-tag' };
  if (car.isOutLap) return { text: '出站', cls: 'outlap-tag' };
  if (car.blueFlagActive) return { text: '蓝旗', cls: 'blue-flag-tag' };
  if (car.drsActive) return { text: 'DRS', cls: 'drs-active-tag' };
  if (car.drsEligible) return { text: 'DRS备', cls: 'drs-eligible-tag' };
  if (car.trafficState === 'blocked') return { text: '受阻', cls: 'traffic-blocked-tag' };
  if (car.trafficState === 'dirty_air') return { text: '尾流', cls: 'traffic-dirty-tag' };
  return { text: '洁净', cls: 'traffic-clear-tag' };
}

export function TimingTower({
  cars,
  selectedDriverId,
  focusedRivalId,
  playerDriverIds,
  onSelectDriver,
  onSelectRival,
}: TimingTowerProps) {
  const [expandedDriverId, setExpandedDriverId] = useState<string | null>(null);
  const isDense = cars.length > 10;

  return (
    <section
      className={`panel timing-panel ${isDense ? 'is-dense-grid' : ''}`}
      aria-label="实时计时塔"
    >
      <div className="panel-header">
        <h2>实时计时塔 ({cars.length} 车)</h2>
        <div className="legend-inline">
          <span className="legend-dot" style={{ background: SEGMENT_COLORS.purple }} />
          <span>紫 全场最快</span>
          <span className="legend-dot" style={{ background: SEGMENT_COLORS.green }} />
          <span>绿 个人最快</span>
          <span className="legend-dot" style={{ background: SEGMENT_COLORS.yellow }} />
          <span>黄 慢于最佳</span>
        </div>
      </div>

      <div className="timing-table-wrap">
        <table className="timing-table" data-testid="timing-table">
          <thead>
            <tr>
              <th className="col-pos">P</th>
              <th className="col-delta">Δ</th>
              <th className="col-drv">车手</th>
              <th className="col-gap" title="落后领跑者累计时间差（秒）">
                总差(s)
              </th>
              <th className="col-int" title="落后前车时间间隔（秒）">
                前距(s)
              </th>
              <th className="col-last desktop-only-cell">上圈</th>
              <th className="col-sectors desktop-only-cell">S1 · S2 · S3 / 微赛段</th>
              <th className="col-tyre">胎 · 龄 · 磨</th>
              <th className="col-pit desktop-only-cell">停</th>
              <th className="col-status">状态</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((car) => {
              const tyre = COMPOUND_META[car.tyreCompound];
              const delta = formatDelta(car.positionDelta);
              const badge = getTrafficPriorityBadge(car);
              const isSelected = car.driverId === selectedDriverId;
              const isRivalFocus = !car.isPlayer && car.driverId === focusedRivalId;
              const isExpanded = expandedDriverId === car.driverId;
              const playerSlot =
                car.driverId === playerDriverIds[0]
                  ? 'A'
                  : car.driverId === playerDriverIds[1]
                    ? 'B'
                    : null;
              const cliffMeta = CLIFF_RISK_META[car.tyreCliffRisk];

              return (
                <Fragment key={car.driverId}>
                  <tr
                    data-testid={`timing-row-${car.driverId}`}
                    className={`${car.isPlayer ? 'is-player' : 'is-rival-row'} ${isSelected ? 'is-selected' : ''} ${isRivalFocus ? 'is-rival-focus' : ''}`}
                    onClick={() => {
                      if (car.isPlayer) {
                        onSelectDriver(car.driverId);
                      } else {
                        onSelectRival?.(car.driverId);
                      }
                      setExpandedDriverId((prev) =>
                        prev === car.driverId ? null : car.driverId,
                      );
                    }}
                  >
                    <td className="mono col-pos">{car.position}</td>
                    <td className={`mono col-delta delta-${delta.tone}`}>{delta.text}</td>
                    <td className="col-drv">
                      <span className="team-bar" style={{ backgroundColor: car.teamColor }} />
                      <span className="driver-code">{car.driverCode}</span>
                      <span className="driver-num mono desktop-only-inline">#{car.driverNumber}</span>
                      {playerSlot && <span className="slot-badge">{playerSlot}</span>}
                      {isRivalFocus && <span className="rival-focus-dot" title="当前对手策略分析对象" />}
                      {car.pendingPitCompound && (
                        <span className="pit-pending-tag">→{car.pendingPitCompound}</span>
                      )}
                    </td>
                    <td className="mono col-gap">
                      {car.status === 'finished'
                        ? 'FIN'
                        : formatGap(car.gapToLeaderMs, car.lapsBehindLeader, car.position === 1)}
                    </td>
                    <td
                      className={`mono col-int ${
                        car.position > 1 &&
                        car.intervalToAheadMs !== null &&
                        car.intervalToAheadMs <= 1000 &&
                        (car.drsEligible || car.drsActive)
                          ? 'is-drs-range'
                          : ''
                      }`}
                    >
                      {formatInterval(car.intervalToAheadMs, car.position === 1)}
                    </td>
                    <td className="mono col-last desktop-only-cell">
                      {formatLapTime(car.lastLapMs)}
                    </td>
                    <td className="col-sectors desktop-only-cell">
                      <div className="sector-stack">
                        <div className="sector-times-row mono">
                          {car.sectorTimesMs.map((st, idx) => (
                            <span
                              key={idx}
                              style={{
                                color:
                                  car.sectorStatuses[idx] === 'none'
                                    ? '#8B92A1'
                                    : SEGMENT_COLORS[car.sectorStatuses[idx]!],
                              }}
                            >
                              {formatSectorTime(st)}
                            </span>
                          ))}
                        </div>
                        <div className="mini-sector-bar" aria-label="9段微赛段">
                          {car.miniSectorStatuses.map((ms, idx) => (
                            <span
                              key={idx}
                              className="mini-seg"
                              style={{ backgroundColor: SEGMENT_COLORS[ms] }}
                            />
                          ))}
                        </div>
                      </div>
                    </td>
                    <td className="col-tyre">
                      <div className="tyre-cell-wrap">
                        <span
                          className="tyre-badge-xs"
                          style={{ backgroundColor: tyre.color, color: tyre.textColor }}
                          title={tyre.shortLabel}
                        >
                          {car.tyreCompound}
                        </span>
                        <span className="mono tyre-age">{Math.floor(car.tyreAgeLaps)}L</span>
                        <span
                          className={`mono tyre-wear-pct wear-${cliffMeta.tone}`}
                          title={`温区：${formatThermalZoneLabel(car.tyreTemperatureNorm).label} · 剩余 ${Math.max(0, 100 - car.tyreWearPct)}% · ${cliffMeta.label}`}
                        >
                          {car.tyreWearPct}%
                        </span>
                      </div>
                    </td>
                    <td className="mono col-pit desktop-only-cell">{car.pitStops}</td>
                    <td className="col-status">
                      <span className={badge.cls}>{badge.text}</span>
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr
                      className="mobile-expand-row"
                      data-testid={`timing-detail-${car.driverId}`}
                    >
                      <td colSpan={10}>
                        <div className="mobile-expand-box">
                          <div className="expand-kv">
                            <span>上圈 {formatLapTime(car.lastLapMs)}</span>
                            <span>最佳 {formatLapTime(car.bestLapMs)}</span>
                            <span>停站 {car.pitStops}</span>
                            <span>胎温 {formatThermalZoneLabel(car.tyreTemperatureNorm).label}</span>
                          </div>
                          <div className="expand-sectors">
                            <div className="sector-times-row mono">
                              <span>S1 {formatSectorTime(car.sectorTimesMs[0])}</span>
                              <span>S2 {formatSectorTime(car.sectorTimesMs[1])}</span>
                              <span>S3 {formatSectorTime(car.sectorTimesMs[2])}</span>
                            </div>
                            <div className="mini-sector-bar">
                              {car.miniSectorStatuses.map((ms, idx) => (
                                <span
                                  key={idx}
                                  className="mini-seg"
                                  style={{ backgroundColor: SEGMENT_COLORS[ms] }}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
