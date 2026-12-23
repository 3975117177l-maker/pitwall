import type { CarStandingView, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCarEngineeringTelemetry,
  type SubsystemHealthTone,
} from '../app/carEngineeringTelemetry.js';
import { OrthographicF1Blueprint } from './F1CarBlueprintSvg.js';
import { COMPOUND_META, formatRaceClock } from './format.js';

interface CarEngineeringModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onClose: () => void;
}

interface TraceSample {
  speedKph: number;
  throttlePct: number;
  brakePct: number;
  ersPct: number;
}

function toneColor(tone: SubsystemHealthTone): string {
  if (tone === 'critical') return '#ff4d45';
  if (tone === 'caution') return '#eab308';
  return '#34d399';
}

function toneLabel(tone: SubsystemHealthTone): string {
  if (tone === 'critical') return '告警';
  if (tone === 'caution') return '注意';
  return '正常';
}

function irZoneClass(tempC: number, compound: string): 'is-hot' | 'is-cold' | 'is-opt' {
  const isWet = compound === 'I' || compound === 'W';
  const high = isWet ? 90 : 114;
  const low = isWet ? 44 : 84;
  if (tempC >= high) return 'is-hot';
  if (tempC <= low) return 'is-cold';
  return 'is-opt';
}

/** McLaren ATLAS Live Multi-Channel Rolling Strip Chart (Speed / Throttle / Brake / ERS) */
function AtlasTelemetryStrip({ samples }: { samples: TraceSample[] }) {
  const w = 520;
  const h = 68;
  const maxN = Math.max(2, samples.length - 1);
  const toPath = (fn: (s: TraceSample) => number) =>
    samples
      .map((s, i) => `${((i / maxN) * w).toFixed(1)},${(h - 6 - fn(s) * (h - 12)).toFixed(1)}`)
      .join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 68, display: 'block', background: '#04080e', border: '1px solid rgba(123, 232, 228, 0.16)' }}>
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1="0" y1={h * g} x2={w} y2={h * g} stroke="rgba(123, 232, 228, 0.08)" strokeWidth="0.8" />
      ))}
      {samples.length >= 2 && (
        <>
          <polyline fill="none" stroke="#7be8e4" strokeWidth="1.5" points={toPath((s) => s.speedKph / 345)} />
          <polyline fill="none" stroke="#34d399" strokeWidth="1.2" strokeOpacity="0.85" points={toPath((s) => s.throttlePct / 100)} />
          <polyline fill="none" stroke="#ef4444" strokeWidth="1.3" points={toPath((s) => s.brakePct / 100)} />
          <polyline fill="none" stroke="#38bdf8" strokeWidth="1.1" strokeDasharray="3 2" points={toPath((s) => s.ersPct / 100)} />
        </>
      )}
    </svg>
  );
}

