import type {
  CarState,
  DiagnosticLogEntry,
  RaceCommand,
  RaceState,
  RivalObservation,
  StrategyRiskProfile,
  TyreCompound,
} from '@pitwall/contracts';
import { buildRivalObservation } from '../core/observation.js';
import { emitDiagnostic } from '../core/scheduler.js';
import { canPitNow } from '../race-control/rulesEngine.js';
import { advanceTyreState, evaluateCompoundLapTimeMs } from '../tyres/tyreModel.js';

function simulateStintTotalMs(args: {
  state: RaceState;
  obs: RivalObservation;
  compound: TyreCompound;
  startWear: number;
  startTemp: number;
  driverTyreManagement: number;
  laps: number;
}): number {
  let wear = args.startWear;
  let temp = args.startTemp;
  let total = 0;
  for (let i = 0; i < args.laps; i += 1) {
    total += evaluateCompoundLapTimeMs({
      circuit: args.state.circuit,
      season: args.state.season,
      compound: args.compound,
      wear,
      temperatureNorm: temp,
      avgWetness: args.obs.weather.avgWetness,
      gripLevel: args.state.track.gripLevel,
      trackTempC: args.obs.weather.trackTempC,
    });
    const next = advanceTyreState({
      wear,
      temperatureNorm: temp,
      spec: args.state.season.compounds[args.compound],
      driverTyreManagement: args.driverTyreManagement,
      paceMode: 'normal',
      lapFraction: 1,
      avgWetness: args.obs.weather.avgWetness,
      trackTempC: args.obs.weather.trackTempC,
      racePhase: args.obs.phase,
    });
    wear = next.wear;
    temp = next.temperatureNorm;
  }
  return total;
}

function getRiskAdjustments(risk: StrategyRiskProfile): {
  pitThresholdMs: number;
  undercutBiasMs: number;
  wearEarlyMargin: number;
} {
  if (risk === 'aggressive') {
    return { pitThresholdMs: 1400, undercutBiasMs: 1200, wearEarlyMargin: 0.08 };
  }
  if (risk === 'conservative') {
    return { pitThresholdMs: 3600, undercutBiasMs: -800, wearEarlyMargin: 0.02 };
  }
  return { pitThresholdMs: 2400, undercutBiasMs: 200, wearEarlyMargin: 0.05 };
}

