import type { CarStandingView, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCarEngineeringTelemetry,
  type CarEngineeringTelemetrySnapshot,
  type SubsystemHealthTone,
} from '../app/carEngineeringTelemetry.js';
import { F1WebGLViewport, type F1WebGLRenderState } from './F1WebGLViewport.js';
import type { CarPartGroup } from './f1CarMesh3D.js';
import { COMPOUND_META, formatRaceClock } from './format.js';

interface CarEngineeringModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onClose: () => void;
}

type EngineeringViewMode = 'front_triptych' | 'front' | 'top' | 'orbit';

interface TraceSample {
  speedKph: number;
  throttlePct: number;
  brakePct: number;
  ersPct: number;
  downforceKn: number;
}

function toneRgb(tone: SubsystemHealthTone): [number, number, number] {
  if (tone === 'critical') return [0.95, 0.25, 0.22];
  if (tone === 'caution') return [0.95, 0.72, 0.14];
  return [0.88, 0.92, 0.95];
}

function statusPillLabel(tone: SubsystemHealthTone): string {
  if (tone === 'critical') return 'ERR';
  if (tone === 'caution') return 'WRN';
  return 'OK';
}

function statusCircleClass(tone: SubsystemHealthTone): string {
  if (tone === 'critical') return 'is-critical';
  if (tone === 'caution') return 'is-caution';
  return 'is-ok';
}

/** Compute movie-accurate per-element aerodynamic downforce split (Newtons) from speed + wing integrity */
function computeAeroNewtons(telemetry: CarEngineeringTelemetrySnapshot) {
  const speedRatio = Math.max(0.28, Math.pow(telemetry.speedKph / 270, 1.85));
  const fwFactor = telemetry.aero.frontWing.integrityPct / 100;
  const rwFactor = telemetry.aero.rearWing.integrityPct / 100;
  const jitter = (telemetry.speedKph % 7) - 3;

  return {
    flw: {
      endplate: Math.round(276 * speedRatio * fwFactor + jitter),
      flaps: Math.round(1089 * speedRatio * fwFactor - jitter),
      mainplane: Math.round(1368 * speedRatio * fwFactor + jitter * 2),
    },
    frw: {
      endplate: Math.round(281 * speedRatio * fwFactor - jitter),
      flaps: Math.round(1086 * speedRatio * fwFactor + jitter),
      mainplane: Math.round(1371 * speedRatio * fwFactor - jitter),
    },
    rlw: {
      mainplane: Math.round(1180 * speedRatio * rwFactor + jitter),
      flaps: Math.round(590 * speedRatio * rwFactor * (telemetry.drsState === 'OPEN' ? 0.35 : 1)),
      endplate: Math.round(199 * speedRatio * rwFactor),
    },
    rrw: {
      mainplane: Math.round(1180 * speedRatio * rwFactor - jitter),
      flaps: Math.round(593 * speedRatio * rwFactor * (telemetry.drsState === 'OPEN' ? 0.35 : 1)),
      endplate: Math.round(202 * speedRatio * rwFactor),
    },
  };
}

/** Movie Image 3 Iconic Concentric Carbon-Ceramic Brake & Tyre Ring Gauge */
function ConcentricCornerGauge({
  id,
  label,
  tyreTempC,
  pressurePsi,
  brakeTempC,
  wearPct,
  brakeTone,
  compoundColor,
}: {
  id: string;
  label: string;
  tyreTempC: number;
  pressurePsi: number;
  brakeTempC: number;
  wearPct: number;
  brakeTone: SubsystemHealthTone;
  compoundColor: string;
}) {
  const outerC = 2 * Math.PI * 22;
  const innerC = 2 * Math.PI * 14.5;
  const lifeRatio = Math.max(0.05, (100 - wearPct) / 100);
  const brakeRatio = Math.min(1, Math.max(0.15, brakeTempC / 980));
  const brakeColor = brakeTone === 'critical' ? '#ef4444' : brakeTone === 'caution' ? '#f59e0b' : '#eab308';

  return (
    <div className="apx-ring-card">
      <div className="apx-ring-meta">
        <span className="apx-ring-title">{label}</span>
        <strong className="mono" style={{ color: '#facc15' }}>{tyreTempC}°C</strong>
        <span className="mono">{pressurePsi.toFixed(1)} psi</span>
        <strong className="mono" style={{ color: brakeColor }}>{brakeTempC}°C</strong>
      </div>
      <svg viewBox="0 0 56 56" className="apx-ring-svg" aria-label={`${id} 碳陶刹车与轮胎环形仪表`}>
        {/* Outer Tyre Ring */}
        <circle cx="28" cy="28" r="22" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="4" />
        <circle
          cx="28"
          cy="28"
          r="22"
          fill="none"
          stroke={compoundColor}
          strokeWidth="4"
          strokeDasharray={`${(outerC * lifeRatio).toFixed(1)} ${outerC.toFixed(1)}`}
          strokeLinecap="butt"
          transform="rotate(-90 28 28)"
        />
        {/* Segmented Inner Carbon Brake Disc Thermal Ring */}
        <circle cx="28" cy="28" r="14.5" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="3.5" strokeDasharray="4 2" />
        <circle
          cx="28"
          cy="28"
          r="14.5"
          fill="none"
          stroke={brakeColor}
          strokeWidth="3.5"
          strokeDasharray={`${(innerC * brakeRatio).toFixed(1)} ${innerC.toFixed(1)}`}
          transform="rotate(-90 28 28)"
        />
        <text x="28" y="31" fill="#f4f4f5" fontSize="9" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
          {id}
        </text>
      </svg>
    </div>
  );
}

