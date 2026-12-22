import type { PlayerObservation, RaceEvent, RaceState } from '@pitwall/contracts';
import { computeStandings } from '@pitwall/simulation';

export type RadioSeverity = 'critical' | 'high' | 'strategic';
export type RadioCategory = 'race_control' | 'player' | 'rival';

export interface CuratedRadioMessage {
  id: string;
  simulationTimeMs: number;
  severity: RadioSeverity;
  category: RadioCategory;
  tag: string;
  message: string;
  dedupeKey: string;
}

const DEDUPE_WINDOW_MS = 12_000;
const CRITICAL_BANNER_HOLD_MS = 6_000;
const MAX_CURATED_MESSAGES = 40;

export class RadioFeedCurator {
  private messages: CuratedRadioMessage[] = [];
  private internalEventCount = 0;
  private dedupeLastSeen = new Map<string, number>();
  private alertBanner: string | null =
    '策略指挥台就绪：已接入双车实时策略推演与关键车队无线电。';
  private criticalHoldUntilMs = -1;

  reset(initialBanner?: string, initialTimeMs?: number): void {
    this.messages = [];
    this.internalEventCount = 0;
    this.dedupeLastSeen.clear();
    this.criticalHoldUntilMs = -1;
    if (initialBanner) {
      this.alertBanner = initialBanner;
      if (initialTimeMs !== undefined) {
        this.messages = [
          {
            id: `rc-init-${initialTimeMs}`,
            simulationTimeMs: initialTimeMs,
            severity: 'strategic',
            category: 'race_control',
            tag: '赛控',
            message: initialBanner,
            dedupeKey: `rc:init:${initialBanner}`,
          },
        ];
        this.dedupeLastSeen.set(`rc:init:${initialBanner}`, initialTimeMs);
      }
    }
  }

  pushRaceControlNotice(message: string, simulationTimeMs: number, severity: RadioSeverity = 'strategic'): void {
    const dedupeKey = `rc:notice:${message}`;
    const lastTime = this.dedupeLastSeen.get(dedupeKey);
    if (lastTime !== undefined && simulationTimeMs - lastTime < DEDUPE_WINDOW_MS) {
      return;
    }
    this.dedupeLastSeen.set(dedupeKey, simulationTimeMs);
    this.alertBanner = `赛控 · ${message}`;
    const entry: CuratedRadioMessage = {
      id: `rc-notice-${simulationTimeMs}-${this.messages.length}`,
      simulationTimeMs,
      severity,
      category: 'race_control',
      tag: '赛控',
      message,
      dedupeKey,
    };
    this.messages = [...this.messages, entry].slice(-MAX_CURATED_MESSAGES);
  }

  restoreMessages(messages: CuratedRadioMessage[]): void {
    this.messages = messages.slice(-MAX_CURATED_MESSAGES).map((m) => ({ ...m }));
    this.dedupeLastSeen.clear();
    for (const m of this.messages) {
      this.dedupeLastSeen.set(m.dedupeKey, m.simulationTimeMs);
    }
    const last = this.messages[this.messages.length - 1];
    this.alertBanner = last ? `${last.tag} · ${last.message}` : null;
  }

  getMessages(): CuratedRadioMessage[] {
    return this.messages;
  }

  getInternalEventCount(): number {
    return this.internalEventCount;
  }

  getAlertBanner(): string | null {
    return this.alertBanner;
  }