export function CarEngineeringModal({
  open,
  observation,
  playerDriverIds,
  selectedDriverId,
  onSelectDriver,
  onClose,
}: CarEngineeringModalProps) {
  const [expanded, setExpanded] = useState(false);
  const traceRef = useRef<TraceSample[]>([]);
  const lastRevRef = useRef(-1);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeDriverId = playerDriverIds.includes(selectedDriverId)
    ? selectedDriverId
    : playerDriverIds[0];
  const car = observation.cars.find((c) => c.driverId === activeDriverId) ?? observation.cars[0];

  const telemetry = useMemo(
    () => (car ? computeCarEngineeringTelemetry(car, observation) : null),
    [car, observation],
  );

  // Append live rolling trace sample on simulation revision change
  if (telemetry && observation.revision !== lastRevRef.current) {
    lastRevRef.current = observation.revision;
    const next = [
      ...traceRef.current.slice(-47),
      {
        speedKph: telemetry.speedKph,
        throttlePct: telemetry.throttlePct,
        brakePct: telemetry.brakePct,
        ersPct: telemetry.ers.batterySocPct,
      },
    ];
    traceRef.current = next;
  }

  if (!open || !car || !telemetry) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c));

  const aeroAndTyresEl = (
    <div className="eng-col">
      <section className="eng-block" data-testid="eng-aero-panel">
        <div className="eng-block-head">
          <h3>空力结构与损伤</h3>
          <span className="eng-block-meta">前轴平衡 {telemetry.aero.aeroBalanceFrontPct}%</span>
        </div>
        {[telemetry.aero.frontWing, telemetry.aero.floor, telemetry.aero.rearWing].map((part) => (
          <div key={part.id} className={`eng-sub-row is-${part.tone}`}>
            <div className="eng-sub-top">
              <strong>{part.code} · {part.label}</strong>
              <span className={`eng-badge is-${part.tone}`}>{part.integrityPct}%</span>
            </div>
            <div className="eng-bar-track">
              <div className={`eng-bar-fill is-${part.tone}`} style={{ width: `${part.integrityPct}%` }} />
            </div>
            <div className="eng-sub-note">
              {part.note}（下压力 {part.downforceDeltaPct >= 0 ? `+${part.downforceDeltaPct}` : part.downforceDeltaPct}%）
            </div>
          </div>
        ))}
      </section>

      <section className="eng-block" data-testid="eng-tyre-brake-panel">
        <div className="eng-block-head">
          <h3>四轮红外三区胎温 (O/M/I) · 胎压 · 刹车</h3>
          <span className="eng-block-meta" style={{ color: compound.color }}>
            {compound.shortLabel} ({car.tyreCompound})
          </span>
        </div>
        <div className="eng-corner-grid">
          {telemetry.corners.map((corner) => (
            <div
              key={corner.id}
              className={`eng-corner-cell is-${
                corner.tyreTone === 'critical' || corner.brakeTone === 'critical'
                  ? 'critical'
                  : corner.tyreTone === 'caution' || corner.brakeTone === 'caution'
                    ? 'caution'
                    : 'nominal'
              }`}
            >
              <div className="eng-corner-top">
                <span>{corner.id}</span>
                <span className={`eng-tone-${corner.tyreTone}`}>磨 {corner.wearPct}%</span>
              </div>
              <div className="eng-ir-zones" title="外侧 / 中央 / 内侧 红外胎面温度">
                <span className={`eng-ir-pill ${irZoneClass(corner.outerTempC, car.tyreCompound)}`}>O {corner.outerTempC}°</span>
                <span className={`eng-ir-pill ${irZoneClass(corner.middleTempC, car.tyreCompound)}`}>M {corner.middleTempC}°</span>
                <span className={`eng-ir-pill ${irZoneClass(corner.innerTempC, car.tyreCompound)}`}>I {corner.innerTempC}°</span>
              </div>
              <div className="eng-kv-row">
                <span>核/压</span>
                <strong>{corner.coreTempC}° · {corner.pressurePsi.toFixed(1)}PSI</strong>
              </div>
              <div className="eng-kv-row">
                <span>盘/钳</span>
                <strong className={`eng-tone-${corner.brakeTone}`}>{corner.brakeTempC}° / {corner.caliperTempC}°</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  const cadAndTraceEl = (
    <div className="eng-col">
      <div className="eng-cad-sheet">
        <div className="eng-live-kpis">
          <div className="eng-kpi">
            <span>车速 / 挡位</span>
            <strong>{telemetry.speedKph} <small style={{ fontSize: 10 }}>G{telemetry.gear || 'N'}</small></strong>
          </div>
          <div className="eng-kpi">
            <span>油门 / 刹车</span>
            <strong>{telemetry.throttlePct}% / {telemetry.brakePct}%</strong>
          </div>
          <div className="eng-kpi">
            <span>DRS 尾翼</span>
            <strong className={telemetry.drsState === 'OPEN' ? 'eng-tone-nominal' : ''}>
              {telemetry.drsState === 'OPEN' ? '开启' : telemetry.drsState === 'READY' ? '就绪' : '关闭'}
            </strong>
          </div>
          <div className="eng-kpi">
            <span>离地间隙 F/R</span>
            <strong>{telemetry.aero.rideHeightFrontMm}/{telemetry.aero.rideHeightRearMm}</strong>
          </div>
        </div>
        <OrthographicF1Blueprint car={car} telemetry={telemetry} />
      </div>

      <section className="eng-block" data-testid="eng-ers-panel">
        <div className="eng-block-head">
          <h3>ATLAS 实时遥测波形 · ERS 混动能量流</h3>
          <span className={`eng-badge is-${telemetry.ers.tone}`}>
            {telemetry.ers.flowDirection === 'deploy'
              ? `放电 +${telemetry.ers.flowKw} kW`
              : telemetry.ers.flowDirection === 'harvest'
                ? `回收 ${telemetry.ers.flowKw} kW`
                : '平衡 0 kW'}
          </span>
        </div>
        <AtlasTelemetryStrip samples={traceRef.current} />
        <div className="eng-kv-row" style={{ fontSize: 10 }}>
          <span style={{ color: '#7be8e4' }}>■ 车速</span>
          <span style={{ color: '#34d399' }}>■ 油门</span>
          <span style={{ color: '#ef4444' }}>■ 刹车</span>
          <span style={{ color: '#38bdf8' }}>┄ ERS {telemetry.ers.batterySocPct}%（电芯 {telemetry.ers.batteryTempC}°C）</span>
        </div>
      </section>
    </div>
  );

  const puAndCoolingEl = (
    <div className="eng-col">
      <section className="eng-block" data-testid="eng-pu-panel">
        <div className="eng-block-head">
          <h3>动力单元 PU</h3>
          <span className="eng-block-meta">
            油压 {telemetry.powerUnit.oilPressureBar} bar · 供油 {telemetry.powerUnit.fuelFlowKgh} kg/h
          </span>
        </div>
        <div className="eng-two-col">
          {telemetry.powerUnit.subsystems.map((sub) => (
            <div key={sub.code} className={`eng-sub-row is-${sub.tone}`}>
              <div className="eng-sub-top">
                <strong>{sub.code}</strong>
                <strong className="mono">{sub.primaryMetric}</strong>
              </div>
              <div className="eng-kv-row">
                <span>寿 {sub.healthPct}%</span>
                <strong className={`eng-tone-${sub.tone}`}>{sub.tempC}°C</strong>
              </div>
              <div className="eng-bar-track">
                <div className={`eng-bar-fill is-${sub.tone}`} style={{ width: `${sub.healthPct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="eng-block" data-testid="eng-gearbox-cooling-panel">
        <div className="eng-block-head">
          <h3>变速箱与冷却系统</h3>
          <span className={`eng-badge is-${telemetry.cooling.tone}`}>
            余量 {telemetry.cooling.coolingMarginC >= 0 ? `+${telemetry.cooling.coolingMarginC}` : telemetry.cooling.coolingMarginC}°C
          </span>
        </div>
        <div className="eng-kv-row">
          <span>变速箱油温 / 寿命</span>
          <strong className={`eng-tone-${telemetry.gearbox.tone}`}>
            {telemetry.gearbox.oilTempC}°C · {telemetry.gearbox.integrityPct}%（{telemetry.gearbox.shiftLoadLabel}）
          </strong>
        </div>
        <div className="eng-kv-row">
          <span>冷却液 / 机油 / 排温</span>
          <strong className={`eng-tone-${telemetry.cooling.tone}`}>
            {telemetry.cooling.coolantTempC}° / {telemetry.cooling.oilTempC}° / {telemetry.powerUnit.exhaustTempC}°C
          </strong>
        </div>
        <div className="eng-kv-row">
          <span>散热器负荷 / 剩油</span>
          <strong className={`eng-tone-${telemetry.fuel.tone}`}>
            {telemetry.cooling.radiatorLoadPct}% · {telemetry.fuel.remainingKg.toFixed(1)}kg ({telemetry.fuel.deltaLaps >= 0 ? `+${telemetry.fuel.deltaLaps.toFixed(1)}` : telemetry.fuel.deltaLaps.toFixed(1)}L)
          </strong>
        </div>
      </section>
    </div>
  );

  return (
    <div
      className={`fui-dock-host ${expanded ? 'is-expanded' : ''}`}
      data-testid="car-engineering-modal"
      role="dialog"
      aria-modal="false"
      aria-label="F1 赛车工程实时监控系统"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag is-${telemetry.masterTone}`}>
              ATLAS CH-01 // {toneLabel(telemetry.masterTone)}
            </span>
            <span>#{car.driverNumber} {car.driverCode} P{car.position}</span>
            <span>L{observation.leaderLap}/{observation.scheduledLaps} S{car.sectorIndex}</span>
          </div>
          <div className="fui-rail-right">
            <span>{formatRaceClock(observation.raceClock.elapsedMs)}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>F1 赛车工程遥测 · 正交 CAD</h2>
            <span className="fui-overlay-subtitle">{telemetry.masterSummary}（不遮挡左侧计时与主赛道图）</span>
          </div>
          <div className="fui-overlay-actions">
            <div className="fui-seg-switch" role="group" aria-label="切换监控赛车">
              {playerCars.map((pc) => (
                <button
                  key={pc.driverId}
                  type="button"
                  data-testid={`eng-switch-${pc.driverId}`}
                  aria-pressed={pc.driverId === car.driverId}
                  onClick={() => onSelectDriver(pc.driverId)}
                >
                  {pc.driverCode}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="fui-close-btn"
              data-testid="eng-expand-toggle"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '侧栏停靠' : '展开全览'}
            </button>
            <button type="button" className="fui-close-btn" data-testid="eng-close-btn" onClick={onClose}>
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="eng-stack">
            {expanded ? (
              <>
                {aeroAndTyresEl}
                {cadAndTraceEl}
                {puAndCoolingEl}
              </>
            ) : (
              <>
                {cadAndTraceEl}
                {aeroAndTyresEl}
                {puAndCoolingEl}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
