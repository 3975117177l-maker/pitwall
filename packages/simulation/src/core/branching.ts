import type {
  CarState,
  PlayerObservation,
  RaceState,
  ScenarioBundle,
  TyreCompound,
  TyreSetState,
} from '@pitwall/contracts';
import { createRngState } from './rng.js';

/**
 * Constructs a strictly isolated simulation branch solely from `PlayerObservation`
 * and static scenario metadata (circuit/season/drivers/ruleset).
 * NEVER reads authoritative `rngState`, future `weatherSchedule`, future `raceControlSchedule`,
 * rival pending commands, or `historicalReference`.
 */
export function buildIsolatedBranchStateFromObservation(
  observation: PlayerObservation,
  bundleMeta: Pick<ScenarioBundle, 'circuit' | 'season' | 'drivers' | 'ruleset'>,
  branchSeed: number,
  options?: { includePlayerPendingCommands?: boolean },
): RaceState {
  const circuit = structuredClone(bundleMeta.circuit);
  const season = structuredClone(bundleMeta.season);
  const ruleset = structuredClone(bundleMeta.ruleset);
  const driverMap: RaceState['drivers'] = {};
  for (const d of bundleMeta.drivers.drivers) {
    driverMap[d.id] = structuredClone(d);
  }

  const teamBoxes: RaceState['pitResources']['boxes'] = {};
  for (const team of season.teams) {
    teamBoxes[team.id] = { occupiedByDriverId: null, queueDriverIds: [] };
  }

  const playerDriverIds = observation.cars
    .filter((c) => c.isPlayer)
    .map((c) => c.driverId) as [string, string];
  const playerTeamId =
    observation.cars.find((c) => c.isPlayer)?.teamId ?? season.teams[0]?.id ?? '';

  const includePending = options?.includePlayerPendingCommands ?? true;
  const readinessEnabled = ruleset.requiredCapabilities.includes('pit_crew_readiness');
  const aquaplaningEnabled = ruleset.requiredCapabilities.includes('wet_slick_aquaplaning');
  const commandRecords: RaceState['commandRecords'] = {};
  const processedCommandIds: string[] = [];

  const cars: CarState[] = observation.cars.map((view) => {
    const lapDist = Math.max(0, Math.min(circuit.lengthM - 1, view.lapProgressNorm * circuit.lengthM));
    const totalDist =
      view.completedLaps * circuit.lengthM +
      (view.path === 'track' ? lapDist : circuit.pitLane.entryM +
        (readinessEnabled ? view.pitProgressNorm * (circuit.lengthM - circuit.pitLane.entryM + circuit.pitLane.exitM) : 0));

    const activePitCmdId =
      (includePending || (readinessEnabled && view.path !== 'track')) && view.isPlayer ? view.activePitCommandId : null;
    const pendingComp =
      (includePending || (readinessEnabled && view.path !== 'track')) && view.isPlayer ? view.pendingPitCompound : null;

    if (activePitCmdId && pendingComp) {
      processedCommandIds.push(activePitCmdId);
      const rec = observation.playerCommands.find((c) => c.commandId === activePitCmdId);
      commandRecords[activePitCmdId] = {
        commandId: activePitCmdId,
        driverId: view.driverId,
        type: 'BOX',
        status: readinessEnabled && rec?.status === 'executing' ? 'executing' : rec?.status === 'committed' ? 'committed' : 'accepted',
        issuedAtMs: rec?.issuedAtMs ?? observation.simulationTimeMs,
        updatedAtMs: observation.simulationTimeMs,
        compound: pendingComp,
      };
    }

    if (view.path === 'pit_box' && teamBoxes[view.teamId]) {
      teamBoxes[view.teamId]!.occupiedByDriverId = view.driverId;
    }

    const pitHalf = Math.round(circuit.pitLane.baseTransitMs / 2);
    let pitProgressMs = 0;
    let pitTargetMs = 0;
    if (view.path === 'pit_entry' || view.path === 'pit_lane') {
      pitProgressMs = Math.round((view.pitProgressNorm / 0.45) * pitHalf);
      pitTargetMs = pitHalf;
    } else if (view.path === 'pit_box') {
      pitProgressMs = Math.round(((view.pitProgressNorm - 0.48) / 0.07) * circuit.pitLane.baseServiceMs);
      pitTargetMs = circuit.pitLane.baseServiceMs;
    } else if (view.path === 'pit_exit') {
      pitProgressMs = Math.round(((view.pitProgressNorm - 0.55) / 0.45) * (circuit.pitLane.baseTransitMs - pitHalf));
      pitTargetMs = circuit.pitLane.baseTransitMs - pitHalf;
    }

    if (readinessEnabled) {
      pitProgressMs = view.pitProgressMs ?? pitProgressMs;
      pitTargetMs = view.pitTargetMs ?? pitTargetMs;
    }

    const estimatedRivalInventory: TyreSetState[] =
      !view.isPlayer && view.tyreInventory.length === 0
        ? (Object.keys(season.compounds) as TyreCompound[]).map((compound) => ({
            setId: `branch-est-${view.driverId}-${compound}`,
            compound,
            usedLaps: 0,
            wear: 0,
            available: true,
          }))
        : view.tyreInventory.map((s) => ({ ...s }));

    return {
      driverId: view.driverId,
      teamId: view.teamId,
      isPlayer: view.isPlayer,
      startPosition: view.startPosition,
      completedLaps: view.completedLaps,
      lapDistanceM: lapDist,
      totalDistanceM: totalDist,
      sectorIndex: view.sectorIndex,
      path: view.path,
      pitProgressMs: Math.max(0, pitProgressMs),
      pitTargetMs,
      pitProgressNorm: view.pitProgressNorm,
      ...(readinessEnabled && view.path !== 'track' && {
        pitBoxServiceMs: view.pitBoxServiceMs,
        pitBoxIsSlow: view.pitBoxIsSlow,
        pitFromCompound: view.pitFromCompound,
        pitEntryPosition: view.pitEntryPosition,
      }),
      pitEntrySimTimeMs: readinessEnabled && view.pitEntrySimTimeMs !== undefined ? view.pitEntrySimTimeMs : view.path !== 'track' ? observation.simulationTimeMs - pitProgressMs : null,
      pitWaitStartedMs: readinessEnabled ? view.pitWaitStartedMs ?? null : null,
      currentLapTimeMs: view.currentLapTimeMs,
      lastLapMs: view.lastLapMs,
      bestLapMs: view.bestLapMs,
      sectorTimesMs: [...view.sectorTimesMs] as [number | null, number | null, number | null],
      bestSectorTimesMs: [null, null, null],
      sectorStatuses: [...view.sectorStatuses] as [
        CarState['sectorStatuses'][0],
        CarState['sectorStatuses'][1],
        CarState['sectorStatuses'][2],
      ],
      bestMiniSectorMs: Array(9).fill(null),
      miniSectorStatuses: [...view.miniSectorStatuses],
      currentMiniSectorIndex: Math.min(8, Math.floor((lapDist / circuit.lengthM) * 9)),
      currentMiniSectorElapsedMs: 0,
      currentSectorElapsedMs: 0,
      lastSpeedMps: circuit.lengthM / (circuit.baseLapTimeMs / 1000),
      tyre: {
        setId: `branch-${view.driverId}`,
        compound: view.tyreCompound,
        ageLaps: view.tyreAgeLaps,
        wear: view.tyreWearPct / 100,
        temperatureNorm: view.tyreTemperatureNorm,
      },
      tyreInventory: estimatedRivalInventory,
      usedDryCompounds: [...view.usedDryCompounds],
      paceMode: view.paceMode,
      ...(view.damagePaceLossMs !== undefined && { damagePaceLossMs: view.damagePaceLossMs }),
      ...(view.timePenaltyMs !== undefined && { timePenaltyMs: view.timePenaltyMs }),
      ersMode: view.ersMode ?? 'balanced',
      ersEnergyPct: view.ersEnergyPct ?? 72,
      ersLapDeployPct: view.ersLapDeployPct ?? 0,
      ersDeploying: view.ersDeploying ?? false,
      drsEligible: view.drsEligible ?? false,
      drsActive: view.drsActive ?? false,
      drsEligibleZoneIds: [],
      fuelMode: view.fuelMode ?? 'normal',
      fuelRemainingKg:
        view.fuelRemainingKg ??
        Math.max(0.8, (observation.scheduledLaps - view.completedLaps + 0.6) * (view.fuelBurnPerLapKg ?? 1.5)),
      fuelBurnPerLapKg: view.fuelBurnPerLapKg ?? 1.5,
      fuelDeltaLaps: view.fuelDeltaLaps ?? 0.6,
      teamOrder: view.teamOrder ?? 'free',
      status: view.status,
      finishTimeMs: null,
      pitStops: view.pitStops,
      totalPitLossMs: view.totalPitLossMs,
      isOutLap: view.isOutLap,
      ...(readinessEnabled && view.isPlayer && {
        pitCallIssuedAtMs: activePitCmdId ? view.pitCallIssuedAtMs ?? null : null,
      }),
      ...(aquaplaningEnabled && {
        aquaplaningRemainingMs: view.aquaplaningRemainingMs,
        aquaplaningCheckedKey: view.aquaplaningCheckedKey,
      }),
      activePitCommandId: activePitCmdId,
      pendingPitCompound: pendingComp,
      pendingPitSetId:
        pendingComp
          ? view.tyreInventory.find((s) => s.compound === pendingComp && s.available)?.setId ?? null
          : null,
      trafficState: view.trafficState,
      blockedByDriverId: null,
      trafficTimeLostMs: view.trafficTimeLostMs,
      overtakesCompleted: view.overtakesCompleted,
      blueFlagActive: view.blueFlagActive,
      lastRivalDecisionMs: observation.simulationTimeMs,
      cliffWarnedThisStint: false,
    };
  });

  // Ensure team pit box queue matches observation
  if (teamBoxes[playerTeamId]) {
    teamBoxes[playerTeamId]!.occupiedByDriverId = observation.pitBoxStatus.occupiedByDriverId;
    teamBoxes[playerTeamId]!.queueDriverIds = [...observation.pitBoxStatus.queueDriverIds];
    if (readinessEnabled && observation.pitBoxStatus.boxReadyAtMs !== undefined) {
      teamBoxes[playerTeamId]!.boxReadyAtMs = observation.pitBoxStatus.boxReadyAtMs;
    }
  }

  return {
    schemaVersion: observation.schemaVersion,
    revision: observation.revision,
    simulationTimeMs: observation.simulationTimeMs,
    scenarioId: observation.scenarioId,
    scenarioVersion: observation.scenarioVersion,
    synthetic: observation.synthetic,
    licenseStatus: observation.licenseStatus,
    provenanceNote: observation.provenanceNote,
    scenarioTitle: observation.scenarioTitle,
    scheduledLaps: observation.scheduledLaps,
    playerTeamId,
    playerDriverIds,
    phase: observation.phase,
    globalFlag: observation.globalFlag,
    raceClock: { ...observation.raceClock },
    redFlagPausedClockMs: 0,
    localFlags: observation.localFlags.map((f) => ({ ...f })),
    weather: {
      rainIntensity: observation.weather.rainIntensity,
      airTempC: observation.weather.airTempC,
      trackTempC: observation.weather.trackTempC,
      lastUpdatedMs: observation.simulationTimeMs,
    },
    track: {
      sectorWetness: [...observation.track.sectorWetness] as [number, number, number],
      gripLevel: observation.track.gripLevel,
      rubberLevel: observation.track.rubberLevel ?? 0.25,
    },
    circuit,
    season,
    drivers: driverMap,
    ruleset,
    objectives: observation.objectives.map((o) => ({ ...o })),
    // Strictly EMPTY future schedules/incidents in branch — never copies hidden future ground truth!
    weatherSchedule: [],
    raceControlSchedule: [],
    appliedRaceControlEventIds: [],
    incidentConfig: undefined,
    activeIncident: null,
    evaluatedIncidentLaps: [],
    redFlagCount: 0,
    lastSevereIncidentLap: undefined,
    rivalPendingCommands: [],
    cars,
    pitResources: { boxes: teamBoxes },
    processedCommandIds,
    commandRecords,
    eventSeq: 0,
    logSeq: 0,
    rngState: createRngState(branchSeed),
    checkeredTriggered: observation.globalFlag === 'checkered',
    finishReason: null,
    leaderCompletedLaps: Math.max(0, observation.leaderLap - 1),
    evaluatedOvertakeIds: [],
    evaluatedBlueFlagIds: [],
    sessionBestSectorMs: [null, null, null],
    sessionBestMiniSectorMs: Array(9).fill(null),
    sessionBestLapMs: null,
    lapHistory: [],
    pitStopRecords: [],
    liveTelemetry: structuredClone(observation.liveTelemetry),
    postRaceReference: undefined,
    provenance: 'simulated',
  };
}
