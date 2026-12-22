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
import { computeStandings } from '../core/ranking.js';
import { emitDiagnostic } from '../core/scheduler.js';
import { estimateCrewReadiness } from '../pit/crewReadiness.js';
import { aquaplaningProbability } from '../pace/aquaplaning.js';
import { calculatePitLossMs } from '../pit/pitModel.js';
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
  if (args.state.ruleset.requiredCapabilities.includes('wet_slick_aquaplaning') &&
      args.state.season.compounds[args.compound].category === 'dry') {
    const threshold = args.state.ruleset.aquaplaningConfig?.wetnessThreshold ?? 0.38;
    const wetSkill = args.state.drivers[args.obs.driverId]?.wetSkill ?? 0.85;
    const duration = (args.state.ruleset.aquaplaningConfig?.maxSlowdownMs ?? 9500) * (7000 / 9500);
    const expectedLossPerLap = args.state.track.sectorWetness.reduce(
      (loss, wetness) => loss + aquaplaningProbability(wetness, threshold, 'normal', wetSkill) * duration * 0.58,
      0,
    );
    total += expectedLossPerLap * args.laps;
  }
  // A neutralization is temporary. Use a short estimate and model the rest of
  // the stint at green-flag temperature without reading future race control.
  const neutralLaps = args.obs.phase === 'safety_car' ? 2 : args.obs.phase === 'vsc' ? 1 : 0;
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
      racePhase: i < neutralLaps ? args.obs.phase : 'running',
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

function estimateRejoinTrafficContext(args: {
  state: RaceState;
  obs: RivalObservation;
  ownGapMs: number;
  effectivePitCostMs: number;
}): {
  ownGapAheadMs: number | null;
  ownGapBehindMs: number | null;
  rejoinGapAheadMs: number | null;
  avgOvertakeDifficulty: number;
  rejoinInTraffic: boolean;
} {
  const { state, obs, ownGapMs, effectivePitCostMs } = args;
  const ownIdx = obs.publicStandings.findIndex((p) => p.driverId === obs.driverId);
  const carAhead = ownIdx > 0 ? obs.publicStandings[ownIdx - 1] : undefined;
  const carBehind =
    ownIdx >= 0 && ownIdx < obs.publicStandings.length - 1
      ? obs.publicStandings[ownIdx + 1]
      : undefined;

  const ownGapAheadMs =
    carAhead && carAhead.gapToLeaderMs !== null
      ? Math.max(0, ownGapMs - carAhead.gapToLeaderMs)
      : null;
  const ownGapBehindMs =
    carBehind && carBehind.gapToLeaderMs !== null
      ? Math.max(0, carBehind.gapToLeaderMs - ownGapMs)
      : null;

  const zones = state.circuit.overtakingZones;
  const avgOvertakeDifficulty =
    zones.length > 0
      ? zones.reduce((acc, z) => acc + z.difficulty, 0) / zones.length
      : 0.55;

  const projectedOwnGapMs = ownGapMs + effectivePitCostMs;
  const aheadAtRejoin = obs.publicStandings
    .filter(
      (p) =>
        p.driverId !== obs.driverId &&
        p.path === 'track' &&
        p.gapToLeaderMs !== null &&
        p.gapToLeaderMs <= projectedOwnGapMs,
    )
    .sort((a, b) => (b.gapToLeaderMs ?? 0) - (a.gapToLeaderMs ?? 0))[0];

  const rejoinGapAheadMs =
    aheadAtRejoin && aheadAtRejoin.gapToLeaderMs !== null
      ? Math.max(0, projectedOwnGapMs - aheadAtRejoin.gapToLeaderMs)
      : null;

  return {
    ownGapAheadMs,
    ownGapBehindMs,
    rejoinGapAheadMs,
    avgOvertakeDifficulty,
    rejoinInTraffic: rejoinGapAheadMs !== null && rejoinGapAheadMs < 1_800,
  };
}

