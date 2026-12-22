import type {
  CircuitSchema,
  DriverCatalogSchema,
  RuleCapability,
  RulesetSchema,
  ScenarioBundle,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';

export const EXPECTED_SCHEMA_VERSION = 1;

export const SUPPORTED_CAPABILITIES: ReadonlySet<RuleCapability> = new Set<RuleCapability>([
  'pit_stop_basic',
  'tyre_compounds',
  'flag_states_basic',
  'race_clock',
  'local_yellow_flags',
  'safety_car',
  'virtual_safety_car',
  'red_flag_restart',
  'overtaking_traffic',
  'blue_flag_lapping',
  'rival_strategy_ai',
  'pit_rejoin_prediction',
  'team_orders',
  'dynamic_incidents',
  'pit_crew_readiness',
  'wet_slick_aquaplaning',
]);

export class ScenarioValidationError extends Error {
  readonly code:
    | 'SCHEMA_VERSION_MISMATCH'
    | 'REF_MISMATCH'
    | 'UNSUPPORTED_CAPABILITY'
    | 'INVALID_GEOMETRY'
    | 'INVALID_PARTICIPANTS'
    | 'INVALID_DATA';

  constructor(
    code:
      | 'SCHEMA_VERSION_MISMATCH'
      | 'REF_MISMATCH'
      | 'UNSUPPORTED_CAPABILITY'
      | 'INVALID_GEOMETRY'
      | 'INVALID_PARTICIPANTS'
      | 'INVALID_DATA',
    message: string,
  ) {
    super(message);
    this.name = 'ScenarioValidationError';
    this.code = code;
  }
}

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function assertSchemaVersion(name: string, version: number): void {
  if (version !== EXPECTED_SCHEMA_VERSION) {
    throw new ScenarioValidationError(
      'SCHEMA_VERSION_MISMATCH',
      `${name} schemaVersion ${version} does not match expected ${EXPECTED_SCHEMA_VERSION}`,
    );
  }
}

export function validateScenarioBundle(
  raw: ScenarioBundle,
  supportedCapabilities: ReadonlySet<RuleCapability> = SUPPORTED_CAPABILITIES,
): ScenarioBundle {
  if (!raw || !raw.circuit || !raw.season || !raw.drivers || !raw.ruleset || !raw.scenario) {
    throw new ScenarioValidationError('INVALID_DATA', 'Scenario bundle is missing one or more required documents');
  }

  const bundle = deepClone(raw);
  const { circuit, season, drivers, ruleset, scenario } = bundle;

  assertSchemaVersion('circuit', circuit.schemaVersion);
  assertSchemaVersion('season', season.schemaVersion);
  assertSchemaVersion('drivers', drivers.schemaVersion);
  assertSchemaVersion('ruleset', ruleset.schemaVersion);
  assertSchemaVersion('scenario', scenario.schemaVersion);

  // Verify versioned references
  if (scenario.refs.circuit.id !== circuit.id || scenario.refs.circuit.version !== circuit.version) {
    throw new ScenarioValidationError(
      'REF_MISMATCH',
      `Circuit ref mismatch: expected ${scenario.refs.circuit.id}@${scenario.refs.circuit.version}, got ${circuit.id}@${circuit.version}`,
    );
  }
  if (scenario.refs.season.id !== season.id || scenario.refs.season.version !== season.version) {
    throw new ScenarioValidationError(
      'REF_MISMATCH',
      `Season ref mismatch: expected ${scenario.refs.season.id}@${scenario.refs.season.version}, got ${season.id}@${season.version}`,
    );
  }
  if (scenario.refs.drivers.id !== drivers.id || scenario.refs.drivers.version !== drivers.version) {
    throw new ScenarioValidationError(
      'REF_MISMATCH',
      `Drivers ref mismatch: expected ${scenario.refs.drivers.id}@${scenario.refs.drivers.version}, got ${drivers.id}@${drivers.version}`,
    );
  }
  if (scenario.refs.ruleset.id !== ruleset.id || scenario.refs.ruleset.version !== ruleset.version) {
    throw new ScenarioValidationError(
      'REF_MISMATCH',
      `Ruleset ref mismatch: expected ${scenario.refs.ruleset.id}@${scenario.refs.ruleset.version}, got ${ruleset.id}@${ruleset.version}`,
    );
  }
  if (drivers.seasonId !== season.id) {
    throw new ScenarioValidationError(
      'REF_MISMATCH',
      `Driver catalog seasonId "${drivers.seasonId}" does not match season "${season.id}"`,
    );
  }

  // Verify supported ruleset capabilities (reject unknown/unsupported instead of silent fallback)
  for (const cap of ruleset.requiredCapabilities) {
    if (!supportedCapabilities.has(cap)) {
      throw new ScenarioValidationError(
        'UNSUPPORTED_CAPABILITY',
        `Ruleset "${ruleset.id}@${ruleset.version}" requires unsupported capability "${cap}"`,
      );
    }
  }

  // Validate ruleset factors
  if (
    ruleset.localYellowSpeedFactor <= 0 ||
    ruleset.localYellowSpeedFactor > 1 ||
    ruleset.mandatoryDryCompounds < 0
  ) {
    throw new ScenarioValidationError(
      'INVALID_DATA',
      `Ruleset "${ruleset.id}" has invalid speed factor or mandatoryDryCompounds`,
    );
  }

  // Optional mechanics use bounded, finite configuration values; zero disables the corresponding effect.
  if (ruleset.aquaplaningConfig !== undefined &&
      (!ruleset.aquaplaningConfig || typeof ruleset.aquaplaningConfig !== 'object' || Array.isArray(ruleset.aquaplaningConfig))) {
    throw new ScenarioValidationError('INVALID_DATA', 'Invalid aquaplaningConfig');
  }
  const optionalRanges: Array<[string, number | undefined, number]> = [
    ['crewPrepLeadMs', circuit.pitLane.crewPrepLeadMs, 120_000],
    ['unpreparedStopMaxPenaltyMs', circuit.pitLane.unpreparedStopMaxPenaltyMs, 120_000],
    ['wetnessThreshold', ruleset.aquaplaningConfig?.wetnessThreshold, 1],
    ['maxSlowdownMs', ruleset.aquaplaningConfig?.maxSlowdownMs, 60_000],
    ['maxCumulativeDamageMs', ruleset.aquaplaningConfig?.maxCumulativeDamageMs, 60_000],
  ];
  for (const [name, value, max] of optionalRanges) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max)) {
      throw new ScenarioValidationError('INVALID_DATA', `Invalid ${name}: expected 0..${max}`);
    }
  }

  // Validate optional raceControlSchedule entries
  for (const rcEvt of scenario.raceControlSchedule ?? []) {
    if (!Number.isFinite(rcEvt.atMs) || rcEvt.atMs < 0) {
      throw new ScenarioValidationError('INVALID_DATA', `Negative raceControlSchedule timestamp on ${rcEvt.id}`);
    }
    if (rcEvt.atLeaderLap !== undefined && (
      !Number.isInteger(rcEvt.atLeaderLap) || rcEvt.atLeaderLap < 1 ||
      rcEvt.atLeaderLap > scenario.scheduledLaps
    )) {
      throw new ScenarioValidationError('INVALID_DATA', `Invalid leader lap on ${rcEvt.id}`);
    }
    if (rcEvt.retireDriverId !== undefined && (
      (rcEvt.kind !== 'GLOBAL_SC_ON' && rcEvt.kind !== 'GLOBAL_VSC_ON') ||
      !scenario.initialCars.some((car) => car.driverId === rcEvt.retireDriverId && !car.retirementReason)
    )) {
      throw new ScenarioValidationError('INVALID_DATA', `Invalid scheduled retirement on ${rcEvt.id}`);
    }
    if (
      (rcEvt.kind === 'LOCAL_YELLOW_ON' || rcEvt.kind === 'LOCAL_YELLOW_OFF') &&
      (!rcEvt.sectorIndex || rcEvt.sectorIndex < 1 || rcEvt.sectorIndex > 3)
    ) {
      throw new ScenarioValidationError(
        'INVALID_DATA',
        `Local flag event "${rcEvt.id}" requires valid sectorIndex (1..3)`,
      );
    }
  }

  // Verify circuit geometry & sectors
  if (circuit.lengthM <= 0 || circuit.baseLapTimeMs <= 0) {
    throw new ScenarioValidationError('INVALID_GEOMETRY', 'Circuit lengthM and baseLapTimeMs must be positive');
  }
  if (circuit.sectors.length !== 3) {
    throw new ScenarioValidationError('INVALID_GEOMETRY', 'Circuit must define exactly 3 contiguous sectors');
  }
  const sortedSectors = [...circuit.sectors].sort((a, b) => a.index - b.index);
  let cursor = 0;
  for (let i = 0; i < sortedSectors.length; i += 1) {
    const sector = sortedSectors[i];
    if (!sector || sector.index !== i + 1 || sector.startM !== cursor || sector.endM <= sector.startM) {
      throw new ScenarioValidationError('INVALID_GEOMETRY', `Invalid sector definition at index ${i + 1}`);
    }
    cursor = sector.endM;
  }
  if (cursor !== circuit.lengthM) {
    throw new ScenarioValidationError(
      'INVALID_GEOMETRY',
      `Sector coverage end (${cursor}) does not match circuit lengthM (${circuit.lengthM})`,
    );
  }
  if (
    circuit.pitLane.commitPointM < 0 ||
    circuit.pitLane.commitPointM > circuit.pitLane.entryM ||
    circuit.pitLane.entryM >= circuit.lengthM ||
    circuit.pitLane.exitM <= 0 ||
    circuit.pitLane.exitM >= circuit.pitLane.commitPointM
  ) {
    throw new ScenarioValidationError('INVALID_GEOMETRY', 'Pit lane geometry bounds are invalid');
  }
  for (const zone of circuit.overtakingZones) {
    if (
      zone.startM < 0 ||
      zone.startM >= circuit.lengthM ||
      zone.endM < 0 ||
      zone.endM > circuit.lengthM ||
      zone.startM === zone.endM
    ) {
      throw new ScenarioValidationError(
        'INVALID_GEOMETRY',
        `Overtaking/DRS zone "${zone.id}" bounds (${zone.startM}..${zone.endM}) out of circuit length ${circuit.lengthM}`,
      );
    }
    if (
      zone.detectionPointM !== undefined &&
      (zone.detectionPointM < 0 || zone.detectionPointM >= circuit.lengthM)
    ) {
      throw new ScenarioValidationError(
        'INVALID_GEOMETRY',
        `DRS detectionPointM (${zone.detectionPointM}) on zone "${zone.id}" out of bounds [0, ${circuit.lengthM})`,
      );
    }
  }

  // Verify participants & player cars
  const teamIds = new Set(season.teams.map((t) => t.id));
  if (!teamIds.has(scenario.playerTeamId)) {
    throw new ScenarioValidationError(
      'INVALID_PARTICIPANTS',
      `Player team "${scenario.playerTeamId}" not found in season`,
    );
  }
  const driverMap = new Map(drivers.drivers.map((d) => [d.id, d]));
  for (const playerDriverId of scenario.playerDriverIds) {
    const profile = driverMap.get(playerDriverId);
    if (!profile) {
      throw new ScenarioValidationError(
        'INVALID_PARTICIPANTS',
        `Player driver "${playerDriverId}" missing from driver catalog`,
      );
    }
    if (profile.teamId !== scenario.playerTeamId) {
      throw new ScenarioValidationError(
        'INVALID_PARTICIPANTS',
        `Player driver "${playerDriverId}" belongs to "${profile.teamId}", not "${scenario.playerTeamId}"`,
      );
    }
  }
  if (scenario.playerDriverIds[0] === scenario.playerDriverIds[1]) {
    throw new ScenarioValidationError('INVALID_PARTICIPANTS', 'Player driver IDs must be distinct');
  }

  const seenCars = new Set<string>();
  for (const car of scenario.initialCars) {
    if (!driverMap.has(car.driverId)) {
      throw new ScenarioValidationError(
        'INVALID_PARTICIPANTS',
        `Initial car driver "${car.driverId}" missing from driver catalog`,
      );
    }
    if (seenCars.has(car.driverId)) {
      throw new ScenarioValidationError('INVALID_PARTICIPANTS', `Duplicate initial car for "${car.driverId}"`);
    }
    seenCars.add(car.driverId);
    if (car.damagePaceLossMs !== undefined && (
      !Number.isFinite(car.damagePaceLossMs) || car.damagePaceLossMs < 0
    )) {
      throw new ScenarioValidationError('INVALID_DATA', `Invalid damage pace loss on ${car.driverId}`);
    }
    if (car.lapDistanceM < 0 || car.lapDistanceM >= circuit.lengthM) {
      throw new ScenarioValidationError(
        'INVALID_DATA',
        `Initial car "${car.driverId}" lapDistanceM (${car.lapDistanceM}) out of bounds`,
      );
    }
    if (!season.compounds[car.currentTyre.compound]) {
      throw new ScenarioValidationError(
        'INVALID_DATA',
        `Unknown compound "${car.currentTyre.compound}" on car "${car.driverId}"`,
      );
    }
  }
  for (const playerDriverId of scenario.playerDriverIds) {
    if (!seenCars.has(playerDriverId)) {
      throw new ScenarioValidationError(
        'INVALID_PARTICIPANTS',
        `Player driver "${playerDriverId}" missing from initialCars`,
      );
    }
  }

  return bundle;
}

export function loadScenarioBundle(
  raw: {
    circuit: CircuitSchema;
    season: SeasonSchema;
    drivers: DriverCatalogSchema;
    ruleset: RulesetSchema;
    scenario: ScenarioSchema;
  },
  supportedCapabilities?: ReadonlySet<RuleCapability>,
): ScenarioBundle {
  return validateScenarioBundle(raw, supportedCapabilities);
}

/**
 * Deterministic cross-environment content hash (dual FNV-1a 32-bit -> 16 hex chars)
 * binding saves and calibration reports to the exact 5-file scenario content.
 */
export function computeBundleContentHash(bundle: ScenarioBundle): string {
  const canonical = JSON.stringify({
    circuit: bundle.circuit,
    season: bundle.season,
    drivers: bundle.drivers,
    ruleset: bundle.ruleset,
    scenario: bundle.scenario,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i & 0xff) + 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}