function evaluateStayVsMultiStop(args: {
  state: RaceState;
  car: CarState;
  obs: RivalObservation;
  risk: StrategyRiskProfile;
}): {
  action: 'stay' | 'box_now';
  targetCompound: TyreCompound;
  gainMs: number;
  planKind: '0-stop' | '1-stop' | '2-stop';
  reactiveReason?: string;
} {
  const { state, car, obs, risk } = args;
  const driverMgmt = state.drivers[car.driverId]?.tyreManagement ?? 0.85;
  const remainingLaps = Math.max(1, Math.min(28, state.scheduledLaps - obs.ownCar.completedLaps));
  const riskCfg = getRiskAdjustments(risk);

  // Detect strictly public direct threats from RivalObservation (never hidden queued commands!)
  const ownGapMs =
    obs.publicStandings.find((p) => p.driverId === car.driverId)?.gapToLeaderMs ?? 0;
  const directThreats = obs.publicStandings.filter((p) => {
    if (p.driverId === car.driverId || p.teamId === car.teamId) return false;
    const rankDiff = Math.abs(p.position - obs.ownCar.position);
    const gapDiff =
      p.gapToLeaderMs !== null && ownGapMs !== null
        ? Math.abs(p.gapToLeaderMs - ownGapMs)
        : 99_999;
    return rankDiff <= 2 || gapDiff <= 6_000;
  });

  // 1. Undercut Cover signal: close threat is visibly in pit OR just completed a stop on fresher faster tyres
  const visibleThreatBoxing = directThreats.some(
    (t) => t.path !== 'track' || t.pitStops > obs.ownCar.pitStops,
  );
  // Check if a threat ahead boxed and rejoined in traffic (public standings shows tight pack ahead of threat)
  const threatInTrafficOffset = directThreats.some((t) => {
    if (t.pitStops <= obs.ownCar.pitStops || t.path !== 'track' || t.position <= obs.ownCar.position) {
      return false;
    }
    const carJustAheadOfThreat = obs.publicStandings.find((p) => p.position === t.position - 1);
    if (
      carJustAheadOfThreat &&
      t.gapToLeaderMs !== null &&
      carJustAheadOfThreat.gapToLeaderMs !== null &&
      t.gapToLeaderMs - carJustAheadOfThreat.gapToLeaderMs < 1_600
    ) {
      return true;
    }
    return false;
  });

  // Undercut cover boost vs clean-air overcut offset
  const coverUrgencyBoostMs =
    visibleThreatBoxing &&
    !threatInTrafficOffset &&
    obs.ownCar.tyreWearPct >= 26 &&
    obs.ownCar.position <= 8
      ? risk === 'aggressive'
        ? 3_200
        : risk === 'balanced'
          ? 2_500
          : 1_800
      : 0;
  const overcutHoldPenaltyMs =
    threatInTrafficOffset && obs.ownCar.tyreWearPct < 58 && obs.ownCar.position <= 5
      ? 2_200
      : 0;

  const avail = Array.from(
    new Set(obs.ownCar.tyreInventory.filter((s) => s.available).map((s) => s.compound)),
  );
  if (avail.length === 0) {
    return { action: 'stay', targetCompound: obs.ownCar.tyreCompound, gainMs: 0, planKind: '0-stop' };
  }

  // Mandatory dry-rule check: penalty if finishing dry race with < mandatoryDryCompounds
  const stayDryOk =
    obs.mandatoryDryCompounds <= 0 ||
    state.season.compounds[obs.ownCar.tyreCompound].category === 'wet' ||
    obs.ownCar.usedDryCompounds.length >= obs.mandatoryDryCompounds;
  const stayPenaltyMs = stayDryOk ? 0 : 28_000;

  const stayOutTotalMs =
    simulateStintTotalMs({
      state,
      obs,
      compound: obs.ownCar.tyreCompound,
      startWear: obs.ownCar.tyreWearPct / 100,
      startTemp: obs.ownCar.tyreTemperatureNorm,
      driverTyreManagement: driverMgmt,
      laps: remainingLaps,
    }) + stayPenaltyMs;

  const rawPitLoss = state.circuit.pitLane.baseTransitMs + state.circuit.pitLane.baseServiceMs - 9000;
  const effectivePitCostMs =
    obs.phase === 'vsc' || obs.phase === 'safety_car' ? rawPitLoss * 0.58 : rawPitLoss;

  let bestNow: { compound: TyreCompound; gainMs: number; planKind: '1-stop' | '2-stop' } | null = null;
  let bestLater: { gainMs: number } | null = null;

  for (const c1 of avail) {
    const spec1 = state.season.compounds[c1];
    const usedAfter1 =
      spec1.category === 'dry' && !obs.ownCar.usedDryCompounds.includes(c1)
        ? obs.ownCar.usedDryCompounds.length + 1
        : obs.ownCar.usedDryCompounds.length;
    const ruleOk1 =
      obs.mandatoryDryCompounds <= 0 ||
      spec1.category === 'wet' ||
      usedAfter1 >= obs.mandatoryDryCompounds;

    // Cold-track reactive compound defense: penalize slow cold-Hard if rival ahead/behind runs M/S
    const coldHardDefensePenaltyMs =
      obs.weather.trackTempC <= 26.5 &&
      c1 === 'H' &&
      directThreats.some((t) => t.tyreCompound === 'M' || t.tyreCompound === 'S')
        ? 2_400
        : 0;

    // 1-stop pitting right now
    const oneStopMs =
      effectivePitCostMs +
      simulateStintTotalMs({
        state,
        obs,
        compound: c1,
        startWear: 0,
        startTemp: 0.4,
        driverTyreManagement: driverMgmt,
        laps: remainingLaps,
      }) +
      (ruleOk1 ? 0 : 28_000) +
      coldHardDefensePenaltyMs +
      overcutHoldPenaltyMs -
      riskCfg.undercutBiasMs -
      coverUrgencyBoostMs;

    const oneStopGain = stayOutTotalMs - oneStopMs;
    if (!bestNow || oneStopGain > bestNow.gainMs) {
      bestNow = { compound: c1, gainMs: oneStopGain, planKind: '1-stop' };
    }

    // Check 1-stop waiting +3 laps: if delaying 3 laps is clearly better under green flag, wait unless urgent
    if (remainingLaps > 5 && obs.phase === 'running') {
      const delay = 3;
      const waitMs =
        simulateStintTotalMs({
          state,
          obs,
          compound: obs.ownCar.tyreCompound,
          startWear: obs.ownCar.tyreWearPct / 100,
          startTemp: obs.ownCar.tyreTemperatureNorm,
          driverTyreManagement: driverMgmt,
          laps: delay,
        }) +
        effectivePitCostMs +
        simulateStintTotalMs({
          state,
          obs,
          compound: c1,
          startWear: 0,
          startTemp: 0.4,
          driverTyreManagement: driverMgmt,
          laps: remainingLaps - delay,
        }) +
        (ruleOk1 ? 0 : 28_000);
      const delayGain = stayOutTotalMs - waitMs;
      if (!bestLater || delayGain > bestLater.gainMs) {
        bestLater = { gainMs: delayGain };
      }
    }

    // 2-stop multi-stint option when remaining laps >= 10 (splits remaining distance cleanly)
    if (remainingLaps >= 10) {
      const leg1 = Math.floor(remainingLaps / 2);
      const leg2 = remainingLaps - leg1;
      for (const c2 of avail) {
        const spec2 = state.season.compounds[c2];
        const twoStopRuleOk =
          obs.mandatoryDryCompounds <= 0 ||
          spec2.category === 'wet' ||
          new Set([
            ...obs.ownCar.usedDryCompounds,
            ...(spec1.category === 'dry' ? [c1] : []),
            ...(spec2.category === 'dry' ? [c2] : []),
          ]).size >= obs.mandatoryDryCompounds;
        const twoStopMs =
          effectivePitCostMs * 2 +
          simulateStintTotalMs({
            state,
            obs,
            compound: c1,
            startWear: 0,
            startTemp: 0.4,
            driverTyreManagement: driverMgmt,
            laps: leg1,
          }) +
          simulateStintTotalMs({
            state,
            obs,
            compound: c2,
            startWear: 0,
            startTemp: 0.4,
            driverTyreManagement: driverMgmt,
            laps: leg2,
          }) +
          (twoStopRuleOk ? 0 : 28_000) -
          riskCfg.undercutBiasMs * 0.5;
        const twoStopGain = stayOutTotalMs - twoStopMs;
        if (!bestNow || twoStopGain > bestNow.gainMs) {
          bestNow = { compound: c1, gainMs: twoStopGain, planKind: '2-stop' };
        }
      }
    }
  }

  if (!bestNow) {
    return { action: 'stay', targetCompound: obs.ownCar.tyreCompound, gainMs: 0, planKind: '0-stop' };
  }

  const currentSpec = state.season.compounds[obs.ownCar.tyreCompound];
  const wearUrgent = obs.ownCar.tyreWearPct / 100 >= currentSpec.cliffWearThreshold - riskCfg.wearEarlyMargin;
  const vscOpportunistic =
    (obs.phase === 'vsc' || obs.phase === 'safety_car') && bestNow.gainMs > 400;
  const waitingMuchBetter =
    bestLater !== null &&
    bestLater.gainMs > bestNow.gainMs + 1400 &&
    !wearUrgent &&
    coverUrgencyBoostMs === 0;

  if (
    !waitingMuchBetter &&
    (bestNow.gainMs > riskCfg.pitThresholdMs ||
      (wearUrgent && bestNow.gainMs > -1500) ||
      vscOpportunistic)
  ) {
    return {
      action: 'box_now',
      targetCompound: bestNow.compound,
      gainMs: bestNow.gainMs,
      planKind: bestNow.planKind,
      reactiveReason: coverUrgencyBoostMs > 0 ? 'undercut_cover' : undefined,
    };
  }

  return { action: 'stay', targetCompound: obs.ownCar.tyreCompound, gainMs: 0, planKind: '0-stop' };
}

