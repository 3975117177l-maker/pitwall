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

import rivieraCircuitJson from '../../../content/scenarios/syn-riviera-gp-01/circuit.json' with { type: 'json' };
import rivieraDriversJson from '../../../content/scenarios/syn-riviera-gp-01/drivers.json' with { type: 'json' };
import rivieraRulesetJson from '../../../content/scenarios/syn-riviera-gp-01/ruleset.json' with { type: 'json' };
import rivieraScenarioJson from '../../../content/scenarios/syn-riviera-gp-01/scenario.json' with { type: 'json' };
import rivieraSeasonJson from '../../../content/scenarios/syn-riviera-gp-01/season.json' with { type: 'json' };

import danubeCircuitJson from '../../../content/scenarios/syn-danube-gp-01/circuit.json' with { type: 'json' };
import danubeDriversJson from '../../../content/scenarios/syn-danube-gp-01/drivers.json' with { type: 'json' };
import danubeRulesetJson from '../../../content/scenarios/syn-danube-gp-01/ruleset.json' with { type: 'json' };
import danubeScenarioJson from '../../../content/scenarios/syn-danube-gp-01/scenario.json' with { type: 'json' };
import danubeSeasonJson from '../../../content/scenarios/syn-danube-gp-01/season.json' with { type: 'json' };

import { loadScenarioBundle, ScenarioValidationError } from './loader.js';
import {
  HIST_2022_HUNGARY_01_RAW,
  HIST_2022_MONACO_01_RAW,
  PENDING_RAW_SCENARIOS,
} from './pendingScenarios.js';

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

export const SYN_RIVIERA_GP_01_RAW: ScenarioBundle = {
  circuit: rivieraCircuitJson as CircuitSchema,
  season: rivieraSeasonJson as SeasonSchema,
  drivers: rivieraDriversJson as DriverCatalogSchema,
  ruleset: rivieraRulesetJson as RulesetSchema,
  scenario: rivieraScenarioJson as unknown as ScenarioSchema,
};

export const SYN_DANUBE_GP_01_RAW: ScenarioBundle = {
  circuit: danubeCircuitJson as CircuitSchema,
  season: danubeSeasonJson as SeasonSchema,
  drivers: danubeDriversJson as DriverCatalogSchema,
  ruleset: danubeRulesetJson as RulesetSchema,
  scenario: danubeScenarioJson as unknown as ScenarioSchema,
};

export { HIST_2022_HUNGARY_01_RAW, HIST_2022_MONACO_01_RAW };

const RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'syn-wet-street-01': SYN_WET_STREET_01_RAW,
  'syn-dry-highspeed-01': SYN_DRY_HIGHSPEED_01_RAW,
  'syn-riviera-gp-01': SYN_RIVIERA_GP_01_RAW,
  'syn-danube-gp-01': SYN_DANUBE_GP_01_RAW,
  ...PENDING_RAW_SCENARIOS,
};

export const SCENARIO_IDS = Object.keys(RAW_SCENARIOS);

export function listScenarios(): ScenarioCatalogEntry[] {
  return Object.values(RAW_SCENARIOS).map((raw) => ({
    id: raw.scenario.id,
    version: raw.scenario.version,
    title: raw.scenario.title,
    subtitle: raw.scenario.subtitle,
    synthetic: raw.scenario.synthetic,
    licenseStatus: raw.scenario.provenance.licenseStatus,
    tags: [...raw.scenario.tags],
    circuitName: raw.circuit.name,
    scheduledLaps: raw.scenario.scheduledLaps,
    driverCount: raw.scenario.initialCars.length,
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

export function getSynRivieraGp01Bundle(): ScenarioBundle {
  return loadScenarioBundle(SYN_RIVIERA_GP_01_RAW);
}

export function getSynDanubeGp01Bundle(): ScenarioBundle {
  return loadScenarioBundle(SYN_DANUBE_GP_01_RAW);
}

export function getHist2022Monaco01Bundle(): ScenarioBundle {
  if (!HIST_2022_MONACO_01_RAW) {
    throw new ScenarioValidationError(
      'INVALID_DATA',
      'Scenario hist-2022-monaco-01 is gated (licenseStatus: pending) in standard production builds.',
    );
  }
  return loadScenarioBundle(HIST_2022_MONACO_01_RAW);
}

export function getHist2022Hungary01Bundle(): ScenarioBundle {
  if (!HIST_2022_HUNGARY_01_RAW) {
    throw new ScenarioValidationError(
      'INVALID_DATA',
      'Scenario hist-2022-hungary-01 is gated (licenseStatus: pending) in standard production builds.',
    );
  }
  return loadScenarioBundle(HIST_2022_HUNGARY_01_RAW);
}
