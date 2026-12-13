import type { CarStandingView } from '@pitwall/contracts';
import { COMPOUND_META, formatGap, formatLapTime } from './format.js';

interface TimingTowerProps {
  cars: CarStandingView[];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
}

export function TimingTower({ cars, selectedDriverId, onSelectDriver }: TimingTowerProps) {
  return (
    <section className="panel timing-panel" aria-label="实时计时塔">
      <div className="panel-header">
        <h2>实时计时塔</h2>
        <span className="muted-sm mono">间隔 / 胎龄 / 进站</span>
      </div>
      <div className="timing-table-wrap">
        <table className="timing-table">
          <thead>
            <tr>
              <th>Pos</th>
              <th>车手</th>
              <th>胎</th>
              <th>磨损</th>
              <th>上圈</th>
              <th>差距</th>
              <th>停站</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((car) => {
              const tyre = COMPOUND_META[car.tyreCompound];
              const isSelected = car.driverId === selectedDriverId;
              const inPit = car.path !== 'track';
              return (
                <tr
                  key={car.driverId}
                  className={`${car.isPlayer ? 'is-player' : ''} ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => {
                    if (car.isPlayer) onSelectDriver(car.driverId);
                  }}
                >
                  <td className="mono col-pos">{car.position}</td>
                  <td className="col-driver">
                    <span className="team-bar" style={{ backgroundColor: car.teamColor }} />
                    <span className="driver-code">{car.driverCode}</span>
                    {car.isPlayer && <span className="you-dot" title="玩家车手">★</span>}
                    {car.pendingPitCompound && (
                      <span className="pit-pending-tag">→{car.pendingPitCompound}</span>
                    )}
                    {inPit && <span className="in-pit-tag">PIT</span>}
                    {!inPit && car.blueFlagActive && (
                      <span className="blue-flag-tag" title="蓝旗让车">蓝旗</span>
                    )}
                    {!inPit && !car.blueFlagActive && car.trafficState === 'blocked' && (
                      <span className="traffic-blocked-tag" title="被前车阻挡">受阻</span>
                    )}
                    {!inPit && !car.blueFlagActive && car.trafficState === 'dirty_air' && (
                      <span className="traffic-dirty-tag" title="处于尾流脏空气">脏流</span>
                    )}
                  </td>
                  <td>
                    <span
                      className="tyre-badge-sm"
                      style={{ backgroundColor: tyre.color, color: tyre.textColor }}
                      title={tyre.shortLabel}
                    >
                      {car.tyreCompound}
                    </span>
                  </td>
                  <td className="mono col-wear">{car.tyreWearPct}%</td>
                  <td className="mono col-lap">{formatLapTime(car.lastLapMs)}</td>
                  <td className="mono col-gap">
                    {car.status === 'finished'
                      ? 'FIN'
                      : formatGap(car.gapToLeaderMs, car.lapsBehindLeader, car.position === 1)}
                  </td>
                  <td className="mono col-pit">{car.pitStops}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
