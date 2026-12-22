import type { ScenarioBundle } from '@pitwall/contracts';
import circuit from '../../../content/scenarios/hist-2019-germany-01/circuit.json' with { type: 'json' };
import season from '../../../content/scenarios/hist-2019-germany-01/season.json' with { type: 'json' };
import drivers from '../../../content/scenarios/hist-2019-germany-01/drivers.json' with { type: 'json' };
import ruleset from '../../../content/scenarios/hist-2019-germany-01/ruleset.json' with { type: 'json' };
import scenario from '../../../content/scenarios/hist-2019-germany-01/scenario.json' with { type: 'json' };

export const PENDING_RAW_SCENARIOS: Record<string, ScenarioBundle> = {
  'hist-2019-germany-01': {
    circuit, season, drivers, ruleset, scenario,
  } as unknown as ScenarioBundle,
};
export const PENDING_COVER_URLS: Record<string, string> = {};
