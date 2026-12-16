import type {
  AdvanceResult,
  CarState,
  DiagnosticLogEntry,
  RaceCommand,
  RaceEvent,
  RaceState,
  ScenarioBundle,
  SegmentPerfStatus,
  StepInput,
  StepResult,
} from '@pitwall/contracts';
import { MINI_SECTOR_COUNT } from '@pitwall/contracts';
import { createRngState } from './rng.js';
import {
  createInitialLiveTelemetry,
  recordObservedLapCompletion,
  recordObservedStintTransition,
} from './liveTelemetry.js';
import { computeStandings } from './ranking.js';
import { validateCommand } from './validation.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY, sortStepEvents } from './scheduler.js';
import { computeFreeSpeedMps } from '../pace/paceModel.js';
import { advanceTyreState, computeTyreCliffRisk } from '../tyres/tyreModel.js';
import { advanceCarInPit } from '../pit/pitModel.js';
import { applyScheduledRaceControl, updateRaceControl } from '../race-control/raceControl.js';
import { evaluateAndAdvanceIncidents } from '../race-control/incidentModel.js';
import { getEffectiveSpeedMultiplier } from '../race-control/rulesEngine.js';
import {
  advanceCarErsState,
  advanceCarFuelState,
  initializeCarFuelState,
  initializeCarsDrsState,
  updateCarDrsOnStep,
  updateCarsDrsState,
} from '../energy/energyModel.js';
import { resolveTrackTrafficAndMovement, type TrackCarProposal } from '../traffic/trafficModel.js';
import { evaluateRivalCommands } from '../rivals/rivalAi.js';

export const FIXED_STEP_MS = 250;

function findSectorIndex(state: RaceState, lapDistanceM: number): 1 | 2 | 3 {
  for (const sector of state.circuit.sectors) {
    if (lapDistanceM >= sector.startM && lapDistanceM < sector.endM) {
      return sector.index;
    }
  }
  return 3;
}

function findMiniSectorIndex(lengthM: number, lapDistanceM: number): number {
  const segLen = lengthM / MINI_SECTOR_COUNT;
  return Math.max(0, Math.min(MINI_SECTOR_COUNT - 1, Math.floor(lapDistanceM / segLen)));
}

function evaluateSegmentStatus(
  elapsedMs: number,
  personalBest: number | null,
  sessionBest: number | null,
): { status: SegmentPerfStatus; nextPersonal: number; nextSession: number } {
  const nextSession = sessionBest === null || elapsedMs < sessionBest ? elapsedMs : sessionBest;
  const nextPersonal = personalBest === null || elapsedMs < personalBest ? elapsedMs : personalBest;
  let status: SegmentPerfStatus = 'yellow';
  if (sessionBest === null || elapsedMs <= sessionBest) {
    status = 'purple';
  } else if (personalBest === null || elapsedMs <= personalBest) {
    status = 'green';
  }
  return { status, nextPersonal, nextSession };
}

