import type { CarStandingView, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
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

function irZoneColor(tempC: number, compound: string): string {
  const cls = irZoneClass(tempC, compound);
  if (cls === 'is-hot') return '#f04e14';
  if (cls === 'is-cold') return '#38bdf8';
  return '#34d399';
}

/**
 * Multi-View Orthographic Technical CAD Drawing (FIA 2022–2025 Ground-Effect Proportions):
 * - Top Plan Orthographic Blueprint (5630mm x 2000mm, 3600mm WB, datum lines, A-A/B-B cuts, 3-zone IR tyres)
 * - Side Elevation Technical Profile (rake, front/rear ride height mm, Halo, airbox, shark fin, Venturi diffuser, live DRS flap)
 * - Authentic CAD Title Block & Engineering Dimension Callouts
 */
function OrthographicF1Blueprint({
  car,
  telemetry,
}: {
  car: CarStandingView;
  telemetry: CarEngineeringTelemetrySnapshot;
}) {
  const uid = useId();
  const compound = COMPOUND_META[car.tyreCompound];
  const [fl, fr, rl, rr] = telemetry.corners;
  const fwStroke = telemetry.aero.frontWing.tone === 'nominal' ? '#e6f3f6' : toneColor(telemetry.aero.frontWing.tone);
  const floorStroke = telemetry.aero.floor.tone === 'nominal' ? 'rgba(202, 228, 236, 0.58)' : toneColor(telemetry.aero.floor.tone);
  const rwStroke = telemetry.aero.rearWing.tone === 'nominal' ? '#e6f3f6' : toneColor(telemetry.aero.rearWing.tone);
  const drsColor = car.drsActive ? '#34d399' : car.drsEligible ? '#eab308' : '#7be8e4';
  const coolingColor = toneColor(telemetry.cooling.tone);
  const ersW = (52 * Math.max(0, Math.min(100, telemetry.ers.batterySocPct))) / 100;
  const fuelW = (52 * Math.max(5, Math.min(100, (telemetry.fuel.remainingKg / 110) * 100))) / 100;

  const planWheels = [
    { c: fl, x: 146, y: 28, w: 50, h: 22, isTop: true },
    { c: fr, x: 146, y: 150, w: 50, h: 22, isTop: false },
    { c: rl, x: 374, y: 24, w: 56, h: 27, isTop: true },
    { c: rr, x: 374, y: 149, w: 56, h: 27, isTop: false },
  ];

  return (
    <svg
      viewBox="0 0 540 318"
      className="eng-cad-svg"
      role="img"
      aria-label={`${car.driverCode} F1 正交双视图工程 CAD 制图`}
      data-testid="car-engineering-cad"
    >
      <defs>
        <linearGradient id={`hull-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#0f1e2c" />
          <stop offset="50%" stopColor="#08121c" />
          <stop offset="100%" stopColor="#0d1b28" />
        </linearGradient>
      </defs>

      {/* ==================== TOP VIEW: PLAN ORTHOGRAPHIC (Y: 0..202) ==================== */}
      {/* Engineering Dimension Datum Lines (L: 5630mm / WB: 3600mm / W: 2000mm) */}
      <g stroke="rgba(123, 232, 228, 0.28)" strokeWidth="0.6" fontFamily="var(--font-mono)">
        {/* Centerline Datum Y=0 */}
        <line x1="16" y1="100" x2="526" y2="100" strokeDasharray="10 3 2 3" />
        {/* Front & Rear Axle Datums */}
        <line x1="171" y1="8" x2="171" y2="192" strokeDasharray="6 3 2 3" />
        <line x1="402" y1="8" x2="402" y2="192" strokeDasharray="6 3 2 3" />
        {/* Wheelbase Dimension Line */}
        <line x1="171" y1="12" x2="402" y2="12" stroke="rgba(123, 232, 228, 0.45)" />
        <line x1="171" y1="9" x2="171" y2="15" stroke="#7be8e4" />
        <line x1="402" y1="9" x2="402" y2="15" stroke="#7be8e4" />
        <text x="286" y="10" fill="#7be8e4" fontSize="7.5" textAnchor="middle">WB 3600 mm · SECTION A-A</text>
        {/* Width Dimension Line */}
        <line x1="34" y1="24" x2="34" y2="176" stroke="rgba(123, 232, 228, 0.45)" />
        <line x1="31" y1="24" x2="37" y2="24" stroke="#7be8e4" />
        <line x1="31" y1="176" x2="37" y2="176" stroke="#7be8e4" />
        <text x="27" y="102" fill="#7be8e4" fontSize="7.5" textAnchor="middle" transform="rotate(-90 27 102)">
          MAX W 2000 mm
        </text>
      </g>

      {/* 1. Underfloor Venturi Plate, Plank & Diffuser */}
      <path
        d="M 218 75 L 244 54 L 364 54 L 378 60 L 426 62 L 440 77 L 440 123 L 426 138 L 378 140 L 364 146 L 244 146 L 218 125 Z"
        fill="rgba(123, 232, 228, 0.035)"
        stroke={floorStroke}
        strokeWidth="0.95"
      />
      {/* Floor Edge Wings & Jabroc Skid Plank Centerline */}
      <path d="M 248 51 L 356 51 L 368 56 M 248 149 L 356 149 L 368 144" stroke={floorStroke} strokeWidth="0.85" fill="none" />
      <rect x="226" y="96.5" width="194" height="7" fill="none" stroke="rgba(123, 232, 228, 0.22)" strokeWidth="0.6" strokeDasharray="3 2" />
      {/* Diffuser Expansion Strakes */}
      <g stroke="rgba(202, 228, 236, 0.34)" strokeWidth="0.65">
        <line x1="412" y1="70" x2="444" y2="73" />
        <line x1="412" y1="81" x2="444" y2="82" />
        <line x1="412" y1="119" x2="444" y2="118" />
        <line x1="412" y1="130" x2="444" y2="127" />
      </g>

      {/* 2. 4-Element Crescent Front Wing + Endplate Diveplanes */}
      <path
        d="M 64 100 C 69 75, 78 49, 91 32 L 114 32 L 120 44 C 114 64, 108 82, 106 100 C 108 118, 114 136, 120 156 L 114 168 L 91 168 C 78 151, 69 125, 64 100 Z"
        fill="rgba(123, 232, 228, 0.045)"
        stroke={fwStroke}
        strokeWidth="1.25"
      />
      {[0.25, 0.5, 0.75].map((f, i) => (
        <path
          key={i}
          d={`M ${64 + f * 36} 100 C ${69 + f * 33} ${76 + f * 2}, ${79 + f * 28} ${51 + f * 3}, ${92 + f * 21} ${34 + f * 2} M ${64 + f * 36} 100 C ${69 + f * 33} ${124 - f * 2}, ${79 + f * 28} ${149 - f * 3}, ${92 + f * 21} ${166 - f * 2}`}
          fill="none"
          stroke="rgba(225, 240, 244, 0.36)"
          strokeWidth="0.65"
        />
      ))}
      <path d="M 88 30.5 L 117 31.2 M 88 169.5 L 117 168.8" stroke={fwStroke} strokeWidth="1.7" />

      {/* 3. Front & Rear Double-Wishbone + Pushrod/Pullrod Links */}
      <g stroke="rgba(218, 238, 242, 0.68)" strokeWidth="0.95" strokeLinecap="round">
        <line x1="160" y1="50" x2="177" y2="85" />
        <line x1="181" y1="50" x2="204" y2="82" />
        <line x1="170" y1="50" x2="156" y2="87" strokeOpacity="0.48" strokeWidth="0.7" />
        <line x1="160" y1="150" x2="177" y2="115" />
        <line x1="181" y1="150" x2="204" y2="118" />
        <line x1="170" y1="150" x2="156" y2="113" strokeOpacity="0.48" strokeWidth="0.7" />
        <line x1="393" y1="51" x2="408" y2="87" />
        <line x1="412" y1="51" x2="430" y2="91" />
        <line x1="402" y1="51" x2="383" y2="84" strokeOpacity="0.48" strokeWidth="0.7" />
        <line x1="393" y1="149" x2="408" y2="113" />
        <line x1="412" y1="149" x2="430" y2="109" />
        <line x1="402" y1="149" x2="383" y2="116" strokeOpacity="0.48" strokeWidth="0.7" />
      </g>

      {/* 4. Sculpted Sidepods + Coke-Bottle Taper + Internal Radiators */}
      <path
        d="M 244 76 C 253 63, 275 59, 308 61 C 338 63, 362 74, 388 84 L 420 90 L 420 110 L 388 116 C 362 126, 338 137, 308 139 C 275 141, 253 137, 244 124 Z"
        fill={`url(#hull-${uid})`}
        stroke="#e4f2f5"
        strokeWidth="1.1"
      />
      {/* Radiator Heat Exchanger Cores inside Sidepods */}
      <path d="M 262 67 L 310 67 L 323 75 L 262 75 Z" fill={coolingColor} fillOpacity="0.16" stroke={coolingColor} strokeWidth="0.8" />
      <path d="M 262 133 L 310 133 L 323 125 L 262 125 Z" fill={coolingColor} fillOpacity="0.16" stroke={coolingColor} strokeWidth="0.8" />

      {/* 5. Monocoque Chassis, Nose, Cockpit, Halo & Internal Drivetrain Cutaway */}
      <path
        d="M 60 100 C 60 96.5, 68 94.5, 83 93 L 144 88 L 200 81 L 246 77 L 304 80 L 362 87 L 440 94 L 452 97.5 V 102.5 L 440 106 L 362 113 L 304 120 L 246 123 L 200 119 L 144 112 L 83 107 C 68 105.5, 60 103.5, 60 100 Z"
        fill={`url(#hull-${uid})`}
        stroke="#f3f8fa"
        strokeWidth="1.3"
      />
      <line x1="66" y1="100" x2="224" y2="100" stroke={car.teamColor} strokeWidth="2.1" strokeOpacity="0.85" />
      {/* Cockpit + Halo */}
      <path d="M 228 100 C 235 88, 264 85, 289 90 L 296 100 L 289 110 C 264 115, 235 112, 228 100 Z" fill="#04080e" stroke="#e4f2f5" strokeWidth="0.95" />
      <ellipse cx="272" cy="100" rx="8.5" ry="6.2" fill="#0d1b28" stroke="#c8e1e8" strokeWidth="0.8" />
      <path d="M 230 100 L 254 100 M 254 100 C 264 91, 279 88.5, 291 91.5 M 254 100 C 264 109, 279 111.5, 291 108.5" stroke="#7be8e4" strokeWidth="1.25" fill="none" />

      {/* X-Ray Internal Powertrain (ES / Fuel / V6 ICE / GBX) */}
      <rect x="304" y="88" width="54" height="8" fill="#051720" stroke="#3a969b" strokeWidth="0.8" />
      <rect x="305" y="89.3" width={ersW} height="5.4" fill="#7be8e4" />
      <rect x="304" y="104" width="54" height="8" fill="#181207" stroke={telemetry.fuel.tone === 'nominal' ? '#b47c1a' : toneColor(telemetry.fuel.tone)} strokeWidth="0.8" />
      <rect x="305" y="105.3" width={fuelW} height="5.4" fill={telemetry.fuel.tone === 'nominal' ? '#eab308' : toneColor(telemetry.fuel.tone)} />
      <rect x="363" y="91" width="38" height="18" fill="#0a1622" stroke={toneColor(telemetry.powerUnit.subsystems[0].tone)} strokeWidth="0.95" />
      <text x="382" y="102.5" fill="#d9f2f2" fontSize="7.2" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">V6 PU</text>
      <rect x="405" y="93.5" width="32" height="13" fill="#0a1622" stroke={toneColor(telemetry.gearbox.tone)} strokeWidth="0.95" />
      <text x="421" y="102.5" fill="#d9f2f2" fontSize="6.8" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">GBX</text>

      {/* 6. Rear Wing + Live DRS Upper Flap */}
      <line x1="438" y1="100" x2="462" y2="100" stroke="#edf5f7" strokeWidth="1.4" />
      <path d="M 452 50 L 482 52 C 485 78, 485 122, 482 148 L 452 150 C 450 122, 450 78, 452 50 Z" fill="rgba(123, 232, 228, 0.04)" stroke={rwStroke} strokeWidth="1.2" />
      <line x1="449" y1="50" x2="484" y2="51.5" stroke={rwStroke} strokeWidth="1.6" />
      <line x1="449" y1="150" x2="484" y2="148.5" stroke={rwStroke} strokeWidth="1.6" />
      <line x1="474" y1="53" x2="474" y2="147" stroke={drsColor} strokeWidth={car.drsActive ? 3 : 1.3} />

      {/* 7. 4-Corner Tyres with Authentic 3-Zone IR Tread Strips (Outer / Middle / Inner) + Brake Ducts */}
      {planWheels.map(({ c, x, y, w, h, isTop }) => {
        const cx = x + w / 2;
        // For top wheels (FL/RL): Outer is top edge, Middle is center, Inner is bottom edge (closest to chassis)
        // For bottom wheels (FR/RR): Inner is top edge, Middle is center, Outer is bottom edge
        const bands = isTop
          ? [c.outerTempC, c.middleTempC, c.innerTempC]
          : [c.innerTempC, c.middleTempC, c.outerTempC];
        const bandH = (h - 6) / 3;
        return (
          <g key={c.id}>
            {/* Brake Duct & Caliper */}
            <rect
              x={cx - 9}
              y={isTop ? y + h - 1 : y - 4.5}
              width="18"
              height="5.5"
              fill={c.brakeTempC >= 720 ? '#9a3412' : '#0f1c28'}
              stroke={toneColor(c.brakeTone)}
              strokeWidth="0.85"
            />
            {/* Tyre Outer Shell */}
            <rect x={x} y={y} width={w} height={h} rx="4" fill="#05090e" stroke="#eef5f8" strokeWidth="1.15" />
            {/* 3-Zone IR Lateral Thermal Heatmap Bands (O / M / I) */}
            {bands.map((temp, bIdx) => (
              <rect
                key={bIdx}
                x={x + 4}
                y={y + 3 + bIdx * bandH}
                width={w - 8}
                height={Math.max(2, bandH - 1)}
                fill={irZoneColor(temp, car.tyreCompound)}
                fillOpacity="0.48"
              />
            ))}
            {/* Compound Stripe */}
            <line
              x1={x + 5}
              y1={isTop ? y + 1.8 : y + h - 1.8}
              x2={x + w - 5}
              y2={isTop ? y + 1.8 : y + h - 1.8}
              stroke={compound.color}
              strokeWidth="2.2"
            />
          </g>
        );
      })}

      {/* Plan View Callout Annotations */}
      <g fontFamily="var(--font-mono)" fontSize="8">
        <text x="58" y="25" fill="#7be8e4" fontWeight={700}>FW {telemetry.aero.frontWing.integrityPct}%</text>
        <text x="171" y="22" fill="#e6f3f6" textAnchor="middle">FL {fl.outerTempC}/{fl.middleTempC}/{fl.innerTempC}°</text>
        <text x="171" y="184" fill="#e6f3f6" textAnchor="middle">FR {fr.innerTempC}/{fr.middleTempC}/{fr.outerTempC}°</text>
        <text x="402" y="20" fill="#e6f3f6" textAnchor="middle">RL {rl.outerTempC}/{rl.middleTempC}/{rl.innerTempC}°</text>
        <text x="402" y="187" fill="#e6f3f6" textAnchor="middle">RR {rr.innerTempC}/{rr.middleTempC}/{rr.outerTempC}°</text>
        <text x="490" y="96" fill="#7be8e4" fontWeight={700}>RW {telemetry.aero.rearWing.integrityPct}%</text>
        <text x="490" y="108" fill={drsColor} fontWeight={700}>DRS {telemetry.drsState}</text>
      </g>

      {/* ==================== DIVIDER & SIDE ELEVATION ORTHOGRAPHIC PROFILE (Y: 204..318) ==================== */}
      <line x1="12" y1="202" x2="528" y2="202" stroke="rgba(123, 232, 228, 0.25)" strokeWidth="0.8" />
      <text x="16" y="214" fill="#7be8e4" fontSize="7.5" fontFamily="var(--font-mono)" fontWeight={700}>
        SIDE ELEVATION // DATUM Z=0 · FRH {telemetry.aero.rideHeightFrontMm}mm · RRH {telemetry.aero.rideHeightRearMm}mm
      </text>

      {/* Reference Ground Plane Z=0 */}
      <line x1="40" y1="294" x2="508" y2="294" stroke="rgba(123, 232, 228, 0.45)" strokeWidth="0.9" />
      {/* Side Profile Chassis + Nose + Halo + Roll-Hoop Airbox + Shark Fin + Floor + Diffuser */}
      <path
        d="M 62 287 L 106 282 L 152 271 L 214 261 L 254 259 L 274 236 L 306 234 L 352 246 L 418 256 L 444 266 L 444 282 L 424 274 L 366 287 L 194 288 L 132 288 L 62 290 Z"
        fill={`url(#hull-${uid})`}
        stroke="#e6f3f6"
        strokeWidth="1.15"
      />
      {/* Halo Side Hoop + Driver Helmet */}
      <path d="M 226 260 Q 248 242 272 248" fill="none" stroke="#7be8e4" strokeWidth="1.5" />
      <circle cx="261" cy="254" r="6.5" fill="#0d1b28" stroke="#c8e1e8" strokeWidth="0.85" />
      {/* Sidepod Undercut & Floor Fence */}
      <path d="M 232 286 L 244 268 L 368 273 L 412 282" fill="none" stroke={coolingColor} strokeWidth="0.9" strokeOpacity="0.8" />
      <line x1="202" y1="288" x2="416" y2="285" stroke={floorStroke} strokeWidth="1.4" />
      {/* Front Wing Side Profile */}
      <path d="M 62 290 L 104 285 L 114 290 L 62 291 Z" fill="rgba(123, 232, 228, 0.1)" stroke={fwStroke} strokeWidth="1.1" />
      {/* Rear Wing Endplate + Live Pivoting DRS Flap */}
      <path d="M 452 232 L 484 232 L 480 278 L 456 278 Z" fill="rgba(123, 232, 228, 0.05)" stroke={rwStroke} strokeWidth="1.1" />
      {/* Lower Beam Wing & Mainplane */}
      <line x1="454" y1="254" x2="480" y2="249" stroke="#e6f3f6" strokeWidth="1.4" />
      {/* Upper DRS Flap — visibly rotates flat when DRS OPEN! */}
      <line
        x1="458"
        y1={car.drsActive ? 236 : 244}
        x2="481"
        y2={car.drsActive ? 236 : 233}
        stroke={drsColor}
        strokeWidth="2.2"
      />
      {/* Front & Rear 18-inch Wheels (720mm OD) */}
      {[171, 402].map((wx, idx) => (
        <g key={wx}>
          <circle cx={wx} cy="274" r="20" fill="#05090e" stroke="#f3f8fa" strokeWidth="1.3" />
          <circle cx={wx} cy="274" r="15.5" fill="none" stroke={compound.color} strokeWidth="2.2" />
          <circle cx={wx} cy="274" r="11" fill="#0b1520" stroke={toneColor(idx === 0 ? fl.brakeTone : rl.brakeTone)} strokeWidth="1.2" />
          <circle cx={wx} cy="274" r="3.2" fill="#7be8e4" />
        </g>
      ))}
      {/* CAD Engineering Title Block (Bottom Right) */}
      <g fontFamily="var(--font-mono)" fontSize="6.8">
        <rect x="336" y="299" width="192" height="16" fill="#071019" stroke="rgba(123, 232, 228, 0.3)" strokeWidth="0.7" />
        <text x="342" y="309.5" fill="#7be8e4">DWG: F1-ORTHO-{car.driverCode} · 5630×2000mm · SCALE 1:25</text>
      </g>
    </svg>
  );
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
