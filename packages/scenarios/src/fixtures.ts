import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';

import wetCircuitJson from '../test-fixtures/syn-wet-street-01/circuit.json' with { type: 'json' };
import wetDriversJson from '../test-fixtures/syn-wet-street-01/drivers.json' with { type: 'json' };
import wetRulesetJson from '../test-fixtures/syn-wet-street-01/ruleset.json' with { type: 'json' };
import wetScenarioJson from '../test-fixtures/syn-wet-street-01/scenario.json' with { type: 'json' };
import wetSeasonJson from '../test-fixtures/syn-wet-street-01/season.json' with { type: 'json' };

import dryCircuitJson from '../test-fixtures/syn-dry-highspeed-01/circuit.json' with { type: 'json' };
import dryDriversJson from '../test-fixtures/syn-dry-highspeed-01/drivers.json' with { type: 'json' };
import dryRulesetJson from '../test-fixtures/syn-dry-highspeed-01/ruleset.json' with { type: 'json' };
import dryScenarioJson from '../test-fixtures/syn-dry-highspeed-01/scenario.json' with { type: 'json' };
import drySeasonJson from '../test-fixtures/syn-dry-highspeed-01/season.json' with { type: 'json' };

import rivieraCircuitJson from '../test-fixtures/syn-riviera-gp-01/circuit.json' with { type: 'json' };
import rivieraDriversJson from '../test-fixtures/syn-riviera-gp-01/drivers.json' with { type: 'json' };
import rivieraRulesetJson from '../test-fixtures/syn-riviera-gp-01/ruleset.json' with { type: 'json' };
import rivieraScenarioJson from '../test-fixtures/syn-riviera-gp-01/scenario.json' with { type: 'json' };
import rivieraSeasonJson from '../test-fixtures/syn-riviera-gp-01/season.json' with { type: 'json' };

import danubeCircuitJson from '../test-fixtures/syn-danube-gp-01/circuit.json' with { type: 'json' };
import danubeDriversJson from '../test-fixtures/syn-danube-gp-01/drivers.json' with { type: 'json' };
import danubeRulesetJson from '../test-fixtures/syn-danube-gp-01/ruleset.json' with { type: 'json' };
import danubeScenarioJson from '../test-fixtures/syn-danube-gp-01/scenario.json' with { type: 'json' };
import danubeSeasonJson from '../test-fixtures/syn-danube-gp-01/season.json' with { type: 'json' };

import { loadScenarioBundle } from './loader.js';

/**
 * Internal synthetic unit-test fixtures only.
 * Strictly excluded from the public scenario catalog (`registry.ts`) and web builds.
 */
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
