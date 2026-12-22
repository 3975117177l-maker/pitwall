import type { WebScenarioDefinition } from './pendingScenarios.web.js';

/**
 * Stub module substituted into standard production web builds when
 * `VITE_ENABLE_PENDING_SCENARIOS !== 'true'` so pending-license datasets
 * and lazy chunks are completely excluded from public release artifacts.
 */
export const PENDING_WEB_SCENARIOS: WebScenarioDefinition[] = [];