function buildPublicContextSignature(args: {
  state: RaceState;
  obs: RivalObservation;
  effectivePitCostMs: number;
}): string {
  const { state, obs, effectivePitCostMs } = args;
  const ownGapMs =
    obs.publicStandings.find((p) => p.driverId === obs.driverId)?.gapToLeaderMs ?? 0;
  const traffic = estimateRejoinTrafficContext({ state, obs, ownGapMs, effectivePitCostMs });
  const gapAheadBucket =
    traffic.ownGapAheadMs === null ? 'none' : Math.min(8, Math.floor(traffic.ownGapAheadMs / 800));
  const gapBehindBucket =
    traffic.ownGapBehindMs === null ? 'none' : Math.min(8, Math.floor(traffic.ownGapBehindMs / 800));
  const threatSig = obs.publicStandings
    .filter(
      (p) =>
        p.driverId !== obs.driverId &&
        p.teamId !== obs.publicStandings.find((x) => x.driverId === obs.driverId)?.teamId &&
        (Math.abs(p.position - obs.ownCar.position) <= 2 ||
          (p.gapToLeaderMs !== null && Math.abs(p.gapToLeaderMs - ownGapMs) <= 6_000)),
    )
    .slice(0, 4)
    .map((t) => `${t.driverId}:${t.position}:${t.pitStops}:${t.path}:${t.tyreCompound}`)
    .join(',');

  return [
    obs.phase,
    obs.ownCar.position,
    gapAheadBucket,
    gapBehindBucket,
    traffic.rejoinInTraffic ? 't1' : 't0',
    threatSig,
  ].join('|');
}

