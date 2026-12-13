import type {
  CircuitSchema,
  DriverCatalogSchema,
  RulesetSchema,
  ScenarioBundle,
  ScenarioSchema,
  SeasonSchema,
} from '@pitwall/contracts';

import monacoCircuitJson from '../../../content/scenarios/hist-2022-monaco-01/circuit.json' with { type: 'json' };
import monacoDriversJson from '../../../content/scenarios/hist-2022-monaco-01/drivers.json' with { type: 'json' };
import monacoRulesetJson from '../../../content/scenarios/hist-2022-monaco-01/ruleset.json' with { type: 'json' };
import monacoScenarioJson from '../../../content/scenarios/hist-2022-monaco-01/scenario.json' with { type: 'json' };
import monacoSeasonJson from '../../../content/scenarios/hist-2022-monaco-01/season.json' with { type: 'json' };

export const HIST_2022_MONACO_01_RAW: ScenarioBundle | null = {
  circuit: monacoCircuitJson as CircuitSchema,
  season: monacoSeasonJson as SeasonSchema,
  drivers: monacoDriversJson as DriverCatalogSchema,
  ruleset: monacoRulesetJson as RulesetSchema,
  scenario: monacoScenarioJson as unknown as ScenarioSchema,
};

export const PENDING_RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'hist-2022-monaco-01': HIST_2022_MONACO_01_RAW,
};