function decideRivalPaceMode(
  car: CarState,
  obs: RivalObservation,
  decisionAction: 'stay' | 'box_now',
): 'save' | 'normal' | 'push' {
  if (obs.phase !== 'running' || obs.ownCar.tyreTemperatureNorm > 1.1) {
    return obs.ownCar.tyreTemperatureNorm > 1.12 ? 'save' : 'normal';
  }
  const ownGapMs =
    obs.publicStandings.find((p) => p.driverId === car.driverId)?.gapToLeaderMs ?? null;
  const contestedThreat = obs.publicStandings.some((p) => {
    if (p.driverId === car.driverId || p.teamId === car.teamId) return false;
    if (p.path !== 'track' && Math.abs(p.position - obs.ownCar.position) <= 2) return true;
    if (ownGapMs === null || p.gapToLeaderMs === null) return false;
    return Math.abs(p.gapToLeaderMs - ownGapMs) <= 4_000;
  });

  // Push on critical out-laps / in-laps when fighting top-8 undercut/overcut windows and temp allows
  if (
    contestedThreat &&
    obs.ownCar.position <= 8 &&
    obs.ownCar.tyreTemperatureNorm < 1.06 &&
    obs.ownCar.tyreWearPct < 74 &&
    (decisionAction === 'box_now' || car.isOutLap || car.tyre.ageLaps <= 1.8)
  ) {
    return 'push';
  }
  if (obs.ownCar.tyreWearPct >= 78) {
    return 'save';
  }
  return 'normal';
}

