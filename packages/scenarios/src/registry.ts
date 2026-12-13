import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioCatalogEntry,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';
import wetCircuitJson from '../../../content/scenarios/syn-wet-street-01/circuit.json' with { type: 'json' };
import wetDriversJson from '../../../content/scenarios/syn-wet-street-01/drivers.json' with { type: 'json' };
import wetRulesetJson from '../../../content/scenarios/syn-wet-street-01/ruleset.json' with { type: 'json' };
import wetScenarioJson from '../../../content/scenarios/syn-wet-street-01/scenario.json' with { type: 'json' };
import wetSeasonJson from '../../../content/scenarios/syn-wet-street-01/season.json' with { type: 'json' };

import dryCircuitJson from '../../../content/scenarios/syn-dry-highspeed-01/circuit.json' with { type: 'json' };
import dryDriversJson from '../../../content/scenarios/syn-dry-highspeed-01/drivers.json' with { type: 'json' };
import dryRulesetJson from '../../../content/scenarios/syn-dry-highspeed-01/ruleset.json' with { type: 'json' };
import dryScenarioJson from '../../../content/scenarios/syn-dry-highspeed-01/scenario.json' with { type: 'json' };
import drySeasonJson from '../../../content/scenarios/syn-dry-highspeed-01/season.json' with { type: 'json' };

import { loadScenarioBundle, ScenarioValidationError } from './loader.js';

export const SYN_WET_STREET_01_RAW: ScenarioBundle = {
  circuit: wetCircuitJson as CircuitSchema,
  season: wetSeasonJson as SeasonSchema,
  drivers: wetDriversJson as DriverCatalogSchema,
  ruleset: wetRulesetJson as RulesetSchema,
  scenario: wetScenarioJson as ScenarioSchema,
};

export const SYN_DRY_HIGHSPEED_01_RAW: ScenarioBundle = {
  circuit: dryCircuitJson as CircuitSchema,
  season: drySeasonJson as SeasonSchema,
  drivers: dryDriversJson as DriverCatalogSchema,
  ruleset: dryRulesetJson as RulesetSchema,
  scenario: dryScenarioJson as ScenarioSchema,
};

const RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'syn-wet-street-01': SYN_WET_STREET_01_RAW,
  'syn-dry-highspeed-01': SYN_DRY_HIGHSPEED_01_RAW,
};

export const SCENARIO_IDS = Object.keys(RAW_SCENARIOS);

export function listScenarios(): ScenarioCatalogEntry[] {
  return Object.values(RAW_SCENARIOS).map((raw) => ({
    id: raw.scenario.id,
    version: raw.scenario.version,
    title: raw.scenario.title,
    subtitle: raw.scenario.subtitle,
    synthetic: raw.scenario.synthetic,
    tags: [...raw.scenario.tags],
    circuitName: raw.circuit.name,
    scheduledLaps: raw.scenario.scheduledLaps,
  }));
}

export function getScenarioBundleById(scenarioId: string): ScenarioBundle {
  const raw = RAW_SCENARIOS[scenarioId];
  if (!raw) {
    throw new ScenarioValidationError('INVALID_DATA', `Unknown scenario id: "${scenarioId}"`);
  }
  return loadScenarioBundle(raw);
}

export function getSynWetStreet01Bundle(): ScenarioBundle {
  return loadScenarioBundle(SYN_WET_STREET_01_RAW);
}

export function getSynDryHighspeed01Bundle(): ScenarioBundle {
  return loadScenarioBundle(SYN_DRY_HIGHSPEED_01_RAW);
}
