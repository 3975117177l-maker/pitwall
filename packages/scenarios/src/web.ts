import type { Point2D, ScenarioBundle, ScenarioCatalogEntry } from '@pitwall/contracts';
import germanyCircuitJson from '../../../content/scenarios/hist-2019-germany-01/circuit.json' with { type: 'json' };
import { loadScenarioBundle, ScenarioValidationError } from './loader.js';
import {
  PENDING_WEB_SCENARIOS,
  type WebScenarioCompatibilityTarget,
  type WebScenarioDefinition,
} from './pendingScenarios.web.js';

export type { WebScenarioCompatibilityTarget, WebScenarioDefinition };

const LICENSED_WEB_SCENARIOS: WebScenarioDefinition[] = [
  {
    entry: {
      id: 'hist-2022-monaco-01',
      version: '1.1.0',
      title: '2022 摩纳哥大奖赛 · 第 16 圈接管（78 圈赛程 / 3 小时总窗口）',
      subtitle: 'FIA 第 15 圈末顺位 · 第 16 圈接管时 7 台已换半雨胎 · 湿转干与红旗重启挑战',
      briefing:
        '2022 年 5 月 29 日摩纳哥大奖赛（原定 78 圈）暴雨停歇、积水排干。按 FIA 第 15 圈末序位接入第 16 圈初：你执掌 Ferrari 领跑双车 LEC (#16) / SAI (#55)，中游 7 车已率先切入半雨胎。前方将经历 PER/VER 早停 Undercut、事故引发 VSC→红旗停赛（支持免费换胎与滚动重启）及 3 小时总窗口时限收车挑战。',
      difficultyLabel: '2022 经典历史挑战',
      synthetic: false,
      licenseStatus: 'licensed',
      tags: ['历史赛事', '2022 摩纳哥', '78圈+双时限', 'FIA L15 顺位', '已授权公开'],
      circuitName: '蒙特卡洛街道赛',
      circuitLengthM: 3337,
      trackPoints: [],
      takeoverLap: 16,
      scheduledLaps: 78,
      driverCount: 20,
      initialAvgWetnessPct: 50,
      pitLossApproxSec: 21.8,
      mandatoryDryCompounds: 0,
      objectives: [
        {
          id: 'obj-win',
          label: '捍卫摩纳哥分站冠军',
          description: '任一 Ferrari 车手守住 P1 夺冠（抵御 Red Bull 早停 Undercut）',
        },
        {
          id: 'obj-double-podium',
          label: '双车稳居前四完赛',
          description: '两名 Ferrari 车手均在前 4 名完赛，避免双车进站排队跌出领奖台梯队',
        },
      ],
    },
    compatibility: {
      id: 'hist-2022-monaco-01',
      version: '1.1.0',
      rulesetVersion: '1.0.0',
      circuitVersion: '1.0.0',
      contentHash: 'd2c186d804882757',
    },
    loadRawBundle: () => import('./bundles/hist-2022-monaco-01.js').then((mod) => mod.RAW_BUNDLE),
  },
  {
    entry: {
      id: 'hist-2022-hungary-01',
      version: '1.0.0',
      title: '2022 匈牙利大奖赛 · 第 38 圈冷赛道策略抉择（70 圈）',
      subtitle: 'FIA 第 37 圈末顺位接管 · 25.5°C 低温硬胎陷阱 · 双干胎强制多停挑战',
      briefing:
        '2022 年 7 月 31 日布达佩斯亨格罗宁（70 圈），赛前阵雨后赛温仅 25.5°C 且尾声存在微量零星细雨威胁。按 FIA 第 37 圈末序位接入第 38 圈：你执掌 Ferrari 双车（LEC 领跑 P1、SAI 紧随 P3），Red Bull 与 Mercedes 正在身后虎视眈眈。请避开冷赛道硬胎 H 升温挣扎，择机在 M / S 之间做出胜负决策。',
      difficultyLabel: '2022 经典历史挑战',
      synthetic: false,
      licenseStatus: 'licensed',
      tags: ['历史赛事', '2022 匈牙利', '70圈干地双停', '冷赛道H胎陷阱', '已授权公开'],
      circuitName: '亨格罗宁赛道',
      circuitLengthM: 4381,
      trackPoints: [],
      takeoverLap: 38,
      scheduledLaps: 70,
      driverCount: 20,
      initialAvgWetnessPct: 0,
      pitLossApproxSec: 20.8,
      mandatoryDryCompounds: 2,
      objectives: [
        {
          id: 'obj-win',
          label: '夺取亨格罗宁分站冠军',
          description: '任一 Ferrari 车手 P1 完赛（避开低温硬胎陷阱，抵挡 Red Bull 与 Mercedes）',
        },
        {
          id: 'obj-double-podium',
          label: '双车登上领奖台或稳居前四',
          description: '两名车手均在前 4 完赛并严格满足双干胎使用规定',
        },
      ],
    },
    compatibility: {
      id: 'hist-2022-hungary-01',
      version: '1.0.0',
      rulesetVersion: '1.0.0',
      circuitVersion: '1.0.0',
      contentHash: '89f707619a091f8d',
    },
    loadRawBundle: () => import('./bundles/hist-2022-hungary-01.js').then((mod) => mod.RAW_BUNDLE),
  },
  {
    entry: {
      id: 'hist-2022-silverstone-01',
      version: '1.0.0',
      title: '2022 英国大奖赛 · 银石第 38 圈接管',
      subtitle: '安全车窗口，法拉利双车怎么换胎？',
      briefing:
        '第 38 圈，勒克莱尔领先塞恩斯 3.517 秒，汉密尔顿落后领跑者 6.170 秒。法拉利两车都在用硬胎。安全车即将改变局势：进站可以换取新胎速度，也可能丢掉赛道位置；双车进站还要共用一个工位。',
      difficultyLabel: '进阶',
      synthetic: false,
      licenseStatus: 'licensed',
      tags: ['安全车', '双车策略'],
      circuitName: '银石赛道',
      circuitLengthM: 5891,
      trackPoints: [],
      takeoverLap: 38,
      scheduledLaps: 52,
      driverCount: 20,
      initialAvgWetnessPct: 0,
      pitLossApproxSec: 28.4,
      mandatoryDryCompounds: 2,
      objectives: [
        {
          id: 'team-points',
          label: '车队至少 37 分',
          description: '两车合计争取至少 37 分。',
        },
        {
          id: 'double-top-four',
          label: '双车前四',
          description: '两台法拉利均进入前四。',
        },
        {
          id: 'podium',
          label: '争取领奖台',
          description: '利用安全车后的车距和胎况，至少让一台法拉利争取领奖台。',
        },
      ],
    },
    compatibility: {
      id: 'hist-2022-silverstone-01',
      version: '1.0.0',
      rulesetVersion: '1.0.0',
      circuitVersion: '1.0.0',
      contentHash: 'ebe2a7fccb5ba01f',
    },
    loadRawBundle: () => import('./bundles/hist-2022-silverstone-01.js').then((mod) => mod.RAW_BUNDLE),
  },
  {
    entry: {
      id: 'hist-2019-germany-01',
      version: '1.0.0',
      title: '2019 德国大奖赛 · 霍根海姆第 25 圈接管',
      subtitle: '雨势反复，梅赛德斯的双车领先如何守住？',
      briefing:
        '第 25 圈，汉密尔顿领先博塔斯 8.111 秒。两车仍使用半雨胎；已有对手押注软胎，天气窗口正在变化。何时换胎、何时通知进站，将影响双车的赛道位置。',
      difficultyLabel: '高难',
      synthetic: false,
      licenseStatus: 'licensed',
      tags: ['湿地', '双车策略', '进站准备'],
      circuitName: '霍根海姆赛道',
      circuitLengthM: 4574,
      trackPoints: germanyCircuitJson.trackPoints as Point2D[],
      takeoverLap: 25,
      scheduledLaps: 64,
      driverCount: 20,
      initialAvgWetnessPct: 24,
      pitLossApproxSec: 20.9,
      mandatoryDryCompounds: 0,
      objectives: [
        {
          id: 'team-points',
          label: '车队至少 25 分',
          description: '在多变天气中争取双车合计至少 25 分。',
        },
        {
          id: 'podium',
          label: '争取领奖台',
          description: '至少一台梅赛德斯进入前三。',
        },
      ],
    },
    compatibility: {
      id: 'hist-2019-germany-01',
      version: '1.0.0',
      rulesetVersion: '1.0.0',
      circuitVersion: '1.0.0',
      contentHash: 'be5b8a242945021b',
    },
    loadRawBundle: () => import('./bundles/hist-2019-germany-01.js').then((mod) => mod.RAW_BUNDLE),
  },
];