function evaluateStayVsMultiStop(args: {
  state: RaceState;
  car: CarState;
  obs: RivalObservation;
  risk: StrategyRiskProfile;
  effectivePitCostMs: number;
}): {
  action: 'stay' | 'box_now';
  targetCompound: TyreCompound;
  gainMs: number;
  planKind: '0-stop' | '1-stop' | '2-stop';
  reactiveReason?: string;
} {
  const { state, car, obs, risk, effectivePitCostMs } = args;
  const driverMgmt = state.drivers[car.driverId]?.tyreManagement ?? 0.85;
  const remainingLaps = Math.max(1, Math.min(28, state.scheduledLaps - obs.ownCar.completedLaps));
  const riskCfg = getRiskAdjustments(risk);
  const currentSpec = state.season.compounds[obs.ownCar.tyreCompound];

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

  // 1. Undercut Cover signal: close threat is visibly in pit OR recently pitted onto faster tyres
  const visibleThreatBoxing = directThreats.some(
    (t) => t.path !== 'track' || t.pitStops > obs.ownCar.pitStops,
  );
  // Check if a threat ahead boxed and rejoined in traffic OR on cold slow-warming Hard tyres
  const threatInTrafficOrColdOffset = directThreats.some((t) => {
    if (t.pitStops <= obs.ownCar.pitStops || t.path !== 'track' || t.position <= obs.ownCar.position) {
      return false;
    }
    const coldThresh = state.season.compounds[t.tyreCompound]?.coldTrackThresholdC ?? 0;
    if (coldThresh > 0 && obs.weather.trackTempC <= coldThresh) {
      return true;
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

  const trafficCtx = estimateRejoinTrafficContext({
    state,
    obs,
    ownGapMs,
    effectivePitCostMs,
  });

  // Undercut vs Overcut tactical deltas (strictly causal)
  const inDirtyAir = trafficCtx.ownGapAheadMs !== null && trafficCtx.ownGapAheadMs < 1_500;
  const cleanRejoinWindow =
    trafficCtx.rejoinGapAheadMs === null || trafficCtx.rejoinGapAheadMs > 2_400;
  const trafficRejoinPenaltyMs =
    trafficCtx.rejoinGapAheadMs !== null && trafficCtx.rejoinGapAheadMs < 1_800
      ? Math.round(
          (1_800 - trafficCtx.rejoinGapAheadMs) * (0.9 + trafficCtx.avgOvertakeDifficulty * 1.4) +
            1_400 * trafficCtx.avgOvertakeDifficulty,
        )
      : 0;

  const undercutCleanWindowBonusMs =
    inDirtyAir && cleanRejoinWindow && !visibleThreatBoxing && obs.ownCar.tyreWearPct >= 24
      ? risk === 'aggressive'
        ? 2_200
        : risk === 'balanced'
          ? 1_700
          : 900
      : 0;

  const coverUrgencyBoostMs =
    visibleThreatBoxing &&
    !threatInTrafficOrColdOffset &&
    !trafficCtx.rejoinInTraffic &&
    obs.ownCar.tyreWearPct >= 26 &&
    obs.ownCar.position <= 8
      ? risk === 'aggressive'
        ? 3_200
        : risk === 'balanced'
          ? 2_500
          : 1_800
      : 0;

  const healthyTyreForOvercut = obs.ownCar.tyreWearPct / 100 < currentSpec.cliffWearThreshold - 0.14;
  const overcutHoldPenaltyMs =
    healthyTyreForOvercut &&
    (threatInTrafficOrColdOffset || (!inDirtyAir && trafficCtx.rejoinInTraffic && obs.ownCar.position <= 8))
      ? 2_600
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

    // Cold-track reactive compound defense: penalize slow cold-warming compound against fast rivals
    const coldThresh1 = spec1.coldTrackThresholdC ?? (c1 === 'H' ? 27 : 0);
    const coldHardDefensePenaltyMs =
      coldThresh1 > 0 &&
      obs.weather.trackTempC <= coldThresh1 &&
      directThreats.some((t) => t.tyreCompound === 'M' || t.tyreCompound === 'S')
        ? 2_600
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
      trafficRejoinPenaltyMs +
      overcutHoldPenaltyMs -
      riskCfg.undercutBiasMs -
      undercutCleanWindowBonusMs -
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
          (twoStopRuleOk ? 0 : 28_000) +
          trafficRejoinPenaltyMs +
          overcutHoldPenaltyMs -
          riskCfg.undercutBiasMs * 0.5 -
          undercutCleanWindowBonusMs * 0.5 -
          coverUrgencyBoostMs * 0.5;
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

  const wearUrgent = obs.ownCar.tyreWearPct / 100 >= currentSpec.cliffWearThreshold - riskCfg.wearEarlyMargin;
  const vscOpportunistic =
    (obs.phase === 'vsc' || obs.phase === 'safety_car') && bestNow.gainMs > 400;
  const waitingMuchBetter =
    bestLater !== null &&
    bestLater.gainMs > bestNow.gainMs + 1400 &&
    !wearUrgent &&
    coverUrgencyBoostMs === 0 &&
    undercutCleanWindowBonusMs === 0;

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
      reactiveReason:
        coverUrgencyBoostMs > 0
          ? 'undercut_cover'
          : undercutCleanWindowBonusMs > 0
            ? 'undercut_attack'
            : undefined,
    };
  }

  return {
    action: 'stay',
    targetCompound: obs.ownCar.tyreCompound,
    gainMs: 0,
    planKind: '0-stop',
    reactiveReason: overcutHoldPenaltyMs > 0 ? 'overcut_extend' : undefined,
  };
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
  const { baseTransitMs, baseServiceMs, rivalPitLossModel } = state.circuit.pitLane;
  const baseLaneDurationMs = baseTransitMs + baseServiceMs;
  const neutralized = state.phase === 'vsc' || state.phase === 'safety_car';
  const effectivePitCostMs = rivalPitLossModel === 'track_bypass'
    ? calculatePitLossMs(state, baseLaneDurationMs)
    : (baseLaneDurationMs - 9_000) * (neutralized ? 0.58 : 1);
  const commands: RaceCommand[] = [];
  const readinessEnabled = state.ruleset.requiredCapabilities.includes('pit_crew_readiness');
  const aquaplaningEnabled = state.ruleset.requiredCapabilities.includes('wet_slick_aquaplaning');
  const decisionCooldownMs = 12_000;
  let cachedStandings: ReturnType<typeof computeStandings> | null = null;

  for (let idx = 0; idx < state.cars.length; idx += 1) {
    const car = state.cars[idx]!;
    if (car.isPlayer || car.status !== 'running' || car.path !== 'track') continue;

    const remainingLaps = Math.max(0, state.scheduledLaps - car.completedLaps);
    if (remainingLaps <= 1) continue;
    if (!canRedFlagFreeSwap && car.lapDistanceM >= state.circuit.pitLane.commitPointM) continue;

    const activeRec = car.activePitCommandId
      ? state.commandRecords[car.activePitCommandId]
      : undefined;
    if (car.activePitCommandId && (!activeRec || activeRec.status !== 'accepted')) {
      continue;
    }

    // Reconsider just before the preparation deadline, even between normal planning intervals.
    const timeToBox = readinessEnabled
      ? (state.circuit.pitLane.entryM - car.lapDistanceM) / Math.max(1, car.lastSpeedMps) * 1000 + Math.round(baseTransitMs / 2)
      : Infinity;
    const prepLead = state.circuit.pitLane.crewPrepLeadMs ?? 14_000;
    const prepWindow = readinessEnabled && !car.activePitCommandId &&
      timeToBox >= prepLead && timeToBox <= prepLead + decisionCooldownMs &&
      nextTimeMs - car.lastRivalDecisionMs >= 1000;
    if (!canRedFlagFreeSwap && !prepWindow && nextTimeMs - car.lastRivalDecisionMs < 4_000) {
      continue;
    }

    if (!cachedStandings) {
      cachedStandings = computeStandings(state);
    }
    const obs = buildRivalObservation(state, car.driverId, cachedStandings);

    // Opportunistic red-flag free swap onto best available compound for current wetness
    if (canRedFlagFreeSwap) {
      if (car.activePitCommandId) continue;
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

    const contextSig = buildPublicContextSignature({ state, obs, effectivePitCostMs });
    const contextChanged = Boolean(car.lastRivalContextSig && car.lastRivalContextSig !== contextSig);
    const staggerMs = (idx % 5) * 750;
    if (!contextChanged && !prepWindow && nextTimeMs - car.lastRivalDecisionMs < decisionCooldownMs + staggerMs) {
      if (!car.lastRivalContextSig) {
        car.lastRivalContextSig = contextSig;
      }
      continue;
    }

    const teamBox = state.pitResources.boxes[car.teamId];
    if (
      !car.activePitCommandId &&
      teamBox?.occupiedByDriverId &&
      teamBox.occupiedByDriverId !== car.driverId
    ) {
      continue;
    }

    car.lastRivalDecisionMs = nextTimeMs;
    car.lastRivalContextSig = contextSig;
    const teamRisk = teamMap.get(car.teamId)?.strategyRisk ?? 'balanced';
    const prepCost = readinessEnabled && !car.activePitCommandId
      ? estimateCrewReadiness(state, car).pitCrewEstimatedPenaltyMs : 0;
    const decision = evaluateStayVsMultiStop({ state, car, obs, risk: teamRisk, effectivePitCostMs: effectivePitCostMs + prepCost });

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

    if (car.activePitCommandId) {
      if (aquaplaningEnabled && car.pendingPitCompound) {
        const threshold = state.ruleset.aquaplaningConfig?.wetnessThreshold ?? 0.38;
        const target = decision.action === 'stay' ? car.tyre.compound : decision.targetCompound;
        const changesCategory = state.season.compounds[target].category !== state.season.compounds[car.pendingPitCompound].category;
        // Keep the current plan through small changes around the wet/dry crossover.
        const peakWetness = Math.max(...state.track.sectorWetness);
        if (changesCategory && Math.abs(peakWetness - threshold) < 0.05 && decision.gainMs < 5000) continue;
      }
      if (readinessEnabled && timeToBox < prepLead && decision.action === 'box_now' &&
          decision.gainMs < estimateCrewReadiness(state, { ...car, pitCallIssuedAtMs: null }).pitCrewEstimatedPenaltyMs) continue;
      if (decision.action === 'stay') {
        const cancelId = `rival-cancel-${car.driverId}-${nextTimeMs}`;
        commands.push({
          id: cancelId,
          driverId: car.driverId,
          issuedAtMs: nextTimeMs,
          type: 'CANCEL_PIT',
          source: 'rival',
        });
        emitDiagnostic(state, diagnostics, {
          simulationTimeMs: nextTimeMs,
          category: 'rival',
          commandId: cancelId,
          driverId: car.driverId,
          reason: 'RIVAL_CANCEL_DECISION',
          summary: `对手 ${car.driverId} (${teamRisk}) 根据实时交通/车距在锁定点前取消进站 (${decision.reactiveReason ?? 'overcut'})`,
        });
      } else if (
        decision.action === 'box_now' &&
        decision.targetCompound !== car.pendingPitCompound
      ) {
        const cancelId = `rival-cancel-${car.driverId}-${nextTimeMs}`;
        const cmdId = `rival-box-${car.driverId}-${nextTimeMs}`;
        commands.push(
          {
            id: cancelId,
            driverId: car.driverId,
            issuedAtMs: nextTimeMs,
            type: 'CANCEL_PIT',
            source: 'rival',
          },
          {
            id: cmdId,
            driverId: car.driverId,
            issuedAtMs: nextTimeMs,
            type: 'BOX',
            compound: decision.targetCompound,
            source: 'rival',
          },
        );
        emitDiagnostic(state, diagnostics, {
          simulationTimeMs: nextTimeMs,
          category: 'rival',
          commandId: cmdId,
          driverId: car.driverId,
          reason: 'RIVAL_SWITCH_COMPOUND',
          summary: `对手 ${car.driverId} 在锁定点前改换进站目标配方为 ${decision.targetCompound}`,
        });
      }
      continue;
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
