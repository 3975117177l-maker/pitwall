import { describe, expect, it } from 'vitest';
import {
  getScenarioBundleById,
  getSynDryHighspeed01Bundle,
  getSynWetStreet01Bundle,
  listScenarios,
  loadScenarioBundle,
  ScenarioValidationError,
  SYN_DRY_HIGHSPEED_01_RAW,
  SYN_WET_STREET_01_RAW,
} from './index.js';

describe('Scenario loader & multi-scenario contract validation (Sprint 0 + Sprint 1)', () => {
  it('loads and validates both wet street and dry high-speed synthetic scenarios', () => {
    const wet = getSynWetStreet01Bundle();
    const dry = getSynDryHighspeed01Bundle();
    const catalog = listScenarios();

    expect(wet.scenario.id).toBe('syn-wet-street-01');
    expect(dry.scenario.id).toBe('syn-dry-highspeed-01');
    expect(wet.circuit.lengthM).not.toBe(dry.circuit.lengthM);
    expect(dry.ruleset.mandatoryDryCompounds).toBe(2);
    expect(catalog.map((c) => c.id)).toEqual(['syn-wet-street-01', 'syn-dry-highspeed-01']);
    expect(getScenarioBundleById('syn-dry-highspeed-01').scenario.id).toBe('syn-dry-highspeed-01');
  });

  it('rejects unknown scenario IDs', () => {
    expect(() => getScenarioBundleById('non-existent-gp')).toThrowError(ScenarioValidationError);
  });

  it('rejects mismatched circuit version references', () => {
    const broken = structuredClone(SYN_WET_STREET_01_RAW);
    broken.scenario.refs.circuit.version = '9.9.9';
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/Circuit ref mismatch/);
  });

  it('rejects unsupported ruleset capabilities (e.g. refueling_2008) instead of silently ignoring them', () => {
    const broken = structuredClone(SYN_DRY_HIGHSPEED_01_RAW);
    broken.ruleset.requiredCapabilities.push('refueling_2008');
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/unsupported capability/i);
  });

  it('rejects invalid circuit sector coverage', () => {
    const broken = structuredClone(SYN_WET_STREET_01_RAW);
    broken.circuit.sectors[2]!.endM = broken.circuit.lengthM - 10;
    expect(() => loadScenarioBundle(broken)).toThrowError(ScenarioValidationError);
    expect(() => loadScenarioBundle(broken)).toThrow(/Sector coverage/);
  });

  it('validates a synthetic historical-shaped contract with estimated provenance fields', () => {
    const sample = structuredClone(SYN_DRY_HIGHSPEED_01_RAW);
    sample.scenario.id = 'syn-historical-shape-probe';
    sample.scenario.synthetic = true;
    sample.scenario.provenance.dataClass = 'estimated';
    sample.drivers.drivers[0]!.provenance = 'estimated';
    const loaded = loadScenarioBundle(sample);
    expect(loaded.scenario.provenance.dataClass).toBe('estimated');
    expect(loaded.drivers.drivers[0]!.provenance).toBe('estimated');
  });

  it('returns an isolated clone so caller mutations do not affect raw source', () => {
    const bundle = getSynWetStreet01Bundle();
    bundle.scenario.title = 'MUTATED';
    const fresh = getSynWetStreet01Bundle();
    expect(fresh.scenario.title).not.toBe('MUTATED');
  });
});
