import { describe, expect, it } from 'vitest';
import {
  getSynWetStreet01Bundle,
  loadScenarioBundle,
  ScenarioValidationError,
  SYN_WET_STREET_01_RAW,
} from './index.js';

describe('Scenario loader & contract validation', () => {
  it('loads and validates the synthetic wet street scenario bundle', () => {
    const bundle = getSynWetStreet01Bundle();
    expect(bundle.scenario.id).toBe('syn-wet-street-01');
    expect(bundle.scenario.synthetic).toBe(true);
    expect(bundle.circuit.sectors).toHaveLength(3);
    expect(bundle.scenario.playerDriverIds).toHaveLength(2);
  });

  it('rejects mismatched circuit version references', () => {
    const broken = structuredClone(SYN_WET_STREET_01_RAW);
    broken.scenario.refs.circuit.version = '9.9.9';
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/Circuit ref mismatch/);
  });

  it('rejects unsupported ruleset capabilities instead of silently ignoring them', () => {
    const broken = structuredClone(SYN_WET_STREET_01_RAW);
    broken.ruleset.requiredCapabilities.push('red_flag_restart');
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/unsupported capability/i);
  });

  it('rejects invalid circuit sector coverage', () => {
    const broken = structuredClone(SYN_WET_STREET_01_RAW);
    broken.circuit.sectors[2]!.endM = broken.circuit.lengthM - 10;
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/Sector coverage/);
  });

  it('returns an isolated clone so caller mutations do not affect raw source', () => {
    const bundle = getSynWetStreet01Bundle();
    bundle.scenario.title = 'MUTATED';
    const fresh = getSynWetStreet01Bundle();
    expect(fresh.scenario.title).not.toBe('MUTATED');
  });
});