const ALL_WEB_SCENARIOS: WebScenarioDefinition[] = [
  ...LICENSED_WEB_SCENARIOS,
  ...PENDING_WEB_SCENARIOS,
];

const WEB_SCENARIO_MAP = new Map<string, WebScenarioDefinition>(
  ALL_WEB_SCENARIOS.map((item) => [item.entry.id, item]),
);

const loadedRawBundleCache = new Map<string, Promise<ScenarioBundle>>();

export const SCENARIO_IDS: string[] = ALL_WEB_SCENARIOS.map((item) => item.entry.id);

export function listScenarios(): ScenarioCatalogEntry[] {
  return ALL_WEB_SCENARIOS.map((item) => ({
    ...item.entry,
    tags: [...item.entry.tags],
    trackPoints: [...item.entry.trackPoints],
    objectives: item.entry.objectives.map((objective) => ({ ...objective })),
  }));
}

export function getScenarioCoverUrl(scenarioId: string): string | undefined {
  return WEB_SCENARIO_MAP.get(scenarioId)?.coverUrl;
}

export function getScenarioCompatibilityTarget(
  scenarioId: string,
): WebScenarioCompatibilityTarget | null {
  return WEB_SCENARIO_MAP.get(scenarioId)?.compatibility ?? null;
}

export async function loadScenarioBundleById(scenarioId: string): Promise<ScenarioBundle> {
  const def = WEB_SCENARIO_MAP.get(scenarioId);
  if (!def) {
    throw new ScenarioValidationError('INVALID_DATA', `Unknown scenario id: "${scenarioId}"`);
  }
  let rawPromise = loadedRawBundleCache.get(scenarioId);
  if (!rawPromise) {
    rawPromise = def.loadRawBundle().catch((err) => {
      loadedRawBundleCache.delete(scenarioId);
      throw err;
    });
    loadedRawBundleCache.set(scenarioId, rawPromise);
  }
  const rawBundle = await rawPromise;
  return loadScenarioBundle(rawBundle);
}
