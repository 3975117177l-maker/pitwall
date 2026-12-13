import type {
  DiagnosticLogEntry,
  GameDifficulty,
  PaceMode,
  PitRejoinPrediction,
  PlayerObservation,
  RaceCommand,
  RaceEvent,
  RaceState,
  ScenarioBundle,
  TyreCompound,
  TyreCrossoverSummary,
  TyreDegCurvePoint,
} from '@pitwall/contracts';
import { buildPlayerObservation, FIXED_STEP_MS, initialize, step } from '@pitwall/simulation';
import {
  computeTyreCrossover,
  computeTyreDegradationCurveForCar,
  predictPitRejoin,
  type StaticScenarioMeta,
} from '@pitwall/strategy-analysis';

export type PlaybackSpeed = 1 | 2 | 5 | 10;

export interface TickSchedule {
  wallIntervalMs: number;
  stepsPerTick: number;
}

export function getTickSchedule(speed: PlaybackSpeed): TickSchedule {
  switch (speed) {
    case 1:
      return { wallIntervalMs: 250, stepsPerTick: 1 };
    case 2:
      return { wallIntervalMs: 125, stepsPerTick: 1 };
    case 5:
      return { wallIntervalMs: 100, stepsPerTick: 2 };
    case 10:
      return { wallIntervalMs: 100, stepsPerTick: 4 };
  }
}

export interface GameControllerSnapshot {
  observation: PlayerObservation;
  prevObservation: PlayerObservation | null;
  lastTickWallMs: number;
  tickIntervalMs: number;
  paused: boolean;
  speed: PlaybackSpeed;
  difficulty: GameDifficulty;
  seed: number;
  alertBanner: string | null;
  lastActionNotice: string | null;
}

export class GameController {
  private bundle: ScenarioBundle;
  private state: RaceState;
  private seed: number;
  private difficulty: GameDifficulty;
  private paused = false;
  private speed: PlaybackSpeed = 2;
  private recentEvents: RaceEvent[] = [];
  private diagnosticLogs: DiagnosticLogEntry[] = [];
  private commandCounter = 0;
  private alertBanner: string | null = null;
  private lastActionNotice: string | null = null;
  private prevObservation: PlayerObservation | null = null;
  private lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;

  private pitPredCache = new Map<string, PitRejoinPrediction>();
  private crossoverCache: { revision: number; data: TyreCrossoverSummary } | null = null;
  private degCurveCache = new Map<string, TyreDegCurvePoint[]>();

  constructor(bundle: ScenarioBundle, seed = 202604, difficulty: GameDifficulty = 'casual') {
    this.bundle = bundle;
    this.seed = seed;
    this.difficulty = difficulty;
    this.state = initialize(bundle, seed);
    this.alertBanner = '策略指挥台就绪：支持实时进站预测、轮胎曲线与 60fps 赛道追踪。';
  }

  getBundleMeta(): StaticScenarioMeta {
    return {
      circuit: this.bundle.circuit,
      season: this.bundle.season,
      drivers: this.bundle.drivers,
      ruleset: this.bundle.ruleset,
    };
  }

  startNew(bundle: ScenarioBundle, seed: number, difficulty: GameDifficulty): GameControllerSnapshot {
    this.bundle = bundle;
    this.seed = seed;
    this.difficulty = difficulty;
    this.paused = false;
    this.speed = 2;
    this.recentEvents = [];
    this.diagnosticLogs = [];
    this.commandCounter = 0;
    this.prevObservation = null;
    this.pitPredCache.clear();
    this.crossoverCache = null;
    this.degCurveCache.clear();
    this.state = initialize(bundle, seed);
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this.alertBanner =
      difficulty === 'casual'
        ? '休闲模式：已开启策略交叉点与进站预测辅助（同一纯模拟内核）。'
        : '专业模式：完整独立决策，保留客观模型估算区间。';
    this.lastActionNotice = null;
    return this.getSnapshot();
  }

  restartSameSeed(): GameControllerSnapshot {
    return this.startNew(this.bundle, this.seed, this.difficulty);
  }

  togglePause(): GameControllerSnapshot {
    this.paused = !this.paused;
    this.prevObservation = null;
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return this.getSnapshot();
  }

  setPaused(paused: boolean): GameControllerSnapshot {
    this.paused = paused;
    this.prevObservation = null;
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return this.getSnapshot();
  }

  setSpeed(speed: PlaybackSpeed): GameControllerSnapshot {
    this.speed = speed;
    this.prevObservation = null;
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return this.getSnapshot();
  }

  tick(stepsCount?: number): GameControllerSnapshot {
    if (this.paused || this.state.phase === 'finished') {
      return this.getSnapshot();
    }
    this.prevObservation = buildPlayerObservation(this.state, this.recentEvents);
    const schedule = getTickSchedule(this.speed);
    const totalSteps = Math.max(1, Math.floor(stepsCount ?? schedule.stepsPerTick));
    for (let i = 0; i < totalSteps; i += 1) {
      if (this.state.phase === 'finished') break;
      const res = step(this.state, { dtMs: FIXED_STEP_MS });
      this.state = res.state;
      this.appendLogs(res.events, res.diagnostics);
    }
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return this.getSnapshot();
  }

