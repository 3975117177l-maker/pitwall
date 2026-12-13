import type { DiagnosticLogEntry, RaceCommand, RaceState, TyreCompound } from '@pitwall/contracts';
import { buildRivalObservation } from '../core/observation.js';
import { emitDiagnostic } from '../core/scheduler.js';
import { canPitNow } from '../race-control/rulesEngine.js';
import { evaluateCompoundLapTimeMs } from '../tyres/tyreModel.js';

/**
 * Pure deterministic rival strategist.
 * Strictly reads ONLY `buildRivalObservation(state, driverId)` — never player pending commands,
 * hidden weatherSchedule, hidden raceControlSchedule, or historicalReference.
 */
export function evaluateRivalCommands(
  state: RaceState,
  nextTimeMs: number,
  diagnostics: DiagnosticLogEntry[],
): RaceCommand[] {
  if (!state.ruleset.requiredCapabilities.includes('rival_strategy_ai')) {
    return [];
  }
  if (state.phase === 'red_flag' || state.phase === 'finished' || !canPitNow(state)) {
    return [];
  }

  const commands: RaceCommand[] = [];
  const decisionCooldownMs = 12_000;

  for (let idx = 0; idx < state.cars.length; idx += 1) {
    const car = state.cars[idx]!;
    if (car.isPlayer || car.status !== 'running' || car.path !== 'track') continue;
    if (car.activePitCommandId) continue;

    // Stagger decision cadence deterministically across rivals
    const staggerMs = (idx % 5) * 750;
    if (nextTimeMs - car.lastRivalDecisionMs < decisionCooldownMs + staggerMs) {
      continue;
    }

    // Do not pit on the final lap before finish
    const remainingLaps = Math.max(0, state.scheduledLaps - car.completedLaps);
    if (remainingLaps <= 1) continue;

    // Do not pit if already past commit point on current lap unless starting earlier next lap
    if (car.lapDistanceM >= state.circuit.pitLane.commitPointM) continue;

    const obs = buildRivalObservation(state, car.driverId);
    const availableCompounds = Array.from(
      new Set(obs.ownCar.tyreInventory.filter((s) => s.available).map((s) => s.compound)),
    );
    if (availableCompounds.length === 0) continue;

    // Check teammate pit occupation to avoid pointless self double-stack unless urgent
    const teamBox = state.pitResources.boxes[car.teamId];
    if (teamBox?.occupiedByDriverId && teamBox.occupiedByDriverId !== car.driverId) {
      continue;
    }

    const currentLapEstMs = evaluateCompoundLapTimeMs({
      circuit: state.circuit,
      season: state.season,
      compound: obs.ownCar.tyreCompound,
      wear: obs.ownCar.tyreWearPct / 100,
      temperatureNorm: obs.ownCar.tyreTemperatureNorm,
      avgWetness: obs.weather.avgWetness,
      gripLevel: state.track.gripLevel,
    });

    let bestCandidate: { compound: TyreCompound; lapEstMs: number; scoreMs: number } | null = null;
    const rawPitCostMs =
      state.circuit.pitLane.baseTransitMs + state.circuit.pitLane.baseServiceMs - 8500;
    const effectivePitCostMs =
      obs.phase === 'vsc' || obs.phase === 'safety_car' ? rawPitCostMs * 0.62 : rawPitCostMs;
    const horizonLaps = Math.max(1, Math.min(5, remainingLaps - 0.3));

    for (const comp of availableCompounds) {
      const candidateLapMs = evaluateCompoundLapTimeMs({
        circuit: state.circuit,
        season: state.season,
        compound: comp,
        wear: 0,
        temperatureNorm: 0.45,
        avgWetness: obs.weather.avgWetness,
        gripLevel: state.track.gripLevel,
      });
      const spec = state.season.compounds[comp];
      const dryRuleBonusMs =
        obs.mandatoryDryCompounds >= 2 &&
        spec.category === 'dry' &&
        !obs.ownCar.usedDryCompounds.includes(comp) &&
        obs.ownCar.usedDryCompounds.length < obs.mandatoryDryCompounds
          ? 9000
          : 0;

      const netGainMs = (currentLapEstMs - candidateLapMs) * horizonLaps - effectivePitCostMs + dryRuleBonusMs;
      if (!bestCandidate || netGainMs > bestCandidate.scoreMs) {
        bestCandidate = { compound: comp, lapEstMs: candidateLapMs, scoreMs: netGainMs };
      }
    }

    car.lastRivalDecisionMs = nextTimeMs;
    if (!bestCandidate) continue;

    const currentSpec = state.season.compounds[obs.ownCar.tyreCompound];
    const wearUrgent = obs.ownCar.tyreWearPct / 100 >= currentSpec.cliffWearThreshold - 0.04;
    const wetMismatchUrgent = currentLapEstMs - bestCandidate.lapEstMs >= 2100;
    const vscOpportunistic =
      (obs.phase === 'vsc' || obs.phase === 'safety_car') && bestCandidate.scoreMs > 500;

    if (bestCandidate.scoreMs > 2600 || ((wearUrgent || wetMismatchUrgent) && bestCandidate.scoreMs > -1200) || vscOpportunistic) {
      const cmdId = `rival-box-${car.driverId}-${nextTimeMs}`;
      commands.push({
        id: cmdId,
        driverId: car.driverId,
        issuedAtMs: nextTimeMs,
        type: 'BOX',
        compound: bestCandidate.compound,
        source: 'rival',
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'rival',
        commandId: cmdId,
        driverId: car.driverId,
        reason: 'RIVAL_BOX_DECISION',
        summary: `对手 ${car.driverId} 决定进站换 ${bestCandidate.compound}（预期净收益 ${Math.round(bestCandidate.scoreMs)}ms）`,
        details: {
          currentCompound: obs.ownCar.tyreCompound,
          targetCompound: bestCandidate.compound,
          avgWetness: obs.weather.avgWetness,
          wearPct: obs.ownCar.tyreWearPct,
        },
      });
    }
  }

  return commands;
}
