import type {
  DiagnosticLogEntry,
  GameDifficulty,
  PaceMode,
  PlayerObservation,
  RaceCommand,
  RaceEvent,
  RaceState,
  ScenarioBundle,
  TyreCompound,
} from '@pitwall/contracts';
import { buildPlayerObservation, FIXED_STEP_MS, initialize, step } from '@pitwall/simulation';

export type PlaybackSpeed = 1 | 2 | 5 | 10;

export interface GameControllerSnapshot {
  observation: PlayerObservation;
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

  constructor(bundle: ScenarioBundle, seed = 202604, difficulty: GameDifficulty = 'casual') {
    this.bundle = bundle;
    this.seed = seed;
    this.difficulty = difficulty;
    this.state = initialize(bundle, seed);
    this.alertBanner = '合成验证场景已就绪：可随时暂停、切换倍速或下达进站指令。';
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
    this.state = initialize(bundle, seed);
    this.alertBanner =
      difficulty === 'casual'
        ? '休闲模式：已启用战略建议提示（与专业模式共享同一物理内核）。'
        : '专业模式：完整自研策略判断，按模拟时钟推进。';
    this.lastActionNotice = null;
    return this.getSnapshot();
  }

  restartSameSeed(): GameControllerSnapshot {
    return this.startNew(this.bundle, this.seed, this.difficulty);
  }

  togglePause(): GameControllerSnapshot {
    this.paused = !this.paused;
    return this.getSnapshot();
  }

  setPaused(paused: boolean): GameControllerSnapshot {
    this.paused = paused;
    return this.getSnapshot();
  }

  setSpeed(speed: PlaybackSpeed): GameControllerSnapshot {
    this.speed = speed;
    return this.getSnapshot();
  }

  tick(stepsCount = this.speed): GameControllerSnapshot {
    if (this.paused || this.state.phase === 'finished') {
      return this.getSnapshot();
    }
    const totalSteps = Math.max(1, Math.floor(stepsCount));
    for (let i = 0; i < totalSteps; i += 1) {
      if (this.state.phase === 'finished') break;
      const res = step(this.state, { dtMs: FIXED_STEP_MS });
      this.state = res.state;
      this.appendLogs(res.events, res.diagnostics);
    }
    return this.getSnapshot();
  }

  private dispatchCommand(cmd: RaceCommand): GameControllerSnapshot {
    if (this.state.phase === 'finished') {
      this.lastActionNotice = '比赛已结束，无法继续下达指令';
      return this.getSnapshot();
    }
    // Apply command immediately on a zero-advance/next-step boundary?
    // Per V0.4 clock rules, commands execute on simulation steps at issuedAtMs.
    // We step by FIXED_STEP_MS to commit the command at exact simulationTimeMs + FIXED_STEP_MS.
    const res = step(this.state, {
      dtMs: FIXED_STEP_MS,
      commands: [cmd],
    });
    this.state = res.state;
    this.appendLogs(res.events, res.diagnostics);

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
    };
    return this.dispatchCommand(cmd);
  }

  getSnapshot(): GameControllerSnapshot {
    return {
      observation: buildPlayerObservation(this.state, this.recentEvents),
      paused: this.paused,
      speed: this.speed,
      difficulty: this.difficulty,
      seed: this.seed,
      alertBanner: this.alertBanner,
      lastActionNotice: this.lastActionNotice,
    };
  }

  /** Internal diagnostic accessor (kept out of player strategy UI) */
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
