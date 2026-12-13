import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';
import circuitJson from '../../../content/scenarios/syn-wet-street-01/circuit.json' with { type: 'json' };
import driversJson from '../../../content/scenarios/syn-wet-street-01/drivers.json' with { type: 'json' };
import rulesetJson from '../../../content/scenarios/syn-wet-street-01/ruleset.json' with { type: 'json' };
import scenarioJson from '../../../content/scenarios/syn-wet-street-01/scenario.json' with { type: 'json' };
import seasonJson from '../../../content/scenarios/syn-wet-street-01/season.json' with { type: 'json' };
import { loadScenarioBundle } from './loader.js';

export const SYN_WET_STREET_01_RAW: ScenarioBundle = {
  circuit: circuitJson as CircuitSchema,
  season: seasonJson as SeasonSchema,
  drivers: driversJson as DriverCatalogSchema,
  ruleset: rulesetJson as RulesetSchema,
  scenario: scenarioJson as ScenarioSchema,
};

export function getSynWetStreet01Bundle(): ScenarioBundle {
  return loadScenarioBundle(SYN_WET_STREET_01_RAW);
}
