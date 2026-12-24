import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCarEngineeringTelemetry,
  type SubsystemHealthTone,
} from '../app/carEngineeringTelemetry.js';
import {
  buildLapTelemetryProfile,
  sampleLapProfile,
  type LapTelemetryProfile,
} from '../app/lapTelemetryTrace.js';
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
type SubsystemOverlayMode = 'overview' | 'aero' | 'pu' | 'tyre';
type DrawerTab = 'tyre' | 'aero' | 'pu';
type CornerId = 'FL' | 'FR' | 'RL' | 'RR';

interface CornerPhysicsState {
  outerC: number;
  middleC: number;
  innerC: number;
  coreC: number;
  brakeC: number;
  pressurePsi: number;
}

interface LivePhysicsSnapshot {
  frac: number;
  distanceM: number;
  speedKph: number;
  throttlePct: number;
  brakePct: number;
  gear: number;
  rpm: number;
  latG: number;
  longG: number;
  drsOpenFactor: number;
  fwN: number;
  floorN: number;
  rwN: number;
  totalDfKn: number;
  aeroBalanceFrontPct: number;
  rideHeightFrontMm: number;
  rideHeightRearMm: number;
  mgukKw: number;
  corners: Record<CornerId, CornerPhysicsState>;
}

const COMPOUND_OPT_WINDOW: Record<TyreCompound, { optMin: number; optMax: number; baseFrontPsi: number; baseRearPsi: number }> = {
  S: { optMin: 90, optMax: 105, baseFrontPsi: 23.4, baseRearPsi: 20.8 },
  M: { optMin: 95, optMax: 110, baseFrontPsi: 23.2, baseRearPsi: 20.6 },
  H: { optMin: 100, optMax: 115, baseFrontPsi: 23.0, baseRearPsi: 20.4 },
  I: { optMin: 65, optMax: 85, baseFrontPsi: 22.2, baseRearPsi: 20.2 },
  W: { optMin: 45, optMax: 65, baseFrontPsi: 21.5, baseRearPsi: 19.8 },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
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

/** Authentic FLIR / F1 Broadcast Infrared Tyre Thermal LUT normalized to compound operating window */
function irTyreColor(tempC: number, compound: TyreCompound): string {
  const { optMin, optMax } = COMPOUND_OPT_WINDOW[compound];
  if (tempC < optMin - 16) return '#1d4ed8'; // Cold blue
  if (tempC < optMin - 6) return '#0891b2';  // Warming cyan
  if (tempC < optMin) return '#22c55e';      // Entering green
  if (tempC <= optMax) return '#84cc16';     // Optimal lime-green
  if (tempC <= optMax + 9) return '#facc15'; // Warm yellow
  if (tempC <= optMax + 18) return '#f97316'; // Hot orange
  return '#ef4444';                           // Overheating crimson
}

/** Physical Blackbody Carbon-Ceramic Brake Rotor LUT (350°C charcoal -> 1050°C glowing yellow-orange) */
function brakeRotorColor(tempC: number): string {
  if (tempC < 430) return '#3f3f46';
  if (tempC < 560) return '#991b1b';
  if (tempC < 720) return '#dc2626';
  if (tempC < 880) return '#f97316';
  return '#fde047';
}

function createInitialPhysics(
  car: CarStandingView,
  profile: LapTelemetryProfile,
  airTempC: number,
): LivePhysicsSnapshot {
  const frac = clamp(car.lapProgressNorm, 0, 0.999);
  const s = sampleLapProfile(profile, frac);
  const win = COMPOUND_OPT_WINDOW[car.tyreCompound];
  const baseCore = clamp(win.optMin + (car.tyreTemperatureNorm - 0.5) * 28, win.optMin - 18, win.optMax + 18);
  const makeCorner = (isRear: boolean, camberBias: number): CornerPhysicsState => {
    const coreC = baseCore + (isRear ? -1.5 : 1.0);
    const psi = (isRear ? win.baseRearPsi : win.baseFrontPsi) + (coreC - win.optMin) * 0.038;
    return {
      outerC: coreC - 2.5,
      middleC: coreC + 0.5,
      innerC: coreC + camberBias,
      coreC,
      brakeC: isRear ? Math.max(airTempC + 180, 390) : Math.max(airTempC + 220, 440),
      pressurePsi: clamp(psi, 18.5, 27.2),
    };
  };
  const v = s.speedKph / 3.6;
  const q = 0.5 * 1.225 * v * v;
  const fwN = q * 1.01;
  const floorN = q * 3.14;
  const rwN = q * 1.45 * (s.drsOpen ? 0.7 : 1);
  const totalN = Math.max(1, fwN + floorN + rwN);
  return {
    frac,
    distanceM: s.distanceM,
    speedKph: s.speedKph,
    throttlePct: s.throttlePct,
    brakePct: s.brakePct,
    gear: s.gear,
    rpm: s.rpm,
    latG: s.latG,
    longG: s.longG,
    drsOpenFactor: s.drsOpen ? 1 : 0,
    fwN,
    floorN,
    rwN,
    totalDfKn: totalN / 1000,
    aeroBalanceFrontPct: ((fwN + 0.44 * floorN) / totalN) * 100,
    rideHeightFrontMm: 31.2 - clamp(s.speedKph / 330, 0, 1) * 12.2,
    rideHeightRearMm: 55.6 - clamp(s.speedKph / 330, 0, 1) * 20.4 + (s.drsOpen ? 3.5 : 0),
    mgukKw: s.brakePct > 15 ? -115 : s.throttlePct > 85 ? 110 : 0,
    corners: {
      FL: makeCorner(false, 5.2),
      FR: makeCorner(false, 4.8),
      RL: makeCorner(true, 3.6),
      RR: makeCorner(true, 3.4),
    },
  };
}

/** Authentic F1 Broadcast / McLaren ATLAS Mirrored 3-Zone IR Tread Strip + Inboard Carbon Brake Card */
function RealIRCornerBlock({
  id,
  corner,
  wearPct,
  compound,
}: {
  id: CornerId;
  corner: CornerPhysicsState;
  wearPct: number;
  compound: TyreCompound;
}) {
  const isRight = id === 'FR' || id === 'RR';
  // CRITICAL real F1 layout: Left wheels read O | M | I, Right wheels read I | M | O (Inner faces car spine!)
  const zones = isRight
    ? ([
        ['I', corner.innerC],
        ['M', corner.middleC],
        ['O', corner.outerC],
      ] as const)
    : ([
        ['O', corner.outerC],
        ['M', corner.middleC],
        ['I', corner.innerC],
      ] as const);

  const avgSurf = Math.round((corner.outerC + corner.middleC + corner.innerC) / 3);
  const bCol = brakeRotorColor(corner.brakeC);

  return (
    <div className={`ir-corner-card ${isRight ? 'is-right' : ''}`}>
      <div className="ir-tyre-block">
        <div className="ir-strips-col" title="红外胎面三区温度 (O外/M中/I内) + 胎体核心温度">
          <div className="ir-strips-row">
            {zones.map(([tag, val]) => (
              <div key={tag} className="ir-strip" style={{ background: irTyreColor(val, compound) }}>
                {tag}
              </div>
            ))}
          </div>
          <div className="ir-core-bar" style={{ background: irTyreColor(corner.coreC, compound) }} />
        </div>
        <div
          className="ir-brake-bar"
          style={{ background: bCol }}
          title={`${id} 碳陶刹车盘 ${Math.round(corner.brakeC)}°C`}
        />
      </div>

      <div className="ir-corner-stats">
        <div className="ir-corner-head">
          <span>{id}</span>
          <span style={{ color: '#facc15' }}>{avgSurf}°C</span>
        </div>
        <div>
          <span>{Math.round(corner.outerC)}/{Math.round(corner.middleC)}/{Math.round(corner.innerC)}°</span>
        </div>
        <div>
          <span>CORE {corner.coreC.toFixed(1)}° · {corner.pressurePsi.toFixed(1)}psi</span>
        </div>
        <div>
          <span>BRK <strong style={{ color: corner.brakeC > 720 ? '#fb923c' : '#d4d4d8' }}>{Math.round(corner.brakeC)}°C</strong> · 磨{wearPct}%</span>
        </div>
      </div>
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
  const [subMode, setSubMode] = useState<SubsystemOverlayMode>('overview');
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('tyre');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [showGhost, setShowGhost] = useState(true);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);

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

  const baseTelemetry = useMemo(
    () => (car ? computeCarEngineeringTelemetry(car, observation) : null),
    [car, observation],
  );

  const isWet = observation.weather.rainIntensity > 0.15 || (observation.track.sectorWetness[0] ?? 0) > 0.35;
  const isPush = car?.paceMode === 'push';
  const lapProfile = useMemo(
    () => buildLapTelemetryProfile(observation, isWet, Boolean(isPush), 240),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observation.scenarioId, observation.track.lengthM, isWet, isPush],
  );

  // Refs for rock-solid 60fps physics integration & progressive Canvas drawing (ZERO React jank!)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const carRef = useRef(car);
  carRef.current = car;
  const obsRef = useRef(observation);
  obsRef.current = observation;
  const profileRef = useRef(lapProfile);
  profileRef.current = lapProfile;
  const baseTelRef = useRef(baseTelemetry);
  baseTelRef.current = baseTelemetry;
  const showGhostRef = useRef(showGhost);
  showGhostRef.current = showGhost;
  const hoverFracRef = useRef(hoverFrac);
  hoverFracRef.current = hoverFrac;

  // Track authoritative sim-progress velocity so 60fps interpolation matches 1x/2x/5x/10x/20x & freezes cleanly on Pause!
  const syncRef = useRef({
    driverId: car?.driverId ?? '',
    lastObsFrac: car?.lapProgressNorm ?? 0,
    lastObsLap: car?.completedLaps ?? 0,
    lastObsWallMs: performance.now(),
    estFracPerSec: 0.014,
    smoothFrac: car?.lapProgressNorm ?? 0,
    lapStartFrac: 0,
    hasCompletedLap: false,
  });

  const physicsRef = useRef<LivePhysicsSnapshot | null>(null);
  const [livePhys, setLivePhys] = useState<LivePhysicsSnapshot | null>(() =>
    car ? createInitialPhysics(car, lapProfile, observation.weather.airTempC) : null,
  );

  // Sync authoritative observation updates into our smooth velocity tracker
  useEffect(() => {
    if (!car) return;
    const now = performance.now();
    const s = syncRef.current;

    if (s.driverId !== car.driverId) {
      s.driverId = car.driverId;
      s.lastObsFrac = car.lapProgressNorm;
      s.lastObsLap = car.completedLaps;
      s.lastObsWallMs = now;
      s.smoothFrac = car.lapProgressNorm;
      s.lapStartFrac = 0;
      s.hasCompletedLap = false;
      const init = createInitialPhysics(car, lapProfile, observation.weather.airTempC);
      physicsRef.current = init;
      setLivePhys(init);
      return;
    }

    const obsDelta =
      (car.completedLaps - s.lastObsLap) + (car.lapProgressNorm - s.lastObsFrac);
    const dtWall = (now - s.lastObsWallMs) / 1000;

    if (obsDelta > 0.0002 && dtWall > 0.015) {
      const instRate = clamp(obsDelta / dtWall, 0.002, 0.45);
      s.estFracPerSec = s.estFracPerSec * 0.55 + instRate * 0.45;
      if (car.completedLaps > s.lastObsLap) {
        s.hasCompletedLap = true;
        s.lapStartFrac = 0;
        s.smoothFrac = car.lapProgressNorm;
      }
      s.lastObsFrac = car.lapProgressNorm;
      s.lastObsLap = car.completedLaps;
      s.lastObsWallMs = now;
    }
  }, [car, lapProfile, observation.weather.airTempC]);

  // 60fps Continuous Physics ODE + HiDPI Progressive Left-to-Right Telemetry Canvas Loop!
  useEffect(() => {
    if (!open || !carRef.current) return;
    if (!physicsRef.current) {
      physicsRef.current = createInitialPhysics(carRef.current, profileRef.current, obsRef.current.weather.airTempC);
    }

    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastUiSyncMs = 0;

    const tick = (now: number) => {
      const dt = clamp((now - lastFrameMs) / 1000, 0.001, 0.05);
      lastFrameMs = now;
      const curCar = carRef.current;
      const curObs = obsRef.current;
      const curProf = profileRef.current;
      const curBase = baseTelRef.current;
      const phys = physicsRef.current;

      if (curCar && curObs && curProf && curBase && phys) {
        const s = syncRef.current;
        const staleSec = (now - s.lastObsWallMs) / 1000;
        const isPaused = staleSec > 0.75 || curCar.status !== 'running' || curCar.path === 'pit_box';

        if (!isPaused) {
          // Smoothly advance lap fraction at true 60fps & gently phase-lock to authoritative sim progress
          let nextFrac = s.smoothFrac + s.estFracPerSec * dt;
          const targetTotal = s.lastObsFrac + s.estFracPerSec * Math.min(staleSec, 0.45);
          const err = targetTotal - nextFrac;
          if (Math.abs(err) < 0.18) {
            nextFrac += err * Math.min(1, dt * 4.5);
          } else if (err > 0.18) {
            nextFrac = s.lastObsFrac;
          }
          if (nextFrac >= 1) {
            nextFrac -= 1;
            s.hasCompletedLap = true;
            s.lapStartFrac = 0;
          }
          s.smoothFrac = clamp(nextFrac, 0, 0.9999);
        }

        // Sample physical circuit telemetry at exact 60fps smoothFrac
        const inPit = curCar.path !== 'track';
        const sample = sampleLapProfile(curProf, s.smoothFrac);
        const targetSpeed = inPit ? (curCar.path === 'pit_box' ? 0 : 80) : sample.speedKph;
        const targetThrottle = inPit ? (curCar.path === 'pit_box' ? 0 : 26) : sample.throttlePct;
        const targetBrake = inPit ? 0 : sample.brakePct;
        const targetDrs = !inPit && (curCar.drsActive || sample.drsOpen) ? 1 : 0;

        // Smooth continuous low-pass filtering (ZERO discontinuous jumps!)
        const kFast = 1 - Math.exp(-dt * 12);
        const kDrs = 1 - Math.exp(-dt * 14); // ~150ms real hydraulic DRS ramp
        phys.frac = s.smoothFrac;
        phys.distanceM = Math.round(s.smoothFrac * curProf.lengthM);
        phys.speedKph += (targetSpeed - phys.speedKph) * kFast;
        phys.throttlePct += (targetThrottle - phys.throttlePct) * kFast;
        phys.brakePct += (targetBrake - phys.brakePct) * kFast;
        phys.latG += (sample.latG - phys.latG) * kFast;
        phys.longG += (sample.longG - phys.longG) * kFast;
        phys.drsOpenFactor += (targetDrs - phys.drsOpenFactor) * kDrs;
        phys.gear = inPit && curCar.path === 'pit_box' ? 0 : sample.gear;
        phys.rpm += (sample.rpm - phys.rpm) * (1 - Math.exp(-dt * 16));

        // 1. Exact Quadratic Aerodynamic Downforce (F = 0.5 * rho * ClA * v^2)
        const vMs = phys.speedKph / 3.6;
        const q = 0.5 * 1.225 * vMs * vMs;
        const fwInt = curBase.aero.frontWing.integrityPct / 100;
        const flrInt = curBase.aero.floor.integrityPct / 100;
        const rwInt = curBase.aero.rearWing.integrityPct / 100;
        const dirtyAirMul = 1 - curBase.aero.dirtyAirLoadLossPct / 100;

        phys.fwN = q * 1.01 * fwInt * dirtyAirMul;
        phys.floorN = q * 3.14 * flrInt * (0.94 + 0.06 * dirtyAirMul);
        phys.rwN = q * 1.45 * rwInt * (1 - 0.30 * phys.drsOpenFactor);
        const totalN = Math.max(1, phys.fwN + phys.floorN + phys.rwN);
        phys.totalDfKn = totalN / 1000;
        phys.aeroBalanceFrontPct = ((phys.fwN + 0.44 * phys.floorN) / totalN) * 100;

        const speedNorm = clamp(phys.speedKph / 330, 0, 1);
        phys.rideHeightFrontMm = 31.2 - speedNorm * 12.2 - clamp(-phys.longG * 0.9, 0, 3.5);
        phys.rideHeightRearMm = 55.6 - speedNorm * 20.4 + phys.drsOpenFactor * 3.6 + clamp(-phys.longG * 1.1, 0, 4.2);

        // MGU-K realistic smooth bidirectional power (-120kW braking harvest <-> +120kW full-throttle deploy)
        const targetMguk =
          inPit
            ? 0
            : phys.brakePct > 15
              ? -120 * clamp(phys.brakePct / 70, 0.35, 1)
              : phys.throttlePct > 82 && curCar.ersEnergyPct > 6
                ? (curCar.ersMode === 'harvest' ? -45 : curCar.ersMode === 'deploy' ? 120 : 88)
                : 0;
        phys.mgukKw += (targetMguk - phys.mgukKw) * (1 - Math.exp(-dt * 8));

        // 2. Continuous Brembo Carbon-Ceramic Brake Disc ODE + Two-Node Tyre IR Surface/Core ODE
        const airT = curObs.weather.airTempC;
        const trackT = curObs.weather.trackTempC;
        const wetness = curObs.track.sectorWetness[curCar.sectorIndex - 1] ?? curObs.track.avgWetness;
        const win = COMPOUND_OPT_WINDOW[curCar.tyreCompound];
        const targetCoreBase = clamp(
          win.optMin + (curCar.tyreTemperatureNorm - 0.45) * (win.optMax - win.optMin + 12) - wetness * 10,
          win.optMin - 20,
          win.optMax + 20,
        );
        const brakeDecel = Math.max(0, -phys.longG * 9.81);
        const mgukHarvestW = Math.max(0, -phys.mgukKw) * 1000;

        const cornerList: Array<{ id: CornerId; isFront: boolean; isLeft: boolean; camberBias: number }> = [
          { id: 'FL', isFront: true, isLeft: true, camberBias: 5.2 },
          { id: 'FR', isFront: true, isLeft: false, camberBias: 4.9 },
          { id: 'RL', isFront: false, isLeft: true, camberBias: 3.5 },
          { id: 'RR', isFront: false, isLeft: false, camberBias: 3.3 },
        ];

        for (const spec of cornerList) {
          const c = phys.corners[spec.id];
          // Brake Disc ODE (heating under braking - forced duct convection - Stefan-Boltzmann T^4 radiation!)
          const axleShare = spec.isFront ? 0.56 : 0.44;
          const totalBrakePowerW = 798 * vMs * brakeDecel * axleShare;
          const mechWheelW = Math.max(0, (spec.isFront ? totalBrakePowerW : totalBrakePowerW - mgukHarvestW) * 0.5);
          const dTHeat = mechWheelW / 2450; // ~2.45 kJ/K C/C disc thermal mass
          const tK = c.brakeC + 273.15;
          const tAmbK = airT + 273.15;
          const dTConv = (0.042 + 0.0022 * Math.pow(Math.max(1, vMs), 0.8) + wetness * 0.04) * (c.brakeC - airT);
          const dTRad = 2.7e-11 * (Math.pow(tK, 4) - Math.pow(tAmbK, 4));
          c.brakeC = clamp(c.brakeC + (dTHeat - dTConv - dTRad) * dt * (isPaused ? 0 : 1.35), airT + 40, 1060);

          // Tyre Core ODE (very slow thermal inertia ~0.1-0.3°C/s!)
          const cornerCoreTarget = targetCoreBase + (spec.isFront ? 1.5 : -1.0) + (spec.isLeft ? 0.8 : -0.4);
          c.coreC += (cornerCoreTarget - c.coreC) * (1 - Math.exp(-dt * (isPaused ? 0 : 0.14)));

          // Tyre Surface O/M/I ODE (fast spikes +8..+22°C in corners/braking, smooth airflow decay on straights!)
          const isOutside = (phys.latG > 0 && spec.isLeft) || (phys.latG < 0 && !spec.isLeft);
          const latLoad = Math.abs(phys.latG) * (isOutside ? 1.35 : 0.52);
          const brakeLoad = spec.isFront ? (phys.brakePct / 100) * (vMs / 65) : 0;
          const tractionLoad = !spec.isFront ? (phys.throttlePct / 100) * (vMs < 55 ? 1.15 : 0.35) : 0;

          const targetOuter = c.coreC - 2.6 + latLoad * latLoad * 1.05 + brakeLoad * 5.0 + tractionLoad * 3.0 - (vMs / 95) * 3.2;
          const targetMid = c.coreC + 0.6 + latLoad * latLoad * 0.72 + brakeLoad * 8.5 + tractionLoad * 6.5 - (vMs / 95) * 2.4;
          const targetInner = c.coreC + spec.camberBias + latLoad * latLoad * 0.48 + brakeLoad * 7.5 + tractionLoad * 5.5 - (vMs / 95) * 1.8;

          const kSurf = 1 - Math.exp(-dt * (isPaused ? 0 : 1.45)); // ~0.7s-2s smooth physical surface response!
          c.outerC = clamp(c.outerC + (targetOuter - c.outerC) * kSurf, trackT - 2, win.optMax + 28);
          c.middleC = clamp(c.middleC + (targetMid - c.middleC) * kSurf, trackT - 2, win.optMax + 30);
          c.innerC = clamp(c.innerC + (targetInner - c.innerC) * kSurf, trackT - 2, win.optMax + 32);

          const basePsi = spec.isFront ? win.baseFrontPsi : win.baseRearPsi;
          const targetPsi = clamp(basePsi + (c.coreC - win.optMin) * 0.042, 18.4, 27.4);
          c.pressurePsi += (targetPsi - c.pressurePsi) * (1 - Math.exp(-dt * 0.5));
        }

        // 3. Draw 60fps HiDPI Progressive Live Lap Telemetry Canvas!
        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const W = 560;
          const H = 188;
          if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);

            const padL = 34;
            const padR = 8;
            const plotW = W - padL - padR;
            const speedTop = 8;
            const speedH = 66;
            const pedTop = 82;
            const pedH = 34;
            const rpmTop = 124;
            const rpmH = 34;
            const drsTop = 163;
            const drsH = 10;

            // Neutral carbon-black well background
            ctx.fillStyle = '#09090b';
            ctx.fillRect(0, 0, W, H);

            // DRS Zone vertical shading
            ctx.fillStyle = 'rgba(34, 197, 94, 0.06)';
            for (const [sF, eF] of curProf.drsRanges) {
              ctx.fillRect(padL + sF * plotW, speedTop, Math.max(4, (eF - sF) * plotW), drsTop + drsH - speedTop);
            }

            // Sector dividers S1 / S2 / S3
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.lineWidth = 0.8;
            ctx.setLineDash([3, 3]);
            ctx.font = '8px monospace';
            ctx.fillStyle = '#71717a';
            curProf.sectorFracs.forEach((sf, idx) => {
              const sx = padL + sf * plotW;
              ctx.beginPath();
              ctx.moveTo(sx, speedTop);
              ctx.lineTo(sx, drsTop + drsH);
              ctx.stroke();
              ctx.fillText(`S${idx + 2}`, sx + 3, speedTop + 9);
            });
            ctx.setLineDash([]);

            // Panel frames & horizontal speed grid
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.lineWidth = 0.8;
            ctx.strokeRect(padL, speedTop, plotW, speedH);
            ctx.strokeRect(padL, pedTop, plotW, pedH);
            ctx.strokeRect(padL, rpmTop, plotW, rpmH);
            ctx.strokeRect(padL, drsTop, plotW, drsH);

            ctx.textAlign = 'right';
            for (const spd of [100, 200, 300]) {
              const y = speedTop + speedH - ((spd - 40) / 310) * speedH;
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
              ctx.beginPath();
              ctx.moveTo(padL, y);
              ctx.lineTo(padL + plotW, y);
              ctx.stroke();
              ctx.fillStyle = '#71717a';
              ctx.fillText(`${spd}`, padL - 4, y + 3);
            }
            ctx.fillText('100', padL - 4, pedTop + 8);
            ctx.fillText('0%', padL - 4, pedTop + pedH);
            ctx.fillText('12k', padL - 4, rpmTop + 8);
            ctx.fillText('G1', padL - 4, rpmTop + rpmH);
            ctx.fillText('DRS', padL - 4, drsTop + 8);

            ctx.textAlign = 'left';
            ctx.fillStyle = '#a1a1aa';
            ctx.fillText(`SPEED (km/h) · ${curCar.driverCode} · 60FPS LIVE`, padL + 4, speedTop + 9);
            ctx.fillText('THROTTLE / HYDRAULIC BRAKE (%)', padL + 4, pedTop + 9);
            ctx.fillText('RPM SAWTOOTH & GEAR (1–8)', padL + 4, rpmTop + 9);

            const samples = curProf.samples;
            const n = samples.length;
            const xOfFrac = (f: number) => padL + clamp(f, 0, 1) * plotW;
            const ySpeed = (kph: number) => speedTop + speedH - clamp((kph - 40) / 310, 0, 1) * speedH;
            const yPed = (pct: number) => pedTop + pedH - clamp(pct / 100, 0, 1) * pedH;
            const yRpm = (r: number) => rpmTop + rpmH - clamp((r - 8200) / 4400, 0, 1) * rpmH;
            const yGear = (g: number) => rpmTop + rpmH - clamp((g - 1) / 7, 0, 1) * rpmH;

            // Optional Previous-Lap Faint Ghost Reference (only when enabled)
            if (showGhostRef.current) {
              ctx.save();
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
              ctx.lineWidth = 1;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              for (let i = 0; i < n; i += 1) {
                const pt = samples[i]!;
                const x = xOfFrac(pt.frac);
                const y = ySpeed(pt.speedKph);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
              ctx.restore();
            }

            // LIVE PROGRESSIVE LEFT-TO-RIGHT DRAWING: ONLY draws from 0m -> smoothFrac!
            const curFrac = phys.frac;
            const maxIdx = Math.floor(curFrac * (n - 1));
            const liveSample = sampleLapProfile(curProf, curFrac);
            const curX = xOfFrac(curFrac);

            if (curFrac > 0.002) {
              // 1. Live Brake Hydraulic Pressure Area Fill + Stroke (0 -> curFrac)
              ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
              ctx.beginPath();
              ctx.moveTo(xOfFrac(0), pedTop + pedH);
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                ctx.lineTo(xOfFrac(pt.frac), yPed(pt.brakePct));
              }
              ctx.lineTo(curX, yPed(liveSample.brakePct));
              ctx.lineTo(curX, pedTop + pedH);
              ctx.closePath();
              ctx.fill();

              // 2. Live Throttle Area Fill + Crisp Emerald Stroke (0 -> curFrac)
              ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
              ctx.beginPath();
              ctx.moveTo(xOfFrac(0), pedTop + pedH);
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                ctx.lineTo(xOfFrac(pt.frac), yPed(pt.throttlePct));
              }
              ctx.lineTo(curX, yPed(liveSample.throttlePct));
              ctx.lineTo(curX, pedTop + pedH);
              ctx.closePath();
              ctx.fill();

              ctx.strokeStyle = '#22c55e';
              ctx.lineWidth = 1.45;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                if (i === 0) ctx.moveTo(xOfFrac(pt.frac), yPed(pt.throttlePct));
                else ctx.lineTo(xOfFrac(pt.frac), yPed(pt.throttlePct));
              }
              ctx.lineTo(curX, yPed(liveSample.throttlePct));
              ctx.stroke();

              // 3. Live Sawtooth RPM Stroke (Amber, 0 -> curFrac)
              ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
              ctx.lineWidth = 1.15;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                if (i === 0) ctx.moveTo(xOfFrac(pt.frac), yRpm(pt.rpm));
                else ctx.lineTo(xOfFrac(pt.frac), yRpm(pt.rpm));
              }
              ctx.lineTo(curX, yRpm(liveSample.rpm));
              ctx.stroke();

              // 4. Live Stepped Gear Trace (Cyan, 0 -> curFrac)
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 1.35;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                const x = xOfFrac(pt.frac);
                const y = yGear(pt.gear);
                if (i === 0) ctx.moveTo(x, y);
                else {
                  ctx.lineTo(x, yGear(samples[i - 1]!.gear));
                  ctx.lineTo(x, y);
                }
              }
              ctx.lineTo(curX, yGear(liveSample.gear));
              ctx.stroke();

              // 5. Live DRS Active Strip (0 -> curFrac)
              ctx.fillStyle = '#22c55e';
              const stepW = plotW / Math.max(1, n - 1) + 0.8;
              for (let i = 0; i <= maxIdx; i += 1) {
                if (samples[i]!.drsOpen) {
                  ctx.fillRect(xOfFrac(samples[i]!.frac), drsTop + 1.5, stepW, drsH - 3);
                }
              }

              // 6. Live Speed Trace (Crisp Team/White Stroke, 0 -> curFrac)
              ctx.strokeStyle = curCar.teamColor || '#f4f4f5';
              ctx.lineWidth = 1.85;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                const pt = samples[i]!;
                if (i === 0) ctx.moveTo(xOfFrac(pt.frac), ySpeed(pt.speedKph));
                else ctx.lineTo(xOfFrac(pt.frac), ySpeed(pt.speedKph));
              }
              ctx.lineTo(curX, ySpeed(liveSample.speedKph));
              ctx.stroke();
            }

            // Live 60fps Vertical Playhead & Glowing Channel Dots
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(curX, speedTop);
            ctx.lineTo(curX, drsTop + drsH);
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(curX, ySpeed(liveSample.speedKph), 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#22c55e';
            ctx.beginPath();
            ctx.arc(curX, yPed(liveSample.throttlePct), 2.4, 0, Math.PI * 2);
            ctx.fill();

            // Optional Hover Inspection Cursor
            if (hoverFracRef.current !== null) {
              const hx = xOfFrac(hoverFracRef.current);
              ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 2]);
              ctx.beginPath();
              ctx.moveTo(hx, speedTop);
              ctx.lineTo(hx, drsTop + drsH);
              ctx.stroke();
              ctx.setLineDash([]);
            }

            // Distance X-axis Labels
            ctx.fillStyle = '#71717a';
            ctx.font = '7.5px monospace';
            for (const f of [0, 0.25, 0.5, 0.75, 1]) {
              ctx.textAlign = f === 0 ? 'left' : f === 1 ? 'right' : 'center';
              ctx.fillText(`${Math.round(f * curProf.lengthM)}m`, padL + f * plotW, H - 3);
            }

            ctx.restore();
          }
        }

        // Decoupled 10 Hz React state sync for crisp, smooth, non-blurring tabular numbers
        if (now - lastUiSyncMs >= 100) {
          lastUiSyncMs = now;
          setLivePhys({
            ...phys,
            corners: {
              FL: { ...phys.corners.FL },
              FR: { ...phys.corners.FR },
              RL: { ...phys.corners.RL },
              RR: { ...phys.corners.RR },
            },
          });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open]);

  const handleSelectSubMode = useCallback((mode: SubsystemOverlayMode) => {
    setSubMode(mode);
    if (mode === 'aero') setDrawerTab('aero');
    else if (mode === 'pu') setDrawerTab('pu');
    else if (mode === 'tyre') setDrawerTab('tyre');
  }, []);

  if (!open || !car || !baseTelemetry || !livePhys) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const [flBase, frBase, rlBase, rrBase] = baseTelemetry.corners;
  const { FL: fl, FR: fr, RL: rl, RR: rr } = livePhys.corners;

  // Exact physics-based per-element wing Newtons (strictly quadratic in v^2, ZERO fake modulo jitter!)
  const fwHalf = livePhys.fwN * 0.5;
  const rwHalf = livePhys.rwN * 0.5;
  const aeroN = {
    flw: { endplate: Math.round(fwHalf * 0.10), flaps: Math.round(fwHalf * 0.40), mainplane: Math.round(fwHalf * 0.50) },
    frw: { endplate: Math.round(fwHalf * 0.10), flaps: Math.round(fwHalf * 0.40), mainplane: Math.round(fwHalf * 0.50) },
    rlw: { endplate: Math.round(rwHalf * 0.10), flaps: Math.round(rwHalf * 0.30), mainplane: Math.round(rwHalf * 0.60) },
    rrw: { endplate: Math.round(rwHalf * 0.10), flaps: Math.round(rwHalf * 0.30), mainplane: Math.round(rwHalf * 0.60) },
  };

  const inspectSample = hoverFrac !== null ? sampleLapProfile(lapProfile, hoverFrac) : null;
  const readoutDist = inspectSample ? inspectSample.distanceM : livePhys.distanceM;
  const readoutSpeed = inspectSample ? Math.round(inspectSample.speedKph) : Math.round(livePhys.speedKph);
  const readoutThr = inspectSample ? Math.round(inspectSample.throttlePct) : Math.round(livePhys.throttlePct);
  const readoutBrk = inspectSample ? Math.round(inspectSample.brakePct) : Math.round(livePhys.brakePct);
  const readoutGear = inspectSample ? inspectSample.gear : livePhys.gear;
  const readoutRpm = inspectSample ? inspectSample.rpm : Math.round(livePhys.rpm);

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

        {/* Integrated Subsystem Overlay Switcher right inside X-Ray Stage! */}
        <div className="apx-view-tabs" role="tablist" aria-label="三视图子系统叠加层">
          {([
            ['overview', '总览'],
            ['aero', '空力'],
            ['pu', '动力'],
            ['tyre', '胎温'],
          ] as Array<[SubsystemOverlayMode, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subMode === id}
              data-testid={`eng-sub-${id}`}
              onClick={() => handleSelectSubMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={`apx-viewport-wrap is-${viewMode}`}>
        {/* OFFICIAL PHOTOREALISTIC X-RAY RENDER LAYER */}
        {viewMode === 'front_triptych' && (
          <div className="apx-triptych-imgs">
            <img src="images/f1-xray-triptych-side.webp" alt="左前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side" />
            <img src="images/f1-xray-triptych-center.webp" alt="前翼与前双叉臂俯视 X-Ray" className="apx-xray-img is-trip-center" />
            <img src="images/f1-xray-triptych-side.webp" alt="右前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side is-mirror" />
          </div>
        )}
        {viewMode === 'front' && (
          <img src="images/f1-xray-front.webp" alt="2024 F1 正前视官方 X-Ray 渲染" className="apx-xray-img is-front" />
        )}
        {viewMode === 'top' && (
          <img src="images/f1-xray-top.webp" alt="2024 F1 顶视官方 X-Ray 透视蓝图" className="apx-xray-img is-top" />
        )}
        {viewMode === 'side' && (
          <img src="images/f1-xray-side.webp" alt="2024 F1 侧视官方 X-Ray 透视剖面" className="apx-xray-img is-side" />
        )}

        {/* INTEGRATED SUBSYSTEM OVERLAYS ON THE X-RAY */}
        <div className="apx-hud-overlay">
          {subMode === 'aero' ? (
            <>
              <div className="apx-callout" style={{ left: '3%', top: '8%' }}>
                <div className="apx-co-code">FRONT WING ({baseTelemetry.aero.frontWing.integrityPct}%)</div>
                <div className="apx-co-val">{Math.round(livePhys.fwN)} N</div>
                <div className="apx-co-lbl">FRH {livePhys.rideHeightFrontMm.toFixed(1)} mm</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', bottom: '8%', textAlign: 'right' }}>
                <div className="apx-co-code">VENTURI FLOOR ({baseTelemetry.aero.floor.integrityPct}%)</div>
                <div className="apx-co-val is-warm">{(livePhys.floorN / 1000).toFixed(2)} kN (56%)</div>
                <div className="apx-co-lbl">总下压力 {livePhys.totalDfKn.toFixed(2)} kN · 平衡 {livePhys.aeroBalanceFrontPct.toFixed(1)}%F</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '8%', textAlign: 'right' }}>
                <div className="apx-co-code">REAR WING · DRS {livePhys.drsOpenFactor > 0.5 ? 'OPEN' : 'CLOSED'}</div>
                <div className="apx-co-val">{Math.round(livePhys.rwN)} N</div>
                <div className="apx-co-lbl">RRH {livePhys.rideHeightRearMm.toFixed(1)} mm</div>
              </div>
              <div className="apx-callout" style={{ left: '3%', bottom: '8%' }}>
                <div className="apx-co-lbl">实时车速平方律 F = ½ρCₗAv²</div>
                <div className="apx-co-val">{Math.round(livePhys.speedKph)} km/h · {livePhys.latG >= 0 ? '+' : ''}{livePhys.latG.toFixed(1)}G</div>
              </div>
            </>
          ) : subMode === 'pu' ? (
            <>
              <div className="apx-callout" style={{ left: '3%', top: '8%' }}>
                <div className="apx-co-code">V6 ICE · {Math.round(livePhys.rpm)} RPM</div>
                <div className="apx-co-val">G{livePhys.gear} · {baseTelemetry.powerUnit.fuelFlowKgh} kg/h</div>
                <div className="apx-co-lbl">冷却液 {baseTelemetry.cooling.coolantTempC}°C · 机油 {baseTelemetry.cooling.oilTempC}°C</div>
              </div>
              <div className="apx-callout" style={{ left: '50%', top: '8%', transform: 'translateX(-50%)', textAlign: 'center' }}>
                <div className="apx-co-code">HYBRID ERS · SOC {baseTelemetry.ers.batterySocPct}%</div>
                <div className="apx-co-val is-warm">MGU-K {livePhys.mgukKw >= 0 ? '+' : ''}{Math.round(livePhys.mgukKw)} kW</div>
                <div className="apx-co-lbl">电池 {baseTelemetry.ers.batteryTempC}°C · 涡轮 {baseTelemetry.powerUnit.subsystems[1]!.primaryMetric}</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '8%', textAlign: 'right' }}>
                <div className="apx-co-code">GEARBOX &amp; FUEL</div>
                <div className="apx-co-val">{baseTelemetry.gearbox.oilTempC}°C · {baseTelemetry.fuel.remainingKg.toFixed(1)} kg</div>
                <div className="apx-co-lbl">散热余量 {baseTelemetry.cooling.coolingMarginC >= 0 ? `+${baseTelemetry.cooling.coolingMarginC}` : baseTelemetry.cooling.coolingMarginC}°C</div>
              </div>
            </>
          ) : subMode === 'tyre' || viewMode === 'top' ? (
            <>
              <div className="apx-callout" style={{ left: '3%', top: '12%' }}>
                <div className="apx-co-code">FL · 磨 {flBase.wearPct}%</div>
                <div className="apx-co-val is-warm">{Math.round(fl.outerC)}/{Math.round(fl.middleC)}/{Math.round(fl.innerC)}°</div>
                <div className="apx-co-lbl">CORE {fl.coreC.toFixed(1)}° · {fl.pressurePsi.toFixed(1)} psi · 刹 {Math.round(fl.brakeC)}°C</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '12%', textAlign: 'right' }}>
                <div className="apx-co-code">FR · 磨 {frBase.wearPct}%</div>
                <div className="apx-co-val is-warm">{Math.round(fr.innerC)}/{Math.round(fr.middleC)}/{Math.round(fr.outerC)}°</div>
                <div className="apx-co-lbl">CORE {fr.coreC.toFixed(1)}° · {fr.pressurePsi.toFixed(1)} psi · 刹 {Math.round(fr.brakeC)}°C</div>
              </div>
              <div className="apx-callout" style={{ left: '3%', bottom: '10%' }}>
                <div className="apx-co-code">RL · 磨 {rlBase.wearPct}%</div>
                <div className="apx-co-val is-warm">{Math.round(rl.outerC)}/{Math.round(rl.middleC)}/{Math.round(rl.innerC)}°</div>
                <div className="apx-co-lbl">CORE {rl.coreC.toFixed(1)}° · {rl.pressurePsi.toFixed(1)} psi · 刹 {Math.round(rl.brakeC)}°C</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', bottom: '10%', textAlign: 'right' }}>
                <div className="apx-co-code">RR · 磨 {rrBase.wearPct}%</div>
                <div className="apx-co-val is-warm">{Math.round(rr.innerC)}/{Math.round(rr.middleC)}/{Math.round(rr.outerC)}°</div>
                <div className="apx-co-lbl">CORE {rr.coreC.toFixed(1)}° · {rr.pressurePsi.toFixed(1)} psi · 刹 {Math.round(rr.brakeC)}°C</div>
              </div>
            </>
          ) : viewMode === 'front_triptych' ? (
            <>
              <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                <polyline points="118,36 270,36 335,36 420,36 420,145" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <polyline points="882,36 730,36 665,36 580,36 580,145" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="82" y1="255" x2="122" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="204" y1="255" x2="294" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="706" y1="255" x2="796" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                <line x1="878" y1="255" x2="918" y2="255" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
              </svg>

              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '12%', top: '24%' }}>FLW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '42%', top: '26%' }}>FLW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '58%', top: '26%' }}>FRW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '88%', top: '24%' }}>FRW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
              <span className={`apx-node ${fl.brakeC > 860 ? 'is-critical' : fl.brakeC > 720 ? 'is-caution' : 'is-ok'}`} style={{ left: '12%', top: '51%' }}>FLB<br />{fl.brakeC > 860 ? 'HOT' : 'OK'}</span>
              <span className={`apx-node ${statusCircleClass(flBase.tyreTone)}`} style={{ left: '37%', top: '52%' }}>FLT<br />{statusPillLabel(flBase.tyreTone)}</span>
              <span className={`apx-node ${statusCircleClass(frBase.tyreTone)}`} style={{ left: '63%', top: '52%' }}>FRT<br />{statusPillLabel(frBase.tyreTone)}</span>
              <span className={`apx-node ${fr.brakeC > 860 ? 'is-critical' : fr.brakeC > 720 ? 'is-caution' : 'is-ok'}`} style={{ left: '88%', top: '51%' }}>FRB<br />{fr.brakeC > 860 ? 'HOT' : 'OK'}</span>

              <div className="apx-callout" style={{ left: '22%', top: '4%' }}>
                <div className="apx-co-code">FLW</div>
                <div className="apx-co-lbl">ENDPLATE (N):</div>
                <div className="apx-co-val">{aeroN.flw.endplate}</div>
                <div className="apx-co-lbl">FLAPS (N):</div>
                <div className="apx-co-val">{aeroN.flw.flaps}</div>
                <div className="apx-co-lbl">MAINPLANE (N):</div>
                <div className="apx-co-val">{aeroN.flw.mainplane}</div>
              </div>
              <div className="apx-callout" style={{ right: '22%', top: '4%', textAlign: 'right' }}>
                <div className="apx-co-code">FRW</div>
                <div className="apx-co-lbl">ENDPLATE (N):</div>
                <div className="apx-co-val">{aeroN.frw.endplate}</div>
                <div className="apx-co-lbl">FLAPS (N):</div>
                <div className="apx-co-val">{aeroN.frw.flaps}</div>
                <div className="apx-co-lbl">MAINPLANE (N):</div>
                <div className="apx-co-val">{aeroN.frw.mainplane}</div>
              </div>
              <div className="apx-callout" style={{ left: '1%', top: '46%' }}>
                <div className="apx-co-code">FLB</div>
                <div className="apx-co-val is-hot">{Math.round(fl.brakeC)}°c</div>
              </div>
              <div className="apx-callout" style={{ left: '22%', top: '47%' }}>
                <div className="apx-co-code">FLT</div>
                <div className="apx-co-val is-warm">{Math.round(fl.middleC)}°c</div>
                <div className="apx-co-lbl">{fl.pressurePsi.toFixed(1)} psi</div>
              </div>
              <div className="apx-callout" style={{ right: '22%', top: '47%', textAlign: 'right' }}>
                <div className="apx-co-code">FRT</div>
                <div className="apx-co-val is-warm">{Math.round(fr.middleC)}°c</div>
                <div className="apx-co-lbl">{fr.pressurePsi.toFixed(1)} psi</div>
              </div>
              <div className="apx-callout" style={{ right: '1%', top: '46%', textAlign: 'right' }}>
                <div className="apx-co-code">FRB</div>
                <div className="apx-co-val is-hot">{Math.round(fr.brakeC)}°c</div>
              </div>
            </>
          ) : viewMode === 'front' ? (
            <>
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
              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '41%', top: '34%' }}>RRW<br />OK</span>
              <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '59%', top: '34%' }}>RLW<br />OK</span>
              <span className={`apx-node ${statusCircleClass(frBase.tyreTone)}`} style={{ left: '30%', top: '64%' }}>FRT<br />{Math.round(fr.middleC)}°</span>
              <span className={`apx-node ${statusCircleClass(baseTelemetry.ers.tone)}`} style={{ left: '41%', top: '61%' }}>ERS<br />{baseTelemetry.ers.batterySocPct}%</span>
              <span className="apx-node is-ok" style={{ left: '59%', top: '61%' }}>FLS<br />OK</span>
              <span className={`apx-node ${statusCircleClass(flBase.tyreTone)}`} style={{ left: '70%', top: '64%' }}>FLT<br />{Math.round(fl.middleC)}°</span>
              <div className="apx-front-botrow">
                <span><span className="apx-ok-pill is-ok">OK</span> <strong>RSP</strong></span>
                <span><strong>LSP</strong> <span className="apx-ok-pill is-ok">OK</span></span>
              </div>
            </>
          ) : (
            <>
              <div className="apx-callout" style={{ left: '3%', top: '8%' }}>
                <div className="apx-co-code">FRH {livePhys.rideHeightFrontMm.toFixed(1)} mm</div>
                <div className="apx-co-lbl">前翼 {Math.round(livePhys.fwN)} N · 平衡 {livePhys.aeroBalanceFrontPct.toFixed(1)}%F</div>
              </div>
              <div className="apx-callout" style={{ left: '50%', top: '8%', transform: 'translateX(-50%)', textAlign: 'center' }}>
                <div className="apx-co-code">V6 {Math.round(livePhys.rpm)} RPM · G{livePhys.gear}</div>
                <div className="apx-co-lbl">文丘里底板 {(livePhys.floorN / 1000).toFixed(2)} kN · ERS {baseTelemetry.ers.batterySocPct}%</div>
              </div>
              <div className="apx-callout" style={{ right: '3%', top: '8%', textAlign: 'right' }}>
                <div className="apx-co-code">RRH {livePhys.rideHeightRearMm.toFixed(1)} mm</div>
                <div className="apx-co-lbl">尾翼 {Math.round(livePhys.rwN)} N · DRS {livePhys.drsOpenFactor > 0.5 ? 'OPEN' : 'CLOSED'}</div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  const liveCanvasScopeEl = (
    <section className="eng-block" data-testid="eng-ers-panel">
      <div className="eng-block-head">
        <h3>60fps 逐圈实时遥测（新圈归零绘制 · 悬停查点）</h3>
        <div className="radar-mini-tools">
          <button
            type="button"
            className="fui-layer-btn"
            aria-pressed={showGhost}
            onClick={() => setShowGhost((v) => !v)}
          >
            参考虚线
          </button>
          <span className={`eng-badge is-${baseTelemetry.ers.tone}`}>
            ERS {baseTelemetry.ers.batterySocPct}% · {livePhys.mgukKw >= 0 ? `+${Math.round(livePhys.mgukKw)}` : Math.round(livePhys.mgukKw)}kW
          </span>
        </div>
      </div>

      <div className="atlas-lap-wrap">
        <div className="atlas-lap-readout">
          <span>
            {hoverFrac !== null ? '悬停' : '实时'} <strong>{readoutDist}m</strong>/{lapProfile.lengthM}m
          </span>
          <span style={{ color: '#f4f4f5' }}><strong>{readoutSpeed}</strong> km/h</span>
          <span style={{ color: '#22c55e' }}>油 <strong>{readoutThr}%</strong></span>
          <span style={{ color: '#ef4444' }}>刹 <strong>{readoutBrk > 0 ? `${readoutBrk}%` : '0%'}</strong></span>
          <span style={{ color: '#38bdf8' }}><strong>G{readoutGear}</strong></span>
          <span style={{ color: '#f59e0b' }}><strong>{readoutRpm}</strong> RPM</span>
        </div>
        <canvas
          ref={canvasRef}
          className="atlas-lap-canvas"
          data-testid="eng-live-telemetry-canvas"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 560;
            const frac = clamp((relX - 34) / (560 - 42), 0, 1);
            setHoverFrac(frac);
          }}
          onMouseLeave={() => setHoverFrac(null)}
        />
      </div>
    </section>
  );

  // ONE Compact Collapsible Tabbed Engineering Block (replaces 4 cluttered separate cards!)
  const compactDrawerEl = (
    <section className="eng-block" data-testid="eng-compact-drawer">
      <div className="eng-drawer-head">
        <div className="apx-view-tabs" role="tablist" aria-label="工程子系统折叠抽屉">
          <button
            type="button"
            role="tab"
            data-testid="eng-tab-tyre"
            aria-selected={drawerTab === 'tyre'}
            onClick={() => {
              setDrawerTab('tyre');
              setDrawerOpen(true);
            }}
          >
            红外胎温/制动
          </button>
          <button
            type="button"
            role="tab"
            data-testid="eng-tab-aero"
            aria-selected={drawerTab === 'aero'}
            onClick={() => {
              setDrawerTab('aero');
              setDrawerOpen(true);
            }}
          >
            空力/文丘里
          </button>
          <button
            type="button"
            role="tab"
            data-testid="eng-tab-pu"
            aria-selected={drawerTab === 'pu'}
            onClick={() => {
              setDrawerTab('pu');
              setDrawerOpen(true);
            }}
          >
            动力/ERS/冷却
          </button>
        </div>

        <button
          type="button"
          className="fui-layer-btn"
          data-testid="eng-drawer-toggle"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          {drawerOpen ? '折叠 ▴' : '展开 ▾'}
        </button>
      </div>

      {/* Always-on inline summary strip even when collapsed */}
      <div className="eng-drawer-kpis">
        <span style={{ color: compound.color }}>{compound.shortLabel}({car.tyreCompound})</span>
        <span>下压 {livePhys.totalDfKn.toFixed(1)}kN ({livePhys.aeroBalanceFrontPct.toFixed(1)}%F)</span>
        <span>前刹 {Math.round(fl.brakeC)}°C</span>
        <span>液/油 {baseTelemetry.cooling.coolantTempC}°/{baseTelemetry.cooling.oilTempC}°</span>
      </div>

      {drawerOpen && drawerTab === 'tyre' && (
        <div className="ir-tyre-grid" data-testid="eng-tyre-brake-panel">
          <RealIRCornerBlock id="FL" corner={fl} wearPct={flBase.wearPct} compound={car.tyreCompound} />
          <RealIRCornerBlock id="FR" corner={fr} wearPct={frBase.wearPct} compound={car.tyreCompound} />
          <RealIRCornerBlock id="RL" corner={rl} wearPct={rlBase.wearPct} compound={car.tyreCompound} />
          <RealIRCornerBlock id="RR" corner={rr} wearPct={rrBase.wearPct} compound={car.tyreCompound} />
        </div>
      )}

      {drawerOpen && drawerTab === 'aero' && (
        <div className="eng-col" data-testid="eng-aero-panel">
          {[
            { part: baseTelemetry.aero.frontWing, liveVal: `${Math.round(livePhys.fwN)} N (18%)` },
            { part: baseTelemetry.aero.floor, liveVal: `${(livePhys.floorN / 1000).toFixed(2)} kN (56%)` },
            { part: baseTelemetry.aero.rearWing, liveVal: `${Math.round(livePhys.rwN)} N · DRS ${livePhys.drsOpenFactor > 0.5 ? '开' : '关'}` },
          ].map(({ part, liveVal }) => (
            <div key={part.code} className={`eng-sub-row is-${part.tone}`}>
              <div className="eng-sub-top">
                <strong>{part.code} · {part.label}</strong>
                <span className="mono">{liveVal} · 完好 {part.integrityPct}%</span>
              </div>
              <div className="eng-bar-track">
                <div className={`eng-bar-fill is-${part.tone}`} style={{ width: `${part.integrityPct}%` }} />
              </div>
            </div>
          ))}
          <div className="eng-kv-row">
            <span>实时离地高度（前 / 后）</span>
            <strong>{livePhys.rideHeightFrontMm.toFixed(1)} mm / {livePhys.rideHeightRearMm.toFixed(1)} mm</strong>
          </div>
        </div>
      )}

      {drawerOpen && drawerTab === 'pu' && (
        <div className="eng-col" data-testid="eng-pu-panel">
          <div className="eng-two-col">
            {baseTelemetry.powerUnit.subsystems.map((sub) => (
              <div key={sub.code} className={`eng-sub-row is-${sub.tone}`}>
                <div className="eng-sub-top">
                  <strong>{sub.code}</strong>
                  <strong className="mono">
                    {sub.code === 'ICE'
                      ? `${Math.round(livePhys.rpm)} RPM`
                      : sub.code === 'MGU-K'
                        ? `${livePhys.mgukKw >= 0 ? '+' : ''}${Math.round(livePhys.mgukKw)} kW`
                        : sub.primaryMetric}
                  </strong>
                </div>
                <div className="eng-kv-row">
                  <span>寿 {sub.healthPct}%</span>
                  <strong className={`eng-tone-${sub.tone}`}>{sub.tempC}°C</strong>
                </div>
              </div>
            ))}
          </div>
          <div className="eng-kv-row">
            <span>变速箱油温 / 冷却液 / 剩油</span>
            <strong>{baseTelemetry.gearbox.oilTempC}°C · {baseTelemetry.cooling.coolantTempC}°C · {baseTelemetry.fuel.remainingKg.toFixed(1)}kg</strong>
          </div>
        </div>
      )}
    </section>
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
            <span className={`fui-rail-tag is-${baseTelemetry.masterTone}`}>
              TELEMETRY X-RAY // {statusPillLabel(baseTelemetry.masterTone)}
            </span>
            <span>#{car.driverNumber} {car.driverCode} P{car.position}</span>
            <span>L{observation.leaderLap}/{observation.scheduledLaps} S{car.sectorIndex}</span>
          </div>
          <div className="fui-rail-right">
            <span>{Math.round(livePhys.speedKph)} KM/H · G{livePhys.gear} · {formatRaceClock(observation.raceClock.elapsedMs)}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>F1 赛车官方三视图 X-Ray 实时诊断</h2>
            <span className="fui-overlay-subtitle">
              下压力 {livePhys.totalDfKn.toFixed(1)} kN ({livePhys.aeroBalanceFrontPct.toFixed(1)}%F) · {baseTelemetry.masterSummary}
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
          {expanded ? (
            <div className="apx-expanded-grid">
              <div className="apx-left-col">
                {xrayStageEl}
                {liveCanvasScopeEl}
              </div>
              <div className="apx-right-col">{compactDrawerEl}</div>
            </div>
          ) : (
            <div className="eng-col">
              {xrayStageEl}
              {liveCanvasScopeEl}
              {compactDrawerEl}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
