import type { CarState, DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { nextStreamFloat } from '../core/rng.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';

export function aquaplaningProbability(wetness: number, threshold: number, pace: CarState['paceMode'], wetSkill: number): number {
  const paceFactor = { save: 0.55, normal: 1, push: 1.65 }[pace];
  return Math.min(0.85, Math.max(0, wetness - threshold) * 1.4 * paceFactor * (1.25 - 0.75 * wetSkill));
}

export function advanceAquaplaning(
  state: RaceState, car: CarState, wetness: number, dtMs: number,
  events: RaceEvent[], diagnostics: DiagnosticLogEntry[],
): number {
  const config = state.ruleset.aquaplaningConfig;
  const threshold = config?.wetnessThreshold ?? 0.38;
  const driver = state.drivers[car.driverId]!;
  const key = `aquaplaning:${car.driverId}:L${car.completedLaps + 1}:S${car.sectorIndex}`;

  if (state.phase === 'running' && state.globalFlag === 'green' &&
      state.season.compounds[car.tyre.compound].category === 'dry' &&
      wetness >= threshold && car.aquaplaningCheckedKey !== key) {
    car.aquaplaningCheckedKey = key;
    const roll = nextStreamFloat(state.rngState, key);
    state.rngState = roll.nextState;
    if (roll.value < aquaplaningProbability(wetness, threshold, car.paceMode, driver.wetSkill)) {
      const duration = nextStreamFloat(state.rngState, key);
      state.rngState = duration.nextState;
      const maxSlowdown = config?.maxSlowdownMs ?? 9500;
      const slowdownMs = Math.round(maxSlowdown * (4500 / 9500 + duration.value * (5000 / 9500)));
      car.aquaplaningRemainingMs = Math.max(car.aquaplaningRemainingMs ?? 0, slowdownMs);
      let damageMs = 0;
      if (wetness >= 0.50) {
        const damage = nextStreamFloat(state.rngState, key);
        state.rngState = damage.nextState;
        if (damage.value < 0.12) {
          const magnitude = nextStreamFloat(state.rngState, key);
          state.rngState = magnitude.nextState;
          damageMs = Math.min(Math.round(250 + magnitude.value * 300),
            Math.max(0, (config?.maxCumulativeDamageMs ?? 1200) - (car.damagePaceLossMs ?? 0)));
          if (damageMs > 0) car.damagePaceLossMs = (car.damagePaceLossMs ?? 0) + damageMs;
        }
      }
      const message = `${driver.code} 干胎遭遇积水打滑，减速控制赛车约 ${(slowdownMs / 1000).toFixed(1)} 秒${damageMs > 0 ? '，赛车出现轻微损伤' : ''}`;
      emitEvent(state, events, {
        simulationTimeMs: state.simulationTimeMs,
        priority: car.isPlayer ? EVENT_PRIORITY.RACE_CONTROL : EVENT_PRIORITY.TIMING,
        type: 'AQUAPLANING', driverId: car.driverId, message,
        payload: { sectorIndex: car.sectorIndex, wetness, slowdownMs, damageMs },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: state.simulationTimeMs, category: 'traffic',
        driverId: car.driverId, reason: 'AQUAPLANING', summary: message,
      });
    }
  }
  if ((car.aquaplaningRemainingMs ?? 0) > 0) {
    car.aquaplaningRemainingMs = Math.max(0, car.aquaplaningRemainingMs! - dtMs);
    return 0.42;
  }
  return 1;
}
