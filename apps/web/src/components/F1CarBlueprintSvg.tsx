import type { CarStandingView } from '@pitwall/contracts';
import type { CarEngineeringTelemetrySnapshot, SubsystemHealthTone } from '../app/carEngineeringTelemetry.js';
import { COMPOUND_META } from './format.js';

function toneColor(tone: SubsystemHealthTone): string {
  if (tone === 'critical') return '#ff4d45';
  if (tone === 'caution') return '#eab308';
  return '#34d399';
}

function irZoneColor(tempC: number, compound: string): string {
  const isWet = compound === 'I' || compound === 'W';
  const high = isWet ? 90 : 114;
  const low = isWet ? 44 : 84;
  if (tempC >= high) return '#f04e14';
  if (tempC <= low) return '#38bdf8';
  return '#34d399';
}

/**
 * Shared 1:10mm True-Proportion FIA 2022–2025 Ground-Effect F1 Top-Down Vector Geometry
 * Pure neutral carbon-black & white industrial CAD palette — zero cyan/blue tint.
 */
export function F1TopDownChassisGeometry({
  hullFill,
  fwStroke = '#f4f4f5',
  floorStroke = 'rgba(212, 212, 216, 0.48)',
  rwStroke = '#f4f4f5',
  drsOpen = false,
  drsColor = '#d4d4d8',
  liveryAccent = '#a1a1aa',
  showInternalPowertrain = false,
  ersSocPct = 70,
  fuelPct = 60,
  coolingColor = '#34d399',
}: {
  hullFill: string;
  fwStroke?: string;
  floorStroke?: string;
  rwStroke?: string;
  drsOpen?: boolean;
  drsColor?: string;
  liveryAccent?: string;
  showInternalPowertrain?: boolean;
  ersSocPct?: number;
  fuelPct?: number;
  coolingColor?: string;
}) {
  const ersW = (46 * Math.max(0, Math.min(100, ersSocPct))) / 100;
  const fuelW = (46 * Math.max(6, Math.min(100, fuelPct))) / 100;

  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      {/* ==================== 1. VENTURI FLOOR & EDGE WINGS (1600mm wide: Y = -80..+80) ==================== */}
      <path
        d="M 188 -26 L 204 -68 L 236 -79 L 412 -79 L 434 -68 L 444 -54 L 444 54 L 434 68 L 412 79 L 236 79 L 204 68 L 188 26 Z"
        fill="#121215"
        stroke={floorStroke}
        strokeWidth="1.25"
      />
      <path d="M 222 -75 L 398 -75 M 222 75 L 398 75" stroke={floorStroke} strokeWidth="0.85" strokeDasharray="16 4" />
      <path d="M 206 -52 L 246 -62 M 206 52 L 246 62 M 202 -38 L 242 -46 M 202 38 L 242 46" stroke={floorStroke} strokeWidth="0.7" opacity="0.7" />
      {/* Rear Diffuser exit & strakes behind rear axle (X=492..546) */}
      <path
        d="M 444 -48 L 542 -48 L 548 -38 L 548 38 L 542 48 L 444 48 Z"
        fill="#0d0d10"
        stroke={floorStroke}
        strokeWidth="0.95"
      />
      <g stroke={floorStroke} strokeWidth="0.65" opacity="0.65">
        <line x1="488" y1="-34" x2="546" y2="-34" />
        <line x1="488" y1="-17" x2="546" y2="-17" />
        <line x1="488" y1="17" x2="546" y2="17" />
        <line x1="488" y1="34" x2="546" y2="34" />
      </g>

      {/* ==================== 2. CARBON DOUBLE-WISHBONE FRONT & REAR SUSPENSION ==================== */}
      <g stroke="#a1a1aa" strokeWidth="1.45" fill="none">
        <path d="M 122 -16 L 132 -69 L 172 -22" />
        <path d="M 114 -14 L 136 -69 L 164 -20" stroke="#71717a" strokeWidth="0.95" />
        <line x1="138" y1="-67" x2="156" y2="-18" stroke="#d4d4d8" strokeWidth="1.15" />
        <path d="M 102 -64 Q 112 -72 134 -68 L 146 -64" stroke={liveryAccent} strokeWidth="1.2" />

        <path d="M 122 16 L 132 69 L 172 22" />
        <path d="M 114 14 L 136 69 L 164 20" stroke="#71717a" strokeWidth="0.95" />
        <line x1="138" y1="67" x2="156" y2="18" stroke="#d4d4d8" strokeWidth="1.15" />
        <path d="M 102 64 Q 112 72 134 68 L 146 64" stroke={liveryAccent} strokeWidth="1.2" />
      </g>

      <g stroke="#a1a1aa" strokeWidth="1.45" fill="none">
        <path d="M 446 -18 L 492 -59 L 516 -14" />
        <line x1="464" y1="-15" x2="492" y2="-59" stroke="#e4e4e7" strokeWidth="1.65" />
        <line x1="478" y1="-14" x2="500" y2="-58" stroke="#71717a" strokeWidth="0.95" />

        <path d="M 446 18 L 492 59 L 516 14" />
        <line x1="464" y1="15" x2="492" y2="59" stroke="#e4e4e7" strokeWidth="1.65" />
        <line x1="478" y1="14" x2="500" y2="58" stroke="#71717a" strokeWidth="0.95" />
      </g>

      {/* ==================== 3. 4-ELEMENT GROUND-EFFECT FRONT WING (2000mm span: Y=-100..+100) ==================== */}
      <path
        d="M 4 -8 L 16 -44 L 32 -96 L 78 -98 L 72 -58 L 56 -16 L 56 16 L 72 58 L 78 98 L 32 96 L 16 44 L 4 8 Z"
        fill="#18181b"
        stroke={fwStroke}
        strokeWidth="1.45"
      />
      <path d="M 18 -38 L 44 -94 M 18 38 L 44 94" stroke={fwStroke} strokeWidth="0.85" opacity="0.8" />
      <path d="M 32 -30 L 58 -95 M 32 30 L 58 95" stroke={fwStroke} strokeWidth="0.85" opacity="0.8" />
      <path d="M 46 -22 L 70 -96 M 46 22 L 70 96" stroke={fwStroke} strokeWidth="0.85" opacity="0.8" />
      <path d="M 28 -99 L 82 -100 L 82 -95 L 28 -94 Z" fill="#27272a" stroke={fwStroke} strokeWidth="1.15" />
      <path d="M 28 99 L 82 100 L 82 95 L 28 94 Z" fill="#27272a" stroke={fwStroke} strokeWidth="1.15" />
      <line x1="36" y1="-44" x2="62" y2="-44" stroke={liveryAccent} strokeWidth="1.1" />
      <line x1="36" y1="44" x2="62" y2="44" stroke={liveryAccent} strokeWidth="1.1" />

      {/* ==================== 4. MONOCOQUE, DOWNWASH SIDEPODS & COKE-BOTTLE ENGINE COVER ==================== */}
      <path
        d="M 206 -22 C 216 -46, 224 -64, 246 -68 C 296 -72, 356 -64, 404 -46 C 436 -34, 464 -22, 496 -14 L 538 -9 L 538 9 L 496 14 C 464 22, 436 34, 404 46 C 356 64, 296 72, 246 68 C 224 64, 216 46, 206 22 Z"
        fill={hullFill}
        stroke="#e4e4e7"
        strokeWidth="1.4"
      />
      <path
        d="M 236 -56 C 288 -58, 344 -48, 396 -32 C 426 -22, 456 -14, 488 -9"
        fill="none"
        stroke={liveryAccent}
        strokeWidth="0.9"
        opacity="0.7"
      />
      <path
        d="M 236 56 C 288 58, 344 48, 396 32 C 426 22, 456 14, 488 9"
        fill="none"
        stroke={liveryAccent}
        strokeWidth="0.9"
        opacity="0.7"
      />
      {/* Sidepod Cooling Louvres */}
      <g stroke={coolingColor} strokeWidth="1" opacity="0.82">
        {[282, 294, 306, 318, 330, 342].map((lx) => (
          <g key={lx}>
            <line x1={lx} y1="-54" x2={lx + 6} y2="-44" />
            <line x1={lx} y1="54" x2={lx + 6} y2="44" />
          </g>
        ))}
      </g>

      {/* Tapered Nose Cone & Survival Cell Spine */}
      <path
        d="M 2 -6 C 24 -10, 74 -15, 134 -18 L 210 -24 L 244 -24 L 244 24 L 210 24 L 134 18 C 74 15, 24 10, 2 6 Z"
        fill="#1e1e22"
        stroke="#f4f4f5"
        strokeWidth="1.45"
      />
      <line x1="168" y1="-8" x2="168" y2="8" stroke="#a1a1aa" strokeWidth="0.8" opacity="0.7" />
      <rect x="234" y="-44" width="13" height="6" rx="2" fill="#27272a" stroke="#e4e4e7" strokeWidth="0.9" />
      <rect x="234" y="38" width="13" height="6" rx="2" fill="#27272a" stroke="#e4e4e7" strokeWidth="0.9" />
      <line x1="240" y1="-38" x2="244" y2="-23" stroke="#a1a1aa" strokeWidth="1" />
      <line x1="240" y1="38" x2="244" y2="23" stroke="#a1a1aa" strokeWidth="1" />

      {/* ==================== 5. COCKPIT, DRIVER HELMET, Y-SHAPED HALO, AIRBOX & T-CAM ==================== */}
      <path
        d="M 244 -17 C 266 -21, 304 -20, 326 -14 L 326 14 C 304 20, 266 21, 244 17 Z"
        fill="#09090b"
        stroke="#a1a1aa"
        strokeWidth="1.2"
      />
      <ellipse cx="294" cy="0" rx="12" ry="9.5" fill="#27272a" stroke="#f4f4f5" strokeWidth="1.15" />
      <path d="M 284 -5 Q 282 0 284 5" fill="none" stroke="#e10600" strokeWidth="1.8" />
      <path
        d="M 228 0 L 254 0 M 254 0 C 264 -18, 294 -20, 318 -14 M 254 0 C 264 18, 294 20, 318 14"
        fill="none"
        stroke="#f4f4f5"
        strokeWidth="3.2"
      />
      <path
        d="M 228 0 L 254 0 M 254 0 C 264 -18, 294 -20, 318 -14 M 254 0 C 264 18, 294 20, 318 14"
        fill="none"
        stroke="#18181b"
        strokeWidth="1"
      />
      <path d="M 322 -11 L 348 -8 L 352 0 L 348 8 L 322 11 Z" fill="#242429" stroke="#e4e4e7" strokeWidth="1.15" />
      <rect x="330" y="-14" width="4" height="28" rx="1" fill="#f4f4f5" />
      <line x1="352" y1="0" x2="536" y2="0" stroke="#d4d4d8" strokeWidth="1.25" />

      {/* ==================== 6. OPTIONAL X-RAY POWERTRAIN OVERLAY ==================== */}
      {showInternalPowertrain && (
        <g fontFamily="var(--font-mono)" fontSize="6.5">
          <rect x="342" y="-16" width="48" height="12" rx="1.5" fill="#121e28" stroke="#38bdf8" strokeWidth="0.9" />
          <rect x="343" y="-15" width={ersW} height="10" fill="#38bdf8" opacity="0.7" />
          <text x="366" y="-8" fill="#09090b" fontWeight={700} textAnchor="middle">ERS</text>

          <rect x="342" y="4" width="48" height="12" rx="1.5" fill="#241e0c" stroke="#eab308" strokeWidth="0.9" />
          <rect x="343" y="5" width={fuelW} height="10" fill="#eab308" opacity="0.75" />
          <text x="366" y="12" fill="#09090b" fontWeight={700} textAnchor="middle">FUEL</text>

          <rect x="396" y="-16" width="52" height="32" rx="2" fill="#222227" stroke="#a1a1aa" strokeWidth="1" />
          <text x="422" y="2.5" fill="#f4f4f5" textAnchor="middle" fontWeight={700}>V6 ICE</text>

          <rect x="454" y="-12" width="42" height="24" rx="2" fill="#1c1c20" stroke="#71717a" strokeWidth="0.95" />
          <text x="475" y="2.5" fill="#e4e4e7" textAnchor="middle" fontWeight={700}>8-GBX</text>
        </g>
      )}

      {/* ==================== 7. REAR WING ASSEMBLY (1050mm span: Y=-52.5..+52.5) + DRS POD ==================== */}
      <path
        d="M 526 -52 L 560 -52 C 564 -52, 565 -46, 565 -40 L 565 40 C 565 46, 564 52, 560 52 L 526 52 Z"
        fill="#18181b"
        stroke={rwStroke}
        strokeWidth="1.45"
      />
      <line
        x1={drsOpen ? 548 : 542}
        y1="-50"
        x2={drsOpen ? 548 : 542}
        y2="50"
        stroke={drsColor}
        strokeWidth={drsOpen ? 2.1 : 1.15}
        strokeDasharray={drsOpen ? '5 2' : undefined}
      />
      <rect x="524" y="-3.2" width="22" height="6.4" rx="1.5" fill="#27272a" stroke={drsColor} strokeWidth="0.95" />
      <rect x="546" y="-2.2" width="6" height="4.4" fill="#e10600" />
    </g>
  );
}

