import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  prevObservation: PlayerObservation | null;
  lastTickWallMs: number;
  tickIntervalMs: number;
  paused: boolean;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  onSelectDriver: (driverId: string) => void;
  onClose: () => void;
}

type EngineeringViewMode = 'front_triptych' | 'front' | 'top' | 'side';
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

function interpolateLoopProgress(prev01: number, next01: number, alpha: number): number {
  let diff = next01 - prev01;
  if (diff < -0.5) diff += 1;
  else if (diff > 0.5) diff -= 1;
  return (((prev01 + diff * alpha) % 1) + 1) % 1;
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

function irTyreColor(tempC: number, compound: TyreCompound): string {
  const { optMin, optMax } = COMPOUND_OPT_WINDOW[compound];
  if (tempC < optMin - 16) return '#1d4ed8';
  if (tempC < optMin - 6) return '#0891b2';
  if (tempC < optMin) return '#22c55e';
  if (tempC <= optMax) return '#84cc16';
  if (tempC <= optMax + 9) return '#facc15';
  if (tempC <= optMax + 18) return '#f97316';
  return '#ef4444';
}

function brakeNodeClass(tempC: number): string {
  if (tempC >= 780) return 'is-critical';
  if (tempC >= 600) return 'is-caution';
  return 'is-ok';
}

function brakeNodeText(tempC: number): string {
  if (tempC >= 780) return 'HOT';
  if (tempC >= 600) return 'WRM';
  return 'OK';
}

/** Step brake & tyre thermal ODEs by simulated race seconds `dtSim` so 1x..20x all match real corner physics! */
function stepThermalPhysics(
  corners: Record<CornerId, CornerPhysicsState>,
  dtSim: number,
  speedKph: number,
  throttlePct: number,
  brakePct: number,
  latG: number,
  longG: number,
  mgukKw: number,
  _airT: number,
  trackT: number,
  wetness: number,
  compound: TyreCompound,
  tyreTemperatureNorm: number,
): void {
  if (dtSim <= 0) return;
  // Sub-step if high sim speed (e.g. 10x/20x) so braking spikes are NEVER skipped!
  const steps = Math.max(1, Math.min(8, Math.ceil(dtSim / 0.12)));
  const h = dtSim / steps;
  const vMs = speedKph / 3.6;
  const win = COMPOUND_OPT_WINDOW[compound];
  const targetCoreBase = clamp(
    win.optMin + (tyreTemperatureNorm - 0.45) * (win.optMax - win.optMin + 12) - wetness * 10,
    win.optMin - 20,
    win.optMax + 20,
  );
  // Couple braking heat directly to BOTH longitudinal deceleration AND hydraulic brake % so every red spike heats discs!
  const brakeDecel = Math.max(-longG * 9.81, (brakePct / 100) * 44);
  const mgukHarvestW = Math.max(0, -mgukKw) * 1000;

  const specs: Array<{ id: CornerId; isFront: boolean; isLeft: boolean; camberBias: number }> = [
    { id: 'FL', isFront: true, isLeft: true, camberBias: 5.2 },
    { id: 'FR', isFront: true, isLeft: false, camberBias: 4.9 },
    { id: 'RL', isFront: false, isLeft: true, camberBias: 3.5 },
    { id: 'RR', isFront: false, isLeft: false, camberBias: 3.3 },
  ];

  for (let step = 0; step < steps; step += 1) {
    for (const spec of specs) {
      const c = corners[spec.id];
      const axleShare = spec.isFront ? 0.58 : 0.42;
      const totalBrakePowerW = 798 * Math.max(18, vMs) * brakeDecel * axleShare;
      const mechWheelW = Math.max(0, (spec.isFront ? totalBrakePowerW : totalBrakePowerW - mgukHarvestW) * 0.5);
      // Realistic Brembo C/C disc physics: cruises 330–420°C on straights (rim/duct thermal retention),
      // spikes sharply to 780–960°C in heavy braking zones, then radiates & cools exponentially!
      const floorTemp = spec.isFront ? 335 - wetness * 45 : 295 - wetness * 40;
      const dTHeat = mechWheelW / 1380;
      const tK = c.brakeC + 273.15;
      const tFloorK = floorTemp + 273.15;
      const dTConv = (0.048 + 0.0012 * Math.pow(Math.max(1, vMs), 0.8) + wetness * 0.025) * (c.brakeC - floorTemp);
      const dTRad = c.brakeC > floorTemp ? 2.1e-11 * (Math.pow(tK, 4) - Math.pow(tFloorK, 4)) : 0;
      c.brakeC = clamp(c.brakeC + (dTHeat - dTConv - dTRad) * h, floorTemp - 15, 1020);

      // Slow Core ODE (~0.15-0.3°C/s)
      const cornerCoreTarget = targetCoreBase + (spec.isFront ? 1.4 : -1.0) + (spec.isLeft ? 0.7 : -0.4);
      c.coreC += (cornerCoreTarget - c.coreC) * (1 - Math.exp(-h * 0.08));

      // Fast Surface O/M/I ODE driven by real cornering lateral G & braking/traction
      const isOutside = (latG > 0 && spec.isLeft) || (latG < 0 && !spec.isLeft);
      const latLoad = Math.abs(latG) * (isOutside ? 1.38 : 0.50);
      const brakeLoad = spec.isFront ? (brakePct / 100) * (vMs / 60) : 0;
      const tractionLoad = !spec.isFront ? (throttlePct / 100) * (vMs < 55 ? 1.15 : 0.35) : 0;

      const targetOuter = c.coreC - 2.4 + latLoad * latLoad * 1.1 + brakeLoad * 6.0 + tractionLoad * 3.0 - (vMs / 95) * 3.2;
      const targetMid = c.coreC + 0.6 + latLoad * latLoad * 0.75 + brakeLoad * 9.0 + tractionLoad * 6.5 - (vMs / 95) * 2.4;
      const targetInner = c.coreC + spec.camberBias + latLoad * latLoad * 0.50 + brakeLoad * 8.0 + tractionLoad * 5.5 - (vMs / 95) * 1.8;

      const kSurf = 1 - Math.exp(-h * 0.75);
      c.outerC = clamp(c.outerC + (targetOuter - c.outerC) * kSurf, trackT - 2, win.optMax + 28);
      c.middleC = clamp(c.middleC + (targetMid - c.middleC) * kSurf, trackT - 2, win.optMax + 30);
      c.innerC = clamp(c.innerC + (targetInner - c.innerC) * kSurf, trackT - 2, win.optMax + 32);

      const basePsi = spec.isFront ? win.baseFrontPsi : win.baseRearPsi;
      const targetPsi = clamp(basePsi + (c.coreC - win.optMin) * 0.042, 18.4, 27.4);
      c.pressurePsi += (targetPsi - c.pressurePsi) * (1 - Math.exp(-h * 0.25));
    }
  }
}

/** Pre-warm brake & tyre ODE along the preceding 15% of the lap so opening mid-corner immediately shows true temps! */
function createInitialPhysics(
  car: CarStandingView,
  profile: LapTelemetryProfile,
  obs: PlayerObservation,
): LivePhysicsSnapshot {
  const frac = clamp(car.lapProgressNorm, 0, 0.999);
  const win = COMPOUND_OPT_WINDOW[car.tyreCompound];
  const baseCore = clamp(win.optMin + (car.tyreTemperatureNorm - 0.45) * 24, win.optMin - 18, win.optMax + 18);
  const makeCorner = (isRear: boolean, camberBias: number): CornerPhysicsState => {
    const coreC = baseCore + (isRear ? -1.4 : 1.0);
    const psi = (isRear ? win.baseRearPsi : win.baseFrontPsi) + (coreC - win.optMin) * 0.038;
    return {
      outerC: coreC - 2.4,
      middleC: coreC + 0.5,
      innerC: coreC + camberBias,
      coreC,
      brakeC: isRear ? 355 : 405,
      pressurePsi: clamp(psi, 18.5, 27.2),
    };
  };
  const corners: Record<CornerId, CornerPhysicsState> = {
    FL: makeCorner(false, 5.2),
    FR: makeCorner(false, 4.9),
    RL: makeCorner(true, 3.5),
    RR: makeCorner(true, 3.3),
  };

  // Pre-warm thermal state over the last 16% of the circuit (~14s of real track history!)
  const wetness = obs.track.sectorWetness[car.sectorIndex - 1] ?? obs.track.avgWetness;
  const warmSamples = 28;
  for (let i = warmSamples; i >= 0; i -= 1) {
    const wf = (((frac - (i / warmSamples) * 0.16) % 1) + 1) % 1;
    const ws = sampleLapProfile(profile, wf);
    const mguk = ws.brakePct > 15 ? -115 : ws.throttlePct > 85 ? 90 : 0;
    stepThermalPhysics(
      corners,
      0.52,
      ws.speedKph,
      ws.throttlePct,
      ws.brakePct,
      ws.latG,
      ws.longG,
      mguk,
      obs.weather.airTempC,
      obs.weather.trackTempC,
      wetness,
      car.tyreCompound,
      car.tyreTemperatureNorm,
    );
  }

  const s = sampleLapProfile(profile, frac);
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
    corners,
  };
}