export function initialize(bundle: ScenarioBundle, seed: number): RaceState {
  const cloned = structuredClone(bundle);
  const { circuit, season, drivers, ruleset, scenario } = cloned;

  const driverMap: RaceState['drivers'] = {};
  for (const d of drivers.drivers) {
    driverMap[d.id] = d;
  }

  const teamBoxes: RaceState['pitResources']['boxes'] = {};
  for (const team of season.teams) {
    teamBoxes[team.id] = { occupiedByDriverId: null, queueDriverIds: [] };
  }

  const sortedInitial = [...scenario.initialCars].sort(
    (a, b) =>
      b.completedLaps * circuit.lengthM +
      b.lapDistanceM -
      (a.completedLaps * circuit.lengthM + a.lapDistanceM),
  );
  const startPosMap = new Map<string, number>();
  sortedInitial.forEach((c, i) => startPosMap.set(c.driverId, i + 1));

  const cars: CarState[] = scenario.initialCars.map((spec) => {
    const profile = driverMap[spec.driverId]!;
    const isPlayer = scenario.playerDriverIds.includes(spec.driverId);
    const compoundSpec = season.compounds[spec.currentTyre.compound];
    const preDriverStints =
      scenario.preTakeoverHistory?.stints.filter((s) => s.driverId === spec.driverId) ?? [];
    const derivedPreDry = Array.from(
      new Set(
        preDriverStints
          .map((s) => s.compound)
          .filter((comp) => season.compounds[comp]?.category === 'dry'),
      ),
    );
    const usedDryCompounds = spec.usedDryCompounds
      ? [...spec.usedDryCompounds]
      : derivedPreDry.length > 0
        ? derivedPreDry
        : compoundSpec.category === 'dry'
          ? [spec.currentTyre.compound]
          : [];

    let sectorIndex: 1 | 2 | 3 = 1;
    for (const sector of circuit.sectors) {
      if (spec.lapDistanceM >= sector.startM && spec.lapDistanceM < sector.endM) {
        sectorIndex = sector.index;
        break;
      }
    }

    const sectorStatuses: [SegmentPerfStatus, SegmentPerfStatus, SegmentPerfStatus] = [
      spec.sectorTimesMs[0] !== null ? 'green' : 'none',
      spec.sectorTimesMs[1] !== null ? 'green' : 'none',
      spec.sectorTimesMs[2] !== null ? 'green' : 'none',
    ];
    const miniIdx = findMiniSectorIndex(circuit.lengthM, spec.lapDistanceM);
    const miniStatuses: SegmentPerfStatus[] = Array.from({ length: MINI_SECTOR_COUNT }, (_, idx) =>
      idx < miniIdx ? 'green' : 'none',
    );

    const initialRemainingLaps = Math.max(
      1,
      scenario.scheduledLaps - spec.completedLaps - spec.lapDistanceM / Math.max(1, circuit.lengthM),
    );
    const fuelInit = initializeCarFuelState(initialRemainingLaps, circuit);

    return {
      driverId: spec.driverId,
      ...(spec.damagePaceLossMs !== undefined && { damagePaceLossMs: spec.damagePaceLossMs }),
      teamId: profile.teamId,
      isPlayer,
      startPosition: startPosMap.get(spec.driverId) ?? 1,
      completedLaps: spec.completedLaps,
      lapDistanceM: spec.lapDistanceM,
      totalDistanceM: spec.completedLaps * circuit.lengthM + spec.lapDistanceM,
      sectorIndex,
      path: 'track',
      pitProgressMs: 0,
      pitTargetMs: 0,
      pitProgressNorm: 0,
      pitEntrySimTimeMs: null,
      pitWaitStartedMs: null,
      currentLapTimeMs: spec.currentLapTimeMs,
      lastLapMs: spec.lastLapMs,
      bestLapMs: spec.lastLapMs,
      sectorTimesMs: [...spec.sectorTimesMs] as [number | null, number | null, number | null],
      bestSectorTimesMs: [...spec.sectorTimesMs] as [number | null, number | null, number | null],
      sectorStatuses,
      bestMiniSectorMs: Array(MINI_SECTOR_COUNT).fill(null),
      miniSectorStatuses: miniStatuses,
      currentMiniSectorIndex: miniIdx,
      currentMiniSectorElapsedMs: Math.round(spec.currentLapTimeMs / Math.max(1, miniIdx + 1)),
      currentSectorElapsedMs: Math.round(spec.currentLapTimeMs / Math.max(1, sectorIndex)),
      lastSpeedMps: circuit.lengthM / (circuit.baseLapTimeMs / 1000),
      tyre: {
        setId: spec.currentTyre.setId,
        compound: spec.currentTyre.compound,
        ageLaps: spec.currentTyre.ageLaps,
        wear: spec.currentTyre.wear,
        temperatureNorm: 0.85,
      },
      tyreInventory: spec.tyreInventory.map((s) => ({ ...s })),
      usedDryCompounds,
      paceMode: 'normal',
      ersMode: 'balanced',
      ersEnergyPct: 72,
      ersLapDeployPct: 0,
      ersDeploying: false,
      drsEligible: false,
      drsActive: false,
      drsEligibleZoneIds: [],
      fuelMode: fuelInit.fuelMode,
      fuelRemainingKg: fuelInit.fuelRemainingKg,
      fuelBurnPerLapKg: fuelInit.fuelBurnPerLapKg,
      fuelDeltaLaps: fuelInit.fuelDeltaLaps,
      teamOrder: 'free',
      status: spec.retirementReason ? 'retired' : 'running',
      retirementReason: spec.retirementReason ?? null,
      finishTimeMs: null,
      pitStops: spec.pitStops,
      totalPitLossMs: 0,
      isOutLap: false,
      activePitCommandId: null,
      pendingPitCompound: null,
      pendingPitSetId: null,
      pitFromCompound: null,
      lapTimingInvalidated: false,
      hadNeutralizationThisLap: false,
      trafficState: 'clean_air',
      blockedByDriverId: null,
      trafficTimeLostMs: 0,
      overtakesCompleted: 0,
      blueFlagActive: false,
      lastRivalDecisionMs: scenario.takeoverTimeMs,
      cliffWarnedThisStint: false,
    };
  });

  const maxCompleted = Math.max(...cars.map((c) => c.completedLaps));
  const initialTotalElapsedMs = scenario.initialTotalElapsedMs ?? scenario.takeoverTimeMs;
  const maxTotalElapsedMs = ruleset.maxTotalElapsedMs ?? null;

  const initialStandings = [...cars].sort((a, b) => b.totalDistanceM - a.totalDistanceM);
  const initialPositions: Record<string, number> = {};
  const initialCompounds: Record<string, CarState['tyre']['compound']> = {};
  initialStandings.forEach((c, idx) => {
    initialPositions[c.driverId] = idx + 1;
    initialCompounds[c.driverId] = c.tyre.compound;
  });

  const initialRubberLevel =
    scenario.initialRubberLevel ??
    (scenario.initialWeather.sectorWetness[0] > 0.2 ? 0.08 : 0.35);

  const preHistory = scenario.preTakeoverHistory;
  const initialLapHistory =
    preHistory && preHistory.laps.length > 0
      ? (() => {
          const byLap = new Map<number, typeof preHistory.laps>();
          for (const r of preHistory.laps) {
            const arr = byLap.get(r.lap);
            if (arr) arr.push(r);
            else byLap.set(r.lap, [r]);
          }
          const entries = [...byLap.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([lap, rows]) => {
              const positions: Record<string, number> = {};
              const compounds: Record<string, CarState['tyre']['compound']> = {};
              for (const row of rows) {
                positions[row.driverId] = row.position;
                compounds[row.driverId] = row.compound;
              }
              return {
                lap,
                positions,
                compounds,
                source: 'historical_pre_takeover' as const,
              };
            });
          if (!entries.some((e) => e.lap === maxCompleted)) {
            entries.push({
              lap: maxCompleted,
              positions: initialPositions,
              compounds: initialCompounds,
              source: 'historical_pre_takeover' as const,
            });
          }
          return entries;
        })()
      : [
          {
            lap: maxCompleted,
            positions: initialPositions,
            compounds: initialCompounds,
            source: 'simulated' as const,
          },
        ];

  const initialPitStopRecords = preHistory
    ? preHistory.pitStops.map((p) => {
        const beforeRow = preHistory.laps.find((l) => l.lap === p.lap && l.driverId === p.driverId);
        const afterRow = preHistory.laps.find((l) => l.lap === p.lap + 1 && l.driverId === p.driverId);
        return {
          driverId: p.driverId,
          driverCode: driverMap[p.driverId]?.code ?? p.driverId,
          lap: p.lap,
          simulationTimeMs: 0,
          fromCompound: p.fromCompound,
          toCompound: p.toCompound,
          pitLossMs: p.laneDurationMs ?? 0,
          queueWaitMs: 0,
          positionBefore: beforeRow?.position ?? startPosMap.get(p.driverId) ?? 1,
          positionAfter: afterRow?.position ?? beforeRow?.position ?? 1,
          wasRedFlagSwap: false,
          source: 'historical_pre_takeover' as const,
        };
      })
    : [];

  const state: RaceState = {
    schemaVersion: scenario.schemaVersion,
    revision: 0,
    simulationTimeMs: scenario.takeoverTimeMs,
    scenarioId: scenario.id,
    scenarioVersion: scenario.version,
    synthetic: scenario.synthetic,
    licenseStatus: scenario.provenance.licenseStatus,
    provenanceNote: scenario.provenance.sourceNote,
    scenarioTitle: scenario.title,
    scheduledLaps: scenario.scheduledLaps,
    playerTeamId: scenario.playerTeamId,
    playerDriverIds: [...scenario.playerDriverIds] as [string, string],
    phase: 'running',
    globalFlag: 'green',
    raceClock: {
      elapsedMs: scenario.takeoverTimeMs,
      maxRaceTimeMs: ruleset.maxRaceTimeMs,
      remainingMs: Math.max(0, ruleset.maxRaceTimeMs - scenario.takeoverTimeMs),
      totalElapsedMs: initialTotalElapsedMs,
      maxTotalElapsedMs,
      totalRemainingMs:
        maxTotalElapsedMs !== null ? Math.max(0, maxTotalElapsedMs - initialTotalElapsedMs) : null,
    },
    redFlagPausedClockMs: 0,
    localFlags: [
      { sectorIndex: 1, flag: 'clear' },
      { sectorIndex: 2, flag: 'clear' },
      { sectorIndex: 3, flag: 'clear' },
    ],
    weather: {
      rainIntensity: scenario.initialWeather.rainIntensity,
      airTempC: scenario.initialWeather.airTempC,
      trackTempC: scenario.initialWeather.trackTempC,
      lastUpdatedMs: scenario.takeoverTimeMs,
    },
    track: {
      sectorWetness: [...scenario.initialWeather.sectorWetness] as [number, number, number],
      gripLevel: Math.max(
        0.52,
        Math.min(
          1,
          circuit.baseGrip +
            initialRubberLevel * 0.07 -
            ((scenario.initialWeather.sectorWetness[0] +
              scenario.initialWeather.sectorWetness[1] +
              scenario.initialWeather.sectorWetness[2]) /
              3) *
              0.22,
        ),
      ),
      rubberLevel: initialRubberLevel,
    },
    circuit,
    season,
    drivers: driverMap,
    ruleset,
    objectives: scenario.objectives,
    weatherSchedule: [...scenario.weatherSchedule].sort((a, b) => a.atMs - b.atMs),
    raceControlSchedule: [...(scenario.raceControlSchedule ?? [])].sort((a, b) => a.atMs - b.atMs),
    appliedRaceControlEventIds: [],
    incidentConfig: scenario.incidentConfig ? { ...scenario.incidentConfig } : undefined,
    activeIncident: null,
    evaluatedIncidentLaps: [],
    redFlagCount: 0,
    lastSevereIncidentLap: undefined,
    rivalPendingCommands: [],
    cars,
    pitResources: { boxes: teamBoxes },
    processedCommandIds: [],
    commandRecords: {},
    eventSeq: 0,
    logSeq: 0,
    rngState: createRngState(seed),
    checkeredTriggered: false,
    finishReason: null,
    leaderCompletedLaps: maxCompleted,
    evaluatedOvertakeIds: [],
    evaluatedBlueFlagIds: [],
    sessionBestSectorMs: [null, null, null],
    sessionBestMiniSectorMs: Array(MINI_SECTOR_COUNT).fill(null),
    sessionBestLapMs: null,
    lapHistory: initialLapHistory,
    pitStopRecords: initialPitStopRecords,
    liveTelemetry: createInitialLiveTelemetry({
      scenario,
      circuit,
      drivers: driverMap,
      cars,
    }),
    postRaceReference: scenario.historicalReference
      ? structuredClone(scenario.historicalReference)
      : undefined,
    provenance: scenario.provenance.dataClass,
  };
  initializeCarsDrsState(state);
  return state;
}

