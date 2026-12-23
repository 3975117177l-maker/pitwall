import { describe, expect, it } from 'vitest';
import {
  computeBundleContentHash,
  getHist2022Hungary01Bundle,
  getHist2022Monaco01Bundle,
  getScenarioBundleById,
  listScenarios,
  loadScenarioBundle,
  ScenarioValidationError,
} from './index.js';
import {
  getScenarioCompatibilityTarget,
  listScenarios as listWebScenarios,
  loadScenarioBundleById,
  SCENARIO_IDS as WEB_SCENARIO_IDS,
} from './web.js';
import {
  getSynDanubeGp01Bundle,
  getSynDryHighspeed01Bundle,
  getSynRivieraGp01Bundle,
  getSynWetStreet01Bundle,
  SYN_DRY_HIGHSPEED_01_RAW,
  SYN_WET_STREET_01_RAW,
} from './fixtures.js';

describe('Scenario loader & multi-scenario contract validation (Sprint 0–3)', () => {
  it('loads and validates wet street, dry high-speed, and 2022 Monaco 20-car scenarios', () => {
    const wet = getSynWetStreet01Bundle();
    const dry = getSynDryHighspeed01Bundle();
    const monaco = getHist2022Monaco01Bundle();
    const catalog = listScenarios().filter((entry) => entry.licenseStatus === 'licensed');

    expect(wet.scenario.id).toBe('syn-wet-street-01');
    expect(dry.scenario.id).toBe('syn-dry-highspeed-01');
    expect(monaco.scenario.id).toBe('hist-2022-monaco-01');
    expect(monaco.scenario.synthetic).toBe(false);
    expect(monaco.scenario.provenance.licenseStatus).toBe('licensed');
    expect(monaco.drivers.drivers).toHaveLength(20);
    expect(monaco.season.teams).toHaveLength(10);
    expect(monaco.circuit.lengthM).toBe(3337);
    expect(monaco.circuit.corners?.length).toBe(10);

    expect(catalog.map((c) => c.id)).toEqual([
      'hist-2022-monaco-01',
      'hist-2022-hungary-01',
      'hist-2022-silverstone-01',
      'hist-2019-germany-01',
    ]);
    expect(getScenarioBundleById('hist-2022-monaco-01').scenario.id).toBe('hist-2022-monaco-01');
    expect(getScenarioBundleById('hist-2022-hungary-01').scenario.id).toBe('hist-2022-hungary-01');
    expect(getScenarioBundleById('hist-2022-silverstone-01').scenario.provenance.licenseStatus).toBe('licensed');
    expect(getScenarioBundleById('hist-2019-germany-01').scenario.provenance.licenseStatus).toBe('licensed');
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

  it('loads and validates Sprint 4 Riviera 20-car public scenario and 78-lap Monaco FIA-aligned prototype', () => {
    const riviera = getSynRivieraGp01Bundle();
    expect(riviera.scenario.synthetic).toBe(true);
    expect(riviera.scenario.provenance.licenseStatus).toBe('synthetic-internal');
    expect(riviera.scenario.initialCars).toHaveLength(20);
    expect(riviera.drivers.drivers).toHaveLength(20);

    const monaco = getHist2022Monaco01Bundle();
    expect(monaco.scenario.scheduledLaps).toBe(78);
    expect(monaco.ruleset.maxTotalElapsedMs).toBe(10800000);
    expect(monaco.ruleset.allowFreeTyreChangeUnderRedFlag).toBe(true);
    const interStarters = monaco.scenario.initialCars
      .filter((c) => c.currentTyre.compound === 'I')
      .map((c) => c.driverId);
    expect(new Set(interStarters)).toEqual(
      new Set(['drv-ham', 'drv-gas', 'drv-vet', 'drv-msc', 'drv-tsu', 'drv-str', 'drv-lat']),
    );
  });

  it('returns an isolated clone so caller mutations do not affect raw source', () => {
    const bundle = getSynWetStreet01Bundle();
    bundle.scenario.title = 'MUTATED';
    const fresh = getSynWetStreet01Bundle();
    expect(fresh.scenario.title).not.toBe('MUTATED');
  });

  it('loads and validates Sprint 5 Danube Valley public scenario and MIT Hungaroring prototype', () => {
    const danube = getSynDanubeGp01Bundle();
    expect(danube.scenario.synthetic).toBe(true);
    expect(danube.scenario.provenance.licenseStatus).toBe('synthetic-internal');
    expect(danube.scenario.scheduledLaps).toBe(68);
    expect(danube.ruleset.mandatoryDryCompounds).toBe(2);
    expect(danube.ruleset.requiredCapabilities).toContain('team_orders');
    expect(danube.ruleset.requiredCapabilities).toContain('dynamic_incidents');
    expect(danube.circuit.sectorTraits).toHaveLength(3);
    expect(danube.scenario.initialCars).toHaveLength(20);

    const hungary = getHist2022Hungary01Bundle();
    expect(hungary.scenario.synthetic).toBe(false);
    expect(hungary.scenario.provenance.licenseStatus).toBe('licensed');
    expect(hungary.circuit.id).toBe('circuit-hungary-2022');
    expect(hungary.circuit.lengthM).toBe(4381);
    expect(hungary.circuit.trackPoints.length).toBe(54);
    expect(hungary.circuit.pitPoints?.length).toBe(8);
    expect(hungary.scenario.takeoverLap).toBe(38);
    expect(hungary.scenario.initialWeather.trackTempC).toBe(25.5);
  });

  it('keeps lightweight web catalog metadata and lazy dynamic bundle loader strictly in parity with authoritative scenarios', async () => {
    const fullCatalog = listScenarios();
    const webCatalog = listWebScenarios();
    expect(WEB_SCENARIO_IDS).toEqual(fullCatalog.map((item) => item.id));
    expect(webCatalog.map((item) => item.id)).toEqual(fullCatalog.map((item) => item.id));

    for (const fullEntry of fullCatalog) {
      const webEntry = webCatalog.find((item) => item.id === fullEntry.id)!;
      expect({ ...webEntry, trackPoints: [] }).toEqual({ ...fullEntry, trackPoints: [] });

      const syncBundle = getScenarioBundleById(fullEntry.id);
      const target = getScenarioCompatibilityTarget(fullEntry.id);
      expect(target).toEqual({
        id: syncBundle.scenario.id,
        version: syncBundle.scenario.version,
        rulesetVersion: syncBundle.ruleset.version,
        circuitVersion: syncBundle.circuit.version,
        contentHash: computeBundleContentHash(syncBundle),
      });

      const lazyBundle = await loadScenarioBundleById(fullEntry.id);
      expect(lazyBundle).toEqual(syncBundle);
      // Verify lazy loader returns isolated clones
      lazyBundle.scenario.title = 'MUTATED_LAZY';
      const lazyAgain = await loadScenarioBundleById(fullEntry.id);
      expect(lazyAgain.scenario.title).toBe(syncBundle.scenario.title);
    }

    await expect(loadScenarioBundleById('non-existent-gp')).rejects.toThrowError(ScenarioValidationError);
  });
});
