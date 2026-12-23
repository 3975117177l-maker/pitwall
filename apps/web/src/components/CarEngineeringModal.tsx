import type { CarStandingView, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  computeCarEngineeringTelemetry,
  type CarEngineeringTelemetrySnapshot,
  type SubsystemHealthTone,
} from '../app/carEngineeringTelemetry.js';
import { COMPOUND_META, formatRaceClock } from './format.js';

interface CarEngineeringModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onClose: () => void;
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

function CarBlueprintCad({
  car,
  telemetry,
  focusPart,
  onSelectPart,
}: {
  car: CarStandingView;
  telemetry: CarEngineeringTelemetrySnapshot;
  focusPart: string | null;
  onSelectPart: (part: string) => void;
}) {
  const uid = useId();
  const compound = COMPOUND_META[car.tyreCompound];
  const [fl, fr, rl, rr] = telemetry.corners;
  const fwStroke = telemetry.aero.frontWing.tone === 'nominal' ? '#edf5f7' : toneColor(telemetry.aero.frontWing.tone);
  const floorStroke = telemetry.aero.floor.tone === 'nominal' ? 'rgba(218, 236, 240, 0.56)' : toneColor(telemetry.aero.floor.tone);
  const rwStroke = telemetry.aero.rearWing.tone === 'nominal' ? '#edf5f7' : toneColor(telemetry.aero.rearWing.tone);
  const drsStroke = car.drsActive ? '#34d399' : car.drsEligible ? '#eab308' : 'rgba(220, 236, 240, 0.45)';
  const coolingStroke = toneColor(telemetry.cooling.tone);
  const ersFillW = (58 * Math.max(0, Math.min(100, telemetry.ers.batterySocPct))) / 100;
  const fuelPct = Math.max(6, Math.min(100, (telemetry.fuel.remainingKg / 110) * 100));
  const fuelFillW = (58 * fuelPct) / 100;

  const wheels = [
    { data: fl, x: 158, y: 34, w: 56, h: 25, r: 5, isTop: true },
    { data: fr, x: 158, y: 185, w: 56, h: 25, r: 5, isTop: false },
    { data: rl, x: 416, y: 30, w: 62, h: 30, r: 6, isTop: true },
    { data: rr, x: 416, y: 184, w: 62, h: 30, r: 6, isTop: false },
  ];

  return (
    <svg
      viewBox="0 0 640 244"
      className="eng-cad-svg"
      role="img"
      aria-label={`${car.driverCode} F1 赛车工程透视遥测蓝图`}
      data-testid="car-engineering-cad"
    >
      <defs>
        <linearGradient id={`chassis-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#122130" />
          <stop offset="50%" stopColor="#0a131d" />
          <stop offset="100%" stopColor="#0f1d2b" />
        </linearGradient>
        <radialGradient id={`brake-hot-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ff5b2e" stopOpacity="0.95" />
          <stop offset="65%" stopColor="#f59e0b" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`brake-ok-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#7be8e4" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#7be8e4" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Precision Axis & Reference Datum Lines */}
      <g stroke="rgba(123, 232, 228, 0.2)" strokeWidth="0.65" strokeDasharray="3 4">
        <line x1="20" y1="122" x2="620" y2="122" />
        <line x1="186" y1="12" x2="186" y2="232" />
        <line x1="447" y1="12" x2="447" y2="232" />
      </g>
      {/* Datum Crosshairs */}
      <g stroke="rgba(123, 232, 228, 0.45)" strokeWidth="0.8">
        <line x1="181" y1="14" x2="191" y2="14" />
        <line x1="181" y1="230" x2="191" y2="230" />
        <line x1="442" y1="14" x2="452" y2="14" />
        <line x1="442" y1="230" x2="452" y2="230" />
      </g>

      {/* 1. VENTURI FLOOR & REAR DIFFUSER */}
      <g
        onClick={() => onSelectPart('floor')}
        style={{ cursor: 'pointer' }}
        opacity={focusPart && focusPart !== 'floor' ? 0.72 : 1}
      >
        <path
          d="M 236 92 L 264 68 L 402 68 L 418 75 L 474 78 L 490 95 L 490 149 L 474 166 L 418 169 L 402 176 L 264 176 L 236 152 Z"
          fill="rgba(123, 232, 228, 0.035)"
          stroke={floorStroke}
          strokeWidth="1.05"
        />
        <path
          d="M 272 64 L 392 64 L 408 70 M 272 180 L 392 180 L 408 174"
          stroke={floorStroke}
          strokeWidth="0.9"
        />
        {/* Diffuser Strakes */}
        <g stroke="rgba(218, 236, 240, 0.25)" strokeWidth="0.7">
          <line x1="458" y1="90" x2="494" y2="93" />
          <line x1="458" y1="104" x2="494" y2="105" />
          <line x1="458" y1="140" x2="494" y2="139" />
          <line x1="458" y1="154" x2="494" y2="151" />
        </g>
      </g>

      {/* 2. SWEPT MULTI-ELEMENT FRONT WING + ENDPLATES */}
      <g
        onClick={() => onSelectPart('front_wing')}
        style={{ cursor: 'pointer' }}
        opacity={focusPart && focusPart !== 'front_wing' ? 0.72 : 1}
      >
        <path
          d="M 74 122 C 80 94, 90 62, 104 42 L 128 42 L 135 55 C 128 79, 122 100, 120 122 C 122 144, 128 165, 135 189 L 128 202 L 104 202 C 90 182, 80 150, 74 122 Z"
          fill="rgba(123, 232, 228, 0.04)"
          stroke={fwStroke}
          strokeWidth="1.4"
        />
        <path d="M 85 122 C 90 96, 98 67, 110 46 M 85 122 C 90 148, 98 177, 110 198" stroke="rgba(235, 245, 248, 0.36)" strokeWidth="0.75" fill="none" />
        <path d="M 97 122 C 101 98, 108 70, 118 48 M 97 122 C 101 146, 108 174, 118 196" stroke="rgba(235, 245, 248, 0.42)" strokeWidth="0.75" fill="none" />
        <path d="M 109 122 C 112 100, 117 73, 125 50 M 109 122 C 112 144, 117 171, 125 194" stroke="rgba(235, 245, 248, 0.48)" strokeWidth="0.8" fill="none" />
        <path d="M 101 40 L 131 41 M 101 204 L 131 203" stroke={fwStroke} strokeWidth="1.8" />
      </g>

      {/* 3. DOUBLE-WISHBONE & PUSHROD SUSPENSION */}
      <g stroke="rgba(218, 236, 240, 0.65)" strokeWidth="1.05" strokeLinecap="round">
        <line x1="173" y1="59" x2="192" y2="103" />
        <line x1="194" y1="59" x2="220" y2="100" />
        <line x1="184" y1="59" x2="170" y2="106" strokeOpacity="0.45" strokeWidth="0.8" />
        <line x1="173" y1="185" x2="192" y2="141" />
        <line x1="194" y1="185" x2="220" y2="144" />
        <line x1="184" y1="185" x2="170" y2="138" strokeOpacity="0.45" strokeWidth="0.8" />
        <line x1="438" y1="60" x2="454" y2="106" />
        <line x1="458" y1="60" x2="478" y2="112" />
        <line x1="448" y1="60" x2="428" y2="103" strokeOpacity="0.45" strokeWidth="0.8" />
        <line x1="438" y1="184" x2="454" y2="138" />
        <line x1="458" y1="184" x2="478" y2="132" />
        <line x1="448" y1="184" x2="428" y2="141" strokeOpacity="0.45" strokeWidth="0.8" />
      </g>

      {/* 4. SIDEPODS + RADIATOR COOLING LOUVERS */}
      <g
        onClick={() => onSelectPart('cooling')}
        style={{ cursor: 'pointer' }}
        opacity={focusPart && focusPart !== 'cooling' ? 0.72 : 1}
      >
        <path
          d="M 264 95 C 274 80, 298 75, 336 77 C 370 79, 398 92, 428 103 L 466 111 L 466 133 L 428 141 C 398 152, 370 165, 336 167 C 298 169, 274 164, 264 149 Z"
          fill={`url(#chassis-${uid})`}
          stroke="#e4f2f5"
          strokeWidth="1.25"
        />
        {/* Internal Radiator Core Heat Indicators */}
        <path d="M 284 85 L 336 85 L 352 94 L 284 94 Z" fill={coolingStroke} fillOpacity="0.16" stroke={coolingStroke} strokeWidth="0.85" />
        <path d="M 284 159 L 336 159 L 352 150 L 284 150 Z" fill={coolingStroke} fillOpacity="0.16" stroke={coolingStroke} strokeWidth="0.85" />
        <g stroke={coolingStroke} strokeOpacity="0.6" strokeWidth="0.8">
          <line x1="302" y1="81" x2="310" y2="86" />
          <line x1="312" y1="81" x2="320" y2="86" />
          <line x1="322" y1="81" x2="330" y2="86" />
          <line x1="302" y1="163" x2="310" y2="158" />
          <line x1="312" y1="163" x2="320" y2="158" />
          <line x1="322" y1="163" x2="330" y2="158" />
        </g>
      </g>

      {/* 5. MONOCOQUE, NOSECONE, COCKPIT, HALO & ENGINE COVER */}
      <path
        d="M 70 122 C 70 118, 79 115.5, 95 114 L 160 108 L 220 100 L 268 95 L 332 98 L 398 106 L 490 115 L 502 119 V 125 L 490 129 L 398 138 L 332 146 L 268 149 L 220 144 L 160 136 L 95 130 C 79 128.5, 70 126, 70 122 Z"
        fill={`url(#chassis-${uid})`}
        stroke="#f3f8fa"
        strokeWidth="1.45"
      />
      {/* Team livery center stripe */}
      <line x1="76" y1="122" x2="246" y2="122" stroke={car.teamColor} strokeWidth="2.4" strokeOpacity="0.88" />
      {/* Cockpit + Helmet + Halo */}
      <path
        d="M 248 122 C 256 108, 288 105, 316 110 L 325 122 L 316 134 C 288 139, 256 136, 248 122 Z"
        fill="#04070b"
        stroke="#e4f2f5"
        strokeWidth="1.1"
      />
      <ellipse cx="298" cy="122" rx="10.5" ry="7.8" fill="#0d1a26" stroke="#c8e1e8" strokeWidth="0.9" />
      <path d="M 289 118 Q 292 122 289 126" stroke="#7be8e4" strokeWidth="1.3" fill="none" />
      <path
        d="M 250 122 L 278 122 M 278 122 C 289 111, 306 108.5, 319 112 M 278 122 C 289 133, 306 135.5, 319 132"
        stroke="#7be8e4"
        strokeWidth="1.45"
        fill="none"
      />

      {/* 6. X-RAY POWER UNIT, ERS BATTERY, FUEL CELL & GEARBOX */}
      <g
        onClick={() => onSelectPart('pu')}
        style={{ cursor: 'pointer' }}
        opacity={focusPart && focusPart !== 'pu' ? 0.72 : 1}
      >
        {/* ERS Energy Store (Top bay) */}
        <rect x="336" y="108" width="62" height="9.5" fill="#061922" stroke="#3a969b" strokeWidth="0.95" />
        <rect x="338" y="110" width={ersFillW} height="5.5" fill="#7be8e4" />
        {/* Fuel Cell (Bottom bay) */}
        <rect
          x="336"
          y="126.5"
          width="62"
          height="9.5"
          fill="#1b1307"
          stroke={telemetry.fuel.tone === 'nominal' ? '#b47c1a' : toneColor(telemetry.fuel.tone)}
          strokeWidth="0.95"
        />
        <rect
          x="338"
          y="128.5"
          width={fuelFillW}
          height="5.5"
          fill={telemetry.fuel.tone === 'nominal' ? '#eab308' : toneColor(telemetry.fuel.tone)}
        />
        {/* ICE + Turbo + Gearbox Casing */}
        <rect
          x="404"
          y="112"
          width="42"
          height="20"
          fill="#0a1622"
          stroke={toneColor(telemetry.powerUnit.subsystems[0].tone)}
          strokeWidth="1.05"
        />
        <text x="425" y="125" fill="#d9f2f2" fontSize="8.5" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
          V6 PU
        </text>
        <rect
          x="450"
          y="114.5"
          width="36"
          height="15"
          fill="#0a1622"
          stroke={toneColor(telemetry.gearbox.tone)}
          strokeWidth="1.05"
        />
        <text x="468" y="124.5" fill="#d9f2f2" fontSize="7.8" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
          GBX
        </text>
        {/* Live ERS Energy Flow Bus */}
        {telemetry.ers.flowDirection !== 'idle' && (
          <line
            x1="398"
            y1="112.5"
            x2="404"
            y2="112.5"
            stroke={telemetry.ers.flowDirection === 'deploy' ? '#38bdf8' : '#34d399'}
            strokeWidth="2.4"
          />
        )}
      </g>

      {/* 7. REAR WING + LIVE DRS FLAP */}
      <g
        onClick={() => onSelectPart('rear_wing')}
        style={{ cursor: 'pointer' }}
        opacity={focusPart && focusPart !== 'rear_wing' ? 0.72 : 1}
      >
        <line x1="488" y1="122" x2="516" y2="122" stroke="#edf5f7" strokeWidth="1.6" />
        <path
          d="M 505 64 L 538 66 C 541 96, 541 148, 538 178 L 505 180 C 503 148, 503 96, 505 64 Z"
          fill="rgba(123, 232, 228, 0.045)"
          stroke={rwStroke}
          strokeWidth="1.35"
        />
        <line x1="502" y1="64" x2="540" y2="65.5" stroke={rwStroke} strokeWidth="1.8" />
        <line x1="502" y1="180" x2="540" y2="178.5" stroke={rwStroke} strokeWidth="1.8" />
        <line x1="518" y1="65.5" x2="518" y2="178.5" stroke="rgba(230, 240, 244, 0.42)" strokeWidth="0.9" />
        <line x1="529" y1="67" x2="529" y2="177" stroke={drsStroke} strokeWidth={car.drsActive ? 3.2 : 1.4} />
        {car.drsActive && (
          <g stroke="#34d399" strokeOpacity="0.8" strokeWidth="1.1" strokeDasharray="4 3">
            <line x1="542" y1="86" x2="566" y2="86" />
            <line x1="542" y1="122" x2="574" y2="122" />
            <line x1="542" y1="158" x2="566" y2="158" />
          </g>
        )}
      </g>

      {/* 8. FOUR PRECISION TYRES + CARBON BRAKE DISC CORES */}
      {wheels.map(({ data, x, y, w, h, r, isTop }) => {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const ductY = isTop ? y + h - 2 : y - 5;
        const stripeY = isTop ? y + 4.5 : y + h - 4.5;
        const lifePct = Math.max(0, 100 - data.wearPct);
        const brakeHot = data.brakeTempC >= 700;
        const tColor = toneColor(data.tyreTone);

        return (
          <g key={data.id} onClick={() => onSelectPart(data.id)} style={{ cursor: 'pointer' }}>
            {/* Carbon Brake Disc Core & Glow */}
            <ellipse
              cx={cx}
              cy={isTop ? y + h + 2 : y - 2}
              rx="15"
              ry="7"
              fill={`url(#${brakeHot ? 'brake-hot' : 'brake-ok'}-${uid})`}
            />
            <rect
              x={cx - 10}
              y={ductY}
              width="20"
              height="6.5"
              rx="1.5"
              fill={brakeHot ? '#7c2d12' : '#0f1c28'}
              stroke={toneColor(data.brakeTone)}
              strokeWidth="0.9"
            />
            {/* Tyre Carcass */}
            <rect x={x} y={y} width={w} height={h} rx={r} fill="#060a0f" stroke="#eef5f8" strokeWidth="1.35" />
            {/* Thermal Carcass Ring */}
            <rect
              x={x + 3.5}
              y={y + 3}
              width={w - 7}
              height={h - 6}
              rx={Math.max(1, r - 2)}
              fill="none"
              stroke={tColor}
              strokeOpacity="0.7"
              strokeWidth="0.95"
            />
            {/* Compound Sidewall Stripe */}
            <line x1={x + 7} y1={stripeY} x2={x + w - 7} y2={stripeY} stroke={compound.color} strokeWidth="2.8" />
            {/* Life Gauge */}
            <rect x={x + 7} y={cy - 1.5} width={w - 14} height="3" fill="rgba(255,255,255,0.1)" />
            <rect x={x + 7} y={cy - 1.5} width={((w - 14) * lifePct) / 100} height="3" fill={compound.color} />
          </g>
        );
      })}

      {/* 9. ORTHOGONAL F1 PITWALL CALLOUT LEADERS */}
      <g fontFamily="var(--font-mono)">
        {/* Front Wing Callout */}
        <polyline points="96,46 96,24 58,24" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="96" cy="46" r="2.2" fill={fwStroke} />
        <text x="10" y="21" fill="#7be8e4" fontSize="9.5" fontWeight={700}>FW 前翼</text>
        <text x="10" y="34" fill="#f4f9fb" fontSize="11.5" fontWeight={700}>{telemetry.aero.frontWing.integrityPct}%</text>

        {/* FL Callout */}
        <polyline points="186,34 186,18 242,18" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="186" cy="34" r="2.2" fill={compound.color} />
        <text x="246" y="16" fill="#7be8e4" fontSize="9" fontWeight={700}>FL {fl.surfaceTempC}°C / {fl.pressurePsi}PSI</text>
        <text x="246" y="28" fill={toneColor(fl.brakeTone)} fontSize="8.8" fontWeight={600}>BRK {fl.brakeTempC}°C</text>

        {/* FR Callout */}
        <polyline points="186,210 186,227 242,227" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="186" cy="210" r="2.2" fill={compound.color} />
        <text x="246" y="224" fill="#7be8e4" fontSize="9" fontWeight={700}>FR {fr.surfaceTempC}°C / {fr.pressurePsi}PSI</text>
        <text x="246" y="236" fill={toneColor(fr.brakeTone)} fontSize="8.8" fontWeight={600}>BRK {fr.brakeTempC}°C</text>

        {/* RL Callout */}
        <polyline points="447,30 447,16 502,16" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="447" cy="30" r="2.2" fill={compound.color} />
        <text x="506" y="15" fill="#7be8e4" fontSize="9" fontWeight={700}>RL {rl.surfaceTempC}°C / {rl.pressurePsi}PSI</text>
        <text x="506" y="27" fill={toneColor(rl.brakeTone)} fontSize="8.8" fontWeight={600}>BRK {rl.brakeTempC}°C</text>

        {/* RR Callout */}
        <polyline points="447,214 447,228 502,228" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="447" cy="214" r="2.2" fill={compound.color} />
        <text x="506" y="225" fill="#7be8e4" fontSize="9" fontWeight={700}>RR {rr.surfaceTempC}°C / {rr.pressurePsi}PSI</text>
        <text x="506" y="237" fill={toneColor(rr.brakeTone)} fontSize="8.8" fontWeight={600}>BRK {rr.brakeTempC}°C</text>

        {/* Rear Wing / DRS Callout */}
        <polyline points="538,122 572,122" fill="none" stroke="rgba(123, 232, 228, 0.5)" strokeWidth="0.85" />
        <circle cx="538" cy="122" r="2.2" fill={drsStroke} />
        <text x="576" y="118" fill="#7be8e4" fontSize="9" fontWeight={700}>RW {telemetry.aero.rearWing.integrityPct}%</text>
        <text x="576" y="131" fill={drsStroke} fontSize="9" fontWeight={700}>DRS {telemetry.drsState}</text>
      </g>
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
  const [focusPart, setFocusPart] = useState<string | null>(null);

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

  if (!open || !car || !telemetry) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c));

  return (
    <div
      className="fui-overlay-backdrop"
      data-testid="car-engineering-modal"
      role="dialog"
      aria-modal="true"
      aria-label="F1 赛车工程实时监控系统"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag is-${telemetry.masterTone}`}>
              TELEMETRY CH-01 // {toneLabel(telemetry.masterTone)}
            </span>
            <span>CAR #{car.driverNumber} {car.driverCode} · P{car.position}</span>
            <span>LAP {observation.leaderLap}/{observation.scheduledLaps} · S{car.sectorIndex}</span>
          </div>
          <div className="fui-rail-right">
            <span>{formatRaceClock(observation.raceClock.elapsedMs)}</span>
            <span>{telemetry.masterSummary}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>F1 赛车工程实时监控</h2>
            <span className="fui-overlay-subtitle">
              {car.teamName} · {car.driverName}（当前 {compound.shortLabel} 胎 · 胎龄 {Math.floor(car.tyreAgeLaps)} 圈）
            </span>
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
                  #{pc.driverNumber} {pc.driverCode} (P{pc.position})
                </button>
              ))}
            </div>
            <button type="button" className="fui-close-btn" data-testid="eng-close-btn" onClick={onClose}>
              关闭 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="eng-grid">
            {/* LEFT COLUMN: Aero Integrity + 4-Corner Tyres & Brakes */}
            <div className="eng-col">
              <section className="eng-block" data-testid="eng-aero-panel">
                <div className="eng-block-head">
                  <h3>空力结构与损伤</h3>
                  <span className="eng-block-meta">
                    前轴平衡 {telemetry.aero.aeroBalanceFrontPct}%
                  </span>
                </div>
                <div className="eng-aero-list">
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
                </div>
              </section>

              <section className="eng-block" data-testid="eng-tyre-brake-panel">
                <div className="eng-block-head">
                  <h3>四轮胎温 · 胎压 · 刹车</h3>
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
                        <span className={`eng-tone-${corner.tyreTone}`}>磨损 {corner.wearPct}%</span>
                      </div>
                      <div className="eng-kv-row">
                        <span>表/核</span>
                        <strong>{corner.surfaceTempC}°/{corner.coreTempC}°C</strong>
                      </div>
                      <div className="eng-kv-row">
                        <span>胎压</span>
                        <strong>{corner.pressurePsi.toFixed(1)} PSI</strong>
                      </div>
                      <div className="eng-kv-row">
                        <span>刹车盘</span>
                        <strong className={`eng-tone-${corner.brakeTone}`}>{corner.brakeTempC}°C</strong>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* CENTER COLUMN: Live Telemetry KPIs + Full Ground-Effect F1 CAD + ERS Bus */}
            <div className="eng-col">
              <div className="eng-cad-stage">
                <div className="eng-live-kpis">
                  <div className="eng-kpi">
                    <span>实时车速</span>
                    <strong>{telemetry.speedKph} <small style={{ fontSize: 10 }}>KM/H</small></strong>
                  </div>
                  <div className="eng-kpi">
                    <span>挡位 / 转速</span>
                    <strong>{telemetry.gear === 0 ? 'N' : `G${telemetry.gear}`} · {(telemetry.rpm / 1000).toFixed(1)}k</strong>
                  </div>
                  <div className="eng-kpi">
                    <span>DRS 尾翼</span>
                    <strong className={telemetry.drsState === 'OPEN' ? 'eng-tone-nominal' : telemetry.drsState === 'READY' ? 'eng-tone-caution' : ''}>
                      {telemetry.drsState === 'OPEN' ? '开启' : telemetry.drsState === 'READY' ? '就绪' : '关闭'}
                    </strong>
                  </div>
                  <div className="eng-kpi">
                    <span>车损圈速损失</span>
                    <strong className={telemetry.aero.totalPaceLossMs > 0 ? 'eng-tone-caution' : 'eng-tone-nominal'}>
                      +{(telemetry.aero.totalPaceLossMs / 1000).toFixed(2)}s
                    </strong>
                  </div>
                </div>

                <CarBlueprintCad
                  car={car}
                  telemetry={telemetry}
                  focusPart={focusPart}
                  onSelectPart={(p) => setFocusPart((cur) => (cur === p ? null : p))}
                />

                {/* ERS Energy Store & Real-Time Flow Strip */}
                <section className="eng-block" data-testid="eng-ers-panel" style={{ marginTop: 'auto' }}>
                  <div className="eng-block-head">
                    <h3>ERS 混动能量存储与部署流</h3>
                    <span className={`eng-badge is-${telemetry.ers.tone}`}>
                      {telemetry.ers.flowDirection === 'deploy'
                        ? `放电 +${telemetry.ers.flowKw} kW`
                        : telemetry.ers.flowDirection === 'harvest'
                          ? `回收 ${telemetry.ers.flowKw} kW`
                          : '平衡待机 0 kW'}
                    </span>
                  </div>
                  <div className="eng-kv-row">
                    <span>电池 SOC 电量（电芯 {telemetry.ers.batteryTempC}°C）</span>
                    <strong style={{ color: '#7be8e4' }}>{telemetry.ers.batterySocPct}%</strong>
                  </div>
                  <div className="eng-bar-track">
                    <div className="eng-bar-fill" style={{ width: `${telemetry.ers.batterySocPct}%` }} />
                  </div>
                  <div className="eng-kv-row">
                    <span>本圈部署配额已用（FIA 4 MJ/圈上限）</span>
                    <strong>{telemetry.ers.lapDeployPct}%</strong>
                  </div>
                  <div className="eng-bar-track">
                    <div className="eng-bar-fill is-caution" style={{ width: `${telemetry.ers.lapDeployPct}%` }} />
                  </div>
                </section>
              </div>
            </div>

            {/* RIGHT COLUMN: Power Unit + Gearbox + Cooling System + Fuel */}
            <div className="eng-col">
              <section className="eng-block" data-testid="eng-pu-panel">
                <div className="eng-block-head">
                  <h3>动力单元 PU</h3>
                  <span className="eng-block-meta">
                    油压 {telemetry.powerUnit.oilPressureBar} bar · 排温 {telemetry.powerUnit.exhaustTempC}°C
                  </span>
                </div>
                <div className="eng-pu-list">
                  {telemetry.powerUnit.subsystems.map((sub) => (
                    <div key={sub.code} className={`eng-sub-row is-${sub.tone}`}>
                      <div className="eng-sub-top">
                        <strong>{sub.code} · {sub.label}</strong>
                        <strong className="mono">{sub.primaryMetric}</strong>
                      </div>
                      <div className="eng-kv-row">
                        <span>寿命 {sub.healthPct}%</span>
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
                    散热余量 {telemetry.cooling.coolingMarginC >= 0 ? `+${telemetry.cooling.coolingMarginC}` : telemetry.cooling.coolingMarginC}°C
                  </span>
                </div>
                <div className="eng-kv-row">
                  <span>变速箱油温 / 寿命</span>
                  <strong className={`eng-tone-${telemetry.gearbox.tone}`}>
                    {telemetry.gearbox.oilTempC}°C · {telemetry.gearbox.integrityPct}%
                  </strong>
                </div>
                <div className="eng-kv-row">
                  <span>换挡负荷状态</span>
                  <strong>{telemetry.gearbox.shiftLoadLabel}</strong>
                </div>
                <div className="eng-kv-row">
                  <span>冷却液 / 机油温度</span>
                  <strong className={`eng-tone-${telemetry.cooling.tone}`}>
                    {telemetry.cooling.coolantTempC}°C / {telemetry.cooling.oilTempC}°C
                  </strong>
                </div>
                <div className="eng-kv-row">
                  <span>散热器负荷</span>
                  <strong>{telemetry.cooling.radiatorLoadPct}%</strong>
                </div>
                <div className="eng-bar-track">
                  <div className={`eng-bar-fill is-${telemetry.cooling.tone}`} style={{ width: `${telemetry.cooling.radiatorLoadPct}%` }} />
                </div>
                <div className="eng-kv-row" style={{ marginTop: 4 }}>
                  <span>剩余燃油 / 圈数余量</span>
                  <strong className={`eng-tone-${telemetry.fuel.tone}`}>
                    {telemetry.fuel.remainingKg.toFixed(1)} kg ({telemetry.fuel.deltaLaps >= 0 ? `+${telemetry.fuel.deltaLaps.toFixed(1)}` : telemetry.fuel.deltaLaps.toFixed(1)}L)
                  </strong>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