/** Movie Image 3 Multi-Channel High-Density Oscilloscope Telemetry Waveforms */
function ApXTelemetryScope({ samples }: { samples: TraceSample[] }) {
  const w = 520;
  const h = 98;
  const maxN = Math.max(2, samples.length - 1);
  const toPath = (fn: (s: TraceSample) => number) =>
    samples
      .map((s, i) => `${((i / maxN) * w).toFixed(1)},${(h - 8 - Math.max(0, Math.min(1, fn(s))) * (h - 16)).toFixed(1)}`)
      .join(' ');
  const cursorX = samples.length > 1 ? w - 4 : w * 0.5;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="apx-scope-svg">
      {[0.2, 0.4, 0.6, 0.8].map((g) => (
        <line key={g} x1="0" y1={h * g} x2={w} y2={h * g} stroke="rgba(255,255,255,0.07)" strokeWidth="0.7" />
      ))}
      {[0.2, 0.4, 0.6, 0.8].map((g) => (
        <line key={`v-${g}`} x1={w * g} y1="0" x2={w * g} y2={h} stroke="rgba(255,255,255,0.05)" strokeWidth="0.7" />
      ))}
      {samples.length >= 2 && (
        <>
          <polyline fill="none" stroke="#f4f4f5" strokeWidth="1.4" points={toPath((s) => s.speedKph / 345)} />
          <polyline fill="none" stroke="#22c55e" strokeWidth="1.25" points={toPath((s) => s.throttlePct / 100)} />
          <polyline fill="none" stroke="#ef4444" strokeWidth="1.35" points={toPath((s) => s.brakePct / 100)} />
          <polyline fill="none" stroke="#eab308" strokeWidth="1.1" strokeDasharray="3 2" points={toPath((s) => s.downforceKn / 12)} />
          <polyline fill="none" stroke="#38bdf8" strokeWidth="1.1" points={toPath((s) => s.ersPct / 100)} />
        </>
      )}
      <line x1={cursorX} y1="0" x2={cursorX} y2={h} stroke="#22c55e" strokeWidth="1" strokeOpacity="0.75" />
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
  const [viewMode, setViewMode] = useState<EngineeringViewMode>('front_triptych');
  const [orbitAngles, setOrbitAngles] = useState({ yaw: 0.65, pitch: 0.32 });
  const traceRef = useRef<TraceSample[]>([]);
  const lastDriverRef = useRef<string>('');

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

  const playerCars = useMemo(
    () =>
      playerDriverIds
        .map((id) => observation.cars.find((c) => c.driverId === id))
        .filter((c): c is CarStandingView => Boolean(c)),
    [observation.cars, playerDriverIds],
  );

  const car =
    playerCars.find((c) => c.driverId === selectedDriverId) ??
    playerCars[0] ??
    observation.cars[0];

  const telemetry = useMemo(
    () => (car ? computeCarEngineeringTelemetry(car, observation) : null),
    [car, observation],
  );

  const aeroN = useMemo(() => (telemetry ? computeAeroNewtons(telemetry) : null), [telemetry]);

  useEffect(() => {
    if (!car || !telemetry || !aeroN) return;
    if (lastDriverRef.current !== car.driverId) {
      lastDriverRef.current = car.driverId;
      traceRef.current = [];
    }
    const totalDfKn = (aeroN.flw.mainplane + aeroN.flw.flaps + aeroN.frw.mainplane + aeroN.frw.flaps + aeroN.rlw.mainplane + aeroN.rrw.mainplane) / 1000;
    const next: TraceSample = {
      speedKph: telemetry.speedKph,
      throttlePct: telemetry.throttlePct,
      brakePct: telemetry.brakePct,
      ersPct: telemetry.ers.batterySocPct,
      downforceKn: totalDfKn,
    };
    if (traceRef.current.length === 0) {
      traceRef.current = Array.from({ length: 34 }, (_, i) => {
        const wave = Math.sin(i * 0.48) * 16;
        return {
          speedKph: Math.max(85, Math.min(340, next.speedKph + wave)),
          throttlePct: Math.max(15, Math.min(100, next.throttlePct + Math.cos(i * 0.45) * 18)),
          brakePct: wave < -8 ? 55 : 0,
          ersPct: next.ersPct,
          downforceKn: Math.max(1.5, totalDfKn + wave * 0.08),
        };
      });
    } else {
      traceRef.current = [...traceRef.current.slice(-47), next];
    }
  }, [car, telemetry, aeroN, observation.revision]);

  const webglState = useMemo<F1WebGLRenderState | null>(() => {
    if (!car || !telemetry) return null;
    const [fl, fr, rl, rr] = telemetry.corners;
    const partTints: Partial<Record<CarPartGroup, [number, number, number]>> = {
      frontWing: toneRgb(telemetry.aero.frontWing.tone),
      floor: toneRgb(telemetry.aero.floor.tone),
      rearWing: toneRgb(telemetry.aero.rearWing.tone),
      drsFlap: car.drsActive ? [0.22, 0.88, 0.54] : toneRgb(telemetry.aero.rearWing.tone),
      brakeFL: fl.brakeTempC > 750 ? [0.98, 0.28, 0.18] : [0.95, 0.62, 0.2],
      brakeFR: fr.brakeTempC > 750 ? [0.98, 0.28, 0.18] : [0.95, 0.62, 0.2],
      brakeRL: rl.brakeTempC > 750 ? [0.98, 0.28, 0.18] : [0.95, 0.62, 0.2],
      brakeRR: rr.brakeTempC > 750 ? [0.98, 0.28, 0.18] : [0.95, 0.62, 0.2],
    };
    return {
      mode: 'xray',
      preset: viewMode,
      orbitYaw: orbitAngles.yaw,
      orbitPitch: orbitAngles.pitch,
      drsOpen: car.drsActive ? 1 : 0,
      teamColorHex: car.teamColor,
      partTints,
    };
  }, [car, telemetry, viewMode, orbitAngles]);

  if (!open || !car || !telemetry || !aeroN || !webglState) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const [fl, fr, rl, rr] = telemetry.corners;

  // Movie-authentic APXGP X-Ray Diagnostic Stage with 1px leader lines + green OK circular nodes
  const xrayStageEl = (
    <div className="apx-stage" data-testid="car-engineering-cad">
      <div className="apx-stage-topbar">
        <div className="apx-view-tabs" role="tablist" aria-label="3D X-Ray 诊断视角">
          {([
            ['front_triptych', '前部三联'],
            ['front', '正前全车'],
            ['top', '顶视遥测'],
            ['orbit', '3D 旋转'],
          ] as Array<[EngineeringViewMode, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewMode === id}
              data-testid={`eng-view-${id}`}
              onClick={() => setViewMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="apx-stage-hint">
          {viewMode === 'orbit'
            ? '拖拽鼠标 360° 旋转 3D X-Ray 车体'
            : `${telemetry.speedKph} KM/H · G${telemetry.gear} · FRH ${telemetry.aero.rideHeightFrontMm} / RRH ${telemetry.aero.rideHeightRearMm} mm`}
        </span>
      </div>

      <div className={`apx-viewport-wrap is-${viewMode}`}>
        <F1WebGLViewport
          state={webglState}
          className="apx-webgl-canvas"
          onPointerDrag={
            viewMode === 'orbit'
              ? (dx, dy) =>
                  setOrbitAngles((prev) => ({
                    yaw: prev.yaw - dx * 0.01,
                    pitch: Math.max(0.06, Math.min(1.25, prev.pitch + dy * 0.008)),
                  }))
              : undefined
          }
        />

        {/* ==================== VIEW 1: IMAGE 1 FRONT TRIPTYCH OVERLAY (FLW / FRW / FLB / FRB / FLT / FRT / FLS / FRS) ==================== */}
        {viewMode === 'front_triptych' && (
          <div className="apx-hud-overlay">
            {/* SVG 1px crisp architectural leader lines */}
            <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
              <polyline points="130,36 286,36 335,36 420,36 420,145" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <polyline points="870,36 714,36 665,36 580,36 580,145" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="88" y1="276" x2="128" y2="276" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="215" y1="276" x2="294" y2="276" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="706" y1="276" x2="785" y2="276" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="872" y1="276" x2="912" y2="276" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
            </svg>

            {/* Translucent Movie-Style Circular Component Status Nodes */}
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '13%', top: '26%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '42%', top: '28%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '58%', top: '28%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '87%', top: '26%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>

            <span className={`apx-node ${statusCircleClass(fl.brakeTone)}`} style={{ left: '13%', top: '55%' }}>FLB<br />{statusPillLabel(fl.brakeTone)}</span>
            <span className={`apx-node ${statusCircleClass(fl.tyreTone)}`} style={{ left: '38%', top: '54%' }}>FLT<br />{statusPillLabel(fl.tyreTone)}</span>
            <span className={`apx-node ${statusCircleClass(fr.tyreTone)}`} style={{ left: '62%', top: '54%' }}>FRT<br />{statusPillLabel(fr.tyreTone)}</span>
            <span className={`apx-node ${statusCircleClass(fr.brakeTone)}`} style={{ left: '87%', top: '55%' }}>FRB<br />{statusPillLabel(fr.brakeTone)}</span>

            <span className={`apx-node is-ok`} style={{ left: '44%', top: '65%' }}>FLS<br />OK</span>
            <span className={`apx-node is-ok`} style={{ left: '56%', top: '65%' }}>FRS<br />OK</span>

            {/* Callout Data Readouts matching Image 1 exact positions */}
            <div className="apx-callout" style={{ left: '24%', top: '4%' }}>
              <div className="apx-co-code">FLW</div>
              <div className="apx-co-sub">DOWNFORCE</div>
              <div className="apx-co-lbl">ENDPLATE (N):</div>
              <div className="apx-co-val">{aeroN.flw.endplate}</div>
              <div className="apx-co-lbl">FLAPS (N):</div>
              <div className="apx-co-val">{aeroN.flw.flaps}</div>
              <div className="apx-co-lbl">MAINPLANE (N):</div>
              <div className="apx-co-val">{aeroN.flw.mainplane}</div>
              <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            </div>

            <div className="apx-callout" style={{ right: '24%', top: '4%', textAlign: 'right' }}>
              <div className="apx-co-code">FRW</div>
              <div className="apx-co-sub">DOWNFORCE</div>
              <div className="apx-co-lbl">ENDPLATE (N):</div>
              <div className="apx-co-val">{aeroN.frw.endplate}</div>
              <div className="apx-co-lbl">FLAPS (N):</div>
              <div className="apx-co-val">{aeroN.frw.flaps}</div>
              <div className="apx-co-lbl">MAINPLANE (N):</div>
              <div className="apx-co-val">{aeroN.frw.mainplane}</div>
              <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            </div>

            <div className="apx-callout" style={{ left: '1%', top: '50%' }}>
              <div className="apx-co-code">FLB</div>
              <div className="apx-co-lbl">BRAKES</div>
              <div className="apx-co-val is-hot">{fl.brakeTempC}°c</div>
              <span className={`apx-ok-pill ${statusCircleClass(fl.brakeTone)}`}>{statusPillLabel(fl.brakeTone)}</span>
            </div>

            <div className="apx-callout" style={{ left: '24%', top: '50%' }}>
              <div className="apx-co-code">FLT</div>
              <div className="apx-co-lbl">TYRE TEMP:</div>
              <div className="apx-co-val is-warm">{fl.surfaceTempC}°c</div>
              <div className="apx-co-lbl">PRESSURE:</div>
              <div className="apx-co-val">{fl.pressurePsi.toFixed(1)} psi</div>
              <span className={`apx-ok-pill ${statusCircleClass(fl.tyreTone)}`}>{statusPillLabel(fl.tyreTone)}</span>
            </div>

            <div className="apx-callout" style={{ right: '24%', top: '50%', textAlign: 'right' }}>
              <div className="apx-co-code">FRT</div>
              <div className="apx-co-lbl">TYRE TEMP:</div>
              <div className="apx-co-val is-warm">{fr.surfaceTempC}°c</div>
              <div className="apx-co-lbl">PRESSURE:</div>
              <div className="apx-co-val">{fr.pressurePsi.toFixed(1)} psi</div>
              <span className={`apx-ok-pill ${statusCircleClass(fr.tyreTone)}`}>{statusPillLabel(fr.tyreTone)}</span>
            </div>

            <div className="apx-callout" style={{ right: '1%', top: '50%', textAlign: 'right' }}>
              <div className="apx-co-code">FRB</div>
              <div className="apx-co-lbl">BRAKES</div>
              <div className="apx-co-val is-hot">{fr.brakeTempC}°c</div>
              <span className={`apx-ok-pill ${statusCircleClass(fr.brakeTone)}`}>{statusPillLabel(fr.brakeTone)}</span>
            </div>
          </div>
        )}

        {/* ==================== VIEW 2: IMAGE 2 HEAD-ON FRONT X-RAY OVERLAY ==================== */}
        {viewMode === 'front' && (
          <div className="apx-hud-overlay">
            <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
              <polyline points="235,196 258,196 258,392 340,392" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <polyline points="765,196 742,196 742,392 660,392" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="458" y1="54" x2="458" y2="170" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
              <line x1="542" y1="54" x2="542" y2="170" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
            </svg>

            {/* Top Rear-Wing Downforce Row (Image 2 exact structure) */}
            <div className="apx-front-toprow">
              <div className="apx-front-rw-group">
                <div><span className="apx-co-lbl">MAINPLANE (N)</span><div className="apx-co-val">{aeroN.rrw.mainplane}</div></div>
                <div><span className="apx-co-lbl">FLAPS (N)</span><div className="apx-co-val">{aeroN.rrw.flaps}</div></div>
                <div><span className="apx-co-lbl">ENDPLATE (N)</span><div className="apx-co-val">{aeroN.rrw.endplate}</div></div>
              </div>
              <div className="apx-front-rw-group">
                <div><span className="apx-co-lbl">ENDPLATE (N)</span><div className="apx-co-val">{aeroN.rlw.endplate}</div></div>
                <div><span className="apx-co-lbl">FLAPS (N)</span><div className="apx-co-val">{aeroN.rlw.flaps}</div></div>
                <div><span className="apx-co-lbl">MAINPLANE (N)</span><div className="apx-co-val">{aeroN.rlw.mainplane}</div></div>
              </div>
            </div>

            {/* Translucent Status Circles over the Head-On 3D F1 Car */}
            <span className={`apx-node ${statusCircleClass(telemetry.aero.rearWing.tone)}`} style={{ left: '41%', top: '34%' }}>RRW<br />{statusPillLabel(telemetry.aero.rearWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.rearWing.tone)}`} style={{ left: '59%', top: '34%' }}>RLW<br />{statusPillLabel(telemetry.aero.rearWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(fr.tyreTone)}`} style={{ left: '31%', top: '61%' }}>FRT<br />{statusPillLabel(fr.tyreTone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.ers.tone)}`} style={{ left: '41%', top: '61%' }}>ERS<br />{statusPillLabel(telemetry.ers.tone)}</span>
            <span className={`apx-node is-ok`} style={{ left: '59%', top: '61%' }}>FLS<br />OK</span>
            <span className={`apx-node ${statusCircleClass(fl.tyreTone)}`} style={{ left: '69%', top: '61%' }}>FLT<br />{statusPillLabel(fl.tyreTone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '37%', top: '76%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
            <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '63%', top: '76%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>

            {/* Left & Right Wing Callouts */}
            <div className="apx-callout" style={{ left: '3%', top: '32%' }}>
              <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <div className="apx-co-code">FRW</div>
              <div className="apx-co-lbl">ENDPLATE (N):</div>
              <div className="apx-co-val">{aeroN.frw.endplate}</div>
              <div className="apx-co-lbl">FLAPS (N):</div>
              <div className="apx-co-val">{aeroN.frw.flaps}</div>
              <div className="apx-co-lbl">MAINPLANE (N):</div>
              <div className="apx-co-val">{aeroN.frw.mainplane}</div>
            </div>

            <div className="apx-callout" style={{ right: '3%', top: '32%', textAlign: 'right' }}>
              <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <div className="apx-co-code">FLW</div>
              <div className="apx-co-lbl">ENDPLATE (N):</div>
              <div className="apx-co-val">{aeroN.flw.endplate}</div>
              <div className="apx-co-lbl">FLAPS (N):</div>
              <div className="apx-co-val">{aeroN.flw.flaps}</div>
              <div className="apx-co-lbl">MAINPLANE (N):</div>
              <div className="apx-co-val">{aeroN.flw.mainplane}</div>
            </div>

            {/* Bottom Sidepod Badges */}
            <div className="apx-front-botrow">
              <span><span className={`apx-ok-pill ${statusCircleClass(telemetry.cooling.tone)}`}>OK</span> <strong>RSP</strong></span>
              <span><strong>LSP</strong> <span className={`apx-ok-pill ${statusCircleClass(telemetry.cooling.tone)}`}>OK</span></span>
            </div>
          </div>
        )}

        {/* ==================== VIEW 3: IMAGE 3 TOP-DOWN FULL X-RAY OVERLAY ==================== */}
        {viewMode === 'top' && (
          <div className="apx-hud-overlay">
            <div className="apx-callout" style={{ left: '3%', top: '16%' }}>
              <div className="apx-co-code">FL · {fl.wearPct}%</div>
              <div className="apx-co-val is-warm">{fl.outerTempC}/{fl.middleTempC}/{fl.innerTempC}°</div>
              <div className="apx-co-lbl">{fl.pressurePsi.toFixed(1)} PSI · {fl.brakeTempC}°C</div>
            </div>
            <div className="apx-callout" style={{ right: '3%', top: '16%', textAlign: 'right' }}>
              <div className="apx-co-code">FR · {fr.wearPct}%</div>
              <div className="apx-co-val is-warm">{fr.outerTempC}/{fr.middleTempC}/{fr.innerTempC}°</div>
              <div className="apx-co-lbl">{fr.pressurePsi.toFixed(1)} PSI · {fr.brakeTempC}°C</div>
            </div>
            <div className="apx-callout" style={{ left: '3%', bottom: '12%' }}>
              <div className="apx-co-code">RL · {rl.wearPct}%</div>
              <div className="apx-co-val is-warm">{rl.outerTempC}/{rl.middleTempC}/{rl.innerTempC}°</div>
              <div className="apx-co-lbl">{rl.pressurePsi.toFixed(1)} PSI · {rl.brakeTempC}°C</div>
            </div>
            <div className="apx-callout" style={{ right: '3%', bottom: '12%', textAlign: 'right' }}>
              <div className="apx-co-code">RR · {rr.wearPct}%</div>
              <div className="apx-co-val is-warm">{rr.outerTempC}/{rr.middleTempC}/{rr.innerTempC}°</div>
              <div className="apx-co-lbl">{rr.pressurePsi.toFixed(1)} PSI · {rr.brakeTempC}°C</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  // Movie Image 3 Concentric 4-Corner Brake/Tyre Rings + Oscilloscope
  const ringsAndScopeEl = (
    <div className="eng-col">
      <section className="eng-block" data-testid="eng-tyre-brake-panel">
        <div className="eng-block-head">
          <h3>四轮碳陶刹车热环 &amp; 红外三区胎温</h3>
          <span className="eng-block-meta" style={{ color: compound.color }}>
            {compound.shortLabel} ({car.tyreCompound})
          </span>
        </div>
        <div className="apx-ring-grid">
          {telemetry.corners.map((c) => (
            <ConcentricCornerGauge
              key={c.id}
              id={c.id}
              label={c.id === 'FL' ? 'FRONT LEFT' : c.id === 'FR' ? 'FRONT RIGHT' : c.id === 'RL' ? 'REAR LEFT' : 'REAR RIGHT'}
              tyreTempC={c.surfaceTempC}
              pressurePsi={c.pressurePsi}
              brakeTempC={c.brakeTempC}
              wearPct={c.wearPct}
              brakeTone={c.brakeTone}
              compoundColor={compound.color}
            />
          ))}
        </div>
      </section>

      <section className="eng-block" data-testid="eng-ers-panel">
        <div className="eng-block-head">
          <h3>多通道实时遥测波形 · ERS 能量流</h3>
          <span className={`eng-badge is-${telemetry.ers.tone}`}>
            {telemetry.ers.flowDirection === 'deploy'
              ? `放电 +${telemetry.ers.flowKw} kW`
              : telemetry.ers.flowDirection === 'harvest'
                ? `回收 ${telemetry.ers.flowKw} kW`
                : '平衡 0 kW'}
          </span>
        </div>
        <ApXTelemetryScope samples={traceRef.current} />
        <div className="eng-kv-row" style={{ fontSize: 10 }}>
          <span style={{ color: '#f4f4f5' }}>■ 车速</span>
          <span style={{ color: '#22c55e' }}>■ 油门</span>
          <span style={{ color: '#ef4444' }}>■ 刹车</span>
          <span style={{ color: '#eab308' }}>┄ 下压力</span>
          <span style={{ color: '#38bdf8' }}>■ ERS {telemetry.ers.batterySocPct}%</span>
        </div>
      </section>
    </div>
  );

  // Aero + Power Unit + Gearbox & Cooling
  const systemsEl = (
    <div className="eng-col">
      <section className="eng-block" data-testid="eng-aero-panel">
        <div className="eng-block-head">
          <h3>空力完整性与下压力平衡</h3>
          <span className="eng-block-meta">前轴平衡 {telemetry.aero.aeroBalanceFrontPct.toFixed(1)}% · DRS {telemetry.drsState}</span>
        </div>
        {[telemetry.aero.frontWing, telemetry.aero.floor, telemetry.aero.rearWing].map((part) => (
          <div key={part.code} className={`eng-sub-row is-${part.tone}`}>
            <div className="eng-sub-top">
              <strong>{part.code} · {part.label}</strong>
              <span className={`eng-badge is-${part.tone}`}>{part.integrityPct}%</span>
            </div>
            <div className="eng-bar-track">
              <div className={`eng-bar-fill is-${part.tone}`} style={{ width: `${part.integrityPct}%` }} />
            </div>
          </div>
        ))}
      </section>

      <section className="eng-block" data-testid="eng-pu-panel">
        <div className="eng-block-head">
          <h3>动力单元 PU</h3>
          <span className="eng-block-meta">
            油压 {telemetry.powerUnit.oilPressureBar} bar · {telemetry.powerUnit.fuelFlowKgh} kg/h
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
            </div>
          ))}
        </div>
      </section>

      <section className="eng-block" data-testid="eng-gearbox-cooling-panel">
        <div className="eng-block-head">
          <h3>变速箱与冷却余量</h3>
          <span className={`eng-badge is-${telemetry.cooling.tone}`}>
            余量 {telemetry.cooling.coolingMarginC >= 0 ? `+${telemetry.cooling.coolingMarginC}` : telemetry.cooling.coolingMarginC}°C
          </span>
        </div>
        <div className="eng-kv-row">
          <span>变速箱油温 / 寿命</span>
          <strong className={`eng-tone-${telemetry.gearbox.tone}`}>{telemetry.gearbox.oilTempC}°C · {telemetry.gearbox.integrityPct}%</strong>
        </div>
        <div className="eng-kv-row">
          <span>冷却液 / 机油 / 排温</span>
          <strong className={`eng-tone-${telemetry.cooling.tone}`}>
            {telemetry.cooling.coolantTempC}° / {telemetry.cooling.oilTempC}° / {telemetry.powerUnit.exhaustTempC}°C
          </strong>
        </div>
        <div className="eng-kv-row">
          <span>散热负荷 / 剩油</span>
          <strong className={`eng-tone-${telemetry.fuel.tone}`}>
            {telemetry.cooling.radiatorLoadPct}% · {telemetry.fuel.remainingKg.toFixed(1)}kg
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
      aria-label="F1 3D X-Ray 赛车工程实时监控系统"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag is-${telemetry.masterTone}`}>
              TELEMETRY 3D X-RAY // {statusPillLabel(telemetry.masterTone)}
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
            <h2>F1 赛车 3D X-Ray 实时遥测诊断</h2>
            <span className="fui-overlay-subtitle">{telemetry.masterSummary}</span>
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
          <div className={expanded ? 'apx-expanded-grid' : 'eng-stack'}>
            {expanded ? (
              <>
                <div className="apx-left-col">{xrayStageEl}{ringsAndScopeEl}</div>
                <div className="apx-right-col">{systemsEl}</div>
              </>
            ) : (
              <>
                {xrayStageEl}
                {ringsAndScopeEl}
                {systemsEl}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