/** Mini 3-zone mirrored IR tread bar embedded directly in Top-Down X-Ray callouts */
function MiniIrStrip({
  corner,
  isRight,
  compound,
}: {
  corner: CornerPhysicsState;
  isRight: boolean;
  compound: TyreCompound;
}) {
  const zones = isRight
    ? ([['I', corner.innerC], ['M', corner.middleC], ['O', corner.outerC]] as const)
    : ([['O', corner.outerC], ['M', corner.middleC], ['I', corner.innerC]] as const);
  return (
    <div className="apx-mini-ir">
      {zones.map(([tag, val]) => (
        <span key={tag} style={{ background: irTyreColor(val, compound) }}>{tag}</span>
      ))}
    </div>
  );
}

/** APXGP F1-Movie Style Vertical Segmented Telemetry Column Bar (竖向柱状图) */
function VerticalTelemetryBar({
  label,
  valueText,
  pct,
  color,
}: {
  label: string;
  valueText: string;
  pct: number;
  color: string;
}) {
  const fillPct = clamp(Math.round(pct), 4, 100);
  return (
    <div className="apx-vbar-item">
      <div className="apx-vbar-val">{valueText}</div>
      <div className="apx-vbar-track">
        <div className="apx-vbar-fill" style={{ height: `${fillPct}%`, background: color }} />
      </div>
      <div className="apx-vbar-lbl">{label}</div>
    </div>
  );
}