function applyCommand(
  state: RaceState,
  command: RaceCommand,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
  allowRivalSource = false,
): void {
  const isInternalRival = allowRivalSource && command.source === 'rival';
  const validation = validateCommand(state, command, { allowRivalSource });
  if (!validation.valid) {
    if (!state.processedCommandIds.includes(command.id)) {
      state.processedCommandIds.push(command.id);
      if (!isInternalRival) {
        state.commandRecords[command.id] = {
          commandId: command.id,
          driverId: command.driverId,
          type: command.type,
          status: 'rejected',
          issuedAtMs: command.issuedAtMs,
          updatedAtMs: nextTimeMs,
          compound: command.type === 'BOX' ? command.compound : undefined,
          paceMode: command.type === 'SET_PACE' ? command.paceMode : undefined,
          teamOrder: command.type === 'SET_TEAM_ORDER' ? command.teamOrder : undefined,
          reason: validation.reason,
        };
      }
    }
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_REJECTED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${command.driverId} 指令被拒绝：${validation.reason}`,
        payload: { type: command.type, reason: validation.reason },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'COMMAND_REJECTED',
      summary: `${command.type} 被拒绝：${validation.reason}`,
    });
    return;
  }

  state.processedCommandIds.push(command.id);
  const car = state.cars.find((c) => c.driverId === command.driverId)!;

  if (command.type === 'BOX') {
    const set = car.tyreInventory.find((s) => s.compound === command.compound && s.available)!;

    // Red flag free tyre swap executes immediately in place with 0 pit loss (R03)
    if (state.phase === 'red_flag' && state.ruleset.allowFreeTyreChangeUnderRedFlag) {
      const fromCompound = car.tyre.compound;
      set.available = false;
      car.tyre = {
        setId: set.setId,
        compound: set.compound,
        ageLaps: set.usedLaps,
        wear: set.wear,
        temperatureNorm: 0.55,
      };
      car.cliffWarnedThisStint = false;
      const compSpec = state.season.compounds[set.compound];
      if (compSpec.category === 'dry' && !car.usedDryCompounds.includes(set.compound)) {
        car.usedDryCompounds.push(set.compound);
      }
      if (car.activePitCommandId && state.commandRecords[car.activePitCommandId]) {
        const superseded = state.commandRecords[car.activePitCommandId]!;
        if (superseded.status === 'accepted' || superseded.status === 'committed') {
          superseded.status = 'cancelled';
          superseded.updatedAtMs = nextTimeMs;
          superseded.reason = '红旗免费换胎已覆盖原进站指令';
        }
      }
      car.pitStops += 1;
      car.activePitCommandId = null;
      car.pendingPitCompound = null;
      car.pendingPitSetId = null;
      recordObservedStintTransition(state, car, {
        newSetId: set.setId,
        newCompound: set.compound,
        isRedFlagSwap: true,
      });

      const curStandings = computeStandings(state);
      const curPos = curStandings.find((s) => s.car.driverId === car.driverId)?.position ?? 1;
      const driverCode = state.drivers[car.driverId]?.code ?? car.driverId;
      state.pitStopRecords.push({
        driverId: car.driverId,
        driverCode,
        lap: state.leaderCompletedLaps + 1,
        simulationTimeMs: nextTimeMs,
        fromCompound,
        toCompound: set.compound,
        pitLossMs: 0,
        queueWaitMs: 0,
        positionBefore: curPos,
        positionAfter: curPos,
        wasRedFlagSwap: true,
        source: 'simulated',
      });

      state.commandRecords[command.id] = {
        commandId: command.id,
        driverId: command.driverId,
        type: 'BOX',
        status: 'completed',
        issuedAtMs: command.issuedAtMs,
        updatedAtMs: nextTimeMs,
        compound: command.compound,
        reason: `红旗停赛期免费换上 ${command.compound} 胎`,
      };

      if (!isInternalRival) {
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.COMMAND,
          type: 'PIT_EXIT',
          driverId: car.driverId,
          commandId: command.id,
          message: `${driverCode} 红旗期间完成免费换胎（换上 ${command.compound} 胎）`,
          payload: { compound: command.compound, pitLossMs: 0, wasRedFlagSwap: true },
        });
      }
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: isInternalRival ? 'rival' : 'pit',
        commandId: command.id,
        driverId: car.driverId,
        reason: 'RED_FLAG_TYRE_SWAP',
        summary: `${driverCode} 红旗期间原地免费换上 ${command.compound} 胎`,
      });
      return;
    }

    car.activePitCommandId = command.id;
    car.pendingPitCompound = command.compound;
    car.pendingPitSetId = set.setId;

    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'BOX',
      status: 'accepted',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      compound: command.compound,
      reason: isInternalRival ? '对手计划进站' : '待到达进站锁定点执行进站',
    };

    // Only emit player-visible event for player cars (rival BOX stays hidden until pit entry!)
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_ACCEPTED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${command.driverId} 收到进站指令：准备换上 ${command.compound} 胎`,
        payload: { type: 'BOX', compound: command.compound, setId: set.setId },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'BOX_ACCEPTED',
      summary: `接受 ${command.driverId} 进站换 ${command.compound}（套组 ${set.setId}）`,
    });
    return;
  }

  if (command.type === 'CANCEL_PIT') {
    const prevCmdId = car.activePitCommandId!;
    if (state.commandRecords[prevCmdId]) {
      state.commandRecords[prevCmdId]!.status = 'cancelled';
      state.commandRecords[prevCmdId]!.updatedAtMs = nextTimeMs;
      state.commandRecords[prevCmdId]!.reason = '车手尚未过进站锁定点，策略师取消进站';
    }
    car.activePitCommandId = null;
    car.pendingPitCompound = null;
    car.pendingPitSetId = null;

    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'CANCEL_PIT',
      status: 'completed',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      reason: isInternalRival ? '对手在锁定点前重评估并取消进站' : '进站已取消，留场继续比赛',
    };
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_CANCELLED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${command.driverId} 在进站锁定点前取消进站，继续留场`,
        payload: { cancelledCommandId: prevCmdId },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'PIT_CANCELLED',
      summary: `${command.driverId} 取消待执行进站 ${prevCmdId}`,
    });
    return;
  }

  if (command.type === 'SET_PACE') {
    car.paceMode = command.paceMode;
    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'SET_PACE',
      status: 'completed',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      paceMode: command.paceMode,
      reason: `节奏调整为 ${command.paceMode}`,
    };
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_ACCEPTED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${command.driverId} 调整节奏模式为 ${command.paceMode.toUpperCase()}`,
        payload: { type: 'SET_PACE', paceMode: command.paceMode },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'PACE_UPDATED',
      summary: `${command.driverId} 节奏设为 ${command.paceMode}`,
    });
    return;
  }

  if (command.type === 'SET_ERS') {
    car.ersMode = command.ersMode;
    const ersLabels: Record<CarState['ersMode'], string> = {
      harvest: '充电 (HARVEST)',
      balanced: '平衡 (BALANCED)',
      overtake: '超车 (OVERTAKE)',
      deploy: '释放 (DEPLOY)',
    };
    const driverCode = state.drivers[car.driverId]?.code ?? car.driverId;
    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'SET_ERS',
      status: 'completed',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      ersMode: command.ersMode,
      reason: `${driverCode} ERS 切至 ${ersLabels[command.ersMode]}`,
    };
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_ACCEPTED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${driverCode} ERS 模式切至 ${ersLabels[command.ersMode]}`,
        payload: { type: 'SET_ERS', ersMode: command.ersMode },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'ERS_UPDATED',
      summary: `${driverCode} ERS 设为 ${command.ersMode}`,
    });
    return;
  }

  if (command.type === 'SET_FUEL') {
    car.fuelMode = command.fuelMode;
    const fuelLabels: Record<CarState['fuelMode'], string> = {
      save: '省油 (SAVE)',
      normal: '标准 (NORMAL)',
      push: '推油 (PUSH)',
    };
    const driverCode = state.drivers[car.driverId]?.code ?? car.driverId;
    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'SET_FUEL',
      status: 'completed',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      fuelMode: command.fuelMode,
      reason: `${driverCode} 燃油切至 ${fuelLabels[command.fuelMode]}`,
    };
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'COMMAND_ACCEPTED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${driverCode} 燃油模式切至 ${fuelLabels[command.fuelMode]}`,
        payload: { type: 'SET_FUEL', fuelMode: command.fuelMode },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: isInternalRival ? 'rival' : 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'FUEL_UPDATED',
      summary: `${driverCode} 燃油设为 ${command.fuelMode}`,
    });
    return;
  }

  if (command.type === 'SET_TEAM_ORDER') {
    car.teamOrder = command.teamOrder;
    const driverCode = state.drivers[car.driverId]?.code ?? car.driverId;
    const orderLabel =
      command.teamOrder === 'hold'
        ? '保持位置 (HOLD)'
        : command.teamOrder === 'swap'
          ? '条件换位 (SWAP)'
          : '自由竞争 (FREE)';

    state.commandRecords[command.id] = {
      commandId: command.id,
      driverId: command.driverId,
      type: 'SET_TEAM_ORDER',
      status: 'completed',
      issuedAtMs: command.issuedAtMs,
      updatedAtMs: nextTimeMs,
      teamOrder: command.teamOrder,
      reason: `队内指令设为 ${orderLabel}`,
    };
    if (!isInternalRival) {
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.COMMAND,
        type: 'TEAM_ORDER_UPDATED',
        driverId: command.driverId,
        commandId: command.id,
        message: `${driverCode} 收到队内指令：${orderLabel}`,
        payload: { teamOrder: command.teamOrder },
      });
    }
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'TEAM_ORDER_UPDATED',
      summary: `${driverCode} 队内指令设为 ${command.teamOrder}`,
    });
  }
}

