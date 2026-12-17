import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioCatalogEntry,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';

import monacoCircuitJson from '../../../content/scenarios/hist-2022-monaco-01/circuit.json' with { type: 'json' };
import monacoDriversJson from '../../../content/scenarios/hist-2022-monaco-01/drivers.json' with { type: 'json' };
import monacoRulesetJson from '../../../content/scenarios/hist-2022-monaco-01/ruleset.json' with { type: 'json' };
import monacoScenarioJson from '../../../content/scenarios/hist-2022-monaco-01/scenario.json' with { type: 'json' };
import monacoSeasonJson from '../../../content/scenarios/hist-2022-monaco-01/season.json' with { type: 'json' };

import hungaryCircuitJson from '../../../content/scenarios/hist-2022-hungary-01/circuit.json' with { type: 'json' };
import hungaryDriversJson from '../../../content/scenarios/hist-2022-hungary-01/drivers.json' with { type: 'json' };
import hungaryRulesetJson from '../../../content/scenarios/hist-2022-hungary-01/ruleset.json' with { type: 'json' };
import hungaryScenarioJson from '../../../content/scenarios/hist-2022-hungary-01/scenario.json' with { type: 'json' };
import hungarySeasonJson from '../../../content/scenarios/hist-2022-hungary-01/season.json' with { type: 'json' };

import silverstoneCircuitJson from '../../../content/scenarios/hist-2022-silverstone-01/circuit.json' with { type: 'json' };
import silverstoneDriversJson from '../../../content/scenarios/hist-2022-silverstone-01/drivers.json' with { type: 'json' };
import silverstoneRulesetJson from '../../../content/scenarios/hist-2022-silverstone-01/ruleset.json' with { type: 'json' };
import silverstoneScenarioJson from '../../../content/scenarios/hist-2022-silverstone-01/scenario.json' with { type: 'json' };
import silverstoneSeasonJson from '../../../content/scenarios/hist-2022-silverstone-01/season.json' with { type: 'json' };

import { loadScenarioBundle, ScenarioValidationError } from './loader.js';
import { PENDING_COVER_URLS, PENDING_RAW_SCENARIOS } from './pendingScenarios.js';

export const HIST_2022_MONACO_01_RAW: ScenarioBundle = {
  circuit: monacoCircuitJson as CircuitSchema,
  season: monacoSeasonJson as SeasonSchema,
  drivers: monacoDriversJson as DriverCatalogSchema,
  ruleset: monacoRulesetJson as RulesetSchema,
  scenario: monacoScenarioJson as unknown as ScenarioSchema,
};

export const HIST_2022_HUNGARY_01_RAW: ScenarioBundle = {
  circuit: hungaryCircuitJson as CircuitSchema,
  season: hungarySeasonJson as SeasonSchema,
  drivers: hungaryDriversJson as DriverCatalogSchema,
  ruleset: hungaryRulesetJson as RulesetSchema,
  scenario: hungaryScenarioJson as unknown as ScenarioSchema,
};

const RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'hist-2022-monaco-01': HIST_2022_MONACO_01_RAW,
  'hist-2022-hungary-01': HIST_2022_HUNGARY_01_RAW,
  'hist-2022-silverstone-01': {
    circuit: silverstoneCircuitJson as CircuitSchema,
    season: silverstoneSeasonJson as SeasonSchema,
    drivers: silverstoneDriversJson as DriverCatalogSchema,
    ruleset: silverstoneRulesetJson as RulesetSchema,
    scenario: silverstoneScenarioJson as unknown as ScenarioSchema,
  },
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
