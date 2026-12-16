import type { ScenarioBundle } from '@pitwall/contracts';

declare global {
  interface ImportMeta {
    glob<T>(glob: string, options: { eager: true; import: 'default'; query?: string }): Record<string, T>;
  }
}

// Vite inlines local preview files here. Node tools load the same bundles
// directly from disk, and the public build replaces this module.
function readLocalDrafts(): Record<string, unknown> {
  try {
    return import.meta.glob('../../../content/scenarios/hist-2022-silverstone-01/*.json', {
      eager: true,
      import: 'default',
    });
  } catch (error) {
    if (typeof import.meta.glob === 'undefined') return {};
    throw error;
  }
}

const draftFiles = readLocalDrafts();
const prefix = '../../../content/scenarios/hist-2022-silverstone-01/';
const files = ['circuit', 'season', 'drivers', 'ruleset', 'scenario'] as const;
const bundle = Object.fromEntries(files.map((key) => [key, draftFiles[prefix + key + '.json']]));

export const PENDING_RAW_SCENARIOS: Record<string, ScenarioBundle> =
  files.every((key) => bundle[key] !== undefined)
    ? { 'hist-2022-silverstone-01': bundle as unknown as ScenarioBundle }
    : {};

export const PENDING_COVER_URLS: Record<string, string> = {};
if (PENDING_RAW_SCENARIOS['hist-2022-silverstone-01']) {
  const covers = import.meta.glob<string>(
    '../../../content/scenarios/hist-2022-silverstone-01/silverstone-hero.jpg',
    { eager: true, import: 'default', query: '?url' },
  );
  const coverUrl = covers[prefix + 'silverstone-hero.jpg'];
  if (coverUrl) PENDING_COVER_URLS['hist-2022-silverstone-01'] = coverUrl;
}
