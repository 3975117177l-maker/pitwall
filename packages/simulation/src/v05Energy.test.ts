import { describe, expect, it } from 'vitest';
import { getSynDanubeGp01Bundle, getSynDryHighspeed01Bundle } from '@pitwall/scenarios';
import {
  advanceUntil,
  FIXED_STEP_MS,
  getCircuitDrsZones,
  initialize,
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
});