function updateEnvironment(
  state: RaceState,
  dtMs: number,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  for (const evt of state.weatherSchedule) {
    if (evt.atMs > state.weather.lastUpdatedMs && evt.atMs <= nextTimeMs) {
      state.weather.rainIntensity = evt.rainIntensity;
      state.weather.airTempC = evt.airTempC;
      state.weather.trackTempC = evt.trackTempC;
      state.weather.lastUpdatedMs = evt.atMs;

      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.WEATHER,
        type: 'WEATHER_CHANGED',
        message: `天气更新：${evt.summary}`,
        payload: {
          rainIntensity: evt.rainIntensity,
          trackTempC: evt.trackTempC,
        },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'weather',
        reason: 'WEATHER_SCHEDULE_EVENT',
        summary: evt.summary,
      });
    }
  }

  const dtMin = dtMs / 60000;
  const rainRatePerMin = state.weather.rainIntensity * 0.22;
  const drainagePerMin = state.circuit.drainageRatePerMin;

  for (let i = 0; i < 3; i += 1) {
    const current = state.track.sectorWetness[i]!;
    const carsInSector = state.cars.filter(
      (c) => c.status === 'running' && c.path === 'track' && c.sectorIndex === i + 1,
    ).length;
    const trafficDrying = state.phase === 'red_flag' ? 0 : carsInSector * 0.008;
    const nextW = Math.max(
      0,
      Math.min(1, current + (rainRatePerMin - drainagePerMin - trafficDrying) * dtMin),
    );
    state.track.sectorWetness[i] = nextW;
  }

  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;

  // W02 Track Evolution: dry running lays down saturating rubber (+grip), heavy rain washes rubber away
  const activeCarsOnTrack =
    state.phase === 'red_flag'
      ? 0
      : state.cars.filter((c) => c.status === 'running' && c.path === 'track').length;
  if (state.weather.rainIntensity > 0.25 || avgWetness > 0.35) {
    const washRatePerMin = 0.08 + state.weather.rainIntensity * 0.28;
    state.track.rubberLevel = Math.max(0.02, state.track.rubberLevel - washRatePerMin * dtMin);
  } else if (activeCarsOnTrack > 0) {
    const buildupRatePerMin = (activeCarsOnTrack / 20) * 0.032 * (state.phase === 'running' ? 1 : 0.45);
    const nextRubber =
      state.track.rubberLevel + (1 - state.track.rubberLevel) * buildupRatePerMin * dtMin;
    state.track.rubberLevel = Math.max(0, Math.min(1, nextRubber));
  }

  state.track.gripLevel = Math.max(
    0.52,
    Math.min(1, state.circuit.baseGrip + state.track.rubberLevel * 0.07 - avgWetness * 0.22),
  );
}

