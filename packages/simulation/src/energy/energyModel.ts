import type {
  CarState,
  CircuitSchema,
  ErsMode,
  FuelMode,
  RacePhase,
  RaceState,
} from '@pitwall/contracts';

export interface CircuitDrsZone {
  id: string;
  label: string;
  startM: number;
  endM: number;
  detectionPointM: number;
}

const ERS_LAP_DELTA_MS: Record<ErsMode, number> = {
  harvest: 340,
  balanced: 0,
  overtake: -520,
  deploy: -950,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getCircuitDrsZones(circuit: CircuitSchema): CircuitDrsZone[] {
  const len = Math.max(1, circuit.lengthM);
  return circuit.overtakingZones
    .filter((z) => z.drs !== false)
    .map((z, idx) => ({
      id: z.id,
      label: z.drsLabel ?? `DRS ${idx + 1}`,
      startM: z.startM,
      endM: z.endM,
      detectionPointM: z.detectionPointM ?? ((z.startM - 180 + len) % len),
    }));
}

export function isInSpecificDrsZone(
  zone: Pick<CircuitDrsZone, 'startM' | 'endM'>,
  lapDistanceM: number,
): boolean {
  if (zone.startM <= zone.endM) {
    return lapDistanceM >= zone.startM && lapDistanceM <= zone.endM;
  }
  return lapDistanceM >= zone.startM || lapDistanceM <= zone.endM;
}

export function isInDrsZone(circuit: CircuitSchema, lapDistanceM: number): boolean {
  for (const z of getCircuitDrsZones(circuit)) {
    if (isInSpecificDrsZone(z, lapDistanceM)) return true;
  }
  return false;
}

export function didCrossDistance(
  prevM: number,
  nextM: number,
  wrappedLap: boolean,
  targetM: number,
): boolean {
  if (!wrappedLap) {
    return prevM < targetM && nextM >= targetM;
  }
  return prevM < targetM || nextM >= targetM;
}

function isDistanceAfterDetectionBeforeEnd(
  zone: CircuitDrsZone,
  lapDistanceM: number,
): boolean {
  if (zone.detectionPointM <= zone.endM) {
    return lapDistanceM >= zone.detectionPointM && lapDistanceM <= zone.endM;
  }
  return lapDistanceM >= zone.detectionPointM || lapDistanceM <= zone.endM;
}

function computePhysicalAheadTimeGapSec(
  state: RaceState,
  car: CarState,
): number | null {
  const lengthM = Math.max(1, state.circuit.lengthM);
  let minAheadDistM = Infinity;

  for (const other of state.cars) {
    if (other.driverId === car.driverId) continue;
    if (other.status !== 'running' || other.path !== 'track') continue;
    let aheadM = (other.lapDistanceM - car.lapDistanceM + lengthM) % lengthM;
    if (aheadM === 0 && other.totalDistanceM > car.totalDistanceM) {
      aheadM = 0.1;
    }
    if (aheadM > 0 && aheadM < minAheadDistM) {
      minAheadDistM = aheadM;
    }
  }

  if (!Number.isFinite(minAheadDistM) || minAheadDistM >= lengthM * 0.85) {
    return null;
  }
  return minAheadDistM / Math.max(15, car.lastSpeedMps);
}

export function evaluateGlobalDrs(state: RaceState): { enabled: boolean; reason: string | null } {
  if (state.phase === 'safety_car') {
    return { enabled: false, reason: '安全车阶段禁用' };
  }
  if (state.phase === 'vsc') {
    return { enabled: false, reason: '虚拟安全车禁用' };
  }
  if (state.phase === 'red_flag') {
    return { enabled: false, reason: '红旗停赛禁用' };
  }
  if (state.phase === 'finished') {
    return { enabled: false, reason: '比赛已结束' };
  }
  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  if (avgWetness > 0.25) {
    return { enabled: false, reason: '路面湿地禁用' };
  }
  if (state.leaderCompletedLaps < 2) {
    return { enabled: false, reason: '起步前2圈禁用' };
  }
  return { enabled: true, reason: null };
}

/**
 * Evaluates takeover-moment initial DRS eligibility symmetrically for all track cars:
 * if a car is already between a DRS detection point and zone end within <= 1.0s
 * of the physical car ahead while global DRS is enabled, grant zone eligibility.
 */
export function initializeCarsDrsState(state: RaceState): void {
  const globalDrs = evaluateGlobalDrs(state);
  const zones = getCircuitDrsZones(state.circuit);

  for (const car of state.cars) {
    car.drsEligibleZoneIds = [];
    car.drsEligible = false;
    car.drsActive = false;
    if (!globalDrs.enabled || car.status !== 'running' || car.path !== 'track') continue;

    const gapSec = computePhysicalAheadTimeGapSec(state, car);
    if (gapSec !== null && gapSec <= 1.0) {
      for (const z of zones) {
        if (isDistanceAfterDetectionBeforeEnd(z, car.lapDistanceM)) {
          car.drsEligibleZoneIds.push(z.id);
        }
      }
    }
    car.drsEligible = car.drsEligibleZoneIds.length > 0;
    car.drsActive = car.drsEligibleZoneIds.some((id) => {
      const zone = zones.find((z) => z.id === id);
      return zone ? isInSpecificDrsZone(zone, car.lapDistanceM) : false;
    });
  }
}

/**
 * Global safety/phase reset helper (disables DRS for all cars when SC/VSC/red/wet triggers,
 * or clears DRS on retired/pit cars).
 */
export function updateCarsDrsState(state: RaceState): void {
  const globalDrs = evaluateGlobalDrs(state);
  const zones = getCircuitDrsZones(state.circuit);
  const zoneById = new Map(zones.map((z) => [z.id, z]));

  for (const car of state.cars) {
    if (!globalDrs.enabled || car.status !== 'running' || car.path !== 'track') {
      car.drsEligibleZoneIds = [];
      car.drsEligible = false;
      car.drsActive = false;
      continue;
    }
    car.drsEligible = car.drsEligibleZoneIds.length > 0;
    car.drsActive = car.drsEligibleZoneIds.some((id) => {
      const z = zoneById.get(id);
      return z ? isInSpecificDrsZone(z, car.lapDistanceM) : false;
    });
  }
}

/**
 * Identical detection-point -> activation-zone -> exit-zone state machine used
 * for BOTH player and rival cars on every simulation step.
 */
export function updateCarDrsOnStep(
  state: RaceState,
  car: CarState,
  prevLapDistM: number,
  nextLapDistM: number,
  wrappedLap: boolean,
): void {
  const globalDrs = evaluateGlobalDrs(state);
  if (!globalDrs.enabled || car.status !== 'running' || car.path !== 'track') {
    car.drsEligibleZoneIds = [];
    car.drsEligible = false;
    car.drsActive = false;
    return;
  }

  const zones = getCircuitDrsZones(state.circuit);
  const eligibleSet = new Set(car.drsEligibleZoneIds);

  for (const z of zones) {
    if (didCrossDistance(prevLapDistM, nextLapDistM, wrappedLap, z.detectionPointM)) {
      const gapSec = computePhysicalAheadTimeGapSec(state, car);
      if (gapSec !== null && gapSec <= 1.0) {
        eligibleSet.add(z.id);
      } else {
        eligibleSet.delete(z.id);
      }
    }
    if (didCrossDistance(prevLapDistM, nextLapDistM, wrappedLap, z.endM)) {
      eligibleSet.delete(z.id);
    }
  }

  car.drsEligibleZoneIds = Array.from(eligibleSet);
  car.drsEligible = car.drsEligibleZoneIds.length > 0;
  car.drsActive = car.drsEligibleZoneIds.some((id) => {
    const zone = zones.find((z) => z.id === id);
    return zone ? isInSpecificDrsZone(zone, nextLapDistM) : false;
  });
}

export function computeDrsPaceDeltaMs(car: Pick<CarState, 'drsActive'>): number {
  return car.drsActive ? -1850 : 0;
}

export function computeErsPaceDeltaMs(
  car: Pick<CarState, 'ersMode' | 'ersEnergyPct' | 'ersLapDeployPct'>,
): number {
  if (car.ersMode === 'harvest') return ERS_LAP_DELTA_MS.harvest;
  if (car.ersMode === 'balanced') return 0;
  if (car.ersMode === 'overtake') {
    return car.ersEnergyPct > 2 && car.ersLapDeployPct < 100 ? ERS_LAP_DELTA_MS.overtake : 0;
  }
  return car.ersEnergyPct > 1 && car.ersLapDeployPct < 100 ? ERS_LAP_DELTA_MS.deploy : 0;
}

export function advanceCarErsState(
  car: Pick<CarState, 'ersMode' | 'ersEnergyPct' | 'ersLapDeployPct' | 'ersDeploying'>,
  lapFraction: number,
  racePhase: RacePhase,
): void {
  const frac = Math.max(0, lapFraction);
  if (racePhase === 'safety_car' || racePhase === 'vsc') {
    car.ersEnergyPct = clamp(car.ersEnergyPct + 6 * frac, 0, 100);
    car.ersDeploying = false;
    return;
  }
  if (racePhase !== 'running') {
    car.ersDeploying = false;
    return;
  }

  if (car.ersMode === 'harvest') {
    car.ersEnergyPct = clamp(car.ersEnergyPct + 18 * frac, 0, 100);
    car.ersDeploying = false;
    return;
  }

  if (car.ersMode === 'balanced') {
    if (car.ersEnergyPct < 65) {
      car.ersEnergyPct = clamp(car.ersEnergyPct + 2.5 * frac, 0, 65);
    }
    car.ersDeploying = false;
    return;
  }

  if (car.ersMode === 'overtake') {
    if (car.ersEnergyPct > 2 && car.ersLapDeployPct < 100) {
      car.ersEnergyPct = clamp(car.ersEnergyPct - 20 * frac, 0, 100);
      car.ersLapDeployPct = clamp(car.ersLapDeployPct + 45 * frac, 0, 100);
      car.ersDeploying = true;
    } else {
      car.ersDeploying = false;
    }
    return;
  }

  // deploy
  if (car.ersEnergyPct > 1 && car.ersLapDeployPct < 100) {
    car.ersEnergyPct = clamp(car.ersEnergyPct - 38 * frac, 0, 100);
    car.ersLapDeployPct = clamp(car.ersLapDeployPct + 85 * frac, 0, 100);
    car.ersDeploying = true;
  } else {
    car.ersDeploying = false;
  }
}

const FUEL_MODE_LAP_DELTA_MS: Record<FuelMode, number> = {
  save: 340,
  normal: 0,
  push: -260,
};

const FUEL_MODE_BURN_MULT: Record<FuelMode, number> = {
  save: 0.85,
  normal: 1.0,
  push: 1.15,
};

export function computeBaseFuelBurnPerLapKg(circuit: CircuitSchema): number {
  const scaled = 1.55 * (Math.max(2500, circuit.lengthM) / 4500);
  return Math.round(clamp(scaled, 1.05, 2.2) * 1000) / 1000;
}

export function initializeCarFuelState(
  remainingRaceLaps: number,
  circuit: CircuitSchema,
): {
  fuelMode: FuelMode;
  fuelBurnPerLapKg: number;
  fuelRemainingKg: number;
  fuelDeltaLaps: number;
} {
  const fuelBurnPerLapKg = computeBaseFuelBurnPerLapKg(circuit);
  const startLapsFuel = Math.max(0.6, remainingRaceLaps + 0.6);
  return {
    fuelMode: 'normal',
    fuelBurnPerLapKg,
    fuelRemainingKg: Math.round(startLapsFuel * fuelBurnPerLapKg * 100) / 100,
    fuelDeltaLaps: 0.6,
  };
}

export function computeFuelPaceDeltaMs(
  car: Pick<CarState, 'fuelMode' | 'fuelRemainingKg' | 'fuelBurnPerLapKg'>,
  remainingRaceLaps: number,
): number {
  if (car.fuelRemainingKg <= 0.05) {
    return 3800;
  }
  const refFuelKg = Math.max(0, (remainingRaceLaps + 0.6) * car.fuelBurnPerLapKg);
  const weightDeltaMs = clamp((car.fuelRemainingKg - refFuelKg) * 32, -450, 450);
  return FUEL_MODE_LAP_DELTA_MS[car.fuelMode] + weightDeltaMs;
}

export function advanceCarFuelState(
  car: Pick<CarState, 'fuelMode' | 'fuelRemainingKg' | 'fuelBurnPerLapKg' | 'fuelDeltaLaps'>,
  lapFraction: number,
  racePhase: RacePhase,
  remainingRaceLaps: number,
): void {
  const frac = Math.max(0, lapFraction);
  if (racePhase === 'red_flag' || racePhase === 'finished') return;
  const phaseMult = racePhase === 'safety_car' || racePhase === 'vsc' ? 0.55 : FUEL_MODE_BURN_MULT[car.fuelMode];
  const burned = car.fuelBurnPerLapKg * phaseMult * frac;
  car.fuelRemainingKg = Math.max(0, car.fuelRemainingKg - burned);
  const burnPerLap = Math.max(0.5, car.fuelBurnPerLapKg);
  car.fuelDeltaLaps = Math.round((car.fuelRemainingKg / burnPerLap - Math.max(0, remainingRaceLaps)) * 10) / 10;
}
