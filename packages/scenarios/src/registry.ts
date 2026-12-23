import type { ScenarioBundle, ScenarioCatalogEntry } from '@pitwall/contracts';

import { RAW_BUNDLE as HIST_2019_GERMANY_01_RAW } from './bundles/hist-2019-germany-01.js';
import { RAW_BUNDLE as HIST_2022_HUNGARY_01_RAW } from './bundles/hist-2022-hungary-01.js';
import { RAW_BUNDLE as HIST_2022_MONACO_01_RAW } from './bundles/hist-2022-monaco-01.js';
import { RAW_BUNDLE as HIST_2022_SILVERSTONE_01_RAW } from './bundles/hist-2022-silverstone-01.js';
import { loadScenarioBundle, ScenarioValidationError } from './loader.js';
import { PENDING_COVER_URLS, PENDING_RAW_SCENARIOS } from './pendingScenarios.js';

export { HIST_2019_GERMANY_01_RAW, HIST_2022_MONACO_01_RAW, HIST_2022_HUNGARY_01_RAW };

const RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'hist-2022-monaco-01': HIST_2022_MONACO_01_RAW,
  'hist-2022-hungary-01': HIST_2022_HUNGARY_01_RAW,
  'hist-2022-silverstone-01': HIST_2022_SILVERSTONE_01_RAW,
  'hist-2019-germany-01': HIST_2019_GERMANY_01_RAW,
  ...PENDING_RAW_SCENARIOS,
};

export const SCENARIO_IDS = Object.keys(RAW_SCENARIOS);

export function getScenarioCoverUrl(scenarioId: string): string | undefined {
  return PENDING_COVER_URLS[scenarioId];
}

export function listScenarios(): ScenarioCatalogEntry[] {
  return Object.values(RAW_SCENARIOS).map((raw) => {
    const wet = raw.scenario.initialWeather.sectorWetness;
    const avgWetnessPct = Math.round(((wet[0] + wet[1] + wet[2]) / 3) * 100);
    const pitLossSec =
      Math.round(
        ((raw.circuit.pitLane.baseTransitMs + raw.circuit.pitLane.baseServiceMs) / 1000) * 10,
      ) / 10;
    return {
      id: raw.scenario.id,
      version: raw.scenario.version,
      title: raw.scenario.title,
      subtitle: raw.scenario.subtitle,
      briefing: raw.scenario.briefing,
      difficultyLabel: raw.scenario.difficultyLabel,
      synthetic: raw.scenario.synthetic,
      licenseStatus: raw.scenario.provenance.licenseStatus,
      tags: [...raw.scenario.tags],
      circuitName: raw.circuit.name,
      circuitLengthM: raw.circuit.lengthM,
      trackPoints: raw.circuit.trackPoints,
      takeoverLap: raw.scenario.takeoverLap ?? 2,
      scheduledLaps: raw.scenario.scheduledLaps,
      driverCount: raw.scenario.initialCars.length,
      initialAvgWetnessPct: avgWetnessPct,
      pitLossApproxSec: pitLossSec,
      mandatoryDryCompounds: raw.ruleset.mandatoryDryCompounds,
      objectives: raw.scenario.objectives.map((o) => ({
        id: o.id,
        label: o.label,
        description: o.description,
      })),
    };
  });
}

export function getScenarioBundleById(scenarioId: string): ScenarioBundle {
  const raw = RAW_SCENARIOS[scenarioId];
  if (!raw) {
    throw new ScenarioValidationError('INVALID_DATA', `Unknown scenario id: "${scenarioId}"`);
  }
  return loadScenarioBundle(raw);
}

export function getHist2022Monaco01Bundle(): ScenarioBundle {
  return loadScenarioBundle(HIST_2022_MONACO_01_RAW);
}

export function getHist2022Hungary01Bundle(): ScenarioBundle {
  return loadScenarioBundle(HIST_2022_HUNGARY_01_RAW);
}