function stepInPlace(state: RaceState, input: StepInput = {}): StepResult {
  const dtMs = input.dtMs ?? FIXED_STEP_MS;
  if (dtMs <= 0) {
    return { state, events: [], diagnostics: [] };
  }

  const events: RaceEvent[] = [];
  const diagnostics: DiagnosticLogEntry[] = [];

  if (state.phase === 'finished') {
    return { state, events, diagnostics };
  }

  const prevTimeMs = state.simulationTimeMs;
  const nextTimeMs = prevTimeMs + dtMs;
  state.simulationTimeMs = nextTimeMs;
  state.revision += 1;

  // 1. Race control scheduled flag/phase transitions & environment update first
  applyScheduledRaceControl(state, nextTimeMs, events, diagnostics);
  updateEnvironment(state, dtMs, nextTimeMs, events, diagnostics);

  const isClockPaused = state.phase === 'red_flag' && state.ruleset.pauseRaceClockUnderRedFlag;
  state.raceClock.totalElapsedMs += dtMs;
  state.raceClock.totalRemainingMs =
    state.raceClock.maxTotalElapsedMs !== null
      ? Math.max(0, state.raceClock.maxTotalElapsedMs - state.raceClock.totalElapsedMs)
      : null;
  if (isClockPaused) {
    state.redFlagPausedClockMs += dtMs;
  } else {
    state.raceClock.elapsedMs += dtMs;
    state.raceClock.remainingMs = Math.max(0, state.ruleset.maxRaceTimeMs - state.raceClock.elapsedMs);
  }

  // 2. Process external caller commands (rival impersonation rejected) + internal causal rival decisions
  const dueCommands = [...(input.commands ?? [])]
    .filter((cmd) => cmd.issuedAtMs <= nextTimeMs)
    .sort((a, b) => a.issuedAtMs - b.issuedAtMs || a.id.localeCompare(b.id));

  for (const cmd of dueCommands) {
    applyCommand(state, cmd, nextTimeMs, events, diagnostics, false);
  }

  const rivalCmds = evaluateRivalCommands(state, nextTimeMs, diagnostics);
  for (const cmd of rivalCmds) {
    applyCommand(state, cmd, nextTimeMs, events, diagnostics, true);
  }

  // 3. Advance cars (red_flag keeps cars stationary without advancing distance/wear)
  if (state.phase !== 'red_flag') {
    const teamMap = new Map(state.season.teams.map((t) => [t.id, t]));
    const avgWetness =
      (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;

    updateCarsDrsState(state);

    const trackProposals: TrackCarProposal[] = [];

    for (const car of state.cars) {
      if (car.status !== 'running') continue;
      if (state.phase === 'vsc' || state.phase === 'safety_car') {
        car.hadNeutralizationThisLap = true;
      }

      if (car.path !== 'track') {
        car.trafficState = 'clean_air';
        car.blockedByDriverId = null;
        car.blueFlagActive = false;
        car.drsEligibleZoneIds = [];
        car.drsEligible = false;
        car.drsActive = false;
        advanceCarInPit(state, car, dtMs, nextTimeMs, events, diagnostics);
        continue;
      }

      const driver = state.drivers[car.driverId]!;
      const team = teamMap.get(car.teamId)!;
      const sectorWetness = state.track.sectorWetness[car.sectorIndex - 1] ?? avgWetness;

      const remainingRaceLaps = Math.max(
        0,
        state.scheduledLaps - car.completedLaps - car.lapDistanceM / Math.max(1, state.circuit.lengthM),
      );
      const { speedMps: freeSpeedMps, nextRngState } = computeFreeSpeedMps({
        car,
        driver,
        team,
        circuit: state.circuit,
        season: state.season,
        sectorWetness,
        gripLevel: state.track.gripLevel,
        trackTempC: state.weather.trackTempC,
        remainingRaceLaps,
        rngState: state.rngState,
      });
      state.rngState = nextRngState;

      const ruleMultiplier = getEffectiveSpeedMultiplier(state, car);
      const ruleAdjustedSpeedMps = freeSpeedMps * ruleMultiplier;
      const proposedDeltaDistM = ruleAdjustedSpeedMps * (dtMs / 1000);

      trackProposals.push({
        car,
        freeSpeedMps,
        ruleAdjustedSpeedMps,
        proposedDeltaDistM,
        sectorWetness,
      });
    }

    const resolvedDeltas = resolveTrackTrafficAndMovement(
      state,
      trackProposals,
      dtMs,
      nextTimeMs,
      events,
      diagnostics,
    );

    const miniLenM = state.circuit.lengthM / MINI_SECTOR_COUNT;

    for (const proposal of trackProposals) {
      const { car } = proposal;
      const driver = state.drivers[car.driverId]!;
      const deltaDist = resolvedDeltas.get(car.driverId) ?? proposal.proposedDeltaDistM;
      const effectiveSpeedMps = deltaDist / (dtMs / 1000);
      car.lastSpeedMps = effectiveSpeedMps;

      const prevDist = car.lapDistanceM;
      const lapFraction = deltaDist / state.circuit.lengthM;

      const compSpec = state.season.compounds[car.tyre.compound];
      car.tyre.ageLaps += lapFraction;
      const nextTyreState = advanceTyreState({
        wear: car.tyre.wear,
        temperatureNorm: car.tyre.temperatureNorm,
        spec: compSpec,
        driverTyreManagement: driver.tyreManagement,
        paceMode: car.paceMode,
        lapFraction,
        avgWetness,
        trackTempC: state.weather.trackTempC,
        racePhase: state.phase,
      });
      car.tyre.wear = nextTyreState.wear;
      car.tyre.temperatureNorm = nextTyreState.temperatureNorm;
      advanceCarErsState(car, lapFraction, state.phase);
      const remainingLapsAfter = Math.max(
        0,
        state.scheduledLaps -
          (car.completedLaps + (car.lapDistanceM + deltaDist) / Math.max(1, state.circuit.lengthM)),
      );
      advanceCarFuelState(car, lapFraction, state.phase, remainingLapsAfter);

      if (
        car.isPlayer &&
        !car.cliffWarnedThisStint &&
        car.tyre.wear >= compSpec.cliffWearThreshold
      ) {
        car.cliffWarnedThisStint = true;
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.TIMING,
          type: 'TYRE_CLIFF_WARNING',
          driverId: car.driverId,
          message: `轮胎警告：${driver.code} 当前 ${compSpec.label} 磨损已达 ${Math.round(car.tyre.wear * 100)}%，性能即将明显衰减`,
          payload: { compound: car.tyre.compound, wearPct: Math.round(car.tyre.wear * 100) },
        });
      }

      const { commitPointM, entryM } = state.circuit.pitLane;
      const rawNextDist = prevDist + deltaDist;

      if (car.activePitCommandId) {
        const cmdRecord = state.commandRecords[car.activePitCommandId];
        if (cmdRecord?.status === 'accepted' && prevDist < commitPointM && rawNextDist >= commitPointM) {
          cmdRecord.status = 'committed';
          cmdRecord.updatedAtMs = nextTimeMs;
          cmdRecord.reason = '已过进站锁定点，锁定本圈进站';
          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.PIT,
            type: 'PIT_COMMITTED',
            driverId: car.driverId,
            commandId: cmdRecord.commandId,
            message: `${car.driverId} 已过进站锁定点，准备本圈进站`,
            payload: { commitPointM },
          });
        }

        if (cmdRecord?.status === 'committed' && prevDist < entryM && rawNextDist >= entryM) {
          const entryOvershootM = rawNextDist - entryM;
          const entryOvershootMs = Math.round((entryOvershootM / Math.max(1, effectiveSpeedMps)) * 1000);
          const preEntryStandings = computeStandings(state);
          car.pitEntryPosition =
            preEntryStandings.find((s) => s.car.driverId === car.driverId)?.position ?? 1;
          car.pitWaitStartedMs = null;
          car.lapDistanceM = entryM;
          car.totalDistanceM += entryM - prevDist;
          car.path = 'pit_entry';
          car.pitEntrySimTimeMs = state.raceClock.elapsedMs - entryOvershootMs;
          car.pitProgressMs = entryOvershootMs;
          car.pitTargetMs = Math.round(state.circuit.pitLane.baseTransitMs / 2);
          car.pitProgressNorm = Math.min(0.45, (car.pitProgressMs / Math.max(1, car.pitTargetMs)) * 0.45);
          car.currentLapTimeMs += dtMs;
          car.currentSectorElapsedMs += dtMs;
          car.currentMiniSectorElapsedMs += dtMs;

          cmdRecord.status = 'executing';
          cmdRecord.updatedAtMs = nextTimeMs;
          cmdRecord.reason = '正在驶入维修区';

          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.PIT,
            type: 'PIT_ENTRY',
            driverId: car.driverId,
            commandId: cmdRecord.commandId,
            message: `${car.driverId} 驶入维修区通道`,
            payload: { targetCompound: car.pendingPitCompound },
          });
          continue;
        }
      }

      car.totalDistanceM += deltaDist;
      car.currentLapTimeMs += dtMs;
      car.currentSectorElapsedMs += dtMs;
      car.currentMiniSectorElapsedMs += dtMs;

      // Mini-sector crossing check
      const clampedDistForMini = Math.min(state.circuit.lengthM - 0.01, rawNextDist);
      const nextMini =
        rawNextDist >= state.circuit.lengthM
          ? MINI_SECTOR_COUNT
          : findMiniSectorIndex(state.circuit.lengthM, clampedDistForMini);
      if (nextMini > car.currentMiniSectorIndex && car.currentMiniSectorIndex < MINI_SECTOR_COUNT) {
        const mIdx = car.currentMiniSectorIndex;
        const boundaryM = (mIdx + 1) * miniLenM;
        const overshootM = Math.max(0, rawNextDist - boundaryM);
        const overshootMs = Math.round((overshootM / Math.max(1, effectiveSpeedMps)) * 1000);
        const miniMs = Math.max(250, car.currentMiniSectorElapsedMs - overshootMs);

        if (!car.lapTimingInvalidated) {
          const evalMini = evaluateSegmentStatus(
            miniMs,
            car.bestMiniSectorMs[mIdx] ?? null,
            state.sessionBestMiniSectorMs[mIdx] ?? null,
          );
          car.bestMiniSectorMs[mIdx] = evalMini.nextPersonal;
          state.sessionBestMiniSectorMs[mIdx] = evalMini.nextSession;
          car.miniSectorStatuses[mIdx] = evalMini.status;
        } else {
          car.miniSectorStatuses[mIdx] = 'none';
        }
        car.currentMiniSectorIndex = nextMini % MINI_SECTOR_COUNT;
        car.currentMiniSectorElapsedMs = overshootMs;
      }

      if (rawNextDist >= state.circuit.lengthM) {
        const overflowM = rawNextDist - state.circuit.lengthM;
        const overflowMs = Math.round((overflowM / Math.max(1, effectiveSpeedMps)) * 1000);
        const completedLapTimeMs = Math.max(1000, car.currentLapTimeMs - overflowMs);
        const s3Time = Math.max(500, car.currentSectorElapsedMs - overflowMs);

        const evalS3 = car.lapTimingInvalidated
          ? {
              nextPersonal: car.bestSectorTimesMs[2],
              nextSession: state.sessionBestSectorMs[2],
              status: 'none' as SegmentPerfStatus,
            }
          : evaluateSegmentStatus(
              s3Time,
              car.bestSectorTimesMs[2],
              state.sessionBestSectorMs[2],
            );
        car.bestSectorTimesMs[2] = evalS3.nextPersonal;
        state.sessionBestSectorMs[2] = evalS3.nextSession;
        car.sectorStatuses = [car.sectorStatuses[0], car.sectorStatuses[1], evalS3.status];

        car.sectorTimesMs = [car.sectorTimesMs[0], car.sectorTimesMs[1], s3Time];
        car.lastLapMs = completedLapTimeMs;
        if (!car.lapTimingInvalidated) {
          if (car.bestLapMs === null || completedLapTimeMs < car.bestLapMs) {
            car.bestLapMs = completedLapTimeMs;
          }
          if (state.sessionBestLapMs === null || completedLapTimeMs < state.sessionBestLapMs) {
            state.sessionBestLapMs = completedLapTimeMs;
          }
        }
        const wasOutLap = car.isOutLap;
        const hadNeutralization = Boolean(car.hadNeutralizationThisLap);
        car.completedLaps += 1;
        car.isOutLap = false;
        car.hadNeutralizationThisLap = false;
        car.ersLapDeployPct = 0;
        car.lapDistanceM = overflowM;
        car.sectorIndex = findSectorIndex(state, overflowM);
        car.currentLapTimeMs = overflowMs;
        car.currentSectorElapsedMs = overflowMs;
        car.currentMiniSectorIndex = findMiniSectorIndex(state.circuit.lengthM, overflowM);
        car.currentMiniSectorElapsedMs = overflowMs;
        // Reset mini-sector bar for new lap while preserving completed S1/S2/S3 statuses until overwritten
        car.miniSectorStatuses = Array(MINI_SECTOR_COUNT).fill('none');
        recordObservedLapCompletion(state, car, car.completedLaps, completedLapTimeMs, overflowMs, {
          isPitLap: false,
          isOutLap: wasOutLap,
          hadNeutralization,
        });
        car.lapTimingInvalidated = false;

        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.TIMING,
          type: 'LAP_COMPLETED',
          driverId: car.driverId,
          message: `${car.driverId} 完成第 ${car.completedLaps} 圈（${(completedLapTimeMs / 1000).toFixed(2)}s）`,
          payload: { completedLaps: car.completedLaps, lapTimeMs: completedLapTimeMs },
        });

        if (car.completedLaps >= state.scheduledLaps || state.checkeredTriggered) {
          car.status = 'finished';
          car.finishTimeMs = nextTimeMs - overflowMs;
          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.FINISH,
            type: 'CAR_FINISHED',
            driverId: car.driverId,
            message: `${car.driverId} 冲线完赛（完成 ${car.completedLaps} 圈）`,
            payload: { finishTimeMs: car.finishTimeMs, completedLaps: car.completedLaps },
          });
        }
      } else {
        car.lapDistanceM = rawNextDist;
        const nextSector = findSectorIndex(state, rawNextDist);
        if (nextSector !== car.sectorIndex) {
          const finishedIdx = car.sectorIndex - 1;
          const sectorBoundaryM = state.circuit.sectors[finishedIdx]!.endM;
          const overshootM = rawNextDist - sectorBoundaryM;
          const overshootMs = Math.round((overshootM / Math.max(1, effectiveSpeedMps)) * 1000);
          const sectorMs = Math.max(500, car.currentSectorElapsedMs - overshootMs);

          const evalSec = car.lapTimingInvalidated
            ? {
                nextPersonal: car.bestSectorTimesMs[finishedIdx] ?? null,
                nextSession: state.sessionBestSectorMs[finishedIdx] ?? null,
                status: 'none' as SegmentPerfStatus,
              }
            : evaluateSegmentStatus(
                sectorMs,
                car.bestSectorTimesMs[finishedIdx] ?? null,
                state.sessionBestSectorMs[finishedIdx] ?? null,
              );
          car.bestSectorTimesMs[finishedIdx] = evalSec.nextPersonal;
          state.sessionBestSectorMs[finishedIdx] = evalSec.nextSession;
          const nextStatuses = [...car.sectorStatuses] as [
            SegmentPerfStatus,
            SegmentPerfStatus,
            SegmentPerfStatus,
          ];
          nextStatuses[finishedIdx] = evalSec.status;
          car.sectorStatuses = nextStatuses;

          const nextSectorTimes = [...car.sectorTimesMs] as [
            number | null,
            number | null,
            number | null,
          ];
          nextSectorTimes[finishedIdx] = sectorMs;
          car.sectorTimesMs = nextSectorTimes;
          car.sectorIndex = nextSector;
          car.currentSectorElapsedMs = overshootMs;

          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.TIMING,
            type: 'SECTOR_COMPLETED',
            driverId: car.driverId,
            message: `${car.driverId} 完成 S${finishedIdx + 1}`,
            payload: { sectorIndex: finishedIdx + 1, sectorTimeMs: sectorMs, status: evalSec.status },
          });
        }
      }
      if (car.path === 'track' && car.status === 'running') {
        updateCarDrsOnStep(
          state,
          car,
          prevDist,
          car.lapDistanceM,
          rawNextDist >= state.circuit.lengthM,
        );
      }
    }
  } else {
    updateCarsDrsState(state);
    for (const car of state.cars) {
      if (car.status === 'running') {
        car.lastSpeedMps = 0;
        car.hadNeutralizationThisLap = true;
      }
    }
  }

  evaluateAndAdvanceIncidents(state, nextTimeMs, events, diagnostics);
  updateRaceControl(state, nextTimeMs, events, diagnostics);

  return { state, events: sortStepEvents(events), diagnostics };
}

