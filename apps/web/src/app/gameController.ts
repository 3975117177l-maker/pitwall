import {
  ENGINE_VERSION,
  SAVE_FORMAT_VERSION,
  type DiagnosticLogEntry,
  type DualCarStrategyPrediction,
  type ErsMode,
  type FuelMode,
  type GameDifficulty,
  type MultiStopStrategySummary,
  type PaceMode,
  type PitRejoinPrediction,
  type PlayerObservation,
  type RaceCommand,
  type RaceEvent,
  type RaceState,
  type SaveSlotEnvelope,
  type ScenarioBundle,
  type TeamOrderMode,
  type TyreCompound,
  type TyreCrossoverSummary,
  type TyreDegCurvePoint,
  type TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { computeBundleContentHash } from '@pitwall/scenarios/loader';
import {
  advanceBranchUntil,
  buildPlayerObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
  upgradeSegmentTiming,
} from '@pitwall/simulation';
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
  private lastObservation: PlayerObservation | null = null;
  private lastObservationRevision = -1;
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
    this.lastObservation = null;
    this.lastObservationRevision = -1;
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
    this.prevObservation =
      this.lastObservation ?? buildPlayerObservation(this.state, this.recentEvents);
    const schedule = getTickSchedule(this.speed);
    const totalSteps = Math.max(1, Math.floor(stepsCount ?? schedule.stepsPerTick));
    const targetTimeMs = this.state.simulationTimeMs + totalSteps * FIXED_STEP_MS;
    const playerIds = this.state.playerDriverIds;
    let criticalEvt: RaceEvent | undefined;

    // Batch multiple fixed steps with a single clone via the unified simulation kernel
    const res = advanceBranchUntil(
      this.state,
      targetTimeMs,
      {},
      (_curState, stepEvents) => {
        if (!this.autoPauseOnCritical) return false;
        const found = stepEvents.find(
          (e) =>
            (e.type === 'GLOBAL_PHASE_CHANGED' &&
              (e.payload.phase === 'vsc' ||
                e.payload.phase === 'safety_car' ||
                e.payload.phase === 'red_flag')) ||
            e.type === 'WEATHER_CHANGED' ||
            e.type === 'PIT_STOP_ISSUE' ||
            (e.type === 'CAR_RETIRED' &&
              Boolean(e.driverId && playerIds.includes(e.driverId))),
        );
        if (found) {
          criticalEvt = found;
          return true;
        }
        return false;
      },
    );

    this.state = res.state;
    this.appendLogs(res.events, res.diagnostics);
    if (criticalEvt) {
      this.paused = true;
      const notice = `关键事件已自动暂停：${criticalEvt.message}`;
      this.lastActionNotice = notice;
      this.radioCurator.pushRaceControlNotice(notice, this.state.simulationTimeMs, 'critical');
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
      case 'COMPLETE_MANUAL_PIT':
        return {
          text: cmd.unsafeRelease ? '危险放行 +5s罚时' : `换胎 ${(cmd.serviceMs / 1000).toFixed(2)}s`,
          tone: cmd.unsafeRelease ? 'warn' : 'ok',
          atMs: this.state.simulationTimeMs,
        };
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
    const effectiveCmd: RaceCommand = this.paused
      ? { ...cmd, issuedAtMs: Math.min(cmd.issuedAtMs, this.state.simulationTimeMs) }
      : cmd;
    this.prevObservation = this.paused
      ? null
      : (this.lastObservation ?? buildPlayerObservation(this.state, this.recentEvents));
    const res = step(this.state, {
      dtMs: this.paused ? 0 : FIXED_STEP_MS,
      commands: [effectiveCmd],
    });
    this.state = res.state;
    this.appendLogs(res.events, res.diagnostics);
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;

    const record = this.state.commandRecords[effectiveCmd.id];
    if (record) {
      this.lastActionNotice = record.reason ?? `${record.driverId} ${record.type}`;
      this.lastActionByDriver = {
        ...this.lastActionByDriver,
        [effectiveCmd.driverId]: this.formatDriverFeedback(effectiveCmd, record.status, record.reason),
      };
    }
    return this.getSnapshot();
  }

  boxDriver(driverId: string, compound: TyreCompound): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-box-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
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
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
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
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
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
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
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
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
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
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'SET_TEAM_ORDER',
      teamOrder,
      source: 'player',
    };
    return this.dispatchCommand(cmd);
  }

  completeManualPit(
    driverId: string,
    result: { serviceMs: number; unsafeRelease: boolean },
  ): GameControllerSnapshot {
    this.commandCounter += 1;
    const cmd: RaceCommand = {
      id: `cmd-manual-pit-${this.commandCounter}`,
      driverId,
      issuedAtMs: this.paused ? this.state.simulationTimeMs : this.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'COMPLETE_MANUAL_PIT',
      serviceMs: result.serviceMs,
      unsafeRelease: result.unsafeRelease,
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
    const readinessSig = observation.cars.filter((car) => car.isPlayer && car.pitCallReadiness !== undefined)
      .map((car) => `:${car.driverId}:${car.pitCallReadiness}`).join('');
    const key = `${bucket}:${driverId}:${targetCompound}:${observation.playerCommands[0]?.commandId ?? ''}${readinessSig}`;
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
    const readinessSig = observation.cars.filter((car) => car.isPlayer && car.pitCallReadiness !== undefined)
      .map((car) => `:${car.driverId}:${car.pitCallReadiness}`).join('');
    const key = `${bucket}:${carA.driverId}:${carA.targetCompound}:${carB.driverId}:${carB.targetCompound}:${observation.playerCommands[0]?.commandId ?? ''}:${observation.phase}${readinessSig}`;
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
    const bucket = Math.floor(observation.revision / 4);
    const car = observation.cars.find((c) => c.driverId === driverId);
    const key = `${bucket}:${driverId}:${candidateCompound}:${car?.tyreCompound ?? ''}:${car?.pitStops ?? 0}:${observation.phase}`;
    const cached = this.tyreAnalysisCache.get(key);
    if (cached) return cached;
    if (this.tyreAnalysisCache.size > 32) {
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
    const bucket = Math.floor(observation.revision / 16);
    const car = observation.cars.find((c) => c.driverId === driverId);
    const carComp = car?.tyreCompound ?? 'M';
    const key = `${bucket}:${observation.leaderLap}:${driverId}:${carComp}:${car?.pitStops ?? 0}:${observation.phase}`;
    const cached = this.multiStopCache.get(key);
    if (cached) return cached;
    if (this.multiStopCache.size > 24) {
      this.multiStopCache.clear();
    }
    const plans = computeMultiStopPlans(observation, this.getBundleMeta(), driverId);
    this.multiStopCache.set(key, plans);
    return plans;
  }

  exportSaveEnvelope(
    slotId: string,
    selectedCompounds: Record<string, TyreCompound>,
  ): SaveSlotEnvelope {
    const standings = computeStandings(this.state);
    const pIds = this.state.playerDriverIds;
    const posStr = pIds
      .map((id) => {
        const entry = standings.find((s) => s.car.driverId === id);
        const code = this.state.drivers[id]?.code ?? id;
        return `${code} P${entry?.position ?? '-'}`;
      })
      .join(' / ');

    return {
      summary: {
        slotId,
        saveFormatVersion: SAVE_FORMAT_VERSION,
        engineVersion: ENGINE_VERSION,
        scenarioId: this.bundle.scenario.id,
        scenarioTitle: this.bundle.scenario.title,
        scenarioVersion: this.bundle.scenario.version,
        rulesetVersion: this.bundle.ruleset.version,
        circuitVersion: this.bundle.circuit.version,
        contentHash: computeBundleContentHash(this.bundle),
        fixedStepMs: FIXED_STEP_MS,
        seed: this.seed,
        difficulty: this.difficulty,
        leaderLap: Math.min(this.state.scheduledLaps, this.state.leaderCompletedLaps + 1),
        scheduledLaps: this.state.scheduledLaps,
        playerPosSummary: posStr,
        phase: this.state.phase,
        savedAtIso: new Date().toISOString(),
        synthetic: this.bundle.scenario.synthetic,
      },
      state: structuredClone(this.state),
      commandCounter: this.commandCounter,
      autoPauseOnCritical: this.autoPauseOnCritical,
      selectedCompounds: { ...selectedCompounds },
      radioMessages: this.radioCurator.getMessages().map((m) => ({ ...m })),
      lastActionByDriver: structuredClone(this.lastActionByDriver),
    };
  }

  restoreFromSaveEnvelope(
    bundle: ScenarioBundle,
    envelope: SaveSlotEnvelope,
  ): { ok: true; snapshot: GameControllerSnapshot } | { ok: false; reason: string } {
    const s = envelope.summary;
    if (s.saveFormatVersion !== SAVE_FORMAT_VERSION) {
      return {
        ok: false,
        reason: `存档格式版本不兼容（存档 v${s.saveFormatVersion}，当前支持 v${SAVE_FORMAT_VERSION}），请重新开始挑战。`,
      };
    }
    if (s.engineVersion !== ENGINE_VERSION) {
      return {
        ok: false,
        reason: `模拟引擎版本已升级（存档 v${s.engineVersion}，当前 v${ENGINE_VERSION}），为避免状态偏差请重新开始挑战。`,
      };
    }
    if (s.fixedStepMs !== FIXED_STEP_MS) {
      return {
        ok: false,
        reason: `模拟步长不兼容（存档 ${s.fixedStepMs}ms，当前 ${FIXED_STEP_MS}ms），请重新开始挑战。`,
      };
    }
    if (
      s.scenarioId !== bundle.scenario.id ||
      s.scenarioVersion !== bundle.scenario.version ||
      s.rulesetVersion !== bundle.ruleset.version ||
      s.circuitVersion !== bundle.circuit.version
    ) {
      return {
        ok: false,
        reason: `关卡或规则版本已更新（存档 ${s.scenarioId}@v${s.scenarioVersion}），请重新开始挑战。`,
      };
    }
    const expectedHash = computeBundleContentHash(bundle);
    if (s.contentHash !== expectedHash) {
      return {
        ok: false,
        reason: '关卡内容校准参数已发生变更，旧存档无法确定性恢复，请重新开始挑战。',
      };
    }

    this.bundle = bundle;
    this.seed = s.seed;
    this.difficulty = s.difficulty;
    this.autoPauseOnCritical = envelope.autoPauseOnCritical;
    this.paused = true;
    this.speed = 2;
    this.recentEvents = [];
    this.diagnosticLogs = [];
    this.commandCounter = envelope.commandCounter;
    this.state = structuredClone(envelope.state);
    upgradeSegmentTiming(this.state);
    this.prevObservation = null;
    this.lastObservation = null;
    this.lastObservationRevision = -1;
    this.pitPredCache.clear();
    this.dualPredCache.clear();
    this.crossoverCache = null;
    this.degCurveCache.clear();
    this.tyreAnalysisCache.clear();
    this.multiStopCache.clear();
    this.lastActionByDriver = structuredClone(envelope.lastActionByDriver ?? {});
    this.lastActionNotice = null;
    this.radioCurator.restoreMessages(envelope.radioMessages ?? []);
    this.radioCurator.pushRaceControlNotice(
      `已恢复存档：第 ${s.leaderLap}/${s.scheduledLaps} 圈（${s.playerPosSummary}），点击「继续」恢复比赛。`,
      this.state.simulationTimeMs,
      'strategic',
    );
    this.lastTickWallMs = typeof performance !== 'undefined' ? performance.now() : 0;
    return { ok: true, snapshot: this.getSnapshot() };
  }

  getAuthoritativeStateForTests(): RaceState {
    return this.state;
  }

  getSnapshot(): GameControllerSnapshot {
    const schedule = getTickSchedule(this.speed);
    if (!this.lastObservation || this.lastObservationRevision !== this.state.revision) {
      this.lastObservation = buildPlayerObservation(this.state, this.recentEvents);
      this.lastObservationRevision = this.state.revision;
    }
    return {
      observation: this.lastObservation,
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
