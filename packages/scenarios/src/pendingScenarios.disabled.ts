import type { ScenarioBundle } from '@pitwall/contracts';

/**
 * Stub module substituted into standard production web builds when
 * `VITE_ENABLE_PENDING_SCENARIOS !== 'true'` so pending-license datasets
 * are completely excluded from public release artifacts.
 */
export const HIST_2022_MONACO_01_RAW: ScenarioBundle | null = null;
export const HIST_2022_HUNGARY_01_RAW: ScenarioBundle | null = null;
export const PENDING_RAW_SCENARIOS: Record<string, ScenarioBundle> = {};
