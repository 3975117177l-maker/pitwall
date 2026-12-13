import type { CarState, RaceState } from '@pitwall/contracts';

export function getEffectiveSpeedMultiplier(state: RaceState, car: CarState): number {
  if (state.phase === 'red_flag') {
    return 0;
  }

  const phaseFactor = state.ruleset.speedLimitFactorByPhase[state.phase] ?? 1.0;

  if (car.path !== 'track') {
    return phaseFactor;
  }

  const localFlag = state.localFlags.find((f) => f.sectorIndex === car.sectorIndex);
  if (localFlag && localFlag.flag !== 'clear') {
    return Math.min(phaseFactor, state.ruleset.localYellowSpeedFactor);
  }

  return phaseFactor;
}

export function isOvertakingAllowed(state: RaceState, car: CarState): boolean {
  if (!state.ruleset.allowOvertakeByPhase[state.phase]) {
    return false;
  }
  if (!state.ruleset.allowOvertakeUnderLocalYellow) {
    const localFlag = state.localFlags.find((f) => f.sectorIndex === car.sectorIndex);
    if (localFlag && localFlag.flag !== 'clear') {
      return false;
    }
  }
  return true;
}

export function canPitNow(state: RaceState): boolean {
  return state.ruleset.allowPitUnderFlags[state.globalFlag] ?? false;
}

export function isMandatoryDryRuleSatisfied(state: RaceState, car: CarState): boolean {
  const req = state.ruleset.mandatoryDryCompounds;
  if (req <= 0) return true;
  const spec = state.season.compounds[car.tyre.compound];
  // If car ran wet/intermediate tyres in wet conditions, dry compound mandate is waived
  if (spec.category === 'wet') return true;
  return car.usedDryCompounds.length >= req;
}