export function step(rawState: RaceState, input: StepInput = {}): StepResult {
  const state = structuredClone(rawState);
  return stepInPlace(state, input);
}

export function advanceUntil(
  rawState: RaceState,
  targetTimeMs: number,
  input: StepInput = {},
): AdvanceResult {
  return advanceBranchUntil(rawState, targetTimeMs, input, () => false);
}

export function advanceBranchUntil(
  rawState: RaceState,
  targetTimeMs: number,
  input: StepInput,
  stopWhen: (state: RaceState, stepEvents: RaceEvent[]) => boolean,
): AdvanceResult {
  const current = structuredClone(rawState);
  const allEvents: RaceEvent[] = [];
  const allDiagnostics: DiagnosticLogEntry[] = [];
  const allCommands = [...(input.commands ?? [])];
  const processedSet = new Set(current.processedCommandIds);

  while (current.simulationTimeMs < targetTimeMs && current.phase !== 'finished') {
    const stepDt = Math.min(FIXED_STEP_MS, targetTimeMs - current.simulationTimeMs);
    const nextTime = current.simulationTimeMs + stepDt;

    const stepCommands = allCommands.filter(
      (cmd) => cmd.issuedAtMs <= nextTime && !processedSet.has(cmd.id),
    );
    for (const cmd of stepCommands) {
      processedSet.add(cmd.id);
    }

    const res = stepInPlace(current, {
      dtMs: stepDt,
      commands: stepCommands,
    });
    allEvents.push(...res.events);
    allDiagnostics.push(...res.diagnostics);
    if (stopWhen(current, res.events)) {
      break;
    }
  }

  return {
    state: current,
    events: allEvents,
    diagnostics: allDiagnostics,
  };
}
