import type {
  DiagnosticLogEntry,
  DualCarStrategyPrediction,
  ErsMode,
  FuelMode,
  GameDifficulty,
  MultiStopStrategySummary,
  PaceMode,
  PitRejoinPrediction,
  PlayerObservation,
  RaceCommand,
  RaceEvent,
  RaceState,
  ScenarioBundle,
  TeamOrderMode,
  TyreCompound,
  TyreCrossoverSummary,
  TyreDegCurvePoint,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { buildPlayerObservation, FIXED_STEP_MS, initialize, step } from '@pitwall/simulation';
import {
  computeMultiStopPlans,
  computeTyreCrossover,
  computeTyreDegradationCurveForCar,
  computeTyreStrategyAnalysis,
  predictDualCarStrategy,
  predictPitRejoin,
  type StaticScenarioMeta,
} from '@pitwall/strategy-analysis';
import { type CuratedRadioMessage, RadioFeedCurator } from './radioFeed.js';

export type PlaybackSpeed = 1 | 2 | 5 | 10 | 20;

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
    case 20:
      return { wallIntervalMs: 100, stepsPerTick: 8 };
  }
}

export interface DriverActionFeedback {
  text: string;
  tone: 'ok' | 'warn';
  atMs: number;
}

export interface GameControllerSnapshot {
  observation: PlayerObservation;
  prevObservation: PlayerObservation | null;
  lastTickWallMs: number;
  tickIntervalMs: number;
  paused: boolean;
  speed: PlaybackSpeed;
  difficulty: GameDifficulty;
  autoPauseOnCritical: boolean;
  seed: number;
  alertBanner: string | null;
  lastActionNotice: string | null;
  lastActionByDriver: Record<string, DriverActionFeedback>;
  curatedRadio: CuratedRadioMessage[];
  internalEventCount: number;
}

export class GameController {
  private bundle: ScenarioBundle;
  private state: RaceState;
  private seed: number;
  private difficulty: GameDifficulty;
  private autoPauseOnCritical: boolean;
  private paused = false;
  private speed: PlaybackSpeed = 2;
  private recentEvents: RaceEvent[] = [];
  private diagnosticLogs: DiagnosticLogEntry[] = [];
  private radioCurator = new RadioFeedCurator();
  private commandCounter = 0;
  private lastActionNotice: string | null = null;
  private lastActionByDriver: Record<string, DriverActionFeedback> = {};
  private prevObservation: PlayerObservation | null = null;
  private lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;

  private pitPredCache = new Map<string, PitRejoinPrediction>();
  private dualPredCache = new Map<string, DualCarStrategyPrediction>();
  private crossoverCache: { revision: number; data: TyreCrossoverSummary } | null = null;
  private degCurveCache = new Map<string, TyreDegCurvePoint[]>();
  private tyreAnalysisCache = new Map<string, TyreStrategyAnalysis>();
  private multiStopCache = new Map<string, MultiStopStrategySummary>();

