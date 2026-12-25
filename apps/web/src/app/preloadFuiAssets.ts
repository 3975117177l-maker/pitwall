export const FUI_IMAGE_PATHS = [
  'images/f1-xray-triptych-side.webp',
  'images/f1-xray-triptych-center.webp',
  'images/f1-xray-front.webp',
  'images/f1-xray-top.webp',
  'images/f1-xray-side.webp',
  'images/f1-pitbox-car.webp',
] as const;

export type SharedLoader<T> = (() => Promise<T>) & {
  peek: () => T | null;
};

function shareLoad<T>(load: () => Promise<T>): SharedLoader<T> {
  let pending: Promise<T> | undefined;
  let resolved: T | null = null;
  const loader = (() =>
    (pending ??= load()
      .then((value) => {
        resolved = value;
        return value;
      })
      .catch((error: unknown) => {
        pending = undefined;
        throw error;
      }))) as SharedLoader<T>;
  loader.peek = () => resolved;
  return loader;
}

export const loadCarEngineeringModal = shareLoad(() =>
  import('../components/CarEngineeringModal.js').then((m) => ({ default: m.CarEngineeringModal })),
);
export const loadWeatherRadarModal = shareLoad(() =>
  import('../components/WeatherRadarModal.js').then((m) => ({ default: m.WeatherRadarModal })),
);
export const loadPitStopOverlayModal = shareLoad(() =>
  import('../components/PitStopOverlayModal.js').then((m) => ({ default: m.PitStopOverlayModal })),
);

const loadRadarGeography = shareLoad(() => import('./radarGeography.js'));
const warmedImages = new Map<string, HTMLImageElement>();
const warmedScenarios = new Set<string>();

export function preloadFuiAssets(scenarioId?: string): void {
  if (typeof Image === 'undefined') return;
  void loadCarEngineeringModal().catch(() => {});
  void loadWeatherRadarModal().catch(() => {});
  void loadPitStopOverlayModal().catch(() => {});

  for (const path of FUI_IMAGE_PATHS) {
    if (warmedImages.has(path)) continue;
    const img = new Image();
    warmedImages.set(path, img);
    img.onerror = () => { warmedImages.delete(path); };
    img.src = path;
    void img.decode?.().catch(() => {});
  }

  if (scenarioId && !warmedScenarios.has(scenarioId)) {
    warmedScenarios.add(scenarioId);
    void loadRadarGeography()
      .then(({ prewarmRadarTiles }) => prewarmRadarTiles(scenarioId))
      .catch(() => { warmedScenarios.delete(scenarioId); });
  }
}

export function scheduleFuiPreload(scenarioId?: string): () => void {
  if (typeof window === 'undefined') return () => {};
  const preload = () => preloadFuiAssets(scenarioId);
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(preload, { timeout: 1200 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(preload, 350);
  return () => window.clearTimeout(id);
}
