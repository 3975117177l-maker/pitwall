import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';

import circuitJson from '../../../../content/scenarios/hist-2022-silverstone-01/circuit.json' with { type: 'json' };
import driversJson from '../../../../content/scenarios/hist-2022-silverstone-01/drivers.json' with { type: 'json' };
import rulesetJson from '../../../../content/scenarios/hist-2022-silverstone-01/ruleset.json' with { type: 'json' };
import scenarioJson from '../../../../content/scenarios/hist-2022-silverstone-01/scenario.json' with { type: 'json' };
import seasonJson from '../../../../content/scenarios/hist-2022-silverstone-01/season.json' with { type: 'json' };

export const RAW_BUNDLE: ScenarioBundle = {
  circuit: circuitJson as CircuitSchema,
  season: seasonJson as SeasonSchema,
  drivers: driversJson as DriverCatalogSchema,
  ruleset: rulesetJson as RulesetSchema,
  scenario: scenarioJson as unknown as ScenarioSchema,
};