  ingest(events: RaceEvent[], state: RaceState): void {
    if (events.length === 0) return;
    this.internalEventCount += events.length;

    const standings = computeStandings(state);
    const rankByDriver = new Map<string, number>();
    const playerRanks: number[] = [];
    for (const entry of standings) {
      rankByDriver.set(entry.car.driverId, entry.position);
      if (entry.car.isPlayer) {
        playerRanks.push(entry.position);
      }
    }

    const carByDriver = new Map(state.cars.map((c) => [c.driverId, c]));
    const codeOf = (driverId?: string): string =>
      (driverId ? state.drivers[driverId]?.code : undefined) ?? driverId ?? '--';

    const isDirectThreat = (driverId?: string): boolean => {
      if (!driverId) return false;
      const pos = rankByDriver.get(driverId);
      if (pos === undefined) return false;
      if (pos <= 6) return true;
      return playerRanks.some((pPos) => Math.abs(pos - pPos) <= 2);
    };

    const newlyCurated: CuratedRadioMessage[] = [];

    for (const evt of events) {
      const candidate = this.mapEventToCurated(evt, {
        state,
        carByDriver,
        rankByDriver,
        codeOf,
        isDirectThreat,
      });
      if (!candidate) continue;

      const lastTime = this.dedupeLastSeen.get(candidate.dedupeKey);
      if (lastTime !== undefined && evt.simulationTimeMs - lastTime < DEDUPE_WINDOW_MS) {
        continue;
      }
      this.dedupeLastSeen.set(candidate.dedupeKey, evt.simulationTimeMs);
      newlyCurated.push(candidate);

      if (candidate.severity === 'critical') {
        this.alertBanner = `${candidate.tag} · ${candidate.message}`;
        this.criticalHoldUntilMs = evt.simulationTimeMs + CRITICAL_BANNER_HOLD_MS;
      } else if (evt.simulationTimeMs >= this.criticalHoldUntilMs) {
        this.alertBanner = `${candidate.tag} · ${candidate.message}`;
      }
    }

    if (newlyCurated.length > 0) {
      this.messages = [...this.messages, ...newlyCurated].slice(-MAX_CURATED_MESSAGES);
    }
  }

  private mapEventToCurated(
    evt: RaceEvent,
    ctx: {
      state: RaceState;
      carByDriver: Map<string, RaceState['cars'][number]>;
      rankByDriver: Map<string, number>;
      codeOf: (driverId?: string) => string;
      isDirectThreat: (driverId?: string) => boolean;
    },
  ): CuratedRadioMessage | null {
    const { state, carByDriver, rankByDriver, codeOf, isDirectThreat } = ctx;
    const isPlayer = Boolean(evt.driverId && state.playerDriverIds.includes(evt.driverId));
    const driverCode = codeOf(evt.driverId);

    switch (evt.type) {
      // High-frequency noise strictly stays in internal diagnostic/event logs
      case 'RACE_INITIALIZED':
      case 'SECTOR_COMPLETED':
      case 'LAP_COMPLETED':
      case 'PIT_SERVICE_START':
      case 'PIT_SERVICE_COMPLETE':
      case 'RIVAL_PIT_DECISION':
      case 'RACE_FINISHED':
        return null;

      case 'GLOBAL_PHASE_CHANGED':
      case 'SC_RESTART':
      case 'CHECKERED_FLAG':
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'critical',
          category: 'race_control',
          tag: '赛控',
          message: evt.message,
          dedupeKey: `rc:${evt.type}:${evt.message}`,
        };

      case 'WEATHER_CHANGED':
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'race_control',
          tag: '赛控·气象',
          message: evt.message,
          dedupeKey: `weather:${evt.message}`,
        };

