import type { ScenarioBundle } from '@pitwall/contracts';
import { getScenarioCoverUrl } from '@pitwall/scenarios/web';

interface RacePresentation {
  image?: string;
  category?: string;
  turningPoint?: string;
  briefing?: string;
}

const racePresentation: Partial<Record<string, RacePresentation>> = {
  ...(import.meta.env.DEV || import.meta.env.VITE_ENABLE_PENDING_SCENARIOS === 'true' ? {
    'hist-2019-germany-01': {
      category: '反复降雨 · 双车领先',
      turningPoint: '干胎窗口稍纵即逝，你会先赌哪台车？',
      briefing: '汉密尔顿领先博塔斯 8.111 秒，两车使用半雨胎。已有对手押注软胎，何时切换胎种、提前通知车组与错开双车进站，将决定你能否守住领先。',
    },
  } : {}),
  'hist-2022-monaco-01': {
    image: 'monaco-hero.jpg',
    category: '雨后街道',
    turningPoint: '湿转干，谁先换胎？',
    briefing: '雨势渐退，已有七台车换上半雨胎。领先双车仍在用全雨胎，你要决定谁先进站，以及何时切上干胎。',
  },
  'hist-2022-hungary-01': {
    image: 'hungary-hero.jpg',
    category: '低温赛道',
    turningPoint: '冷赛道上的硬胎陷阱',
    briefing: '雨后赛道偏冷，硬胎难以升温。对手已经逼近，守住领先靠的是在中性胎与软胎之间选对进站窗口。',
  },
  'hist-2022-silverstone-01': {
    image: 'silverstone-hero.jpg',
  },
};

export function raceDisplayTitle(title: string): string {
  return title.split(' · ', 1)[0] ?? title;
}

export function getRacePresentation(id: string) {
  return racePresentation[id];
}

export function getRaceCoverUrl(id: string): string | undefined {
  const image = getRacePresentation(id)?.image;
  return image ? `/images/${image}` : getScenarioCoverUrl(id);
}

export function getBriefingMetrics({ scenario, circuit }: ScenarioBundle) {
  const takeoverLap = scenario.takeoverLap ?? 2;
  const { sectorWetness, trackTempC, rainIntensity } = scenario.initialWeather;
  const wetness = Math.round(
    sectorWetness.reduce((sum, sector) => sum + sector, 0) / sectorWetness.length * 100,
  );
  const pitLossSec = (circuit.pitLane.baseTransitMs + circuit.pitLane.baseServiceMs) / 1000;
  return {
    takeoverLap,
    remainingLaps: Math.max(1, scenario.scheduledLaps - takeoverLap + 1),
    trackTempC,
    wetness,
    raining: rainIntensity > 0,
    pitLossSec,
  };
}
