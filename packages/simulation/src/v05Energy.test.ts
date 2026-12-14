import { describe, expect, it } from 'vitest';
import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { getSynDanubeGp01Bundle, getSynDryHighspeed01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceUntil,
  buildPlayerObservation,
  FIXED_STEP_MS,
  getCircuitDrsZones,
  initialize,
  isInSpecificDrsZone,
  step,
} from './index.js';

describe('V0.5 Stage 1 — Checkpoint Auto-DRS & ERS Energy Closure', () => {
  const dryBundle = getSynDryHighspeed01Bundle();
  const danubeBundle = getSynDanubeGp01Bundle();

  it('auto-grants DRS eligibility at detection point, opens inside zone, and closes on exit identically for player and rival with zero player input', () => {
    const scenario = structuredClone(danubeBundle);
    // Use completedLaps >= 2 and dry track -> global DRS enabled
    const s0 = initialize(scenario, 202605);
    const drsZones = getCircuitDrsZones(s0.circuit);
    expect(drsZones.length).toBeGreaterThan(0);
    const zone = drsZones.find((z) => z.detectionPointM < z.startM && z.endM < s0.circuit.lengthM) ?? drsZones[1] ?? drsZones[0]!;

    // Pick 1 player car and 1 rival car + 2 ahead reference cars
    const playerCar = s0.cars.find((c) => c.isPlayer)!;
    const rivalCar = s0.cars.find((c) => !c.isPlayer && c.driverId !== playerCar.driverId)!;
    const aheadOfPlayer = s0.cars.find(
      (c) => c.driverId !== playerCar.driverId && c.driverId !== rivalCar.driverId && !c.isPlayer,
    )!;
    const aheadOfRival = s0.cars.find(
      (c) =>
        c.driverId !== playerCar.driverId &&
        c.driverId !== rivalCar.driverId &&
        c.driverId !== aheadOfPlayer.driverId &&
        !c.isPlayer,
    )!;

    // Place both cars ~0.60s behind separate cars just before detectionPointM (zero player commands!)
    const setPairBeforeDetection = (chase: typeof playerCar, lead: typeof playerCar, baseM: number, gapM: number) => {
      const laps = Math.max(4, s0.leaderCompletedLaps);
      lead.completedLaps = laps;
      chase.completedLaps = laps;
      lead.lapDistanceM = baseM + gapM;
      chase.lapDistanceM = baseM;
      lead.totalDistanceM = laps * s0.circuit.lengthM + lead.lapDistanceM;
      chase.totalDistanceM = laps * s0.circuit.lengthM + chase.lapDistanceM;
      chase.drsEligibleZoneIds = [];
      chase.drsEligible = false;
      chase.drsActive = false;
      lead.drsEligibleZoneIds = [];
      lead.drsEligible = false;
      lead.drsActive = false;
    };

    const detM = zone.detectionPointM;
    const startBeforeDetM = Math.max(0, detM - 25);
    const gap065s = 40; // ~0.65s at ~60 m/s
    setPairBeforeDetection(playerCar, aheadOfPlayer, startBeforeDetM, gap065s);
    setPairBeforeDetection(rivalCar, aheadOfRival, Math.max(0, startBeforeDetM - 90), gap065s);

    // Move remaining cars far back so they don't interfere
    for (const c of s0.cars) {
      if (
        c.driverId !== playerCar.driverId &&
        c.driverId !== rivalCar.driverId &&
        c.driverId !== aheadOfPlayer.driverId &&
        c.driverId !== aheadOfRival.driverId
      ) {
        c.completedLaps = 3;
        c.lapDistanceM = 1200;
        c.totalDistanceM = 3 * s0.circuit.lengthM + 1200;
      }
    }

    let state = s0;
    let playerEligibleBeforeZone = false;
    let rivalEligibleBeforeZone = false;
    let playerActivated = false;
    let rivalActivated = false;
    let playerClosedAfterExit = false;
    let rivalClosedAfterExit = false;

    // Step forward with ZERO commands
    for (let i = 0; i < 65; i += 1) {
      state = step(state, { dtMs: FIXED_STEP_MS, commands: [] }).state;
      const p = state.cars.find((c) => c.driverId === playerCar.driverId)!;
      const r = state.cars.find((c) => c.driverId === rivalCar.driverId)!;

      if (p.drsEligible && !p.drsActive && p.lapDistanceM < zone.startM) {
        playerEligibleBeforeZone = true;
      }
      if (r.drsEligible && !r.drsActive && r.lapDistanceM < zone.startM) {
        rivalEligibleBeforeZone = true;
      }
      if (p.drsActive) playerActivated = true;
      if (r.drsActive) rivalActivated = true;
      if (playerActivated && p.lapDistanceM > zone.endM && !p.drsActive && !p.drsEligible) {
        playerClosedAfterExit = true;
      }
      if (rivalActivated && r.lapDistanceM > zone.endM && !r.drsActive && !r.drsEligible) {
        rivalClosedAfterExit = true;
      }
    }

    expect(playerEligibleBeforeZone).toBe(true);
    expect(rivalEligibleBeforeZone).toBe(true);
    expect(playerActivated).toBe(true);
    expect(rivalActivated).toBe(true);
    expect(playerClosedAfterExit).toBe(true);
    expect(rivalClosedAfterExit).toBe(true);
  });

  it('disables global DRS on wet track or safety car', () => {
    const dry0 = initialize(danubeBundle, 202605);
    const car = dry0.cars.find((c) => c.isPlayer)!;
    car.drsEligibleZoneIds = [getCircuitDrsZones(dry0.circuit)[0]!.id];
    car.drsEligible = true;
    car.drsActive = true;

    dry0.phase = 'safety_car';
    dry0.globalFlag = 'sc';
    const scStep = step(dry0, { dtMs: FIXED_STEP_MS }).state;
    const scCar = scStep.cars.find((c) => c.driverId === car.driverId)!;
    expect(scCar.drsActive).toBe(false);
    expect(scCar.drsEligible).toBe(false);

    const wet0 = initialize(danubeBundle, 202605);
    wet0.track.sectorWetness = [0.4, 0.4, 0.4];
    wet0.weather.rainIntensity = 0.5;
    const wetCar = wet0.cars.find((c) => c.isPlayer)!;
    wetCar.drsEligibleZoneIds = [getCircuitDrsZones(wet0.circuit)[0]!.id];
    const wetStep = step(wet0, { dtMs: FIXED_STEP_MS }).state;
    expect(wetStep.cars.find((c) => c.driverId === car.driverId)!.drsActive).toBe(false);
  });

  it('calculates ERS battery drain, acceleration, depletion stop, harvest recharge, and step===advanceUntil determinism', () => {
    const b0 = initialize(dryBundle, 777);
    const bHarvest = initialize(dryBundle, 777);
    const bDeploy = initialize(dryBundle, 777);
    const pId = dryBundle.scenario.playerDriverIds[0];

    // Advance balanced vs harvest vs deploy over ~75s (within 1 lap deploy cycle)
    const cmdDeploy = [
      { id: 'ers-dep', driverId: pId, issuedAtMs: bDeploy.simulationTimeMs + FIXED_STEP_MS, type: 'SET_ERS' as const, ersMode: 'deploy' as const },
    ];
    const cmdHarvest = [
      { id: 'ers-harv', driverId: pId, issuedAtMs: bHarvest.simulationTimeMs + FIXED_STEP_MS, type: 'SET_ERS' as const, ersMode: 'harvest' as const },
    ];

    const resBalanced = advanceUntil(b0, b0.simulationTimeMs + 50_000).state;
    const resDeploy = advanceUntil(bDeploy, bDeploy.simulationTimeMs + 50_000, { commands: cmdDeploy }).state;
    const resHarvest = advanceUntil(bHarvest, bHarvest.simulationTimeMs + 50_000, { commands: cmdHarvest }).state;

    const cBal = resBalanced.cars.find((c) => c.driverId === pId)!;
    const cDep = resDeploy.cars.find((c) => c.driverId === pId)!;
    const cHar = resHarvest.cars.find((c) => c.driverId === pId)!;

    expect(cDep.ersEnergyPct).toBeLessThan(cBal.ersEnergyPct);
    expect(cHar.ersEnergyPct).toBeGreaterThan(cBal.ersEnergyPct);
    expect(cDep.totalDistanceM).toBeGreaterThan(cBal.totalDistanceM);
    expect(cBal.totalDistanceM).toBeGreaterThan(cHar.totalDistanceM);

    // When battery hits ~0%, ersDeploying turns false automatically
    const emptyState = initialize(dryBundle, 777);
    const emptyCar = emptyState.cars.find((c) => c.driverId === pId)!;
    emptyCar.ersEnergyPct = 0.5;
    emptyCar.ersMode = 'deploy';
    const afterEmpty = step(emptyState, { dtMs: FIXED_STEP_MS }).state.cars.find((c) => c.driverId === pId)!;
    expect(afterEmpty.ersDeploying).toBe(false);

    // Determinism: stepped sequentially vs advanceUntil matches identically
    let stepped = initialize(dryBundle, 777);
    const targetMs = stepped.simulationTimeMs + 10_000;
    while (stepped.simulationTimeMs < targetMs) {
      stepped = step(stepped, { dtMs: FIXED_STEP_MS, commands: cmdDeploy.filter((c) => c.issuedAtMs === stepped.simulationTimeMs + FIXED_STEP_MS) }).state;
    }
    const batched = advanceUntil(initialize(dryBundle, 777), targetMs, { commands: cmdDeploy }).state;
    expect(stepped.cars.find((c) => c.driverId === pId)!.ersEnergyPct).toBeCloseTo(
      batched.cars.find((c) => c.driverId === pId)!.ersEnergyPct,
      6,
    );
    expect(stepped.cars.find((c) => c.driverId === pId)!.totalDistanceM).toBeCloseTo(
      batched.cars.find((c) => c.driverId === pId)!.totalDistanceM,
      6,
    );
  });

  it('models fuel burn, push vs save pace delta, SC fuel saving, and fuel starvation speed drop', () => {
    const pId = dryBundle.scenario.playerDriverIds[0];
    const bSave = initialize(dryBundle, 777);
    const bNorm = initialize(dryBundle, 777);
    const bPush = initialize(dryBundle, 777);

    const resSave = advanceUntil(bSave, bSave.simulationTimeMs + 45_000, {
      commands: [
        { id: 'f-save', driverId: pId, issuedAtMs: bSave.simulationTimeMs + FIXED_STEP_MS, type: 'SET_FUEL', fuelMode: 'save' },
      ],
    }).state;
    const resNorm = advanceUntil(bNorm, bNorm.simulationTimeMs + 45_000).state;
    const resPush = advanceUntil(bPush, bPush.simulationTimeMs + 45_000, {
      commands: [
        { id: 'f-push', driverId: pId, issuedAtMs: bPush.simulationTimeMs + FIXED_STEP_MS, type: 'SET_FUEL', fuelMode: 'push' },
      ],
    }).state;

    const cSave = resSave.cars.find((c) => c.driverId === pId)!;
    const cNorm = resNorm.cars.find((c) => c.driverId === pId)!;
    const cPush = resPush.cars.find((c) => c.driverId === pId)!;

    expect(cSave.fuelRemainingKg).toBeGreaterThan(cNorm.fuelRemainingKg);
    expect(cNorm.fuelRemainingKg).toBeGreaterThan(cPush.fuelRemainingKg);
    expect(cPush.totalDistanceM).toBeGreaterThan(cNorm.totalDistanceM);
    expect(cNorm.totalDistanceM).toBeGreaterThan(cSave.totalDistanceM);
    expect(cSave.fuelDeltaLaps).toBeGreaterThan(cPush.fuelDeltaLaps);

    // Safety Car saves fuel automatically (0.55x burn rate)
    const scState = initialize(dryBundle, 777);
    scState.phase = 'safety_car';
    scState.globalFlag = 'sc';
    const scBefore = scState.cars.find((c) => c.driverId === pId)!.fuelRemainingKg;
    const scAfter = advanceUntil(scState, scState.simulationTimeMs + 10_000).state.cars.find((c) => c.driverId === pId)!;
    const greenState = initialize(dryBundle, 777);
    const greenBefore = greenState.cars.find((c) => c.driverId === pId)!.fuelRemainingKg;
    const greenAfter = advanceUntil(greenState, greenState.simulationTimeMs + 10_000).state.cars.find((c) => c.driverId === pId)!;
    expect(scBefore - scAfter.fuelRemainingKg).toBeLessThan(greenBefore - greenAfter.fuelRemainingKg);

    // Fuel starvation triggers sharp slow-down
    const dryFuelState = initialize(dryBundle, 777);
    dryFuelState.cars.find((c) => c.driverId === pId)!.fuelRemainingKg = 0;
    const starved = advanceUntil(dryFuelState, dryFuelState.simulationTimeMs + 10_000).state.cars.find((c) => c.driverId === pId)!;
    expect(starved.totalDistanceM).toBeLessThan(greenAfter.totalDistanceM - 10);
  });

  it('calibrates FIA 2022 Hungary (2 zones, shared detection before T14, Zone 1 crossing S/F) and matches open/close for player and rival with zero input', () => {
    const hun = structuredClone(getHist2022Hungary01Bundle());
    const s0 = initialize(hun, 20220731);
    const zones = getCircuitDrsZones(s0.circuit);
    const obs0 = buildPlayerObservation(s0);

    // Engine & map share the exact same 2 DRS zones (oz-hun-turn12 excluded via drs: false)
    expect(zones).toHaveLength(2);
    expect(obs0.track.drsZones).toEqual(zones);
    const [z1, z2] = zones as [typeof zones[0], typeof zones[0]];
    expect(z1.detectionPointM).toBe(z2.detectionPointM);
    expect(z1.startM).toBeGreaterThan(z1.endM); // Zone 1 crosses S/F line (T14 exit -> S/F -> T1)
    expect(z2.startM).toBeGreaterThan(z1.endM); // Turn 1 gap between Zone 1 end and Zone 2 start
    expect(z2.startM).toBeLessThan(z2.endM);

    const playerCar = s0.cars.find((c) => c.isPlayer)!;
    const rivalCar = s0.cars.find((c) => !c.isPlayer && c.driverId !== playerCar.driverId)!;
    const leadP = s0.cars.find((c) => !c.isPlayer && c.driverId !== rivalCar.driverId)!;
    const leadR = s0.cars.find(
      (c) => !c.isPlayer && c.driverId !== rivalCar.driverId && c.driverId !== leadP.driverId,
    )!;

    const placePair = (chase: typeof playerCar, lead: typeof playerCar, baseM: number) => {
      const laps = Math.max(40, s0.leaderCompletedLaps);
      lead.completedLaps = laps;
      chase.completedLaps = laps;
      lead.lapDistanceM = baseM + 34; // ~0.55s ahead
      chase.lapDistanceM = baseM;
      lead.totalDistanceM = laps * s0.circuit.lengthM + lead.lapDistanceM;
      chase.totalDistanceM = laps * s0.circuit.lengthM + chase.lapDistanceM;
      chase.drsEligibleZoneIds = [];
      chase.drsEligible = false;
      chase.drsActive = false;
      lead.drsEligibleZoneIds = [];
      lead.drsEligible = false;
      lead.drsActive = false;
    };

    placePair(playerCar, leadP, z1.detectionPointM - 30);
    placePair(rivalCar, leadR, z1.detectionPointM - 130);
    for (const c of s0.cars) {
      if (![playerCar.driverId, rivalCar.driverId, leadP.driverId, leadR.driverId].includes(c.driverId)) {
        c.completedLaps = 38;
        c.lapDistanceM = 1800;
        c.totalDistanceM = 38 * s0.circuit.lengthM + 1800;
      }
    }

    const track = {
      player: { z1PreSf: false, z1PostSf: false, t1Closed: false, z2Open: false, z2Closed: false, mismatches: 0 },
      rival: { z1PreSf: false, z1PostSf: false, t1Closed: false, z2Open: false, z2Closed: false, mismatches: 0 },
    };

    let state = s0;
    for (let i = 0; i < 160; i += 1) {
      state = step(state, { dtMs: FIXED_STEP_MS, commands: [] }).state;
      for (const [key, id] of [
        ['player', playerCar.driverId],
        ['rival', rivalCar.driverId],
      ] as const) {
        const c = state.cars.find((x) => x.driverId === id)!;
        const inZ1 = isInSpecificDrsZone(z1, c.lapDistanceM);
        const inZ2 = isInSpecificDrsZone(z2, c.lapDistanceM);
        if (c.drsActive && !inZ1 && !inZ2) track[key].mismatches += 1;

        if (inZ1 && c.lapDistanceM >= z1.startM && c.drsActive) track[key].z1PreSf = true;
        if (inZ1 && c.lapDistanceM <= z1.endM && c.drsActive) track[key].z1PostSf = true;
        if (track[key].z1PostSf && c.lapDistanceM > z1.endM && c.lapDistanceM < z2.startM && !c.drsActive && c.drsEligible) {
          track[key].t1Closed = true;
        }
        if (inZ2 && c.drsActive) track[key].z2Open = true;
        if (track[key].z2Open && c.lapDistanceM > z2.endM && c.lapDistanceM < 2500 && !c.drsActive && !c.drsEligible) {
          track[key].z2Closed = true;
        }
      }
    }

    for (const key of ['player', 'rival'] as const) {
      expect(track[key].mismatches).toBe(0);
      expect(track[key].z1PreSf).toBe(true);
      expect(track[key].z1PostSf).toBe(true);
      expect(track[key].t1Closed).toBe(true);
      expect(track[key].z2Open).toBe(true);
      expect(track[key].z2Closed).toBe(true);
    }
  });

  it('calibrates FIA 2022 Monaco (1 zone after T19 crossing S/F, detection after T16) and matches open/close for player and rival with zero input', () => {
    const mon = structuredClone(getHist2022Monaco01Bundle());
    const s0 = initialize(mon, 20220529);
    // Dry surface so global DRS is enabled on Monaco
    s0.track.sectorWetness = [0.05, 0.05, 0.05];
    s0.weather.rainIntensity = 0;

    const zones = getCircuitDrsZones(s0.circuit);
    const obs0 = buildPlayerObservation(s0);

    // Engine & map share the exact same 1 DRS zone (oz-nouvelle-chicane excluded via drs: false)
    expect(zones).toHaveLength(1);
    expect(obs0.track.drsZones).toEqual(zones);
    const z1 = zones[0]!;
    expect(z1.detectionPointM).toBeLessThan(z1.startM);
    expect(z1.startM).toBeGreaterThan(z1.endM); // Crosses S/F line (T19 exit -> S/F -> Sainte Devote)

    const playerCar = s0.cars.find((c) => c.isPlayer)!;
    const rivalCar = s0.cars.find((c) => !c.isPlayer && c.driverId !== playerCar.driverId)!;
    const leadP = s0.cars.find((c) => !c.isPlayer && c.driverId !== rivalCar.driverId)!;
    const leadR = s0.cars.find(
      (c) => !c.isPlayer && c.driverId !== rivalCar.driverId && c.driverId !== leadP.driverId,
    )!;

    const placePair = (chase: typeof playerCar, lead: typeof playerCar, baseM: number) => {
      const laps = Math.max(20, s0.leaderCompletedLaps);
      lead.completedLaps = laps;
      chase.completedLaps = laps;
      lead.lapDistanceM = baseM + 30;
      chase.lapDistanceM = baseM;
      lead.totalDistanceM = laps * s0.circuit.lengthM + lead.lapDistanceM;
      chase.totalDistanceM = laps * s0.circuit.lengthM + chase.lapDistanceM;
      chase.drsEligibleZoneIds = [];
      chase.drsEligible = false;
      chase.drsActive = false;
      lead.drsEligibleZoneIds = [];
      lead.drsEligible = false;
      lead.drsActive = false;
    };

    placePair(playerCar, leadP, z1.detectionPointM - 25);
    placePair(rivalCar, leadR, z1.detectionPointM - 120);
    for (const c of s0.cars) {
      if (![playerCar.driverId, rivalCar.driverId, leadP.driverId, leadR.driverId].includes(c.driverId)) {
        c.completedLaps = 18;
        c.lapDistanceM = 1400;
        c.totalDistanceM = 18 * s0.circuit.lengthM + 1400;
      }
    }

    const track = {
      player: { eligibleBeforeStart: false, openPreSf: false, openPostSf: false, closedAfterEnd: false, mismatches: 0 },
      rival: { eligibleBeforeStart: false, openPreSf: false, openPostSf: false, closedAfterEnd: false, mismatches: 0 },
    };

    let state = s0;
    for (let i = 0; i < 110; i += 1) {
      state = step(state, { dtMs: FIXED_STEP_MS, commands: [] }).state;
      for (const [key, id] of [
        ['player', playerCar.driverId],
        ['rival', rivalCar.driverId],
      ] as const) {
        const c = state.cars.find((x) => x.driverId === id)!;
        const inZ1 = isInSpecificDrsZone(z1, c.lapDistanceM);
        if (c.drsActive && !inZ1) track[key].mismatches += 1;

        if (c.drsEligible && !c.drsActive && c.lapDistanceM >= z1.detectionPointM && c.lapDistanceM < z1.startM) {
          track[key].eligibleBeforeStart = true;
        }
        if (inZ1 && c.lapDistanceM >= z1.startM && c.drsActive) track[key].openPreSf = true;
        if (inZ1 && c.lapDistanceM <= z1.endM && c.drsActive) track[key].openPostSf = true;
        if (track[key].openPostSf && c.lapDistanceM > z1.endM && c.lapDistanceM < 2000 && !c.drsActive && !c.drsEligible) {
          track[key].closedAfterEnd = true;
        }
      }
    }

    for (const key of ['player', 'rival'] as const) {
      expect(track[key].mismatches).toBe(0);
      expect(track[key].eligibleBeforeStart).toBe(true);
      expect(track[key].openPreSf).toBe(true);
      expect(track[key].openPostSf).toBe(true);
      expect(track[key].closedAfterEnd).toBe(true);
    }
  });
});
