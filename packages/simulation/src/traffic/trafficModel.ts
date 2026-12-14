import type { CarState, DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { nextStreamFloat } from '../core/rng.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';
import { isOvertakingAllowed } from '../race-control/rulesEngine.js';

export const DIRTY_AIR_RANGE_M = 95;
export const BLOCK_GAP_M = 18;
export const SC_PACK_GAP_M = 28;
export const BLUE_FLAG_RANGE_M = 120;

export interface TrackCarProposal {
  car: CarState;
  freeSpeedMps: number;
  ruleAdjustedSpeedMps: number;
  proposedDeltaDistM: number;
  sectorWetness: number;
}

export function computeOvertakeProbability(args: {
  speedAdvantageMps: number;
  zoneDifficulty: number;
  attackerOvertakeSkill: number;
  defenderDefenseSkill: number;
  sectorWetness: number;
  attackerDrsActive?: boolean;
  attackerErsDeploying?: boolean;
  defenderErsDeploying?: boolean;
}): number {
  const drsBoost = args.attackerDrsActive ? 0.65 : 0;
  const ersAttackBoost = args.attackerErsDeploying ? 0.35 : 0;
  const ersDefensePenalty = args.defenderErsDeploying ? 0.3 : 0;
  const logit =
    0.85 * args.speedAdvantageMps +
    2.4 * (args.attackerOvertakeSkill - args.defenderDefenseSkill) -
    3.2 * args.zoneDifficulty -
    0.45 * args.sectorWetness +
    drsBoost +
    ersAttackBoost -
    ersDefensePenalty;
  const raw = 1 / (1 + Math.exp(-logit));
  return Math.max(0.04, Math.min(0.96, raw));
}

function findOvertakingZone(
  state: RaceState,
  lapDistanceM: number,
): { id: string; difficulty: number } {
  for (const zone of state.circuit.overtakingZones) {
    const inZone =
      zone.startM <= zone.endM
        ? lapDistanceM >= zone.startM && lapDistanceM <= zone.endM
        : lapDistanceM >= zone.startM || lapDistanceM <= zone.endM;
    if (inZone) {
      return { id: zone.id, difficulty: zone.difficulty };
    }
  }
  let sectorIdx = 1;
  for (const s of state.circuit.sectors) {
    if (lapDistanceM >= s.startM && lapDistanceM < s.endM) {
      sectorIdx = s.index;
      break;
    }
  }
  return { id: `s${sectorIdx}`, difficulty: 0.92 };
}

export function resolveTrackTrafficAndMovement(
  state: RaceState,
  proposals: TrackCarProposal[],
  dtMs: number,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): Map<string, number> {
  const resolvedDeltas = new Map<string, number>();
  if (proposals.length === 0) return resolvedDeltas;

  const byDriver = new Map(proposals.map((p) => [p.car.driverId, p]));
  const sorted = [...proposals].sort(
    (a, b) => b.car.totalDistanceM - a.car.totalDistanceM || a.car.driverId.localeCompare(b.car.driverId),
  );
  const lengthM = state.circuit.lengthM;

  for (const p of sorted) {
    p.car.trafficState = 'clean_air';
    p.car.blockedByDriverId = null;
    p.car.blueFlagActive = false;
  }

  // 1. Safety Car phase: compress trailing pack toward leader without overtaking
  if (state.phase === 'safety_car') {
    const resolvedTotals = new Map<string, number>();
    for (let i = 0; i < sorted.length; i += 1) {
      const curr = sorted[i]!;
      if (i === 0) {
        resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + curr.proposedDeltaDistM);
        resolvedDeltas.set(curr.car.driverId, curr.proposedDeltaDistM);
        continue;
      }
      const ahead = sorted[i - 1]!;
      const aheadResolved = resolvedTotals.get(ahead.car.driverId)!;
      const currentGap = ahead.car.totalDistanceM - curr.car.totalDistanceM;

      let stepDelta = curr.proposedDeltaDistM;
      if (currentGap > SC_PACK_GAP_M) {
        const catchupSpeed = Math.min(
          curr.freeSpeedMps * 0.88,
          Math.max(curr.ruleAdjustedSpeedMps * 1.35, 30),
        );
        stepDelta = catchupSpeed * (dtMs / 1000);
      }

      const maxAllowedTotal = Math.max(curr.car.totalDistanceM, aheadResolved - SC_PACK_GAP_M);
      const nextTotal = Math.min(curr.car.totalDistanceM + stepDelta, maxAllowedTotal);
      const finalDelta = Math.max(0, nextTotal - curr.car.totalDistanceM);
      if (finalDelta < curr.proposedDeltaDistM - 0.05) {
        curr.car.trafficState = 'blocked';
        curr.car.blockedByDriverId = ahead.car.driverId;
      }
      resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + finalDelta);
      resolvedDeltas.set(curr.car.driverId, finalDelta);
    }
    return resolvedDeltas;
  }

  // 2. Blue-flag lapping detection (absolute progress diff >= 0.85 lap & physical loop proximity)
  const blueYieldFactor = new Map<string, number>();
  const lapperTrafficFactor = new Map<string, number>();

  for (let i = 0; i < sorted.length; i += 1) {
    const lapper = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const backmarker = sorted[j]!;
      if (lapper.car.totalDistanceM - backmarker.car.totalDistanceM < lengthM * 0.85) {
        continue;
      }
      const physAheadGap =
        ((backmarker.car.lapDistanceM - lapper.car.lapDistanceM) + lengthM) % lengthM;
      if (physAheadGap > 0 && physAheadGap <= BLUE_FLAG_RANGE_M) {
        backmarker.car.blueFlagActive = true;
        backmarker.car.trafficState = 'blue_flag_yielding';

        if (isOvertakingAllowed(state, lapper.car)) {
          blueYieldFactor.set(backmarker.car.driverId, 0.88);
          lapperTrafficFactor.set(lapper.car.driverId, 0.96);

          const bfId = `${lapper.car.driverId}>>${backmarker.car.driverId}@L${lapper.car.completedLaps}`;
          if (!state.evaluatedBlueFlagIds.includes(bfId)) {
            state.evaluatedBlueFlagIds.push(bfId);
            emitEvent(state, events, {
              simulationTimeMs: nextTimeMs,
              priority: EVENT_PRIORITY.TIMING,
              type: 'BLUE_FLAG_YIELD',
              driverId: backmarker.car.driverId,
              message: `蓝旗提示：${backmarker.car.driverId} 为套圈车 ${lapper.car.driverId} 让行`,
              payload: {
                lapperDriverId: lapper.car.driverId,
                backmarkerDriverId: backmarker.car.driverId,
                physAheadGapM: Math.round(physAheadGap),
              },
            });
            emitDiagnostic(state, diagnostics, {
              simulationTimeMs: nextTimeMs,
              category: 'traffic',
              driverId: backmarker.car.driverId,
              reason: 'BLUE_FLAG_YIELD',
              summary: `${backmarker.car.driverId} 触发蓝旗让车给 ${lapper.car.driverId}`,
              details: { physAheadGapM: Math.round(physAheadGap) },
            });
          }
        }
      }
    }
  }

  // 3. Same-lap dirty air, blocking, S02 team orders (HOLD/SWAP) & logistic overtaking
  const resolvedTotals = new Map<string, number>();

  for (let i = 0; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const yieldScale = blueYieldFactor.get(curr.car.driverId) ?? 1.0;
    const lapperScale = lapperTrafficFactor.get(curr.car.driverId) ?? 1.0;
    let deltaDist = curr.proposedDeltaDistM * yieldScale * lapperScale;

    if (lapperScale < 1.0) {
      curr.car.trafficTimeLostMs += Math.round(dtMs * (1 - lapperScale));
    }

    if (i === 0) {
      // S02 SWAP yield check when leading car yields for trailing teammate behind within safe gap
      const second = sorted[1];
      if (
        second &&
        second.car.teamId === curr.car.teamId &&
        curr.car.completedLaps === second.car.completedLaps &&
        (curr.car.teamOrder === 'swap' || second.car.teamOrder === 'swap') &&
        isOvertakingAllowed(state, curr.car)
      ) {
        const pairGap = curr.car.totalDistanceM - second.car.totalDistanceM;
        if (pairGap > 0 && pairGap <= 110) {
          deltaDist *= 0.9;
        }
      }
      resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + deltaDist);
      resolvedDeltas.set(curr.car.driverId, deltaDist);
      continue;
    }

    const ahead = sorted[i - 1]!;
    const aheadCurrentTotal = ahead.car.totalDistanceM;
    const gapM = aheadCurrentTotal - curr.car.totalDistanceM;

    // Only apply position-battle dirty air / overtaking when not separated by ~1+ lap
    if (gapM >= lengthM * 0.85) {
      resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + deltaDist);
      resolvedDeltas.set(curr.car.driverId, deltaDist);
      continue;
    }

    const isSameTeam = ahead.car.teamId === curr.car.teamId;
    const isSwapOrderActive =
      isSameTeam &&
      curr.car.completedLaps === ahead.car.completedLaps &&
      (curr.car.teamOrder === 'swap' || ahead.car.teamOrder === 'swap') &&
      gapM <= 110;
    const isHoldOrderActive =
      isSameTeam && curr.car.teamOrder === 'hold' && ahead.car.teamOrder !== 'swap';

    // If trailing a teammate in SWAP or about to yield to a trailing car in SWAP, adjust smoothly
    const behind = sorted[i + 1];
    if (
      behind &&
      behind.car.teamId === curr.car.teamId &&
      behind.car.completedLaps === curr.car.completedLaps &&
      (curr.car.teamOrder === 'swap' || behind.car.teamOrder === 'swap') &&
      isOvertakingAllowed(state, curr.car) &&
      curr.car.totalDistanceM - behind.car.totalDistanceM <= 110
    ) {
      deltaDist *= 0.9;
    }

    if (gapM < DIRTY_AIR_RANGE_M && !isSwapOrderActive) {
      const dirtyLossFactor = 0.012 * (1 - Math.max(0, gapM) / DIRTY_AIR_RANGE_M);
      deltaDist *= 1 - dirtyLossFactor;
      if (!curr.car.blueFlagActive) {
        curr.car.trafficState = 'dirty_air';
      }
      curr.car.trafficTimeLostMs += Math.round(dtMs * dirtyLossFactor);
    }

    const aheadResolvedTotal = resolvedTotals.get(ahead.car.driverId)!;
    const proposedTotal = curr.car.totalDistanceM + deltaDist;

    // S02 Team Order SWAP smooth physical pass when safe (no rival immediately forcing interference)
    if (isSwapOrderActive && isOvertakingAllowed(state, curr.car) && proposedTotal > aheadResolvedTotal - BLOCK_GAP_M) {
      const behindRivalGap =
        behind && behind.car.teamId !== curr.car.teamId
          ? ahead.car.totalDistanceM - behind.car.totalDistanceM
          : 999;
      if (behindRivalGap >= 22) {
        const swapAdvance = curr.proposedDeltaDistM * 1.06;
        const passTotal = Math.max(proposedTotal, aheadResolvedTotal + 5);
        const finalDelta = Math.min(swapAdvance + BLOCK_GAP_M, Math.max(deltaDist, passTotal - curr.car.totalDistanceM));
        curr.car.teamOrder = 'free';
        ahead.car.teamOrder = 'free';
        curr.car.overtakesCompleted += 1;
        curr.car.trafficState = 'clean_air';
        resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + finalDelta);
        resolvedDeltas.set(curr.car.driverId, finalDelta);

        const behindCode = state.drivers[curr.car.driverId]?.code ?? curr.car.driverId;
        const aheadCode = state.drivers[ahead.car.driverId]?.code ?? ahead.car.driverId;
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.COMMAND,
          type: 'TEAM_ORDER_SWAP_COMPLETED',
          driverId: curr.car.driverId,
          message: `车队指令执行完成：${aheadCode} 平滑让车，${behindCode} 接管位置`,
          payload: { aheadDriverId: ahead.car.driverId, behindDriverId: curr.car.driverId },
        });
        emitDiagnostic(state, diagnostics, {
          simulationTimeMs: nextTimeMs,
          category: 'traffic',
          driverId: curr.car.driverId,
          reason: 'TEAM_ORDER_SWAP_COMPLETED',
          summary: `队内让位完成：${behindCode} 超过 ${aheadCode}`,
        });
        continue;
      }
    }

    if (proposedTotal > aheadResolvedTotal - BLOCK_GAP_M) {
      const canTryOvertake = isOvertakingAllowed(state, curr.car) && !isHoldOrderActive;
      if (!canTryOvertake) {
        const clampedTotal = Math.max(curr.car.totalDistanceM, aheadResolvedTotal - BLOCK_GAP_M);
        const finalDelta = clampedTotal - curr.car.totalDistanceM;
        const lostFrac =
          curr.proposedDeltaDistM > 0
            ? Math.max(0, 1 - finalDelta / curr.proposedDeltaDistM)
            : 0;
        curr.car.trafficTimeLostMs += Math.round(dtMs * lostFrac);
        curr.car.trafficState = 'blocked';
        curr.car.blockedByDriverId = ahead.car.driverId;
        resolvedTotals.set(curr.car.driverId, clampedTotal);
        resolvedDeltas.set(curr.car.driverId, finalDelta);
        continue;
      }

      const zone = findOvertakingZone(state, curr.car.lapDistanceM);
      const oppId = `${curr.car.driverId}>${ahead.car.driverId}@L${curr.car.completedLaps}:${zone.id}`;
      const attackerProfile = state.drivers[curr.car.driverId]!;
      const defenderProfile = state.drivers[ahead.car.driverId]!;
      const aheadProposal = byDriver.get(ahead.car.driverId)!;
      const speedAdvantageMps = curr.freeSpeedMps - aheadProposal.freeSpeedMps;

      // Only attempt an overtake when genuinely faster; otherwise let gap settle cleanly
      if (speedAdvantageMps <= 0.15) {
        const clampedTotal = Math.max(
          curr.car.totalDistanceM,
          Math.min(proposedTotal, aheadResolvedTotal - 4),
        );
        const finalDelta = clampedTotal - curr.car.totalDistanceM;
        resolvedTotals.set(curr.car.driverId, clampedTotal);
        resolvedDeltas.set(curr.car.driverId, finalDelta);
        continue;
      }

      if (state.evaluatedOvertakeIds.includes(oppId)) {
        // Already evaluated in this zone/lap — clamp cleanly without re-rolling RNG
        const clampedTotal = Math.max(curr.car.totalDistanceM, aheadResolvedTotal - BLOCK_GAP_M);
        const finalDelta = clampedTotal - curr.car.totalDistanceM;
        const lostFrac =
          curr.proposedDeltaDistM > 0
            ? Math.max(0, 1 - finalDelta / curr.proposedDeltaDistM)
            : 0;
        curr.car.trafficTimeLostMs += Math.round(dtMs * lostFrac);
        curr.car.trafficState = 'blocked';
        curr.car.blockedByDriverId = ahead.car.driverId;
        resolvedTotals.set(curr.car.driverId, clampedTotal);
        resolvedDeltas.set(curr.car.driverId, finalDelta);
        continue;
      }

      state.evaluatedOvertakeIds.push(oppId);

      const prob = computeOvertakeProbability({
        speedAdvantageMps,
        zoneDifficulty: zone.difficulty,
        attackerOvertakeSkill: attackerProfile.overtakeSkill,
        defenderDefenseSkill: defenderProfile.defenseSkill,
        sectorWetness: curr.sectorWetness,
        attackerDrsActive: curr.car.drsActive,
        attackerErsDeploying: curr.car.ersDeploying,
        defenderErsDeploying: ahead.car.ersDeploying,
      });

      const { value: roll, nextState } = nextStreamFloat(state.rngState, `overtake:${oppId}`);
      state.rngState = nextState;

      if (roll < prob) {
        // Legal overtake succeeds with smooth bounded pass; prevent instant reverse re-roll in same zone
        const reverseOppId = `${ahead.car.driverId}>${curr.car.driverId}@L${ahead.car.completedLaps}:${zone.id}`;
        if (!state.evaluatedOvertakeIds.includes(reverseOppId)) {
          state.evaluatedOvertakeIds.push(reverseOppId);
        }
        const maxPassAdvance = curr.proposedDeltaDistM + BLOCK_GAP_M + 6;
        const passTotal = Math.min(
          curr.car.totalDistanceM + maxPassAdvance,
          Math.max(proposedTotal, aheadResolvedTotal + 4),
        );
        const finalDelta = Math.max(deltaDist, passTotal - curr.car.totalDistanceM);
        curr.car.overtakesCompleted += 1;
        curr.car.trafficState = 'clean_air';
        resolvedTotals.set(curr.car.driverId, curr.car.totalDistanceM + finalDelta);
        resolvedDeltas.set(curr.car.driverId, finalDelta);

        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.TIMING,
          type: 'OVERTAKE_COMPLETED',
          driverId: curr.car.driverId,
          message: `${curr.car.driverId} 在 ${zone.id} 超越 ${ahead.car.driverId}`,
          payload: {
            attackerId: curr.car.driverId,
            defenderId: ahead.car.driverId,
            zoneId: zone.id,
            probability: Math.round(prob * 1000) / 1000,
          },
        });
        emitDiagnostic(state, diagnostics, {
          simulationTimeMs: nextTimeMs,
          category: 'traffic',
          driverId: curr.car.driverId,
          reason: 'OVERTAKE_COMPLETED',
          summary: `${curr.car.driverId} 超越 ${ahead.car.driverId} (${zone.id}, p=${prob.toFixed(2)})`,
          details: { oppId, prob, roll, zoneId: zone.id },
        });
      } else {
        const clampedTotal = Math.max(
          curr.car.totalDistanceM,
          Math.min(proposedTotal, aheadResolvedTotal - BLOCK_GAP_M),
        );
        const finalDelta = clampedTotal - curr.car.totalDistanceM;
        const lostFrac =
          curr.proposedDeltaDistM > 0
            ? Math.max(0, 1 - finalDelta / curr.proposedDeltaDistM)
            : 0;
        curr.car.trafficTimeLostMs += Math.round(dtMs * lostFrac);
        curr.car.trafficState = 'blocked';
        curr.car.blockedByDriverId = ahead.car.driverId;
        resolvedTotals.set(curr.car.driverId, clampedTotal);
        resolvedDeltas.set(curr.car.driverId, finalDelta);

        emitDiagnostic(state, diagnostics, {
          simulationTimeMs: nextTimeMs,
          category: 'traffic',
          driverId: curr.car.driverId,
          reason: 'OVERTAKE_DEFENDED',
          summary: `${ahead.car.driverId} 防守住 ${curr.car.driverId} (${zone.id}, p=${prob.toFixed(2)})`,
          details: { oppId, prob, roll, zoneId: zone.id },
        });
      }
      continue;
    }

    resolvedTotals.set(curr.car.driverId, proposedTotal);
    resolvedDeltas.set(curr.car.driverId, deltaDist);
  }

  return resolvedDeltas;
}
