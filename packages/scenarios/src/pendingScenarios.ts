import type { ScenarioBundle } from '@pitwall/contracts';

/**
 * Isolated registry for future `licenseStatus: pending` scenario drafts.
 * Excluded automatically from standard public builds unless
 * `VITE_ENABLE_PENDING_SCENARIOS=true`.
 *
 * Note: `hist-2022-monaco-01` and `hist-2022-hungary-01` were licensed and
 * promoted into the public registry (`registry.ts`).
 */
export const PENDING_RAW_SCENARIOS: Record<string, ScenarioBundle> = {};
