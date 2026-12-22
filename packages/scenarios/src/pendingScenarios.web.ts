import type { ScenarioBundle, ScenarioCatalogEntry } from '@pitwall/contracts';

export interface WebScenarioCompatibilityTarget {
  id: string;
  version: string;
  rulesetVersion: string;
  circuitVersion: string;
  contentHash: string;
}

export interface WebScenarioDefinition {
  entry: ScenarioCatalogEntry;
  compatibility: WebScenarioCompatibilityTarget;
  coverUrl?: string;
  loadRawBundle: () => Promise<ScenarioBundle>;
}

// No scenarios are currently awaiting approval for public distribution.
export const PENDING_WEB_SCENARIOS: WebScenarioDefinition[] = [];