export function CarEngineeringModal({
  open,
  observation,
  prevObservation,
  lastTickWallMs,
  tickIntervalMs,
  paused,
  playerDriverIds,
  selectedDriverId,
  onSelectDriver,
  onClose,
}: CarEngineeringModalProps) {
  const [expanded, setExpanded] = useState(false);
  const [viewMode, setViewMode] = useState<EngineeringViewMode>('front_triptych');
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

  // Refs locked 1:1 to TrackMap interpolation props (exact same frame as TrackMap car dot!)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const syncPropsRef = useRef({
    observation,
    prevObservation,
    lastTickWallMs,
    tickIntervalMs,
    paused,
    car,
    lapProfile,
    baseTelemetry,
    showGhost,
    hoverFrac,
  });
  syncPropsRef.current = {
    observation,
    prevObservation,
    lastTickWallMs,
    tickIntervalMs,
    paused,
    car,
    lapProfile,
    baseTelemetry,
    showGhost,
    hoverFrac,
  };

  const physicsRef = useRef<LivePhysicsSnapshot | null>(null);
  const lastDriverRef = useRef<string>(car?.driverId ?? '');
  const lastExactFracRef = useRef<number>(car?.lapProgressNorm ?? 0);
  const [livePhys, setLivePhys] = useState<LivePhysicsSnapshot | null>(() =>
    car ? createInitialPhysics(car, lapProfile, observation) : null,
  );

  // Reset thermal pre-warm cleanly when switching driver
  useEffect(() => {
    if (!car || lastDriverRef.current === car.driverId) return;
    lastDriverRef.current = car.driverId;
    lastExactFracRef.current = car.lapProgressNorm;
    const init = createInitialPhysics(car, lapProfile, observation);
    physicsRef.current = init;
    setLivePhys(init);
  }, [car, lapProfile, observation]);

  // 60fps TrackMap-Locked Physics ODE + Progressive Left-to-Right Telemetry Canvas Loop
  useEffect(() => {
    if (!open || !syncPropsRef.current.car) return;
    if (!physicsRef.current) {
      physicsRef.current = createInitialPhysics(
        syncPropsRef.current.car,
        syncPropsRef.current.lapProfile,
        syncPropsRef.current.observation,
      );
      lastExactFracRef.current = syncPropsRef.current.car.lapProgressNorm;
    }

    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastUiSyncMs = 0;

    const tick = (now: number) => {
      const dtWall = clamp((now - lastFrameMs) / 1000, 0.001, 0.05);
      lastFrameMs = now;

      const {
        observation: curObs,
        prevObservation: prevObs,
        lastTickWallMs: tickStartMs,
        tickIntervalMs: tickDurMs,
        paused: isPaused,
        car: curCar,
        lapProfile: curProf,
        baseTelemetry: curBase,
        showGhost: ghostOn,
        hoverFrac: hFrac,
      } = syncPropsRef.current;

      const phys = physicsRef.current;

      if (curCar && curObs && curProf && curBase && phys) {
        // EXACT SAME interpolation formula as TrackMap.tsx -> 100% frame-locked with the car dot on the circuit!
        const prevCar = prevObs?.cars.find((c) => c.driverId === curCar.driverId) ?? curCar;
        const alpha = isPaused ? 1 : clamp((now - tickStartMs) / Math.max(16, tickDurMs), 0, 1);
        const exactFrac =
          curCar.path === 'track'
            ? interpolateLoopProgress(prevCar.lapProgressNorm, curCar.lapProgressNorm, alpha)
            : curCar.lapProgressNorm;

        // Calculate real simulated elapsed seconds from actual track distance covered this frame!
        let dFrac = exactFrac - lastExactFracRef.current;
        if (dFrac < -0.5) dFrac += 1; // crossed start/finish line into new lap!
        if (dFrac < 0 || dFrac > 0.25) dFrac = 0;
        lastExactFracRef.current = exactFrac;

        const inPit = curCar.path !== 'track';
        const sample = sampleLapProfile(curProf, exactFrac);
        const targetSpeed = inPit ? (curCar.path === 'pit_box' ? 0 : 80) : sample.speedKph;
        const targetThrottle = inPit ? (curCar.path === 'pit_box' ? 0 : 26) : sample.throttlePct;
        const targetBrake = inPit ? 0 : sample.brakePct;
        const targetDrs = !inPit && (curCar.drsActive || sample.drsOpen) ? 1 : 0;

        // Smooth continuous kinematics coupled 1:1 to TrackMap position
        const kFast = 1 - Math.exp(-dtWall * 18);
        const kDrs = 1 - Math.exp(-dtWall * 15);
        phys.frac = exactFrac;
        phys.distanceM = Math.round(exactFrac * curProf.lengthM);
        phys.speedKph += (targetSpeed - phys.speedKph) * kFast;
        phys.throttlePct += (targetThrottle - phys.throttlePct) * kFast;
        phys.brakePct += (targetBrake - phys.brakePct) * kFast;
        phys.latG += (sample.latG - phys.latG) * kFast;
        phys.longG += (sample.longG - phys.longG) * kFast;
        phys.drsOpenFactor += (targetDrs - phys.drsOpenFactor) * kDrs;
        phys.gear = inPit && curCar.path === 'pit_box' ? 0 : sample.gear;
        phys.rpm += (sample.rpm - phys.rpm) * (1 - Math.exp(-dtWall * 20));

        // Exact Quadratic Aerodynamic Downforce F = 0.5 * rho * ClA * v^2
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

        const targetMguk =
          inPit
            ? 0
            : phys.brakePct > 15
              ? -120 * clamp(phys.brakePct / 70, 0.35, 1)
              : phys.throttlePct > 82 && curCar.ersEnergyPct > 6
                ? (curCar.ersMode === 'harvest' ? -45 : curCar.ersMode === 'deploy' ? 120 : 88)
                : 0;
        phys.mgukKw += (targetMguk - phys.mgukKw) * (1 - Math.exp(-dtWall * 10));

        // Integrate Thermal ODE in TRUE simulated race seconds (works identically at 1x, 2x, 5x, 10x, 20x!)
        const distCoveredM = dFrac * curProf.lengthM;
        const dtSim = isPaused ? 0 : clamp(distCoveredM / Math.max(22, vMs), 0, 1.5);
        const wetness = curObs.track.sectorWetness[curCar.sectorIndex - 1] ?? curObs.track.avgWetness;
        stepThermalPhysics(
          phys.corners,
          dtSim,
          phys.speedKph,
          phys.throttlePct,
          phys.brakePct,
          phys.latG,
          phys.longG,
          phys.mgukKw,
          curObs.weather.airTempC,
          curObs.weather.trackTempC,
          wetness,
          curCar.tyreCompound,
          curCar.tyreTemperatureNorm,
        );

        // Draw 60fps HiDPI Progressive Left-to-Right Telemetry Canvas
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

            ctx.fillStyle = '#09090b';
            ctx.fillRect(0, 0, W, H);

            ctx.fillStyle = 'rgba(34, 197, 94, 0.06)';
            for (const [sF, eF] of curProf.drsRanges) {
              ctx.fillRect(padL + sF * plotW, speedTop, Math.max(4, (eF - sF) * plotW), drsTop + drsH - speedTop);
            }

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
            ctx.fillText(`SPEED (km/h) · ${curCar.driverCode} · TRACK-LOCKED 60FPS`, padL + 4, speedTop + 9);
            ctx.fillText('THROTTLE / HYDRAULIC BRAKE (%)', padL + 4, pedTop + 9);
            ctx.fillText('RPM SAWTOOTH & GEAR (1–8)', padL + 4, rpmTop + 9);

            const samples = curProf.samples;
            const n = samples.length;
            const xOfFrac = (f: number) => padL + clamp(f, 0, 1) * plotW;
            const ySpeed = (kph: number) => speedTop + speedH - clamp((kph - 40) / 310, 0, 1) * speedH;
            const yPed = (pct: number) => pedTop + pedH - clamp(pct / 100, 0, 1) * pedH;
            const yRpm = (r: number) => rpmTop + rpmH - clamp((r - 8200) / 4400, 0, 1) * rpmH;
            const yGear = (g: number) => rpmTop + rpmH - clamp((g - 1) / 7, 0, 1) * rpmH;

            if (ghostOn) {
              ctx.save();
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
              ctx.lineWidth = 1;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              for (let i = 0; i < n; i += 1) {
                const pt = samples[i]!;
                if (i === 0) ctx.moveTo(xOfFrac(pt.frac), ySpeed(pt.speedKph));
                else ctx.lineTo(xOfFrac(pt.frac), ySpeed(pt.speedKph));
              }
              ctx.stroke();
              ctx.restore();
            }

            const curFrac = phys.frac;
            const maxIdx = Math.floor(curFrac * (n - 1));
            const liveSample = sampleLapProfile(curProf, curFrac);
            const curX = xOfFrac(curFrac);

            if (curFrac > 0.002) {
              ctx.fillStyle = 'rgba(239, 68, 68, 0.38)';
              ctx.beginPath();
              ctx.moveTo(xOfFrac(0), pedTop + pedH);
              for (let i = 0; i <= maxIdx; i += 1) ctx.lineTo(xOfFrac(samples[i]!.frac), yPed(samples[i]!.brakePct));
              ctx.lineTo(curX, yPed(liveSample.brakePct));
              ctx.lineTo(curX, pedTop + pedH);
              ctx.closePath();
              ctx.fill();

              ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
              ctx.beginPath();
              ctx.moveTo(xOfFrac(0), pedTop + pedH);
              for (let i = 0; i <= maxIdx; i += 1) ctx.lineTo(xOfFrac(samples[i]!.frac), yPed(samples[i]!.throttlePct));
              ctx.lineTo(curX, yPed(liveSample.throttlePct));
              ctx.lineTo(curX, pedTop + pedH);
              ctx.closePath();
              ctx.fill();

              ctx.strokeStyle = '#22c55e';
              ctx.lineWidth = 1.45;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                if (i === 0) ctx.moveTo(xOfFrac(samples[i]!.frac), yPed(samples[i]!.throttlePct));
                else ctx.lineTo(xOfFrac(samples[i]!.frac), yPed(samples[i]!.throttlePct));
              }
              ctx.lineTo(curX, yPed(liveSample.throttlePct));
              ctx.stroke();

              ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
              ctx.lineWidth = 1.15;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                if (i === 0) ctx.moveTo(xOfFrac(samples[i]!.frac), yRpm(samples[i]!.rpm));
                else ctx.lineTo(xOfFrac(samples[i]!.frac), yRpm(samples[i]!.rpm));
              }
              ctx.lineTo(curX, yRpm(liveSample.rpm));
              ctx.stroke();

              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 1.35;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                const x = xOfFrac(samples[i]!.frac);
                const y = yGear(samples[i]!.gear);
                if (i === 0) ctx.moveTo(x, y);
                else {
                  ctx.lineTo(x, yGear(samples[i - 1]!.gear));
                  ctx.lineTo(x, y);
                }
              }
              ctx.lineTo(curX, yGear(liveSample.gear));
              ctx.stroke();

              ctx.fillStyle = '#22c55e';
              const stepW = plotW / Math.max(1, n - 1) + 0.8;
              for (let i = 0; i <= maxIdx; i += 1) {
                if (samples[i]!.drsOpen) ctx.fillRect(xOfFrac(samples[i]!.frac), drsTop + 1.5, stepW, drsH - 3);
              }

              ctx.strokeStyle = curCar.teamColor || '#f4f4f5';
              ctx.lineWidth = 1.85;
              ctx.beginPath();
              for (let i = 0; i <= maxIdx; i += 1) {
                if (i === 0) ctx.moveTo(xOfFrac(samples[i]!.frac), ySpeed(samples[i]!.speedKph));
                else ctx.lineTo(xOfFrac(samples[i]!.frac), ySpeed(samples[i]!.speedKph));
              }
              ctx.lineTo(curX, ySpeed(liveSample.speedKph));
              ctx.stroke();
            }

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(curX, speedTop);
            ctx.lineTo(curX, drsTop + drsH);
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(curX, ySpeed(liveSample.speedKph), 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = liveSample.brakePct > 15 ? '#ef4444' : '#22c55e';
            ctx.beginPath();
            ctx.arc(curX, yPed(liveSample.brakePct > 15 ? liveSample.brakePct : liveSample.throttlePct), 2.5, 0, Math.PI * 2);
            ctx.fill();

            if (hFrac !== null) {
              const hx = xOfFrac(hFrac);
              ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 2]);
              ctx.beginPath();
              ctx.moveTo(hx, speedTop);
              ctx.lineTo(hx, drsTop + drsH);
              ctx.stroke();
              ctx.setLineDash([]);
            }

            ctx.fillStyle = '#71717a';
            ctx.font = '7.5px monospace';
            for (const f of [0, 0.25, 0.5, 0.75, 1]) {
              ctx.textAlign = f === 0 ? 'left' : f === 1 ? 'right' : 'center';
              ctx.fillText(`${Math.round(f * curProf.lengthM)}m`, padL + f * plotW, H - 3);
            }

            ctx.restore();
          }
        }

        // Decoupled 10 Hz numeric HUD update so text reads cleanly without blur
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

  if (!open || !car || !baseTelemetry || !livePhys) return null;

  const compound = COMPOUND_META[car.tyreCompound];
  const [flBase, frBase, rlBase, rrBase] = baseTelemetry.corners;
  const { FL: fl, FR: fr, RL: rl, RR: rr } = livePhys.corners;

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

  const drsLabel = livePhys.drsOpenFactor > 0.5 ? 'OPEN' : 'CLOSED';

  return (
    <div
      className={`fui-dock-host ${expanded ? 'is-expanded' : ''}`}
      data-testid="car-engineering-modal"
      role="dialog"
      aria-modal="false"
      aria-label="赛车监控"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag is-${baseTelemetry.masterTone}`}>
              TELEMETRY X-RAY // {statusPillLabel(baseTelemetry.masterTone)}
            </span>
            <span>#{car.driverNumber} {car.driverCode} P{car.position}</span>
            <span style={{ color: compound.color }}>{compound.shortLabel}({car.tyreCompound})</span>
            <span>L{observation.leaderLap}/{observation.scheduledLaps} S{car.sectorIndex}</span>
          </div>
          <div className="fui-rail-right">
            <span>{Math.round(livePhys.speedKph)} KM/H · G{livePhys.gear} · {formatRaceClock(observation.raceClock.elapsedMs)}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>赛车监控</h2>
            <span className="fui-overlay-subtitle">
              总下压 {livePhys.totalDfKn.toFixed(1)} kN ({livePhys.aeroBalanceFrontPct.toFixed(1)}%F) · 前碳陶刹车盘 {Math.round(fl.brakeC)}°C · ERS {baseTelemetry.ers.batterySocPct}%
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
          <div className="eng-col">
            {/* ==================== HERO: ALL 4 OFFICIAL APXGP X-RAY BLUEPRINTS WITH INTEGRATED LEADER-LINE TELEMETRY ==================== */}
            <div className="apx-stage" data-testid="car-engineering-cad">
              <div className="apx-stage-topbar">
                <div className="apx-view-tabs" role="tablist" aria-label="官方三视图 X-Ray 诊断视角">
                  {([
                    ['front_triptych', '前部三联'],
                    ['front', '正前视图'],
                    ['top', '顶视透视 · 全车空力/胎温'],
                    ['side', '侧视剖面 · 动力/ERS/冷却'],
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
                <span className="eng-block-meta mono">
                  {Math.round(livePhys.speedKph)} km/h · {livePhys.latG >= 0 ? '+' : ''}{livePhys.latG.toFixed(1)}G
                </span>
              </div>

              <div className={`apx-viewport-wrap is-${viewMode}`}>
                {/* ==================== VIEW 1: FRONT TRIPTYCH (ZERO OVERLAP!) ==================== */}
                {viewMode === 'front_triptych' && (
                  <>
                    <div className="apx-triptych-imgs">
                      <img src="images/f1-xray-triptych-side.webp" alt="左前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side" />
                      <img src="images/f1-xray-triptych-center.webp" alt="前翼与前双叉臂俯视 X-Ray" className="apx-xray-img is-trip-center" />
                      <img src="images/f1-xray-triptych-side.webp" alt="右前轮与前翼侧视 X-Ray" className="apx-xray-img is-trip-side is-mirror" />
                    </div>
                    <div className="apx-hud-overlay">
                      <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                        <polyline points="120,38 220,38 420,38 420,132" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <polyline points="880,38 780,38 580,38 580,132" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        {/* Clean downward brake leader lines — ZERO overlap with wheel nodes! */}
                        <polyline points="120,278 120,352 92,352" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <polyline points="880,278 880,352 908,352" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <line x1="255" y1="260" x2="352" y2="260" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <line x1="648" y1="260" x2="745" y2="260" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                      </svg>

                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '12%', top: '23%' }}>FLW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '42%', top: '26%' }}>FLW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '58%', top: '26%' }}>FRW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '88%', top: '23%' }}>FRW<br />{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>

                      <span className={`apx-node ${brakeNodeClass(fl.brakeC)}`} style={{ left: '12%', top: '51%' }}>FLB<br />{brakeNodeText(fl.brakeC)}</span>
                      <span className={`apx-node ${statusCircleClass(flBase.tyreTone)}`} style={{ left: '37%', top: '52%' }}>FLT<br />{statusPillLabel(flBase.tyreTone)}</span>
                      <span className={`apx-node ${statusCircleClass(frBase.tyreTone)}`} style={{ left: '63%', top: '52%' }}>FRT<br />{statusPillLabel(frBase.tyreTone)}</span>
                      <span className={`apx-node ${brakeNodeClass(fr.brakeC)}`} style={{ left: '88%', top: '51%' }}>FRB<br />{brakeNodeText(fr.brakeC)}</span>

                      <div className="apx-callout" style={{ left: '21%', top: '4%' }}>
                        <div className="apx-co-code">FLW</div>
                        <div className="apx-co-lbl">ENDPLATE (N):</div>
                        <div className="apx-co-val">{aeroN.flw.endplate}</div>
                        <div className="apx-co-lbl">FLAPS (N):</div>
                        <div className="apx-co-val">{aeroN.flw.flaps}</div>
                        <div className="apx-co-lbl">MAINPLANE (N):</div>
                        <div className="apx-co-val">{aeroN.flw.mainplane}</div>
                      </div>
                      <div className="apx-callout" style={{ right: '21%', top: '4%', textAlign: 'right' }}>
                        <div className="apx-co-code">FRW</div>
                        <div className="apx-co-lbl">ENDPLATE (N):</div>
                        <div className="apx-co-val">{aeroN.frw.endplate}</div>
                        <div className="apx-co-lbl">FLAPS (N):</div>
                        <div className="apx-co-val">{aeroN.frw.flaps}</div>
                        <div className="apx-co-lbl">MAINPLANE (N):</div>
                        <div className="apx-co-val">{aeroN.frw.mainplane}</div>
                      </div>

                      {/* FLB / FRB Carbon Brake Disc Callouts positioned cleanly BELOW hubs -> ZERO overlap! */}
                      <div className="apx-callout" style={{ left: '2%', bottom: '8%' }}>
                        <div className="apx-co-code">FLB · 刹车盘</div>
                        <div className="apx-co-val is-hot">{Math.round(fl.brakeC)}°C</div>
                        <div className="apx-co-lbl">碳陶盘 (350–980°C)</div>
                      </div>
                      <div className="apx-callout" style={{ left: '19%', top: '48%' }}>
                        <div className="apx-co-code">FLT</div>
                        <div className="apx-co-val is-warm">{Math.round(fl.middleC)}°C</div>
                        <div className="apx-co-lbl">{fl.pressurePsi.toFixed(1)} psi</div>
                      </div>
                      <div className="apx-callout" style={{ right: '19%', top: '48%', textAlign: 'right' }}>
                        <div className="apx-co-code">FRT</div>
                        <div className="apx-co-val is-warm">{Math.round(fr.middleC)}°C</div>
                        <div className="apx-co-lbl">{fr.pressurePsi.toFixed(1)} psi</div>
                      </div>
                      <div className="apx-callout" style={{ right: '2%', bottom: '8%', textAlign: 'right' }}>
                        <div className="apx-co-code">FRB · 刹车盘</div>
                        <div className="apx-co-val is-hot">{Math.round(fr.brakeC)}°C</div>
                        <div className="apx-co-lbl">碳陶盘 (350–980°C)</div>
                      </div>
                    </div>
                  </>
                )}

                {/* ==================== VIEW 2: FRONT ELEVATION ==================== */}
                {viewMode === 'front' && (
                  <>
                    <img src="images/f1-xray-front.webp" alt="2024 F1 正前视官方 X-Ray 渲染" className="apx-xray-img is-front" />
                    <div className="apx-hud-overlay">
                      <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                        <polyline points="200,200 225,200 225,402 320,402" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <polyline points="800,200 775,200 775,402 680,402" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <line x1="448" y1="58" x2="448" y2="165" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
                        <line x1="552" y1="58" x2="552" y2="165" stroke="rgba(255,255,255,0.42)" strokeWidth="1.1" />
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
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '41%', top: '34%' }}>RRW<br />{drsLabel === 'OPEN' ? 'DRS' : 'OK'}</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '59%', top: '34%' }}>RLW<br />{drsLabel === 'OPEN' ? 'DRS' : 'OK'}</span>
                      <span className={`apx-node ${statusCircleClass(frBase.tyreTone)}`} style={{ left: '30%', top: '64%' }}>FRT<br />{Math.round(fr.middleC)}°</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.ers.tone)}`} style={{ left: '41%', top: '61%' }}>ERS<br />{baseTelemetry.ers.batterySocPct}%</span>
                      <span className="apx-node is-ok" style={{ left: '59%', top: '61%' }}>FLR<br />{baseTelemetry.aero.floor.integrityPct}%</span>
                      <span className={`apx-node ${statusCircleClass(flBase.tyreTone)}`} style={{ left: '70%', top: '64%' }}>FLT<br />{Math.round(fl.middleC)}°</span>
                      <div className="apx-callout" style={{ left: '2%', top: '30%' }}>
                        <span className={`apx-ok-pill ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`}>{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
                        <div className="apx-co-code">FRW · 前翼右</div>
                        <div className="apx-co-lbl">总下压 {livePhys.totalDfKn.toFixed(1)} kN</div>
                        <div className="apx-co-val">{Math.round(fwHalf)} N</div>
                        <div className="apx-co-lbl">前刹 {Math.round(fr.brakeC)}°C</div>
                      </div>
                      <div className="apx-callout" style={{ right: '2%', top: '30%', textAlign: 'right' }}>
                        <span className={`apx-ok-pill ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`}>{statusPillLabel(baseTelemetry.aero.frontWing.tone)}</span>
                        <div className="apx-co-code">FLW · 前翼左</div>
                        <div className="apx-co-lbl">平衡 {livePhys.aeroBalanceFrontPct.toFixed(1)}% F</div>
                        <div className="apx-co-val">{Math.round(fwHalf)} N</div>
                        <div className="apx-co-lbl">前刹 {Math.round(fl.brakeC)}°C</div>
                      </div>
                      <div className="apx-front-botrow">
                        <span><span className={`apx-ok-pill ${statusCircleClass(baseTelemetry.cooling.tone)}`}>OK</span> <strong>RSP {baseTelemetry.cooling.coolantTempC}°C</strong></span>
                        <span><strong>LSP {baseTelemetry.cooling.oilTempC}°C</strong> <span className={`apx-ok-pill ${statusCircleClass(baseTelemetry.cooling.tone)}`}>OK</span></span>
                      </div>
                    </div>
                  </>
                )}

                {/* ==================== VIEW 3: TOP-DOWN X-RAY (FULL AERO + VENTURI + 4-CORNER IR TYRES & CARBON BRAKES!) ==================== */}
                {viewMode === 'top' && (
                  <>
                    <img src="images/f1-xray-top.webp" alt="2024 F1 顶视官方 X-Ray 透视蓝图" className="apx-xray-img is-top" />
                    <div className="apx-hud-overlay">
                      <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                        {/* FL & FR wheel leader lines */}
                        <polyline points="235,105 348,105 426,142" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        <polyline points="765,105 652,105 574,142" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* Front Wing & Venturi Floor leader lines */}
                        <polyline points="235,250 370,250 462,250" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        <polyline points="765,250 630,250 538,250" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* RL & RR wheel leader lines */}
                        <polyline points="235,392 348,392 424,376" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        <polyline points="765,392 652,392 576,376" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                      </svg>

                      {/* APXGP Circular Nodes anchored right on Top-Down mechanical components */}
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '50%', top: '12%' }}>FW<br />{baseTelemetry.aero.frontWing.integrityPct}%</span>
                      <span className={`apx-node ${statusCircleClass(flBase.tyreTone)}`} style={{ left: '42.5%', top: '28%' }}>FL<br />{Math.round(fl.middleC)}°</span>
                      <span className={`apx-node ${statusCircleClass(frBase.tyreTone)}`} style={{ left: '57.5%', top: '28%' }}>FR<br />{Math.round(fr.middleC)}°</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.floor.tone)}`} style={{ left: '50%', top: '50%' }}>FLR<br />{baseTelemetry.aero.floor.integrityPct}%</span>
                      <span className={`apx-node ${statusCircleClass(rlBase.tyreTone)}`} style={{ left: '42.5%', top: '75%' }}>RL<br />{Math.round(rl.middleC)}°</span>
                      <span className={`apx-node ${statusCircleClass(rrBase.tyreTone)}`} style={{ left: '57.5%', top: '75%' }}>RR<br />{Math.round(rr.middleC)}°</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '50%', top: '90%' }}>RW<br />{drsLabel === 'OPEN' ? 'DRS' : 'OK'}</span>

                      {/* Left Rail: FL IR Tyre + Front Wing/Balance + RL IR Tyre */}
                      <div className="apx-callout" style={{ left: '2%', top: '6%' }}>
                        <div className="apx-co-code">FL · 磨 {flBase.wearPct}% · {fl.pressurePsi.toFixed(1)}psi</div>
                        <MiniIrStrip corner={fl} isRight={false} compound={car.tyreCompound} />
                        <div className="apx-co-val is-warm">{Math.round(fl.outerC)}/{Math.round(fl.middleC)}/{Math.round(fl.innerC)}°C</div>
                        <div className="apx-co-lbl">CORE {fl.coreC.toFixed(0)}° · 刹车盘 <strong className="is-hot">{Math.round(fl.brakeC)}°C</strong></div>
                      </div>

                      {/* Mid-Left Vertical Bar Bank: Front Wing Endplate + Venturi Floor + Rear Wing */}
                      <div className="apx-callout" style={{ left: '2%', top: '34%' }}>
                        <div className="apx-co-code">AERO · 空力/文丘里 ({livePhys.aeroBalanceFrontPct.toFixed(1)}%F)</div>
                        <div className="apx-vbar-group">
                          <VerticalTelemetryBar
                            label="前翼端板"
                            valueText={`${(livePhys.fwN / 1000).toFixed(1)}k`}
                            pct={(livePhys.fwN / 5200) * 100}
                            color="#e4e4e7"
                          />
                          <VerticalTelemetryBar
                            label="文丘里"
                            valueText={`${(livePhys.floorN / 1000).toFixed(1)}k`}
                            pct={(livePhys.floorN / 16000) * 100}
                            color="#facc15"
                          />
                          <VerticalTelemetryBar
                            label={drsLabel === 'OPEN' ? '尾翼DRS' : '尾翼RW'}
                            valueText={`${(livePhys.rwN / 1000).toFixed(1)}k`}
                            pct={(livePhys.rwN / 7500) * 100}
                            color={drsLabel === 'OPEN' ? '#22c55e' : '#a1a1aa'}
                          />
                        </div>
                      </div>

                      <div className="apx-callout" style={{ left: '2%', bottom: '5%' }}>
                        <div className="apx-co-code">RL · 磨 {rlBase.wearPct}% · {rl.pressurePsi.toFixed(1)}psi</div>
                        <MiniIrStrip corner={rl} isRight={false} compound={car.tyreCompound} />
                        <div className="apx-co-val is-warm">{Math.round(rl.outerC)}/{Math.round(rl.middleC)}/{Math.round(rl.innerC)}°C</div>
                        <div className="apx-co-lbl">CORE {rl.coreC.toFixed(0)}° · 刹车盘 <strong className="is-hot">{Math.round(rl.brakeC)}°C</strong></div>
                      </div>

                      {/* Right Rail: FR IR Tyre + ERS/Cooling Vertical Bars + RR IR Tyre */}
                      <div className="apx-callout" style={{ right: '2%', top: '6%', textAlign: 'right', alignItems: 'flex-end' }}>
                        <div className="apx-co-code">FR · 磨 {frBase.wearPct}% · {fr.pressurePsi.toFixed(1)}psi</div>
                        <MiniIrStrip corner={fr} isRight={true} compound={car.tyreCompound} />
                        <div className="apx-co-val is-warm">{Math.round(fr.innerC)}/{Math.round(fr.middleC)}/{Math.round(fr.outerC)}°C</div>
                        <div className="apx-co-lbl">CORE {fr.coreC.toFixed(0)}° · 刹车盘 <strong className="is-hot">{Math.round(fr.brakeC)}°C</strong></div>
                      </div>

                      {/* Mid-Right Vertical Bar Bank: ERS SOC + Cooling + Ride Height */}
                      <div className="apx-callout" style={{ right: '2%', top: '34%', textAlign: 'right', alignItems: 'flex-end' }}>
                        <div className="apx-co-code">ERS · 冷却与动力 ({baseTelemetry.cooling.coolantTempC}°/{baseTelemetry.cooling.oilTempC}°)</div>
                        <div className="apx-vbar-group">
                          <VerticalTelemetryBar
                            label="ERS电量"
                            valueText={`${baseTelemetry.ers.batterySocPct}%`}
                            pct={baseTelemetry.ers.batterySocPct}
                            color={baseTelemetry.ers.batterySocPct < 22 ? '#ef4444' : '#38bdf8'}
                          />
                          <VerticalTelemetryBar
                            label="冷却负荷"
                            valueText={`${baseTelemetry.cooling.radiatorLoadPct}%`}
                            pct={baseTelemetry.cooling.radiatorLoadPct}
                            color={baseTelemetry.cooling.coolingMarginC < 8 ? '#ef4444' : '#22c55e'}
                          />
                          <VerticalTelemetryBar
                            label="总下压"
                            valueText={`${livePhys.totalDfKn.toFixed(1)}k`}
                            pct={(livePhys.totalDfKn / 28) * 100}
                            color="#f4f4f5"
                          />
                        </div>
                      </div>

                      <div className="apx-callout" style={{ right: '2%', bottom: '6%', textAlign: 'right', alignItems: 'flex-end' }}>
                        <div className="apx-co-code">RR · 磨 {rrBase.wearPct}% · {rr.pressurePsi.toFixed(1)}psi</div>
                        <MiniIrStrip corner={rr} isRight={true} compound={car.tyreCompound} />
                        <div className="apx-co-val is-warm">{Math.round(rr.innerC)}/{Math.round(rr.middleC)}/{Math.round(rr.outerC)}°C</div>
                        <div className="apx-co-lbl">CORE {rr.coreC.toFixed(0)}° · 刹车盘 <strong className="is-hot">{Math.round(rr.brakeC)}°C</strong></div>
                      </div>
                    </div>
                  </>
                )}

                {/* ==================== VIEW 4: SIDE PROFILE CUTAWAY (FULL V6 PU + ERS + GEARBOX + COOLING + FUEL + RIDE HEIGHT!) ==================== */}
                {viewMode === 'side' && (
                  <>
                    <img src="images/f1-xray-side.webp" alt="2024 F1 侧视官方 X-Ray 透视剖面" className="apx-xray-img is-side" />
                    <div className="apx-hud-overlay">
                      <svg viewBox="0 0 1000 500" preserveAspectRatio="none" className="apx-leader-svg">
                        {/* Front Nose / FRH leader */}
                        <polyline points="118,124 118,295 162,295" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* Cockpit / ES / Fuel leader */}
                        <polyline points="355,112 355,245 415,245" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* V6 ICE / Turbo leader */}
                        <polyline points="565,112 565,245" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* Rear Wing / RRH leader */}
                        <polyline points="865,124 865,205 815,205" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* Bottom Cooling / Radiator leader */}
                        <polyline points="325,392 475,392 475,315" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                        {/* Bottom Gearbox / MGU-K leader */}
                        <polyline points="695,392 645,392 645,305" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.1" />
                      </svg>

                      {/* Circular Nodes directly on visible internal organs including Venturi Floor & Front Wing */}
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.frontWing.tone)}`} style={{ left: '12%', top: '64%' }}>FW<br />{baseTelemetry.aero.frontWing.integrityPct}%</span>
                      <span className={`apx-node ${brakeNodeClass(fl.brakeC)}`} style={{ left: '22%', top: '61%' }}>FLB<br />{Math.round(fl.brakeC)}°</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.ers.tone)}`} style={{ left: '41%', top: '53%' }}>ES<br />{baseTelemetry.ers.batterySocPct}%</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.floor.tone)}`} style={{ left: '49%', top: '71%' }}>FLR<br />56%</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.powerUnit.subsystems[0]!.tone)}`} style={{ left: '56.5%', top: '50%' }}>ICE<br />{baseTelemetry.powerUnit.subsystems[0]!.healthPct}%</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.gearbox.tone)}`} style={{ left: '66%', top: '57%' }}>GBX<br />G{livePhys.gear}</span>
                      <span className={`apx-node ${statusCircleClass(baseTelemetry.aero.rearWing.tone)}`} style={{ left: '82%', top: '41%' }}>RW<br />{drsLabel === 'OPEN' ? 'DRS' : 'OK'}</span>

                      {/* Top Row Callouts: Front Wing Endplate | ES/Fuel | V6 ICE | Rear Wing/DRS */}
                      <div className="apx-callout" style={{ left: '2%', top: '4%' }}>
                        <div className="apx-co-code">FW · 前翼端板 / FRH</div>
                        <div className="apx-co-val">{Math.round(livePhys.fwN)} N · {livePhys.rideHeightFrontMm.toFixed(1)}mm</div>
                        <div className="apx-co-lbl">完好 {baseTelemetry.aero.frontWing.integrityPct}% · 前刹盘 {Math.round(fl.brakeC)}°C</div>
                      </div>

                      <div className="apx-callout" style={{ left: '27%', top: '4%' }}>
                        <div className="apx-co-code">ES · 储能与燃油</div>
                        <div className="apx-co-val is-warm">SOC {baseTelemetry.ers.batterySocPct}% · {baseTelemetry.fuel.remainingKg.toFixed(1)}kg</div>
                        <div className="apx-co-lbl">电池 {baseTelemetry.ers.batteryTempC}°C · MGU-K {livePhys.mgukKw >= 0 ? '+' : ''}{Math.round(livePhys.mgukKw)}kW</div>
                      </div>

                      <div className="apx-callout" style={{ left: '53%', top: '4%' }}>
                        <div className="apx-co-code">V6 ICE · 涡轮动力</div>
                        <div className="apx-co-val">{Math.round(livePhys.rpm)} RPM</div>
                        <div className="apx-co-lbl">TC {baseTelemetry.powerUnit.subsystems[1]!.primaryMetric} · {baseTelemetry.powerUnit.fuelFlowKgh} kg/h</div>
                      </div>

                      <div className="apx-callout" style={{ right: '2%', top: '4%', textAlign: 'right' }}>
                        <div className="apx-co-code">RW · 尾翼/DRS / RRH</div>
                        <div className="apx-co-val">{Math.round(livePhys.rwN)} N · {drsLabel}</div>
                        <div className="apx-co-lbl">后离地 {livePhys.rideHeightRearMm.toFixed(1)}mm · 完好 {baseTelemetry.aero.rearWing.integrityPct}%</div>
                      </div>

                      {/* Bottom Row with Vertical Bar Columns: Aero (FW/Venturi/RW) + Cooling/ERS/GBX */}
                      <div className="apx-callout" style={{ left: '2%', bottom: '2%' }}>
                        <div className="apx-vbar-group" style={{ gap: '5px' }}>
                          <VerticalTelemetryBar label="前翼" valueText={`${(livePhys.fwN / 1000).toFixed(1)}k`} pct={(livePhys.fwN / 5200) * 100} color="#e4e4e7" />
                          <VerticalTelemetryBar label="文丘里" valueText={`${(livePhys.floorN / 1000).toFixed(1)}k`} pct={(livePhys.floorN / 16000) * 100} color="#facc15" />
                          <VerticalTelemetryBar label="尾翼" valueText={`${(livePhys.rwN / 1000).toFixed(1)}k`} pct={(livePhys.rwN / 7500) * 100} color={drsLabel === 'OPEN' ? '#22c55e' : '#a1a1aa'} />
                          <VerticalTelemetryBar label="ERS" valueText={`${baseTelemetry.ers.batterySocPct}%`} pct={baseTelemetry.ers.batterySocPct} color="#38bdf8" />
                          <VerticalTelemetryBar label="冷却" valueText={`${baseTelemetry.cooling.coolantTempC}°`} pct={baseTelemetry.cooling.radiatorLoadPct} color={baseTelemetry.cooling.coolingMarginC < 8 ? '#ef4444' : '#22c55e'} />
                        </div>
                      </div>

                      <div className="apx-callout" style={{ right: '2%', bottom: '4%', textAlign: 'right' }}>
                        <div className="apx-co-code">COOL &amp; GBX · 散热与变速箱</div>
                        <div className="apx-co-val">
                          液 {baseTelemetry.cooling.coolantTempC}° / 油 {baseTelemetry.cooling.oilTempC}° · 变 {baseTelemetry.gearbox.oilTempC}°C (G{livePhys.gear})
                        </div>
                        <div className="apx-co-lbl">散热余量 {baseTelemetry.cooling.coolingMarginC >= 0 ? `+${baseTelemetry.cooling.coolingMarginC}` : baseTelemetry.cooling.coolingMarginC}°C · MGU-H {baseTelemetry.powerUnit.subsystems[3]!.primaryMetric}</div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* ==================== 60FPS TRACK-LOCKED PROGRESSIVE LIVE LAP TELEMETRY CANVAS ==================== */}
            <section className="eng-block" data-testid="eng-ers-panel">
              <div className="eng-block-head">
                <h3>60fps 赛道同步逐圈遥测（新圈归零绘制 · 与地图车位完全联动）</h3>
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
          </div>
        </div>
      </div>
    </div>
  );
}
