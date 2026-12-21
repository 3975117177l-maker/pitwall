import type { PlayerObservation, TyreStrategyAnalysis } from '@pitwall/contracts';
import { COMPOUND_META, formatThermalImpactShort, getCarThermalStatus, THERMAL_DISPLAY_META } from '../format.js';

export function TyreHealthCards({
  observation,
  playerCars,
  selectedCar,
  tyreAnalyses,
  onSelectDriver,
}: {
  observation: PlayerObservation;
  playerCars: (PlayerObservation['cars'][number] | undefined)[];
  selectedCar: PlayerObservation['cars'][number] | undefined;
  tyreAnalyses?: Record<string, TyreStrategyAnalysis>;
  onSelectDriver: (driverId: string) => void;
}) {
  return (
    <div className="dual-tyre-health-row">
      {playerCars.map((car, idx) => {
        if (!car) return null;
        const slot = idx === 0 ? 'A' : 'B';
        const carAnalysis = tyreAnalyses?.[car.driverId];
        const optLaps = carAnalysis?.optimalWindowLaps ?? carAnalysis?.lapsToCliff ?? null;
        const active = car.driverId === selectedCar?.driverId;
        const thermalStatus = carAnalysis?.thermalStatus ?? getCarThermalStatus(car, observation);
        const thermalMeta = THERMAL_DISPLAY_META[thermalStatus.state];
        const impactText = formatThermalImpactShort(thermalStatus);
        const curCompMeta = COMPOUND_META[car.tyreCompound];

        let statusSubText =
          optLaps === 0
            ? '已入衰减区 · 建议换胎'
            : optLaps !== null
              ? `工作窗内 · 窗余${optLaps}圈`
              : '工作窗内 · 状态正常';
        if (thermalStatus.state === 'cold' && impactText) {
          statusSubText = `偏冷：${impactText}`;
        } else if (thermalStatus.state === 'hot' && impactText) {
          statusSubText = `过热：${impactText}`;
        } else if (thermalStatus.state === 'warming' && impactText) {
          statusSubText = `升温中：${impactText}`;
        }

        return (
          <button
            key={car.driverId}
            type="button"
            data-testid={`tyre-card-${slot}`}
            data-thermal-state={thermalStatus.state}
            className={`tyre-car-card mono is-thermal-${thermalMeta.tone} ${active ? 'active' : ''}`}
            onClick={() => onSelectDriver(car.driverId)}
            title={`${car.driverCode} 当前胎 ${car.tyreCompound}（已跑 ${Math.round(car.tyreAgeLaps)} 圈 · 磨损 ${car.tyreWearPct}% · 温标 ${Math.round(thermalStatus.temperatureNorm * 100)}% / 平衡 ${Math.round(thermalStatus.equilibriumTempNorm * 100)}% · 衰减阈值 ${carAnalysis?.cliffWearThresholdPct ?? 80}%）`}
          >
            <div className="tyre-car-card-top">
              <span className="tyre-car-id">
                <b className="slot-tag">{slot}</b>
                <strong>{car.driverCode}</strong>
                <span
                  className="tyre-badge-mini"
                  style={{ backgroundColor: curCompMeta.color, color: curCompMeta.textColor }}
                >
                  {car.tyreCompound}
                </span>
                <span className="muted-xs">磨损{car.tyreWearPct}%</span>
              </span>
              <span
                className={`thermal-corner-badge is-${thermalMeta.tone}`}
                data-testid={`tyre-thermal-badge-${slot}`}
              >
                {thermalMeta.badge}
              </span>
            </div>
            <div
              className={`tyre-impact-line is-${thermalMeta.tone}`}
              data-testid={`tyre-thermal-impact-${slot}`}
            >
              {statusSubText}
            </div>
          </button>
        );
      })}
    </div>
  );
}