      case 'LOCAL_FLAG_CHANGED': {
        const sectorIdx = evt.payload.sectorIndex ?? '';
        const flagVal = evt.payload.flag ?? '';
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'race_control',
          tag: `赛控·S${sectorIdx}旗帜`,
          message: evt.message,
          dedupeKey: `flag:S${sectorIdx}:${flagVal}`,
        };
      }

      case 'COMMAND_REJECTED':
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'critical',
          category: 'player',
          tag: driverCode,
          message: `指令被拒：${evt.payload.reason ?? evt.message}`,
          dedupeKey: `cmd-reject:${evt.driverId}:${evt.payload.type}`,
        };

      case 'COMMAND_ACCEPTED': {
        if (!isPlayer || evt.payload.type !== 'BOX') {
          return null; // Suppress routine SET_PACE confirmations
        }
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: driverCode,
          message: `确认${evt.payload.nextLap ? '下圈' : '本圈'}进站指令，准备换上 ${evt.payload.compound} 胎`,
          dedupeKey: `box-acc:${evt.driverId}:${evt.payload.compound}`,
        };
      }

      case 'COMMAND_CANCELLED':
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: driverCode,
          message: '在进站锁定点前取消进站，维持当前赛道策略',
          dedupeKey: `box-cancel:${evt.driverId}`,
        };

      case 'AQUAPLANING':
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: isPlayer ? 'critical' : 'strategic',
          category: isPlayer ? 'player' : 'rival',
          tag: `${driverCode}·积水打滑`,
          message: evt.message,
          dedupeKey: `aquaplaning:${evt.driverId}:${evt.payload.sectorIndex}`,
        };

      case 'TYRE_CLIFF_WARNING':
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'critical',
          category: 'player',
          tag: `${driverCode}·轮胎衰减`,
          message: evt.message,
          dedupeKey: `cliff:${evt.driverId}`,
        };

      case 'RULE_WARNING':
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'critical',
          category: 'player',
          tag: `${driverCode}·规则`,
          message: evt.message,
          dedupeKey: `rule:${evt.driverId}`,
        };

      case 'PIT_QUEUED':
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'critical',
          category: 'player',
          tag: `${driverCode}·双车排队`,
          message: `${driverCode} 在工位前排队等待队友 (${codeOf(String(evt.payload.blockingDriverId ?? ''))})`,
          dedupeKey: `pit-queue:${evt.driverId}`,
        };

      case 'PIT_COMMITTED':
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: driverCode,
          message: `${driverCode} 已过进站锁定点，本圈确认进站`,
          dedupeKey: `pit-commit:${evt.driverId}`,
        };

      case 'PIT_ENTRY': {
        if (isPlayer) {
          return {
            id: evt.id,
            simulationTimeMs: evt.simulationTimeMs,
            severity: 'high',
            category: 'player',
            tag: driverCode,
            message: `${driverCode} 驶入维修区准备换胎`,
            dedupeKey: `pit-entry:${evt.driverId}`,
          };
        }
        if (isDirectThreat(evt.driverId)) {
          const pos = rankByDriver.get(evt.driverId!) ?? '?';
          return {
            id: evt.id,
            simulationTimeMs: evt.simulationTimeMs,
            severity: 'strategic',
            category: 'rival',
            tag: `对手·P${pos}`,
            message: `直接竞争对手 ${driverCode} 驶入维修区`,
            dedupeKey: `rival-pit-in:${evt.driverId}`,
          };
        }
        return null;
      }

      case 'PIT_EXIT': {
        const car = evt.driverId ? carByDriver.get(evt.driverId) : undefined;
        const compoundLabel = car?.tyre.compound ?? evt.payload.compound ?? '';
        const pitLoss =
          typeof evt.payload.pitLossMs === 'number'
            ? `（进站耗时约 ${(evt.payload.pitLossMs / 1000).toFixed(1)}s）`
            : '';
        if (isPlayer) {
          const pos = rankByDriver.get(evt.driverId!) ?? '?';
          return {
            id: evt.id,
            simulationTimeMs: evt.simulationTimeMs,
            severity: 'high',
            category: 'player',
            tag: driverCode,
            message: `${driverCode} 换上 ${compoundLabel} 重返 P${pos}${pitLoss}`,
            dedupeKey: `pit-exit:${evt.driverId}`,
          };
        }
        if (isDirectThreat(evt.driverId)) {
          const pos = rankByDriver.get(evt.driverId!) ?? '?';
          return {
            id: evt.id,
            simulationTimeMs: evt.simulationTimeMs,
            severity: 'strategic',
            category: 'rival',
            tag: `对手·P${pos}`,
            message: `${driverCode} 换上 ${compoundLabel} 出站落位 P${pos}`,
            dedupeKey: `rival-pit-out:${evt.driverId}`,
          };
        }
        return null;
      }

      case 'OVERTAKE_COMPLETED': {
        const defenderId =
          typeof evt.payload.defenderId === 'string' ? evt.payload.defenderId : undefined;
        const involvesPlayer =
          isPlayer || Boolean(defenderId && state.playerDriverIds.includes(defenderId));
        if (!involvesPlayer) return null;
        const attPos = rankByDriver.get(evt.driverId!) ?? '?';
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: '超车',
          message: `${driverCode} 超越 ${codeOf(defenderId)}（P${attPos}）`,
          dedupeKey: `overtake:${evt.driverId}:${defenderId ?? ''}`,
        };
      }

      case 'BLUE_FLAG_YIELD': {
        const lappedId =
          typeof evt.payload.lappedDriverId === 'string' ? evt.payload.lappedDriverId : undefined;
        const involvesPlayer =
          isPlayer || Boolean(lappedId && state.playerDriverIds.includes(lappedId));
        if (!involvesPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: '蓝旗',
          message: `套圈让车：${codeOf(lappedId ?? evt.driverId)} 让过 ${codeOf(
            typeof evt.payload.leaderDriverId === 'string' ? evt.payload.leaderDriverId : undefined,
          )}`,
          dedupeKey: `blueflag:${evt.driverId}:${lappedId ?? ''}`,
        };
      }

      case 'CAR_FINISHED': {
        const pos = evt.driverId ? rankByDriver.get(evt.driverId) : undefined;
        if (!isPlayer && pos !== 1) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: isPlayer ? 'player' : 'race_control',
          tag: isPlayer ? driverCode : '赛控·冲线',
          message: `${driverCode} P${pos ?? '?'} 冲线完赛`,
          dedupeKey: `finish:${evt.driverId}`,
        };
      }

      case 'TEAM_ORDER_UPDATED': {
        if (!isPlayer) return null;
        const orderVal = String(evt.payload.teamOrder ?? 'free');
        const label = orderVal === 'hold' ? '保持位置' : orderVal === 'swap' ? '让位交换' : '自由竞争';
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: `${driverCode}·车队指令`,
          message: `向 ${driverCode} 下达指令：${label}`,
          dedupeKey: `order:${evt.driverId}:${orderVal}`,
        };
      }

      case 'TEAM_ORDER_SWAP_COMPLETED': {
        if (!isPlayer) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: 'high',
          category: 'player',
          tag: '车队换位',
          message: evt.message,
          dedupeKey: `swap-done:${evt.driverId ?? 'team'}`,
        };
      }

      case 'PIT_STOP_ISSUE': {
        if (!isPlayer && !isDirectThreat(evt.driverId)) return null;
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: isPlayer ? 'critical' : 'strategic',
          category: isPlayer ? 'player' : 'rival',
          tag: `${driverCode}·进站异常`,
          message: evt.message,
          dedupeKey: `pit-issue:${evt.driverId}${evt.payload.issueType === 'unprepared' ? '-unprepared' : ''}`,
        };
      }

      case 'CAR_RETIRED': {
        return {
          id: evt.id,
          simulationTimeMs: evt.simulationTimeMs,
          severity: isPlayer ? 'critical' : 'high',
          category: isPlayer ? 'player' : 'race_control',
          tag: isPlayer ? `${driverCode}·退赛` : '赛控·退赛',
          message: evt.message,
          dedupeKey: `retired:${evt.driverId}`,
        };
      }

      default:
        return null;
    }
  }
}

export function buildEmptyRadioSnapshot(
  _observation: PlayerObservation,
): CuratedRadioMessage[] {
  return [];
}
