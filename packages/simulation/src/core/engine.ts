import type {
  AdvanceResult,
  CarState,
  DiagnosticLogEntry,
  RaceCommand,
  RaceEvent,
  RaceState,
  ScenarioBundle,
  StepInput,
  StepResult,
} from '@pitwall/contracts';
import { createRngState } from './rng.js';
import { validateCommand } from './validation.js';
import { computeFreeSpeedMps } from '../pace/paceModel.js';
import { computeWearIncrement } from '../tyres/tyreModel.js';
import { advanceCarInPit } from '../pit/pitModel.js';
import { updateRaceControl } from '../race-control/raceControl.js';

export const FIXED_STEP_MS = 250;

function findSectorIndex(state: RaceState, lapDistanceM: number): 1 | 2 | 3 {
  for (const sector of state.circuit.sectors) {
    if (lapDistanceM >= sector.startM && lapDistanceM < sector.endM) {
      return sector.index;
    }
  }
  return 3;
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

  const cars: CarState[] = scenario.initialCars.map((spec) => {
    const profile = driverMap[spec.driverId]!;
    const isPlayer = scenario.playerDriverIds.includes(spec.driverId);
    const compoundSpec = season.compounds[spec.currentTyre.compound];
    const usedDryCompounds =
      compoundSpec.category === 'dry' ? [spec.currentTyre.compound] : [];

    let sectorIndex: 1 | 2 | 3 = 1;
    for (const sector of circuit.sectors) {
      if (spec.lapDistanceM >= sector.startM && spec.lapDistanceM < sector.endM) {
        sectorIndex = sector.index;
        break;
      }
    }

    return {
      driverId: spec.driverId,
      teamId: profile.teamId,
      isPlayer,
      completedLaps: spec.completedLaps,
      lapDistanceM: spec.lapDistanceM,
      totalDistanceM: spec.completedLaps * circuit.lengthM + spec.lapDistanceM,
      sectorIndex,
      path: 'track',
      pitProgressMs: 0,
      pitTargetMs: 0,
      pitEntrySimTimeMs: null,
      pitWaitStartedMs: null,
      currentLapTimeMs: spec.currentLapTimeMs,
      lastLapMs: spec.lastLapMs,
      bestLapMs: spec.lastLapMs,
      sectorTimesMs: [...spec.sectorTimesMs] as [number | null, number | null, number | null],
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
      status: 'running',
      finishTimeMs: null,
      pitStops: spec.pitStops,
      totalPitLossMs: 0,
      activePitCommandId: null,
      pendingPitCompound: null,
      pendingPitSetId: null,
    };
  });

  const maxCompleted = Math.max(...cars.map((c) => c.completedLaps));

  return {
    schemaVersion: scenario.schemaVersion,
    revision: 0,
    simulationTimeMs: scenario.takeoverTimeMs,
    scenarioId: scenario.id,
    scenarioVersion: scenario.version,
    synthetic: scenario.synthetic,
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
    },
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
      gripLevel: circuit.baseGrip,
    },
    circuit,
    season,
    drivers: driverMap,
    ruleset,
    objectives: scenario.objectives,
    weatherSchedule: [...scenario.weatherSchedule].sort((a, b) => a.atMs - b.atMs),
    cars,
    pitResources: { boxes: teamBoxes },
    processedCommandIds: [],
    commandRecords: {},
    eventSeq: 0,
    logSeq: 0,
    rngState: createRngState(seed),
    checkeredTriggered: false,
    leaderCompletedLaps: maxCompleted,
    provenance: scenario.provenance.dataClass,
  };
}

