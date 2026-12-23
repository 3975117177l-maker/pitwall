import type { Point2D, ScenarioBundle, ScenarioCatalogEntry } from '@pitwall/contracts';
import germanyCircuitJson from '../../../content/scenarios/hist-2019-germany-01/circuit.json' with { type: 'json' };

export interface WebScenarioCompatibilityTarget {
  id: string;
  version: string;
  rulesetVersion: string;
  circuitVersion: string;
  contentHash: string;
}

export interface WebScenarioDefinition {
  entry: ScenarioCatalogEntry;
  compatibility: WebScenarioCompatibilityTarget;
  coverUrl?: string;
  loadRawBundle: () => Promise<ScenarioBundle>;
}

export const PENDING_WEB_SCENARIOS: WebScenarioDefinition[] = [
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
      licenseStatus: 'pending',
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
      contentHash: '592f7ad356e3b9f7',
    },
    loadRawBundle: () => import('./bundles/hist-2019-germany-01.js').then((mod) => mod.RAW_BUNDLE),
  },
];
