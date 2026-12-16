export type FunnelEventName =
  | 'home_view'
  | 'scenario_list_view'
  | 'briefing_view'
  | 'scenario_select'
  | 'settings_open'
  | 'race_start'
  | 'first_command'
  | 'first_pit_box'
  | 'pause_menu_open'
  | 'race_save'
  | 'race_resume'
  | 'race_abandon'
  | 'race_finish'
  | 'result_share'
  | 'race_restart';

export interface FunnelEventRecord {
  event: FunnelEventName;
  atIso: string;
  scenarioId?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface FunnelSnapshot {
  counts: Record<FunnelEventName, number>;
  recent: FunnelEventRecord[];
  piiCollected: false;
}

const STORAGE_KEY = 'pitwall_funnel_v1';
const MAX_RECENT = 50;

declare const __PITWALL_PLAY_FUNNEL__: boolean;

let playVisit: { id: string; stages: number; trackingRace: boolean } | undefined;

function reportPlayStage(event: FunnelEventName): void {
  if (typeof __PITWALL_PLAY_FUNNEL__ === 'undefined' || !__PITWALL_PLAY_FUNNEL__) return;

  if (event === 'home_view') {
    if (playVisit?.stages === 1) return;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    playVisit = { id, stages: 0, trackingRace: false };
  }
  if (!playVisit) return;

  let stage: number;
  switch (event) {
    case 'home_view':
      stage = 1;
      break;
    case 'race_start':
    case 'race_resume':
      playVisit.trackingRace = playVisit.stages === 1;
      if (!playVisit.trackingRace) return;
      stage = 2;
      break;
    case 'race_abandon':
    case 'race_restart':
      playVisit.trackingRace = false;
      return;
    case 'first_pit_box':
      if (!playVisit.trackingRace) return;
      stage = 4;
      break;
    case 'race_finish':
      if (!playVisit.trackingRace) return;
      playVisit.trackingRace = false;
      stage = 8;
      break;
    default:
      return;
  }

  if (playVisit.stages & stage) return;
  playVisit.stages |= stage;
  const query = new URLSearchParams({ visit: playVisit.id, stages: String(playVisit.stages) });
  void fetch('/telemetry/play-v1.txt?' + query.toString(), {
    keepalive: true,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  }).catch(() => {});
}

const EMPTY_COUNTS: Record<FunnelEventName, number> = {
  home_view: 0,
  scenario_list_view: 0,
  briefing_view: 0,
  scenario_select: 0,
  settings_open: 0,
  race_start: 0,
  first_command: 0,
  first_pit_box: 0,
  pause_menu_open: 0,
  race_save: 0,
  race_resume: 0,
  race_abandon: 0,
  race_finish: 0,
  result_share: 0,
  race_restart: 0,
};

declare global {
  interface Window {
    __pitwallFunnel?: () => FunnelSnapshot;
  }
}

let inMemory: FunnelSnapshot = {
  counts: { ...EMPTY_COUNTS },
  recent: [],
  piiCollected: false,
};

function loadInitial(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<FunnelSnapshot>;
    if (parsed && parsed.counts) {
      inMemory = {
        counts: { ...EMPTY_COUNTS, ...parsed.counts },
        recent: Array.isArray(parsed.recent) ? parsed.recent.slice(-MAX_RECENT) : [],
        piiCollected: false,
      };
    }
  } catch {
    // Ignore corrupted storage
  }
}

loadInitial();

if (typeof window !== 'undefined') {
  window.__pitwallFunnel = () => ({
    counts: { ...inMemory.counts },
    recent: [...inMemory.recent],
    piiCollected: false,
  });
}

export function trackFunnelEvent(
  event: FunnelEventName,
  scenarioId?: string,
  meta?: Record<string, string | number | boolean>,
): void {
  const entry: FunnelEventRecord = {
    event,
    atIso: new Date().toISOString(),
    ...(scenarioId ? { scenarioId } : {}),
    ...(meta ? { meta } : {}),
  };
  inMemory = {
    counts: {
      ...inMemory.counts,
      [event]: (inMemory.counts[event] ?? 0) + 1,
    },
    recent: [...inMemory.recent, entry].slice(-MAX_RECENT),
    piiCollected: false,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(inMemory));
    }
  } catch {
    // Never block gameplay on analytics storage failure
  }
  try {
    reportPlayStage(event);
  } catch {
    // Telemetry is optional and must never block the game.
  }
}

export function getFunnelSnapshot(): FunnelSnapshot {
  return {
    counts: { ...inMemory.counts },
    recent: [...inMemory.recent],
    piiCollected: false,
  };
}
