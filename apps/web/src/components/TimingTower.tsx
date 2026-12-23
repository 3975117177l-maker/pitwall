import { MINI_SECTORS_PER_SECTOR, type CarStandingView } from '@pitwall/contracts';
import { Fragment, useEffect, useState } from 'react';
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

const sectors = [0, 1, 2] as const;

function SectorTiming({ car, index, showLabel = false }: {
  car: CarStandingView;
  index: (typeof sectors)[number];
  showLabel?: boolean;
}) {
  const status = car.sectorStatuses[index];
  const time = car.sectorTimesMs[index];
  const offset = index * MINI_SECTORS_PER_SECTOR;
  const statuses = car.miniSectorStatuses.slice(offset, offset + MINI_SECTORS_PER_SECTOR);
  const lap = car.sectorTimingLaps ? car.sectorTimingLaps[index] : car.currentLap;
  const source = lap === null ? '关卡参考' : `第 ${lap} 圈`;
  return (
    <div className="timing-sector" data-sector={index + 1} data-lap={lap} title={`${source} · S${index + 1}`}>
      <span className="timing-sector-value" data-status={status} style={{ color: status === 'none' ? undefined : SEGMENT_COLORS[status] }}>
        {showLabel && `S${index + 1} `}{formatSectorTime(time)}{lap === null && '*'}
      </span>
      <div className="mini-sector-bar" aria-hidden="true">
        {statuses.map((microStatus, index) => (
          <span key={index} className="mini-seg" style={{ backgroundColor: SEGMENT_COLORS[microStatus] }} />
        ))}
      </div>
    </div>
  );
}

function getTrafficPriorityBadge(car: CarStandingView): { text: string; cls: string } {
  if (car.status === 'retired') return { text: '退赛', cls: 'retired-tag' };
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
  const [landscapeCompact, setLandscapeCompact] = useState(() => window.matchMedia('(min-width: 600px) and (max-width: 1239px) and (orientation: landscape)').matches);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 600px) and (max-width: 1239px) and (orientation: landscape)');
    const update = () => setLandscapeCompact(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const isDense = cars.length > 10;
  const hasReference = cars.some((car) => car.sectorTimingLaps?.includes(null));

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
          {hasReference && <span>* 关卡参考</span>}
        </div>
      </div>

      <div className="timing-table-wrap live-timing-scroll">
        <table className="timing-table live-timing-table" data-testid="timing-table">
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
              {sectors.map((index) => (
                <th key={index} scope="col" className="col-sector desktop-only-cell">S{index + 1}</th>
              ))}
              <th scope="col" className="col-tyre" title="轮胎配方">胎</th>
              <th scope="col" className="col-tyre-age" title="轮胎使用圈数">龄</th>
              <th scope="col" className="col-tyre-wear" title="轮胎磨损">磨</th>
              <th scope="col" className="col-pit desktop-only-cell" title="停站次数">停</th>
              <th scope="col" className="col-status">状态</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((car) => {
              const tyre = COMPOUND_META[car.tyreCompound];
              const delta = formatDelta(car.positionDelta);
              const badge = getTrafficPriorityBadge(car);
              const retirementDetail = car.status === 'retired'
                ? `退赛原因：${car.retirementReason?.trim() || '未记录'}`
                : undefined;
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
                    className={`${car.isPlayer ? 'is-player' : 'is-rival-row'} ${car.status === 'retired' ? 'is-retired' : ''} ${isSelected ? 'is-selected' : ''} ${isRivalFocus ? 'is-rival-focus' : ''}`}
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
                      <div className="timing-driver">
                        <span className="team-bar" style={{ backgroundColor: car.teamColor }} />
                        <span className="driver-code">{car.driverCode}</span>
                        <span className="driver-num mono desktop-only-inline">#{car.driverNumber}</span>
                        {playerSlot && <span className="slot-badge">{playerSlot}</span>}
                        {isRivalFocus && <span className="rival-focus-dot" title="当前对手策略分析对象" />}
                        {car.pendingPitCompound && (
                          <span className="pit-pending-tag">→{car.pendingPitCompound}</span>
                        )}
                      </div>
                    </td>
                    <td className="mono col-gap">
                      {car.status === 'retired'
                        ? 'OUT'
                        : car.status === 'finished'
                          ? 'FIN'
                          : formatGap(car.gapToLeaderMs, car.lapsBehindLeader, car.position === 1)}
                    </td>
                    <td
                      className={`mono col-int ${
                        car.status !== 'retired' &&
                        car.position > 1 &&
                        car.intervalToAheadMs !== null &&
                        car.intervalToAheadMs <= 1000 &&
                        (car.drsEligible || car.drsActive)
                          ? 'is-drs-range'
                          : ''
                      }`}
                    >
                      {car.status === 'retired'
                        ? '—'
                        : formatInterval(car.intervalToAheadMs, car.position === 1)}
                    </td>
                    <td className="mono col-last desktop-only-cell">
                      {car.status === 'retired' ? '—' : formatLapTime(car.lastLapMs)}
                    </td>
                    {sectors.map((index) => (
                      <td key={index} className="mono col-sector desktop-only-cell">
                        <SectorTiming car={car} index={index} />
                      </td>
                    ))}
                    <td className="col-tyre">
                      <span className="tyre-badge-xs"
                        style={{ backgroundColor: tyre.color, color: tyre.textColor }} title={tyre.shortLabel}>
                        {car.tyreCompound}
                      </span>
                    </td>
                    <td className="mono col-tyre-age tyre-age">{Math.floor(car.tyreAgeLaps)}L</td>
                    <td className={`mono col-tyre-wear tyre-wear-pct wear-${cliffMeta.tone}`}
                      title={`温区：${formatThermalZoneLabel(car.tyreTemperatureNorm).label} · 剩余 ${Math.max(0, 100 - car.tyreWearPct)}% · ${cliffMeta.label}`}>
                      {car.tyreWearPct}%
                    </td>
                    <td className="mono col-pit desktop-only-cell">{car.pitStops}</td>
                    <td className="col-status">
                      <span className={badge.cls} title={retirementDetail}>{badge.text}</span>
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr
                      className="mobile-expand-row"
                      data-testid={`timing-detail-${car.driverId}`}
                    >
                      <td colSpan={landscapeCompact ? 5 : 9}>
                        <div className="mobile-expand-box">
                          {retirementDetail && <span>{retirementDetail}</span>}
                          <div className="expand-kv">
                            <span>上圈 {formatLapTime(car.lastLapMs)}</span>
                            <span>最佳 {formatLapTime(car.bestLapMs)}</span>
                            <span>停站 {car.pitStops}</span>
                            <span>胎温 {formatThermalZoneLabel(car.tyreTemperatureNorm).label}</span>
                          </div>
                          <div className="sector-times-row mono">
                            {sectors.map((index) => <SectorTiming key={index} car={car} index={index} showLabel />)}
                          </div>
                          {car.sectorTimingLaps?.includes(null) && <span className="sector-reference-note">* 关卡参考</span>}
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
