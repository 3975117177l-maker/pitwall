import type {
  CarState,
  CircuitSchema,
  DriverProfile,
  PaceMode,
  RandomStreamState,
  SeasonSchema,
  TeamDef,
} from '@pitwall/contracts';
import { nextStreamFloat } from '../core/rng.js';
import {
  computeDrsPaceDeltaMs,
  computeErsPaceDeltaMs,
  computeFuelPaceDeltaMs,
} from '../energy/energyModel.js';
import { computeTyreDeltaMs } from '../tyres/tyreModel.js';

const PACE_MODE_DELTA_MS: Record<PaceMode, number> = {
  save: 650,
  normal: 0,
  push: -420,
};

export function computeFreeSpeedMps(args: {
  car: CarState;
  driver: DriverProfile;
  team: TeamDef;
  circuit: CircuitSchema;
  season: SeasonSchema;
  sectorWetness: number;
  gripLevel: number;
  trackTempC?: number;
  remainingRaceLaps?: number;
  rngState: RandomStreamState;
}): { speedMps: number; nextRngState: RandomStreamState } {
  const {
    car,
    driver,
    team,
    circuit,
    season,
    sectorWetness,
    gripLevel,
    trackTempC = 28,
    remainingRaceLaps = 20,
    rngState,
  } = args;

  const tyreDeltaMs = computeTyreDeltaMs(car, season, sectorWetness, trackTempC);
  const paceDeltaMs = PACE_MODE_DELTA_MS[car.paceMode];
  const ersDeltaMs = computeErsPaceDeltaMs(car);
  const drsDeltaMs = computeDrsPaceDeltaMs(car);
  const fuelDeltaMs = computeFuelPaceDeltaMs(car, remainingRaceLaps);

  // D01 per-sector chassis/powerunit/traction affinity
  const sectorTrait = circuit.sectorTraits?.[car.sectorIndex - 1];
  const carProf = team.carProfile;
  const sectorAffinityDeltaMs =
    sectorTrait && carProf
      ? sectorTrait.power * carProf.powerDeltaMs +
        sectorTrait.aero * carProf.aeroDeltaMs +
        sectorTrait.traction * carProf.tractionDeltaMs
      : 0;

  // Wetness track penalty separate from tyre mismatch (no double counting of tyre effect)
  const trackWetSlowdownMs = sectorWetness * 4200 * (1 - (driver.wetSkill - 0.75) * 0.45);
  const gripDeltaMs = (1 - gripLevel) * 1400;

  // Deterministic small micro-variation keyed by driver & sector
  const { value: rand01, nextState: nextRngState } = nextStreamFloat(
    rngState,
    `pace:${car.driverId}:s${car.sectorIndex}`,
  );
  const consistencySpreadMs = (1 - driver.consistency) * 480 + 80;
  const jitterMs = (rand01 - 0.5) * 2 * consistencySpreadMs;

  const effectiveLapMs = Math.max(
    circuit.baseLapTimeMs * 0.85,
    circuit.baseLapTimeMs +
      team.carPaceDeltaMs +
      sectorAffinityDeltaMs +
      driver.basePaceDeltaMs +
      (car.damagePaceLossMs ?? 0) +
      tyreDeltaMs +
      paceDeltaMs +
      ersDeltaMs +
      drsDeltaMs +
      fuelDeltaMs +
      trackWetSlowdownMs +
      gripDeltaMs +
      jitterMs,
  );

  const speedMps = circuit.lengthM / (effectiveLapMs / 1000);
  return { speedMps, nextRngState };
}