  constructor(bundle: ScenarioBundle, seed = 202604, difficulty: GameDifficulty = 'casual') {
    this.bundle = bundle;
    this.seed = seed;
    this.difficulty = difficulty;
    this.autoPauseOnCritical = false;
    this.state = initialize(bundle, seed);
    this.radioCurator.reset(
      '策略指挥台就绪：已接入双车实时策略推演与关键车队无线电。',
      this.state.simulationTimeMs,
    );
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
    this.autoPauseOnCritical = false;
    this.paused = false;
    this.speed = 2;
    this.recentEvents = [];
    this.diagnosticLogs = [];
    this.commandCounter = 0;
    this.prevObservation = null;
    this.pitPredCache.clear();
    this.dualPredCache.clear();
    this.crossoverCache = null;
    this.degCurveCache.clear();
    this.tyreAnalysisCache.clear();
    this.multiStopCache.clear();
    this.state = initialize(bundle, seed);
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this.radioCurator.reset(
      difficulty === 'casual'
        ? '休闲模式：已启用策略收益对比、进站窗口推荐与关键车队无线电。'
        : '专业模式：无线电仅播报赛控旗帜、我方关键状态与直接对手动态。',
      this.state.simulationTimeMs,
    );
    this.lastActionNotice = null;
    this.lastActionByDriver = {};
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

  setAutoPauseOnCritical(enabled: boolean): GameControllerSnapshot {
    this.autoPauseOnCritical = enabled;
    return this.getSnapshot();
  }

  setDifficulty(difficulty: GameDifficulty): GameControllerSnapshot {
    this.difficulty = difficulty;
    const notice =
      difficulty === 'pro'
        ? '已切换为专业模式：隐藏主观策略推荐，仅展示客观工程数据'
        : '已切换为休闲模式：恢复窗口高亮与策略分析提示';
    this.lastActionNotice = notice;
    this.radioCurator.pushRaceControlNotice(notice, this.state.simulationTimeMs, 'strategic');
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
      if (this.autoPauseOnCritical) {
        const criticalEvt = res.events.find(
          (e) =>
            (e.type === 'GLOBAL_PHASE_CHANGED' &&
              (e.payload.phase === 'vsc' ||
                e.payload.phase === 'safety_car' ||
                e.payload.phase === 'red_flag')) ||
            e.type === 'WEATHER_CHANGED' ||
            e.type === 'PIT_STOP_ISSUE' ||
            (e.type === 'CAR_RETIRED' &&
              Boolean(e.driverId && this.state.playerDriverIds.includes(e.driverId))),
        );
        if (criticalEvt) {
          this.paused = true;
          const notice = `关键事件已自动暂停：${criticalEvt.message}`;
          this.lastActionNotice = notice;
          this.radioCurator.pushRaceControlNotice(notice, this.state.simulationTimeMs, 'critical');
          break;
        }
      }
    }
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return this.getSnapshot();
  }

  private formatDriverFeedback(cmd: RaceCommand, status: string, reason?: string): DriverActionFeedback {
    if (status === 'rejected') {
      return { text: reason ?? '指令被拒', tone: 'warn', atMs: this.state.simulationTimeMs };
    }
    switch (cmd.type) {
      case 'BOX':
        return { text: `已排定进站换${cmd.compound}`, tone: 'ok', atMs: this.state.simulationTimeMs };
      case 'CANCEL_PIT':
        return { text: '已取消进站', tone: 'ok', atMs: this.state.simulationTimeMs };
      case 'SET_PACE': {
        const label = cmd.paceMode === 'save' ? '省胎' : cmd.paceMode === 'push' ? '推进' : '标准';
        return { text: `轮胎:${label}`, tone: 'ok', atMs: this.state.simulationTimeMs };
      }
      case 'SET_ERS': {
        const label =
          cmd.ersMode === 'harvest'
            ? '回收'
            : cmd.ersMode === 'overtake'
              ? '进攻'
              : cmd.ersMode === 'deploy'
                ? '放电'
                : '常规';
        return { text: `ERS:${label}`, tone: 'ok', atMs: this.state.simulationTimeMs };
      }
      case 'SET_FUEL': {
        const label = cmd.fuelMode === 'save' ? '省油' : cmd.fuelMode === 'push' ? '推进' : '标准';
        return { text: `燃油:${label}`, tone: 'ok', atMs: this.state.simulationTimeMs };
      }
      case 'SET_TEAM_ORDER': {
        const label = cmd.teamOrder === 'hold' ? '保持' : cmd.teamOrder === 'swap' ? '换位' : '自由';
        return { text: `队内:${label}`, tone: 'ok', atMs: this.state.simulationTimeMs };
      }
      default:
        return { text: reason ?? '指令已生效', tone: 'ok', atMs: this.state.simulationTimeMs };
    }
  }