/**
 * Pure deterministic rival strategist (S01 multi-stop planner + team risk archetype).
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
  if (state.phase === 'finished') {
    return [];
  }
  const canNormalPit = state.phase !== 'red_flag' && canPitNow(state);
  const canRedFlagFreeSwap =
    state.phase === 'red_flag' && Boolean(state.ruleset.allowFreeTyreChangeUnderRedFlag);
  if (!canNormalPit && !canRedFlagFreeSwap) {
    return [];
  }

  const teamMap = new Map(state.season.teams.map((t) => [t.id, t]));
  const commands: RaceCommand[] = [];
  const decisionCooldownMs = 12_000;

  for (let idx = 0; idx < state.cars.length; idx += 1) {
    const car = state.cars[idx]!;
    if (car.isPlayer || car.status !== 'running' || car.path !== 'track') continue;
    if (car.activePitCommandId) continue;

    const staggerMs = (idx % 5) * 750;
    if (!canRedFlagFreeSwap && nextTimeMs - car.lastRivalDecisionMs < decisionCooldownMs + staggerMs) {
      continue;
    }

    const remainingLaps = Math.max(0, state.scheduledLaps - car.completedLaps);
    if (remainingLaps <= 1) continue;
    if (!canRedFlagFreeSwap && car.lapDistanceM >= state.circuit.pitLane.commitPointM) continue;

    const obs = buildRivalObservation(state, car.driverId);

    // Opportunistic red-flag free swap onto best available compound for current wetness
    if (canRedFlagFreeSwap) {
      car.lastRivalDecisionMs = nextTimeMs;
      const avail = Array.from(
        new Set(obs.ownCar.tyreInventory.filter((s) => s.available).map((s) => s.compound)),
      );
      if (avail.length === 0) continue;
      const currentLapMs = evaluateCompoundLapTimeMs({
        circuit: state.circuit,
        season: state.season,
        compound: obs.ownCar.tyreCompound,
        wear: obs.ownCar.tyreWearPct / 100,
        temperatureNorm: 0.9,
        avgWetness: obs.weather.avgWetness,
        gripLevel: state.track.gripLevel,
        trackTempC: obs.weather.trackTempC,
      });
      let bestRfComp: TyreCompound | null = null;
      let bestRfGain = 900;
      for (const comp of avail) {
        if (comp === obs.ownCar.tyreCompound && obs.ownCar.tyreWearPct < 40) continue;
        const lapMs = evaluateCompoundLapTimeMs({
          circuit: state.circuit,
          season: state.season,
          compound: comp,
          wear: 0,
          temperatureNorm: 0.9,
          avgWetness: obs.weather.avgWetness,
          gripLevel: state.track.gripLevel,
          trackTempC: obs.weather.trackTempC,
        });
        if (currentLapMs - lapMs > bestRfGain) {
          bestRfGain = currentLapMs - lapMs;
          bestRfComp = comp;
        }
      }
      if (bestRfComp) {
        commands.push({
          id: `rival-rf-${car.driverId}-${nextTimeMs}`,
          driverId: car.driverId,
          issuedAtMs: nextTimeMs,
          type: 'BOX',
          compound: bestRfComp,
          source: 'rival',
        });
      }
      continue;
    }

    const teamBox = state.pitResources.boxes[car.teamId];
    if (teamBox?.occupiedByDriverId && teamBox.occupiedByDriverId !== car.driverId) {
      continue;
    }

    car.lastRivalDecisionMs = nextTimeMs;
    const teamRisk = teamMap.get(car.teamId)?.strategyRisk ?? 'balanced';
    const decision = evaluateStayVsMultiStop({ state, car, obs, risk: teamRisk });

    const desiredPace = decideRivalPaceMode(car, obs, decision.action);
    if (desiredPace !== car.paceMode) {
      commands.push({
        id: `rival-pace-${car.driverId}-${nextTimeMs}`,
        driverId: car.driverId,
        issuedAtMs: nextTimeMs,
        type: 'SET_PACE',
        paceMode: desiredPace,
        source: 'rival',
      });
    }

    if (decision.action === 'box_now') {
      const cmdId = `rival-box-${car.driverId}-${nextTimeMs}`;
      commands.push({
        id: cmdId,
        driverId: car.driverId,
        issuedAtMs: nextTimeMs,
        type: 'BOX',
        compound: decision.targetCompound,
        source: 'rival',
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'rival',
        commandId: cmdId,
        driverId: car.driverId,
        reason: 'RIVAL_BOX_DECISION',
        summary: `对手 ${car.driverId} (${teamRisk}/${decision.planKind}) 决定进站换 ${decision.targetCompound}（净收益 ${Math.round(decision.gainMs)}ms）`,
        details: {
          currentCompound: obs.ownCar.tyreCompound,
          targetCompound: decision.targetCompound,
          planKind: decision.planKind,
          teamRisk,
          avgWetness: obs.weather.avgWetness,
          wearPct: obs.ownCar.tyreWearPct,
        },
      });
    }
  }

  return commands;
}
