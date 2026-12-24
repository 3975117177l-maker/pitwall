import type { CarStandingView, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useState } from 'react';
import {
  computeCarEngineeringTelemetry,
  type CarEngineeringTelemetrySnapshot,
  type SubsystemHealthTone,
} from '../app/carEngineeringTelemetry.js';
import { buildLapTelemetryProfile, type LapTelemetryProfile } from '../app/lapTelemetryTrace.js';
import { COMPOUND_META, formatRaceClock } from './format.js';

interface CarEngineeringModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onClose: () => void;
}

type EngineeringViewMode = 'front_triptych' | 'front' | 'top' | 'side';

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

function computeAeroNewtons(telemetry: CarEngineeringTelemetrySnapshot) {
  const speedRatio = Math.max(0.32, Math.pow(telemetry.speedKph / 270, 1.8));
  const fwFactor = telemetry.aero.frontWing.integrityPct / 100;
  const rwFactor = telemetry.aero.rearWing.integrityPct / 100;
  const jitter = (telemetry.speedKph % 5) - 2;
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

/**
 * Authentic McLaren ATLAS / FastF1 Distance-Indexed Full-Lap Telemetry Trace (STATIC — ZERO SCROLL LAG!)
 * X-axis = Full Lap Distance (0m -> lengthM) with S1/S2/S3 sector lines & DRS zones.
 * 3 synchronized stacked panels: Speed (km/h), Throttle (%) + Brake (ON/OFF), Stepped Gear (1-8).
 * Only a single lightweight vertical cursor shows the car's live lap position (or hover inspection).
 */
function RealLapDistanceTelemetry({
  profile,
  liveLapFrac,
  driverCode,
  teamColor,
}: {
  profile: LapTelemetryProfile;
  liveLapFrac: number;
  driverCode: string;
  teamColor: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 540;
  const padL = 34;
  const padR = 8;
  const plotW = W - padL - padR;

  // Stacked panel vertical layout (Speed tall 74px, Throttle+Brake 36px, Gear 32px)
  const speedTop = 8;
  const speedH = 72;
  const pedTop = 90;
  const pedH = 34;
  const gearTop = 132;
  const gearH = 30;
  const totalH = 178;

  const { speedPts, throttlePts, gearPts, brakeRects } = useMemo(() => {
    const s = profile.samples;
    const n = Math.max(1, s.length - 1);
    const xOf = (i: number) => padL + (i / n) * plotW;

    const sp = s
      .map((pt, i) => `${xOf(i).toFixed(1)},${(speedTop + speedH - ((pt.speedKph - 40) / 305) * speedH).toFixed(1)}`)
      .join(' ');
    const th = s
      .map((pt, i) => `${xOf(i).toFixed(1)},${(pedTop + pedH - (pt.throttlePct / 100) * pedH).toFixed(1)}`)
      .join(' ');
    // Stepped gear polyline
    const gCoords: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const x = xOf(i);
      const y = gearTop + gearH - ((s[i]!.gear - 1) / 7) * gearH;
      if (i > 0) {
        const prevY = gearTop + gearH - ((s[i - 1]!.gear - 1) / 7) * gearH;
        gCoords.push(`${x.toFixed(1)},${prevY.toFixed(1)}`);
      }
      gCoords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const br: Array<{ x: number; w: number; h: number }> = [];
    const stepW = plotW / n;
    for (let i = 0; i < s.length; i += 1) {
      if (s[i]!.brakePct > 10) {
        br.push({ x: xOf(i), w: Math.max(2.5, stepW + 0.6), h: (s[i]!.brakePct / 100) * pedH });
      }
    }
    return { speedPts: sp, throttlePts: th, gearPts: gCoords.join(' '), brakeRects: br };
  }, [profile, plotW]);

  const activeIdx =
    hoverIdx !== null
      ? hoverIdx
      : Math.min(profile.samples.length - 1, Math.max(0, Math.round(liveLapFrac * (profile.samples.length - 1))));
  const activeSample = profile.samples[activeIdx] ?? profile.samples[0]!;
  const cursorX = padL + activeSample.frac * plotW;

  return (
    <div className="atlas-lap-wrap">
      <div className="atlas-lap-readout">
        <span>
          {hoverIdx !== null ? '悬停采样' : '当前位置'} <strong>{activeSample.distanceM}m</strong> / {profile.lengthM}m
        </span>
        <span style={{ color: '#f4f4f5' }}>车速 <strong>{activeSample.speedKph}</strong> km/h</span>
        <span style={{ color: '#22c55e' }}>油门 <strong>{activeSample.throttlePct}%</strong></span>
        <span style={{ color: '#ef4444' }}>刹车 <strong>{activeSample.brakePct > 0 ? `${activeSample.brakePct}%` : 'OFF'}</strong></span>
        <span style={{ color: '#eab308' }}>挡位 <strong>G{activeSample.gear}</strong></span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${totalH}`}
        className="atlas-lap-svg"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const frac = Math.max(0, Math.min(1, (relX - padL) / plotW));
          setHoverIdx(Math.round(frac * (profile.samples.length - 1)));
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* DRS Zone Shaded Vertical Bands */}
        {profile.drsRanges.map(([sF, eF], idx) => (
          <rect
            key={idx}
            x={padL + sF * plotW}
            y={speedTop}
            width={Math.max(4, (eF - sF) * plotW)}
            height={gearTop + gearH - speedTop}
            fill="rgba(34, 197, 94, 0.07)"
          />
        ))}

        {/* Sector Vertical Dividers (S1 / S2 / S3) */}
        {profile.sectorFracs.map((sf, idx) => (
          <g key={idx}>
            <line
              x1={padL + sf * plotW}
              y1={speedTop}
              x2={padL + sf * plotW}
              y2={gearTop + gearH}
              stroke="rgba(255,255,255,0.16)"
              strokeDasharray="3 3"
              strokeWidth="0.8"
            />
            <text x={padL + sf * plotW + 3} y={speedTop + 9} fill="#71717a" fontSize="8" fontFamily="var(--font-mono)">
              S{idx + 2}
            </text>
          </g>
        ))}

        {/* Panel 1: SPEED [km/h] */}
        <rect x={padL} y={speedTop} width={plotW} height={speedH} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="0.8" />
        {[100, 200, 300].map((spd) => {
          const y = speedTop + speedH - ((spd - 40) / 305) * speedH;
          return (
            <g key={spd}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="0.7" />
              <text x={padL - 4} y={y + 3} fill="#71717a" fontSize="7.5" fontFamily="var(--font-mono)" textAnchor="end">{spd}</text>
            </g>
          );
        })}
        <polyline fill="none" stroke={teamColor || '#f4f4f5'} strokeWidth="1.6" points={speedPts} />
        <text x={padL + 4} y={speedTop + 9} fill="#a1a1aa" fontSize="7.5" fontFamily="var(--font-mono)">SPEED (km/h) · {driverCode}</text>

        {/* Panel 2: THROTTLE (%) + BRAKE */}
        <rect x={padL} y={pedTop} width={plotW} height={pedH} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="0.8" />
        {brakeRects.map((b, i) => (
          <rect key={i} x={b.x} y={pedTop + pedH - b.h} width={b.w} height={b.h} fill="rgba(239, 68, 68, 0.55)" />
        ))}
        <polyline fill="none" stroke="#22c55e" strokeWidth="1.35" points={throttlePts} />
        <text x={padL - 4} y={pedTop + 8} fill="#71717a" fontSize="7" fontFamily="var(--font-mono)" textAnchor="end">100</text>
        <text x={padL - 4} y={pedTop + pedH} fill="#71717a" fontSize="7" fontFamily="var(--font-mono)" textAnchor="end">0%</text>
        <text x={padL + 4} y={pedTop + 9} fill="#a1a1aa" fontSize="7.5" fontFamily="var(--font-mono)">THROTTLE / BRAKE</text>

        {/* Panel 3: STEPPED GEAR (1-8) */}
        <rect x={padL} y={gearTop} width={plotW} height={gearH} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="0.8" />
        <polyline fill="none" stroke="#eab308" strokeWidth="1.3" points={gearPts} />
        <text x={padL - 4} y={gearTop + 8} fill="#71717a" fontSize="7" fontFamily="var(--font-mono)" textAnchor="end">G8</text>
        <text x={padL - 4} y={gearTop + gearH} fill="#71717a" fontSize="7" fontFamily="var(--font-mono)" textAnchor="end">G1</text>
        <text x={padL + 4} y={gearTop + 9} fill="#a1a1aa" fontSize="7.5" fontFamily="var(--font-mono)">GEAR</text>

        {/* Distance Axis Labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text
            key={f}
            x={padL + f * plotW}
            y={totalH - 3}
            fill="#71717a"
            fontSize="7.5"
            fontFamily="var(--font-mono)"
            textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}
          >
            {Math.round(f * profile.lengthM)}m
          </text>
        ))}

        {/* Lightweight Live / Hover Distance Cursor (moves cleanly without redrawing traces!) */}
        <line x1={cursorX} y1={speedTop} x2={cursorX} y2={gearTop + gearH} stroke="#f4f4f5" strokeWidth="1.15" strokeOpacity="0.85" />
        <circle
          cx={cursorX}
          cy={speedTop + speedH - ((activeSample.speedKph - 40) / 305) * speedH}
          r="3"
          fill="#f4f4f5"
        />
      </svg>
    </div>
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

  const isWet = observation.weather.rainIntensity > 0.15 || (observation.track.sectorWetness[0] ?? 0) > 0.35;
  const isPush = car?.paceMode === 'push';
  // Static full-lap profile recomputed ONLY when track/wetness/pace changes (ZERO lag!)
  const lapProfile = useMemo(
    () => buildLapTelemetryProfile(observation, isWet, Boolean(isPush), 120),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observation.scenarioId, observation.track.lengthM, isWet, isPush],
  );

  if (!open || !car || !telemetry || !aeroN) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const [fl, fr, rl, rr] = telemetry.corners;
  const liveLapFrac = Math.max(0, Math.min(1, car.lapProgressNorm));

  const xrayStageEl = (
    <div className="apx-stage" data-testid="car-engineering-cad">
      <div className="apx-stage-topbar">
        <div className="apx-view-tabs" role="tablist" aria-label="官方三视图 X-Ray 诊断视角">
          {([
            ['front_triptych', '前部三联'],
            ['front', '正前视图'],
            ['top', '顶视透视'],
            ['side', '侧视剖面'],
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
          {telemetry.speedKph} KM/H · G{telemetry.gear} · FRH {telemetry.aero.rideHeightFrontMm} / RRH {telemetry.aero.rideHeightRearMm} mm
        </span>
      </div>

      <div className={`apx-viewport-wrap is-${viewMode}`}>
        {/* ==================== VIEW 1: EXACT IMAGE 1 PHOTOREALISTIC X-RAY FRONT TRIPTYCH ==================== */}
        {viewMode === 'front_triptych' && (
          <>
            <div className="apx-triptych-imgs">
              <img src="images/f1-xray-triptych-side.webp" alt="左前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side" />
              <img src="images/f1-xray-triptych-center.webp" alt="前翼与前双叉臂俯视 X-Ray" className="apx-xray-img is-trip-center" />
              <img src="images/f1-xray-triptych-side.webp" alt="右前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side is-mirror" />
            </div>
            <div className="apx-hud-overlay">
              <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                <polyline points="118,36 270,36 335,36 420,36 420,145" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <polyline points="882,36 730,36 665,36 580,36 580,145" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="82" y1="255" x2="122" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="204" y1="255" x2="294" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="706" y1="255" x2="796" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="878" y1="255" x2="918" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
              </svg>

              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '12%', top: '24%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '42%', top: '26%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '58%', top: '26%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '88%', top: '24%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>

              <span className={`apx-node ${statusCircleClass(fl.brakeTone)}`} style={{ left: '12%', top: '51%' }}>FLB<br />{statusPillLabel(fl.brakeTone)}</span>
              <span className={`apx-node ${statusCircleClass(fl.tyreTone)}`} style={{ left: '37%', top: '52%' }}>FLT<br />{statusPillLabel(fl.tyreTone)}</span>
              <span className={`apx-node ${statusCircleClass(fr.tyreTone)}`} style={{ left: '63%', top: '52%' }}>FRT<br />{statusPillLabel(fr.tyreTone)}</span>
              <span className={`apx-node ${statusCircleClass(fr.brakeTone)}`} style={{ left: '88%', top: '51%' }}>FRB<br />{statusPillLabel(fr.brakeTone)}</span>

              <span className="apx-node is-ok" style={{ left: '44%', top: '65%' }}>FLS<br />OK</span>
              <span className="apx-node is-ok" style={{ left: '56%', top: '65%' }}>FRS<br />OK</span>

              <div className="apx-callout" style={{ left: '22%', top: '4%' }}>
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

              <div className="apx-callout" style={{ right: '22%', top: '4%', textAlign: 'right' }}>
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

              <div className="apx-callout" style={{ left: '1%', top: '46%' }}>
                <div className="apx-co-code">FLB</div>
                <div className="apx-co-lbl">BRAKES</div>
                <div className="apx-co-val is-hot">{fl.brakeTempC}°c</div>
                <span className={`apx-ok-pill ${statusCircleClass(fl.brakeTone)}`}>{statusPillLabel(fl.brakeTone)}</span>
              </div>

              <div className="apx-callout" style={{ left: '22%', top: '47%' }}>
                <div className="apx-co-code">FLT</div>
                <div className="apx-co-lbl">TYRE TEMP:</div>
                <div className="apx-co-val is-warm">{fl.surfaceTempC}°c</div>
                <div className="apx-co-lbl">PRESSURE:</div>
                <div className="apx-co-val">{fl.pressurePsi.toFixed(1)} psi</div>
                <span className={`apx-ok-pill ${statusCircleClass(fl.tyreTone)}`}>{statusPillLabel(fl.tyreTone)}</span>
              </div>

              <div className="apx-callout" style={{ right: '22%', top: '47%', textAlign: 'right' }}>
                <div className="apx-co-code">FRT</div>
                <div className="apx-co-lbl">TYRE TEMP:</div>
                <div className="apx-co-val is-warm">{fr.surfaceTempC}°c</div>
                <div className="apx-co-lbl">PRESSURE:</div>
                <div className="apx-co-val">{fr.pressurePsi.toFixed(1)} psi</div>
                <span className={`apx-ok-pill ${statusCircleClass(fr.tyreTone)}`}>{statusPillLabel(fr.tyreTone)}</span>
              </div>

              <div className="apx-callout" style={{ right: '1%', top: '46%', textAlign: 'right' }}>
                <div className="apx-co-code">FRB</div>
                <div className="apx-co-lbl">BRAKES</div>
                <div className="apx-co-val is-hot">{fr.brakeTempC}°c</div>
                <span className={`apx-ok-pill ${statusCircleClass(fr.brakeTone)}`}>{statusPillLabel(fr.brakeTone)}</span>
              </div>
            </div>
          </>
        )}

        {/* ==================== VIEW 2: EXACT IMAGE 2 PHOTOREALISTIC X-RAY FRONT VIEW ==================== */}
        {viewMode === 'front' && (
          <>
            <img src="images/f1-xray-front.webp" alt="2024 F1 正前视官方 X-Ray 渲染" className="apx-xray-img is-front" />
            <div className="apx-hud-overlay">
              <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                <polyline points="205,200 228,200 228,402 320,402" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <polyline points="795,200 772,200 772,402 680,402" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="452" y1="54" x2="452" y2="165" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="548" y1="54" x2="548" y2="165" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
              </svg>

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

              <span className={`apx-node ${statusCircleClass(telemetry.aero.rearWing.tone)}`} style={{ left: '41%', top: '34%' }}>RRW<br />{statusPillLabel(telemetry.aero.rearWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.rearWing.tone)}`} style={{ left: '59%', top: '34%' }}>RLW<br />{statusPillLabel(telemetry.aero.rearWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(fr.tyreTone)}`} style={{ left: '30%', top: '64%' }}>FRT<br />{statusPillLabel(fr.tyreTone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.ers.tone)}`} style={{ left: '41%', top: '61%' }}>ERS<br />{statusPillLabel(telemetry.ers.tone)}</span>
              <span className="apx-node is-ok" style={{ left: '59%', top: '61%' }}>FLS<br />OK</span>
              <span className={`apx-node ${statusCircleClass(fl.tyreTone)}`} style={{ left: '70%', top: '64%' }}>FLT<br />{statusPillLabel(fl.tyreTone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '37%', top: '79%' }}>FRW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(telemetry.aero.frontWing.tone)}`} style={{ left: '63%', top: '79%' }}>FLW<br />{statusPillLabel(telemetry.aero.frontWing.tone)}</span>

              <div className="apx-callout" style={{ left: '2%', top: '30%' }}>
                <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
                <div className="apx-co-code">FRW</div>
                <div className="apx-co-lbl">ENDPLATE (N):</div>
                <div className="apx-co-val">{aeroN.frw.endplate}</div>
                <div className="apx-co-lbl">FLAPS (N):</div>
                <div className="apx-co-val">{aeroN.frw.flaps}</div>
                <div className="apx-co-lbl">MAINPLANE (N):</div>
                <div className="apx-co-val">{aeroN.frw.mainplane}</div>
              </div>

              <div className="apx-callout" style={{ right: '2%', top: '30%', textAlign: 'right' }}>
                <span className={`apx-ok-pill ${statusCircleClass(telemetry.aero.frontWing.tone)}`}>{statusPillLabel(telemetry.aero.frontWing.tone)}</span>
                <div className="apx-co-code">FLW</div>
                <div className="apx-co-lbl">ENDPLATE (N):</div>
                <div className="apx-co-val">{aeroN.flw.endplate}</div>
                <div className="apx-co-lbl">FLAPS (N):</div>
                <div className="apx-co-val">{aeroN.flw.flaps}</div>
                <div className="apx-co-lbl">MAINPLANE (N):</div>
                <div className="apx-co-val">{aeroN.flw.mainplane}</div>
              </div>

              <div className="apx-front-botrow">
                <span><span className={`apx-ok-pill ${statusCircleClass(telemetry.cooling.tone)}`}>OK</span> <strong>RSP</strong></span>
                <span><strong>LSP</strong> <span className={`apx-ok-pill ${statusCircleClass(telemetry.cooling.tone)}`}>OK</span></span>
              </div>
            </div>
          </>
        )}

        {/* ==================== VIEW 3: EXACT IMAGE 3 PHOTOREALISTIC X-RAY TOP-DOWN VIEW ==================== */}
        {viewMode === 'top' && (
          <>
            <img src="images/f1-xray-top.webp" alt="2024 F1 顶视官方 X-Ray 透视蓝图" className="apx-xray-img is-top" />
            <div className="apx-hud-overlay">
              <div className="apx-callout" style={{ left: '3%', top: '16%' }}>
                <div className="apx-co-code">FL · 磨 {fl.wearPct}%</div>
                <div className="apx-co-val is-warm">{fl.outerTempC}/{fl.middleTempC}/{fl.innerTempC}°</div>
                <div className="apx-co-lbl">{fl.pressurePsi.toFixed(1)} PSI · 刹 {fl.brakeTempC}°C</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '16%', textAlign: 'right' }}>
                <div className="apx-co-code">FR · 磨 {fr.wearPct}%</div>
                <div className="apx-co-val is-warm">{fr.outerTempC}/{fr.middleTempC}/{fr.innerTempC}°</div>
                <div className="apx-co-lbl">{fr.pressurePsi.toFixed(1)} PSI · 刹 {fr.brakeTempC}°C</div>
              </div>
              <div className="apx-callout" style={{ left: '3%', bottom: '12%' }}>
                <div className="apx-co-code">RL · 磨 {rl.wearPct}%</div>
                <div className="apx-co-val is-warm">{rl.outerTempC}/{rl.middleTempC}/{rl.innerTempC}°</div>
                <div className="apx-co-lbl">{rl.pressurePsi.toFixed(1)} PSI · 刹 {rl.brakeTempC}°C</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', bottom: '12%', textAlign: 'right' }}>
                <div className="apx-co-code">RR · 磨 {rr.wearPct}%</div>
                <div className="apx-co-val is-warm">{rr.outerTempC}/{rr.middleTempC}/{rr.innerTempC}°</div>
                <div className="apx-co-lbl">{rr.pressurePsi.toFixed(1)} PSI · 刹 {rr.brakeTempC}°C</div>
              </div>
            </div>
          </>
        )}

        {/* ==================== VIEW 4: PHOTOREALISTIC OFFICIAL SIDE X-RAY PROFILE ==================== */}
        {viewMode === 'side' && (
          <>
            <img src="images/f1-xray-side.webp" alt="2024 F1 侧视官方 X-Ray 透视剖面" className="apx-xray-img is-side" />
            <div className="apx-hud-overlay">
              <div className="apx-callout" style={{ left: '3%', top: '8%' }}>
                <div className="apx-co-code">FRH {telemetry.aero.rideHeightFrontMm} mm</div>
                <div className="apx-co-lbl">前翼 {telemetry.aero.frontWing.integrityPct}% · 前轴平衡 {telemetry.aero.aeroBalanceFrontPct.toFixed(1)}%</div>
              </div>
              <div className="apx-callout" style={{ left: '48%', top: '8%', transform: 'translateX(-50%)', textAlign: 'center' }}>
                <div className="apx-co-code">V6 PU {telemetry.powerUnit.subsystems[0]!.primaryMetric}</div>
                <div className="apx-co-lbl">ERS {telemetry.ers.batterySocPct}% · 剩油 {telemetry.fuel.remainingKg.toFixed(1)} kg · 冷却余量 {telemetry.cooling.coolingMarginC >= 0 ? `+${telemetry.cooling.coolingMarginC}` : telemetry.cooling.coolingMarginC}°C</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '8%', textAlign: 'right' }}>
                <div className="apx-co-code">RRH {telemetry.aero.rideHeightRearMm} mm</div>
                <div className="apx-co-lbl">尾翼 {telemetry.aero.rearWing.integrityPct}% · DRS {telemetry.drsState}</div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );

  const ringsAndScopeEl = (
    <div className="eng-col">
      <section className="eng-block" data-testid="eng-ers-panel">
        <div className="eng-block-head">
          <h3>单圈距离遥测曲线（ATLAS / FastF1 标准 · 悬停查点）</h3>
          <span className={`eng-badge is-${telemetry.ers.tone}`}>
            ERS {telemetry.ers.batterySocPct}% · {telemetry.ers.flowDirection === 'deploy' ? `+${telemetry.ers.flowKw}kW` : `${telemetry.ers.flowKw}kW`}
          </span>
        </div>
        <RealLapDistanceTelemetry
          profile={lapProfile}
          liveLapFrac={liveLapFrac}
          driverCode={car.driverCode}
          teamColor={car.teamColor}
        />
      </section>

      <section className="eng-block" data-testid="eng-tyre-brake-panel">
        <div className="eng-block-head">
          <h3>四轮碳陶刹车热环 &amp; 红外胎温</h3>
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
    </div>
  );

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
      aria-label="F1 官方三视图 X-Ray 赛车工程实时监控系统"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag is-${telemetry.masterTone}`}>
              TELEMETRY X-RAY // {statusPillLabel(telemetry.masterTone)}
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
            <h2>F1 赛车官方三视图 X-Ray 实时诊断</h2>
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