  private dispatchCommand(cmd: RaceCommand): GameControllerSnapshot {
    if (this.state.phase === 'finished') {
      const msg = '比赛已结束，无法下达指令';
      this.lastActionNotice = msg;
      this.lastActionByDriver = {
        ...this.lastActionByDriver,
        [cmd.driverId]: { text: msg, tone: 'warn', atMs: this.state.simulationTimeMs },
      };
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
      this.lastActionByDriver = {
        ...this.lastActionByDriver,
        [cmd.driverId]: this.formatDriverFeedback(cmd, record.status, record.reason),
      };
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

  setErsMode(driverId: string, ersMode: ErsMode): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-ers-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'SET_ERS',
      ersMode,
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  setFuelMode(driverId: string, fuelMode: FuelMode): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-fuel-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'SET_FUEL',
      fuelMode,
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  setTeamOrder(driverId: string, teamOrder: TeamOrderMode): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-order-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'SET_TEAM_ORDER',
      teamOrder,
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

  getDualCarPrediction(
    observation: PlayerObservation,
    carA: { driverId: string; targetCompound: TyreCompound },
    carB: { driverId: string; targetCompound: TyreCompound },
  ): DualCarStrategyPrediction {
    const bucket = Math.floor(observation.revision / 10);
    const key = `${bucket}:${carA.driverId}:${carA.targetCompound}:${carB.driverId}:${carB.targetCompound}:${observation.playerCommands[0]?.commandId ?? ''}:${observation.phase}`;
    const cached = this.dualPredCache.get(key);
    if (cached) return cached;

    if (this.dualPredCache.size > 24) {
      this.dualPredCache.clear();
    }
    const pred = predictDualCarStrategy(observation, this.getBundleMeta(), {
      carA,
      carB,
      sampleSeed: this.seed,
    });
    this.dualPredCache.set(key, pred);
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
    const driverMgmt =
      this.bundle.drivers.drivers.find((d) => d.id === driverId)?.tyreManagement ?? 0.85;
    const curve = computeTyreDegradationCurveForCar(
      observation,
      this.bundle.circuit,
      this.bundle.season,
      driverId,
      8,
      driverMgmt,
    );
    this.degCurveCache.set(key, curve);
    return curve;
  }

  getTyreStrategyAnalysis(
    observation: PlayerObservation,
    driverId: string,
    candidateCompound: TyreCompound,
  ): TyreStrategyAnalysis {
    const key = `${observation.revision}:${driverId}:${candidateCompound}`;
    const cached = this.tyreAnalysisCache.get(key);
    if (cached) return cached;
    if (this.tyreAnalysisCache.size > 24) {
      this.tyreAnalysisCache.clear();
    }
    const analysis = computeTyreStrategyAnalysis(
      observation,
      this.bundle.circuit,
      this.bundle.season,
      this.bundle.drivers,
      driverId,
      candidateCompound,
      8,
    );
    this.tyreAnalysisCache.set(key, analysis);
    return analysis;
  }

  getMultiStopPlans(observation: PlayerObservation, driverId: string): MultiStopStrategySummary {
    const bucket = Math.floor(observation.revision / 8);
    const carComp = observation.cars.find((c) => c.driverId === driverId)?.tyreCompound ?? 'M';
    const key = `${bucket}:${driverId}:${carComp}`;
    const cached = this.multiStopCache.get(key);
    if (cached) return cached;
    if (this.multiStopCache.size > 24) {
      this.multiStopCache.clear();
    }
    const plans = computeMultiStopPlans(observation, this.getBundleMeta(), driverId);
    this.multiStopCache.set(key, plans);
    return plans;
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
      autoPauseOnCritical: this.autoPauseOnCritical,
      seed: this.seed,
      alertBanner: this.radioCurator.getAlertBanner(),
      lastActionNotice: this.lastActionNotice,
      lastActionByDriver: this.lastActionByDriver,
      curatedRadio: this.radioCurator.getMessages(),
      internalEventCount: this.radioCurator.getInternalEventCount(),
    };
  }

  getDiagnostics(): readonly DiagnosticLogEntry[] {
    return this.diagnosticLogs;
  }

  private appendLogs(events: RaceEvent[], diagnostics: DiagnosticLogEntry[]): void {
    if (events.length > 0) {
      this.recentEvents = [...this.recentEvents, ...events].slice(-50);
      this.radioCurator.ingest(events, this.state);
    }
    if (diagnostics.length > 0) {
      this.diagnosticLogs = [...this.diagnosticLogs, ...diagnostics].slice(-120);
    }
  }
}
