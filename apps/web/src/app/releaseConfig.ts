import { ENGINE_VERSION, SAVE_FORMAT_VERSION } from '@pitwall/contracts';

export interface ReleaseRuntimeConfig {
  engineVersion: string;
  saveFormatVersion: number;
  pendingScenariosEnabled: boolean;
  /** Runtime rollback kill-switches (can be disabled via ?ff_20x=0 etc. without redeploy) */
  enable20xSpeed: boolean;
  enableLivePrediction: boolean;
  enableSaveLoad: boolean;
  enableShareCard: boolean;
}

function readBoolFlag(paramName: string, defaultVal: boolean): boolean {
  if (typeof window === 'undefined') return defaultVal;
  try {
    const val = new URLSearchParams(window.location.search).get(paramName);
    if (val === '0' || val === 'false') return false;
    if (val === '1' || val === 'true') return true;
  } catch {
    // ignore
  }
  return defaultVal;
}

export function getReleaseConfig(): ReleaseRuntimeConfig {
  const envPending =
    typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string> }).env
      ?.VITE_ENABLE_PENDING_SCENARIOS === 'true';

  return {
    engineVersion: ENGINE_VERSION,
    saveFormatVersion: SAVE_FORMAT_VERSION,
    pendingScenariosEnabled: envPending,
    enable20xSpeed: readBoolFlag('ff_20x', true),
    enableLivePrediction: readBoolFlag('ff_predict', true),
    enableSaveLoad: readBoolFlag('ff_save', true),
    enableShareCard: readBoolFlag('ff_share', true),
  };
}