/**
 * Authentic FIA 2022–2025 Dual-View Orthographic Technical CAD Blueprint
 * Pure neutral monochrome CAD drawing (white/silver/carbon-black) with semantic live overlays.
 */
export function OrthographicF1Blueprint({
  car,
  telemetry,
}: {
  car: CarStandingView;
  telemetry: CarEngineeringTelemetrySnapshot;
}) {
  const compound = COMPOUND_META[car.tyreCompound];
  const [fl, fr, rl, rr] = telemetry.corners;
  const fwStroke = telemetry.aero.frontWing.tone === 'nominal' ? '#f4f4f5' : toneColor(telemetry.aero.frontWing.tone);
  const floorStroke = telemetry.aero.floor.tone === 'nominal' ? 'rgba(212, 212, 216, 0.48)' : toneColor(telemetry.aero.floor.tone);
  const rwStroke = telemetry.aero.rearWing.tone === 'nominal' ? '#f4f4f5' : toneColor(telemetry.aero.rearWing.tone);
  const drsColor = car.drsActive ? '#34d399' : car.drsEligible ? '#eab308' : '#a1a1aa';
  const coolingColor = toneColor(telemetry.cooling.tone);

  const OX = 42;
  const CY = 120;
  const Z0 = 342;
  const frontWheelCy = Z0 - 36;
  const rearWheelCy = Z0 - 36.2;

  const planWheels = [
    { c: fl, x: OX + 96, y: CY - 100, w: 72, h: 30.5, isTop: true },
    { c: fr, x: OX + 96, y: CY + 69.5, w: 72, h: 30.5, isTop: false },
    { c: rl, x: OX + 456, y: CY - 100, w: 72.5, h: 40.5, isTop: true },
    { c: rr, x: OX + 456, y: CY + 59.5, w: 72.5, h: 40.5, isTop: false },
  ];

  return (
    <svg
      viewBox="0 0 678 368"
      className="eng-cad-svg"
      role="img"
      aria-label={`${car.driverCode} FIA 真实毫米比例正交双视图工程 CAD 制图`}
      data-testid="car-engineering-cad"
    >
      {/* ==================== ORTHOGRAPHIC DATUM PROJECTION LINES (PURE NEUTRAL WHITE/GREY) ==================== */}
      <g stroke="rgba(255, 255, 255, 0.16)" strokeWidth="0.65" fontFamily="var(--font-mono)">
        <line x1={OX + 132} y1="10" x2={OX + 132} y2={Z0 + 6} strokeDasharray="6 3 2 3" />
        <line x1={OX + 492} y1="10" x2={OX + 492} y2={Z0 + 6} strokeDasharray="6 3 2 3" />
        <line x1="18" y1={CY} x2="630" y2={CY} strokeDasharray="12 3 2 3" />
        <line x1={OX + 132} y1="13" x2={OX + 492} y2="13" stroke="rgba(255, 255, 255, 0.34)" />
        <line x1={OX + 132} y1="9" x2={OX + 132} y2="17" stroke="#d4d4d8" />
        <line x1={OX + 492} y1="9" x2={OX + 492} y2="17" stroke="#d4d4d8" />
        <text x={OX + 312} y="10" fill="#a1a1aa" fontSize="8" textAnchor="middle">
          WHEELBASE 3600 mm · FIA GROUND-EFFECT PLAN VIEW (1:10)
        </text>
        <line x1="24" y1={CY - 100} x2="24" y2={CY + 100} stroke="rgba(255, 255, 255, 0.34)" />
        <line x1="20" y1={CY - 100} x2="28" y2={CY - 100} stroke="#d4d4d8" />
        <line x1="20" y1={CY + 100} x2="28" y2={CY + 100} stroke="#d4d4d8" />
        <text x="17" y={CY} fill="#a1a1aa" fontSize="8" textAnchor="middle" transform={`rotate(-90 17 ${CY})`}>
          MAX WIDTH 2000 mm
        </text>
      </g>

      {/* ==================== TOP VIEW: TRUE FIA 1:10MM PLAN CHASSIS ==================== */}
      <g transform={`translate(${OX}, ${CY})`}>
        <F1TopDownChassisGeometry
          hullFill="#1c1c20"
          fwStroke={fwStroke}
          floorStroke={floorStroke}
          rwStroke={rwStroke}
          drsOpen={car.drsActive}
          drsColor={drsColor}
          liveryAccent="#a1a1aa"
          showInternalPowertrain
          ersSocPct={telemetry.ers.batterySocPct}
          fuelPct={(telemetry.fuel.remainingKg / 110) * 100}
          coolingColor={coolingColor}
        />
      </g>

      {/* 4 True-Proportion 18" Pirelli Tyres with 3-Zone IR Heat Stripes */}
      {planWheels.map((w) => {
        const stripeH = (w.h - 6) / 3;
        const innerFirst = !w.isTop;
        const z1 = innerFirst ? w.c.innerTempC : w.c.outerTempC;
        const z2 = w.c.middleTempC;
        const z3 = innerFirst ? w.c.outerTempC : w.c.innerTempC;
        return (
          <g key={w.c.id}>
            <rect
              x={w.x}
              y={w.y}
              width={w.w}
              height={w.h}
              rx="4.5"
              fill="#09090b"
              stroke={w.c.tyreTone === 'nominal' ? '#e4e4e7' : toneColor(w.c.tyreTone)}
              strokeWidth="1.25"
            />
            <rect x={w.x + 3.5} y={w.y + 3} width={w.w - 7} height={stripeH - 1} rx="1" fill={irZoneColor(z1, car.tyreCompound)} opacity="0.58" />
            <rect x={w.x + 3.5} y={w.y + 3 + stripeH} width={w.w - 7} height={stripeH - 1} rx="1" fill={irZoneColor(z2, car.tyreCompound)} opacity="0.62" />
            <rect x={w.x + 3.5} y={w.y + 3 + stripeH * 2} width={w.w - 7} height={stripeH - 1} rx="1" fill={irZoneColor(z3, car.tyreCompound)} opacity="0.58" />
            <line x1={w.x + 6} y1={w.isTop ? w.y + 1.5 : w.y + w.h - 1.5} x2={w.x + w.w - 6} y2={w.isTop ? w.y + 1.5 : w.y + w.h - 1.5} stroke={compound.color} strokeWidth="2.2" />
            <text
              x={w.x + w.w / 2}
              y={w.isTop ? w.y - 4.5 : w.y + w.h + 10}
              fill="#d4d4d8"
              fontSize="7.5"
              fontFamily="var(--font-mono)"
              textAnchor="middle"
            >
              {w.c.id} {w.c.outerTempC}/{w.c.middleTempC}/{w.c.innerTempC}°
            </text>
          </g>
        );
      })}

      {/* Plan View Engineering Callouts */}
      <g fontFamily="var(--font-mono)" fontSize="7.5" fill="#a1a1aa">
        <text x={OX - 2} y="16">FW {telemetry.aero.frontWing.integrityPct}%</text>
        <text x={OX + 572} y={CY - 8} fill={rwStroke}>RW {telemetry.aero.rearWing.integrityPct}%</text>
        <text x={OX + 572} y={CY + 4} fill={drsColor}>DRS {telemetry.drsState}</text>
      </g>

      {/* ==================== SIDE ELEVATION: TRUE 1:10MM FIA PROFILE ==================== */}
      <g stroke="rgba(255, 255, 255, 0.16)" strokeWidth="0.65" fontFamily="var(--font-mono)">
        <line x1="22" y1={Z0} x2="652" y2={Z0} stroke="rgba(255, 255, 255, 0.35)" />
        <line x1={OX + 320} y1={Z0 - 95} x2="650" y2={Z0 - 95} strokeDasharray="4 3" />
        <text x="26" y="246" fill="#a1a1aa" fontSize="7.8">
          SIDE ELEVATION // DATUM Z=0 · H 950 mm · FRH {telemetry.aero.rideHeightFrontMm}mm · RRH {telemetry.aero.rideHeightRearMm}mm
        </text>
      </g>

      <g strokeLinejoin="round" strokeLinecap="round">
        {/* Venturi Floor Plank & Diffuser */}
        <path
          d={`M ${OX + 188} ${Z0 - 4} L ${OX + 462} ${Z0 - 5} L ${OX + 548} ${Z0 - 28} L ${OX + 548} ${Z0 - 15} L ${OX + 464} ${Z0 - 2} L ${OX + 188} ${Z0 - 2} Z`}
          fill="#121215"
          stroke={floorStroke}
          strokeWidth="1.2"
        />

        {/* Downwash Sidepod Side Silhouette */}
        <path
          d={`M ${OX + 216} ${Z0 - 54} C ${OX + 224} ${Z0 - 58}, ${OX + 252} ${Z0 - 58}, ${OX + 296} ${Z0 - 53} C ${OX + 356} ${Z0 - 46}, ${OX + 412} ${Z0 - 28}, ${OX + 462} ${Z0 - 14} L ${OX + 460} ${Z0 - 5} L ${OX + 228} ${Z0 - 5} C ${OX + 218} ${Z0 - 18}, ${OX + 212} ${Z0 - 38}, ${OX + 216} ${Z0 - 54} Z`}
          fill="#18181b"
          stroke="#a1a1aa"
          strokeWidth="1.15"
        />
        <path
          d={`M ${OX + 218} ${Z0 - 52} Q ${OX + 236} ${Z0 - 44} ${OX + 224} ${Z0 - 28}`}
          fill="none"
          stroke="#d4d4d8"
          strokeWidth="1.3"
        />

        {/* Nose Cone + Survival Cell + Airbox + Shark Fin Engine Cover */}
        <path
          d={`M ${OX + 2} ${Z0 - 16} C ${OX + 46} ${Z0 - 22}, ${OX + 114} ${Z0 - 42}, ${OX + 182} ${Z0 - 57} L ${OX + 244} ${Z0 - 61} L ${OX + 266} ${Z0 - 56} L ${OX + 322} ${Z0 - 58} L ${OX + 328} ${Z0 - 93} C ${OX + 332} ${Z0 - 95}, ${OX + 350} ${Z0 - 95}, ${OX + 366} ${Z0 - 89} L ${OX + 464} ${Z0 - 70} L ${OX + 494} ${Z0 - 48} L ${OX + 538} ${Z0 - 36} L ${OX + 538} ${Z0 - 24} L ${OX + 474} ${Z0 - 14} L ${OX + 188} ${Z0 - 14} L ${OX + 112} ${Z0 - 26} C ${OX + 66} ${Z0 - 18}, ${OX + 28} ${Z0 - 11}, ${OX + 2} ${Z0 - 13} Z`}
          fill="#1c1c20"
          stroke="#f4f4f5"
          strokeWidth="1.35"
        />
        <path
          d={`M ${OX + 332} ${Z0 - 76} C ${OX + 382} ${Z0 - 68}, ${OX + 436} ${Z0 - 54}, ${OX + 496} ${Z0 - 34}`}
          fill="none"
          stroke={coolingColor}
          strokeWidth="1"
          opacity="0.72"
        />

        {/* Driver Helmet inside Cockpit */}
        <circle cx={OX + 294} cy={Z0 - 69} r="10.5" fill="#27272a" stroke="#f4f4f5" strokeWidth="1.15" />
        <path d={`M ${OX + 284} ${Z0 - 72} L ${OX + 293} ${Z0 - 71}`} stroke="#e10600" strokeWidth="2.2" />

        {/* Curved Side Halo Arch */}
        <path
          d={`M ${OX + 228} ${Z0 - 60} C ${OX + 242} ${Z0 - 77}, ${OX + 274} ${Z0 - 84}, ${OX + 320} ${Z0 - 76}`}
          fill="none"
          stroke="#f4f4f5"
          strokeWidth="3.2"
        />
        <path
          d={`M ${OX + 228} ${Z0 - 60} C ${OX + 242} ${Z0 - 77}, ${OX + 274} ${Z0 - 84}, ${OX + 320} ${Z0 - 76}`}
          fill="none"
          stroke="#18181b"
          strokeWidth="0.9"
        />

        {/* Airbox Intake Aperture & Mandatory Top T-Cam */}
        <path d={`M ${OX + 328} ${Z0 - 92} L ${OX + 334} ${Z0 - 80} L ${OX + 326} ${Z0 - 80} Z`} fill="#09090b" stroke="#d4d4d8" strokeWidth="0.9" />
        <line x1={OX + 338} y1={Z0 - 94} x2={OX + 338} y2={Z0 - 104} stroke="#f4f4f5" strokeWidth="1.6" />
        <rect x={OX + 331} y={Z0 - 106} width="14" height="3.2" rx="1" fill="#f4f4f5" />

        {/* Multi-Element Front Wing Endplate Profile */}
        <path
          d={`M ${OX + 6} ${Z0 - 10} C ${OX + 22} ${Z0 - 24}, ${OX + 52} ${Z0 - 33}, ${OX + 82} ${Z0 - 33} L ${OX + 78} ${Z0 - 7} L ${OX + 6} ${Z0 - 6} Z`}
          fill="#18181b"
          stroke={fwStroke}
          strokeWidth="1.35"
        />
        <path d={`M ${OX + 18} ${Z0 - 11} Q ${OX + 44} ${Z0 - 22} ${OX + 74} ${Z0 - 25}`} fill="none" stroke={fwStroke} strokeWidth="0.85" />
        <path d={`M ${OX + 28} ${Z0 - 9} Q ${OX + 52} ${Z0 - 17} ${OX + 76} ${Z0 - 19}`} fill="none" stroke={fwStroke} strokeWidth="0.85" />

        {/* Rear Beam Wing + Swan-Neck Pillar + Curved Rear Wing Endplate + Live Pivoting DRS Flap */}
        <path d={`M ${OX + 516} ${Z0 - 38} L ${OX + 556} ${Z0 - 44} L ${OX + 554} ${Z0 - 36} L ${OX + 518} ${Z0 - 33} Z`} fill="#242429" stroke={rwStroke} strokeWidth="1" />
        <path d={`M ${OX + 504} ${Z0 - 38} C ${OX + 512} ${Z0 - 76}, ${OX + 522} ${Z0 - 88}, ${OX + 542} ${Z0 - 86}`} fill="none" stroke="#d4d4d8" strokeWidth="1.6" />
        <path
          d={`M ${OX + 526} ${Z0 - 86} L ${OX + 564} ${Z0 - 90} L ${OX + 562} ${Z0 - 52} C ${OX + 550} ${Z0 - 48}, ${OX + 534} ${Z0 - 52}, ${OX + 526} ${Z0 - 64} Z`}
          fill="#18181b"
          stroke={rwStroke}
          strokeWidth="1.35"
        />
        <path d={`M ${OX + 528} ${Z0 - 68} Q ${OX + 544} ${Z0 - 66} ${OX + 558} ${Z0 - 72}`} fill="none" stroke={rwStroke} strokeWidth="2.2" />
        <line
          x1={OX + 536}
          y1={car.drsActive ? Z0 - 85 : Z0 - 74}
          x2={OX + 563}
          y2={car.drsActive ? Z0 - 86 : Z0 - 89}
          stroke={drsColor}
          strokeWidth="2.6"
        />

        {/* True-Scale 18" Front Wheel (D = 720mm) */}
        <g>
          <path d={`M ${OX + 104} ${frontWheelCy - 24} Q ${OX + 128} ${frontWheelCy - 42} ${OX + 158} ${frontWheelCy - 32}`} fill="none" stroke="#d4d4d8" strokeWidth="1.8" />
          <circle cx={OX + 132} cy={frontWheelCy} r="36" fill="#09090b" stroke="#e4e4e7" strokeWidth="1.4" />
          <circle cx={OX + 132} cy={frontWheelCy} r="29" fill="none" stroke={compound.color} strokeWidth="2.2" strokeDasharray="34 8" />
          <circle cx={OX + 132} cy={frontWheelCy} r="22.5" fill="#18181b" stroke="rgba(255, 255, 255, 0.3)" strokeWidth="1" />
          <circle cx={OX + 132} cy={frontWheelCy} r="13.5" fill="none" stroke={toneColor(fl.brakeTone)} strokeWidth="1.4" strokeDasharray="6 3" opacity="0.85" />
          <path d={`M ${OX + 144} ${frontWheelCy - 6} A 14 14 0 0 1 ${OX + 144} ${frontWheelCy + 6}`} fill="none" stroke="#e10600" strokeWidth="3.2" />
          <circle cx={OX + 132} cy={frontWheelCy} r="4.2" fill="#f4f4f5" />
        </g>

        {/* True-Scale 18" Rear Wheel (D = 725mm) */}
        <g>
          <circle cx={OX + 492} cy={rearWheelCy} r="36.2" fill="#09090b" stroke="#e4e4e7" strokeWidth="1.4" />
          <circle cx={OX + 492} cy={rearWheelCy} r="29" fill="none" stroke={compound.color} strokeWidth="2.2" strokeDasharray="34 8" />
          <circle cx={OX + 492} cy={rearWheelCy} r="22.5" fill="#18181b" stroke="rgba(255, 255, 255, 0.3)" strokeWidth="1" />
          <circle cx={OX + 492} cy={rearWheelCy} r="13.5" fill="none" stroke={toneColor(rl.brakeTone)} strokeWidth="1.4" strokeDasharray="6 3" opacity="0.85" />
          <path d={`M ${OX + 480} ${rearWheelCy - 6} A 14 14 0 0 0 ${OX + 480} ${rearWheelCy + 6}`} fill="none" stroke="#e10600" strokeWidth="3.2" />
          <circle cx={OX + 492} cy={rearWheelCy} r="4.2" fill="#f4f4f5" />
        </g>
      </g>

      {/* Authentic Engineering Drawing Title Block */}
      <g fontFamily="var(--font-mono)" fontSize="7.2" fill="#a1a1aa">
        <rect x="466" y="346" width="194" height="17" fill="#0f0f12" stroke="rgba(255, 255, 255, 0.22)" strokeWidth="0.8" />
        <text x="563" y="357" textAnchor="middle">
          DWG: FIA-2024-{car.driverCode} · 5630×2000×950mm · 1:10
        </text>
      </g>
    </svg>
  );
}