function applyCommand(
  state: RaceState,
  command: RaceCommand,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  const validation = validateCommand(state, command);
  if (!validation.valid) {
    if (!state.processedCommandIds.includes(command.id)) {
      state.processedCommandIds.push(command.id);
      state.commandRecords[command.id] = {
        commandId: command.id,
        driverId: command.driverId,
        type: command.type,
        status: 'rejected',
        issuedAtMs: command.issuedAtMs,
        updatedAtMs: nextTimeMs,
        compound: command.type === 'BOX' ? command.compound : undefined,
        paceMode: command.type === 'SET_PACE' ? command.paceMode : undefined,
        reason: validation.reason,
      };
    }
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'COMMAND_REJECTED',
      driverId: command.driverId,
      commandId: command.id,
      message: `${command.driverId} 指令被拒绝：${validation.reason}`,
      payload: { type: command.type, reason: validation.reason },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'command',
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
      reason: '待到达承诺点执行进站',
    };
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'COMMAND_ACCEPTED',
      driverId: command.driverId,
      commandId: command.id,
      message: `${command.driverId} 收到进站指令：准备换上 ${command.compound} 胎`,
      payload: { type: 'BOX', compound: command.compound, setId: set.setId },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'command',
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
      state.commandRecords[prevCmdId]!.reason = '车手尚未过承诺点，策略师取消进站';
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
      reason: '进站已取消，留场继续比赛',
    };
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'COMMAND_CANCELLED',
      driverId: command.driverId,
      commandId: command.id,
      message: `${command.driverId} 在承诺点前取消进站，继续留场`,
      payload: { cancelledCommandId: prevCmdId },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'command',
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
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'COMMAND_ACCEPTED',
      driverId: command.driverId,
      commandId: command.id,
      message: `${command.driverId} 调整节奏模式为 ${command.paceMode.toUpperCase()}`,
      payload: { type: 'SET_PACE', paceMode: command.paceMode },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'command',
      commandId: command.id,
      driverId: command.driverId,
      reason: 'PACE_UPDATED',
      summary: `${command.driverId} 节奏设为 ${command.paceMode}`,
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
  // Apply strictly causal external weather transitions
  for (const evt of state.weatherSchedule) {
    if (evt.atMs > state.weather.lastUpdatedMs && evt.atMs <= nextTimeMs) {
      state.weather.rainIntensity = evt.rainIntensity;
      state.weather.airTempC = evt.airTempC;
      state.weather.trackTempC = evt.trackTempC;
      state.weather.lastUpdatedMs = evt.atMs;

      state.eventSeq += 1;
      events.push({
        id: `evt-${state.eventSeq}`,
        simulationTimeMs: nextTimeMs,
        revision: state.revision,
        type: 'WEATHER_CHANGED',
        message: `天气更新：${evt.summary}`,
        payload: {
          rainIntensity: evt.rainIntensity,
          trackTempC: evt.trackTempC,
        },
      });
      state.logSeq += 1;
      diagnostics.push({
        id: `diag-${state.logSeq}`,
        simulationTimeMs: nextTimeMs,
        revision: state.revision,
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
    const trafficDrying = carsInSector * 0.008;
    const nextW = Math.max(
      0,
      Math.min(1, current + (rainRatePerMin - drainagePerMin - trafficDrying) * dtMin),
    );
    state.track.sectorWetness[i] = nextW;
  }

  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  state.track.gripLevel = Math.max(0.55, Math.min(1, state.circuit.baseGrip - avgWetness * 0.22));
}

export function step(rawState: RaceState, input: StepInput = {}): StepResult {
  const dtMs = input.dtMs ?? FIXED_STEP_MS;
  if (dtMs <= 0) {
    return { state: structuredClone(rawState), events: [], diagnostics: [] };
  }

  // Deep clone input state so input snapshot is NEVER mutated
  const state = structuredClone(rawState);
  const events: RaceEvent[] = [];
  const diagnostics: DiagnosticLogEntry[] = [];

  if (state.phase === 'finished') {
    return { state, events, diagnostics };
  }

  const prevTimeMs = state.simulationTimeMs;
  const nextTimeMs = prevTimeMs + dtMs;
  state.simulationTimeMs = nextTimeMs;
  state.revision += 1;
  state.raceClock.elapsedMs += dtMs;
  state.raceClock.remainingMs = Math.max(0, state.ruleset.maxRaceTimeMs - state.raceClock.elapsedMs);

  // 1. Update environment & rules first
  updateEnvironment(state, dtMs, nextTimeMs, events, diagnostics);

  // 2. Process deterministic commands due in this step
  const dueCommands = [...(input.commands ?? [])]
    .filter((cmd) => cmd.issuedAtMs <= nextTimeMs)
    .sort((a, b) => a.issuedAtMs - b.issuedAtMs || a.id.localeCompare(b.id));

  for (const cmd of dueCommands) {
    applyCommand(state, cmd, nextTimeMs, events, diagnostics);
  }

  // 3. Advance cars
  const teamMap = new Map(state.season.teams.map((t) => [t.id, t]));
  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;

  for (const car of state.cars) {
    if (car.status !== 'running') continue;

    if (car.path !== 'track') {
      advanceCarInPit(state, car, dtMs, nextTimeMs, events, diagnostics);
      continue;
    }

    const driver = state.drivers[car.driverId]!;
    const team = teamMap.get(car.teamId)!;
    const sectorWetness = state.track.sectorWetness[car.sectorIndex - 1] ?? avgWetness;

    const { speedMps, nextRngState } = computeFreeSpeedMps({
      car,
      driver,
      team,
      circuit: state.circuit,
      season: state.season,
      sectorWetness,
      gripLevel: state.track.gripLevel,
      rngState: state.rngState,
    });
    state.rngState = nextRngState;
    car.lastSpeedMps = speedMps;

    const prevDist = car.lapDistanceM;
    const deltaDist = speedMps * (dtMs / 1000);
    const lapFraction = deltaDist / state.circuit.lengthM;

    // Update tyre state
    car.tyre.ageLaps += lapFraction;
    car.tyre.wear = Math.min(
      1,
      car.tyre.wear + computeWearIncrement(car, driver, state.season, lapFraction, avgWetness),
    );
    car.tyre.temperatureNorm = Math.min(1, car.tyre.temperatureNorm + lapFraction * 1.4);

    // Check commit point & pit entry before crossing lap boundary
    const { commitPointM, entryM } = state.circuit.pitLane;
    const rawNextDist = prevDist + deltaDist;

    if (car.activePitCommandId) {
      const cmdRecord = state.commandRecords[car.activePitCommandId];
      if (cmdRecord?.status === 'accepted' && prevDist < commitPointM && rawNextDist >= commitPointM) {
        cmdRecord.status = 'committed';
        cmdRecord.updatedAtMs = nextTimeMs;
        cmdRecord.reason = '已越过承诺点，锁定本圈进站';
        state.eventSeq += 1;
        events.push({
          id: `evt-${state.eventSeq}`,
          simulationTimeMs: nextTimeMs,
          revision: state.revision,
          type: 'PIT_COMMITTED',
          driverId: car.driverId,
          commandId: cmdRecord.commandId,
          message: `${car.driverId} 已越过维修区承诺点，准备本圈进站`,
          payload: { commitPointM },
        });
      }

      if (cmdRecord?.status === 'committed' && prevDist < entryM && rawNextDist >= entryM) {
        // Enter pit lane!
        const entryOvershootM = rawNextDist - entryM;
        const entryOvershootMs = Math.round((entryOvershootM / Math.max(1, speedMps)) * 1000);
        car.lapDistanceM = entryM;
        car.totalDistanceM += entryM - prevDist;
        car.path = 'pit_entry';
        car.pitEntrySimTimeMs = nextTimeMs - entryOvershootMs;
        car.pitProgressMs = entryOvershootMs;
        car.pitTargetMs = Math.round(state.circuit.pitLane.baseTransitMs / 2);
        car.currentLapTimeMs += dtMs;
        car.currentSectorElapsedMs += dtMs;

        cmdRecord.status = 'executing';
        cmdRecord.updatedAtMs = nextTimeMs;
        cmdRecord.reason = '正在驶入维修区';

        state.eventSeq += 1;
        events.push({
          id: `evt-${state.eventSeq}`,
          simulationTimeMs: nextTimeMs,
          revision: state.revision,
          type: 'PIT_ENTRY',
          driverId: car.driverId,
          commandId: cmdRecord.commandId,
          message: `${car.driverId} 驶入维修区通道`,
          payload: { targetCompound: car.pendingPitCompound },
        });
        continue;
      }
    }

    // Normal track advancement & sector/lap crossings
    car.totalDistanceM += deltaDist;
    car.currentLapTimeMs += dtMs;
    car.currentSectorElapsedMs += dtMs;

    if (rawNextDist >= state.circuit.lengthM) {
      // Completed a lap
      const overflowM = rawNextDist - state.circuit.lengthM;
      const overflowMs = Math.round((overflowM / Math.max(1, speedMps)) * 1000);
      const completedLapTimeMs = Math.max(1000, car.currentLapTimeMs - overflowMs);
      const s3Time = Math.max(500, car.currentSectorElapsedMs - overflowMs);

      car.sectorTimesMs = [car.sectorTimesMs[0], car.sectorTimesMs[1], s3Time];
      car.lastLapMs = completedLapTimeMs;
      if (car.bestLapMs === null || completedLapTimeMs < car.bestLapMs) {
        car.bestLapMs = completedLapTimeMs;
      }
      car.completedLaps += 1;
      car.lapDistanceM = overflowM;
      car.sectorIndex = findSectorIndex(state, overflowM);
      car.currentLapTimeMs = overflowMs;
      car.currentSectorElapsedMs = overflowMs;

      state.eventSeq += 1;
      events.push({
        id: `evt-${state.eventSeq}`,
        simulationTimeMs: nextTimeMs,
        revision: state.revision,
        type: 'LAP_COMPLETED',
        driverId: car.driverId,
        message: `${car.driverId} 完成第 ${car.completedLaps} 圈（${(completedLapTimeMs / 1000).toFixed(2)}s）`,
        payload: {
          completedLaps: car.completedLaps,
          lapTimeMs: completedLapTimeMs,
        },
      });

      if (car.completedLaps >= state.scheduledLaps || state.checkeredTriggered) {
        car.status = 'finished';
        car.finishTimeMs = nextTimeMs - overflowMs;
        state.eventSeq += 1;
        events.push({
          id: `evt-${state.eventSeq}`,
          simulationTimeMs: nextTimeMs,
          revision: state.revision,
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
        const overshootMs = Math.round((overshootM / Math.max(1, speedMps)) * 1000);
        const sectorMs = Math.max(500, car.currentSectorElapsedMs - overshootMs);

        const nextSectorTimes = [...car.sectorTimesMs] as [
          number | null,
          number | null,
          number | null,
        ];
        nextSectorTimes[finishedIdx] = sectorMs;
        car.sectorTimesMs = nextSectorTimes;
        car.sectorIndex = nextSector;
        car.currentSectorElapsedMs = overshootMs;

        state.eventSeq += 1;
        events.push({
          id: `evt-${state.eventSeq}`,
          simulationTimeMs: nextTimeMs,
          revision: state.revision,
          type: 'SECTOR_COMPLETED',
          driverId: car.driverId,
          message: `${car.driverId} 完成 S${finishedIdx + 1}`,
          payload: { sectorIndex: finishedIdx + 1, sectorTimeMs: sectorMs },
        });
      }
    }
  }

  // 4. Update race control & finish state
  updateRaceControl(state, nextTimeMs, events, diagnostics);

  return { state, events, diagnostics };
}

export function advanceUntil(
  rawState: RaceState,
  targetTimeMs: number,
  input: StepInput = {},
): AdvanceResult {
  let current = structuredClone(rawState);
  const allEvents: RaceEvent[] = [];
  const allDiagnostics: DiagnosticLogEntry[] = [];
  const allCommands = [...(input.commands ?? [])];

  while (current.simulationTimeMs < targetTimeMs && current.phase !== 'finished') {
    const stepDt = Math.min(FIXED_STEP_MS, targetTimeMs - current.simulationTimeMs);
    const nextTime = current.simulationTimeMs + stepDt;

    const stepCommands = allCommands.filter(
      (cmd) =>
        cmd.issuedAtMs <= nextTime && !current.processedCommandIds.includes(cmd.id),
    );

    const res = step(current, {
      dtMs: stepDt,
      commands: stepCommands,
    });
    current = res.state;
    allEvents.push(...res.events);
    allDiagnostics.push(...res.diagnostics);
  }

  return {
    state: current,
    events: allEvents,
    diagnostics: allDiagnostics,
  };
}