  private dispatchCommand(cmd: RaceCommand): GameControllerSnapshot {
    if (this.state.phase === 'finished') {
      this.lastActionNotice = '比赛已结束，无法继续下达指令';
      return this.getSnapshot();
    }
    this.prevObservation = buildPlayerObservation(this.state, this.recentEvents);
    const res = step(this.state, {
      dtMs: FIXED_STEP_MS,
      commands: [cmd],
    });
    this.state = res.state;
    this.appendLogs(res.events, res.diagnostics);
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;

    const record = this.state.commandRecords[cmd.id];
    if (record) {
      this.lastActionNotice = record.reason ?? `${record.driverId} ${record.type}`;
    }
    return this.getSnapshot();
  }

  boxDriver(driverId: string, compound: TyreCompound): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-box-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound,
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  cancelPit(driverId: string): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-cancel-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'CANCEL_PIT',
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  setPace(driverId: string, paceMode: PaceMode): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-pace-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'SET_PACE',
      paceMode,
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  getPitPrediction(
    observation: PlayerObservation,
    driverId: string,
    targetCompound: TyreCompound,
  ): PitRejoinPrediction {
    // Recompute every 8 revisions (2.0s sim) or immediately on driver/compound/command change
    const bucket = Math.floor(observation.revision / 8);
    const key = `${bucket}:${driverId}:${targetCompound}:${observation.playerCommands[0]?.commandId ?? ''}`;
    const cached = this.pitPredCache.get(key);
    if (cached) return cached;

    if (this.pitPredCache.size > 30) {
      this.pitPredCache.clear();
    }
    const pred = predictPitRejoin(observation, this.getBundleMeta(), {
      driverId,
      targetCompound,
      includeTeammatePending: true,
    });
    this.pitPredCache.set(key, pred);
    return pred;
  }

  getTyreCrossover(observation: PlayerObservation): TyreCrossoverSummary {
    if (this.crossoverCache && this.crossoverCache.revision === observation.revision) {
      return this.crossoverCache.data;
    }
    const data = computeTyreCrossover(observation, this.bundle.circuit, this.bundle.season);
    this.crossoverCache = { revision: observation.revision, data };
    return data;
  }

  getTyreDegCurve(observation: PlayerObservation, driverId: string): TyreDegCurvePoint[] {
    const key = `${observation.revision}:${driverId}`;
    const cached = this.degCurveCache.get(key);
    if (cached) return cached;
    if (this.degCurveCache.size > 20) {
      this.degCurveCache.clear();
    }
    const curve = computeTyreDegradationCurveForCar(
      observation,
      this.bundle.circuit,
      this.bundle.season,
      driverId,
      8,
    );
    this.degCurveCache.set(key, curve);
    return curve;
  }

  getSnapshot(): GameControllerSnapshot {
    const schedule = getTickSchedule(this.speed);
    return {
      observation: buildPlayerObservation(this.state, this.recentEvents),
      prevObservation: this.prevObservation,
      lastTickWallMs: this.lastTickWallMs,
      tickIntervalMs: schedule.wallIntervalMs,
      paused: this.paused,
      speed: this.speed,
      difficulty: this.difficulty,
      seed: this.seed,
      alertBanner: this.alertBanner,
      lastActionNotice: this.lastActionNotice,
    };
  }

  getDiagnostics(): readonly DiagnosticLogEntry[] {
    return this.diagnosticLogs;
  }

  private appendLogs(events: RaceEvent[], diagnostics: DiagnosticLogEntry[]): void {
    if (events.length > 0) {
      this.recentEvents = [...this.recentEvents, ...events].slice(-50);
      for (const evt of events) {
        if (
          evt.type === 'WEATHER_CHANGED' ||
          evt.type === 'LOCAL_FLAG_CHANGED' ||
          evt.type === 'GLOBAL_PHASE_CHANGED' ||
          evt.type === 'SC_RESTART' ||
          evt.type === 'BLUE_FLAG_YIELD' ||
          evt.type === 'TYRE_CLIFF_WARNING' ||
          evt.type === 'PIT_ENTRY' ||
          (evt.type === 'OVERTAKE_COMPLETED' &&
            evt.driverId &&
            this.state.playerDriverIds.includes(evt.driverId)) ||
          evt.type === 'CHECKERED_FLAG' ||
          evt.type === 'PIT_QUEUED' ||
          evt.type === 'COMMAND_REJECTED'
        ) {
          this.alertBanner = evt.message;
        }
      }
    }
    if (diagnostics.length > 0) {
      this.diagnosticLogs = [...this.diagnosticLogs, ...diagnostics].slice(-120);
    }
  }
}
