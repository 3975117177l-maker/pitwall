import type { GameDifficulty } from '@pitwall/contracts';
import type { PlaybackSpeed } from './gameController.js';

export interface UserSettings {
  defaultDifficulty: GameDifficulty;
  autoPauseOnCritical: boolean;
  defaultSpeed: PlaybackSpeed;
  soundEnabled: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  defaultDifficulty: 'casual',
  autoPauseOnCritical: false,
  defaultSpeed: 2,
  soundEnabled: true,
};

const SETTINGS_STORAGE_KEY = 'pitwall_user_settings_v2';
const LEGACY_SETTINGS_KEY = 'pitwall_user_settings_v1';
const ALLOWED_SPEEDS: PlaybackSpeed[] = [1, 2, 5, 10, 20];

export function sanitizeUserSettings(
  raw: Partial<UserSettings> | null | undefined,
  allow20x: boolean = true,
): UserSettings {
  const defaultDifficulty: GameDifficulty =
    raw?.defaultDifficulty === 'pro' ? 'pro' : 'casual';
  const autoPauseOnCritical =
    typeof raw?.autoPauseOnCritical === 'boolean'
      ? raw.autoPauseOnCritical
      : DEFAULT_USER_SETTINGS.autoPauseOnCritical;
  const candidateSpeed = raw?.defaultSpeed;
  let defaultSpeed: PlaybackSpeed =
    candidateSpeed && ALLOWED_SPEEDS.includes(candidateSpeed)
      ? candidateSpeed
      : DEFAULT_USER_SETTINGS.defaultSpeed;
  if (!allow20x && defaultSpeed === 20) {
    defaultSpeed = 10;
  }
  return {
    defaultDifficulty,
    autoPauseOnCritical,
    defaultSpeed,
    soundEnabled: typeof raw?.soundEnabled === 'boolean' ? raw.soundEnabled : DEFAULT_USER_SETTINGS.soundEnabled,
  };
}

export function loadUserSettings(allow20x: boolean = true): UserSettings {
  if (typeof localStorage === 'undefined') {
    return sanitizeUserSettings(DEFAULT_USER_SETTINGS, allow20x);
  }
  try {
    const text = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (text) {
      const parsed = JSON.parse(text) as Partial<UserSettings>;
      return sanitizeUserSettings(parsed, allow20x);
    }
    const legacyText = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (legacyText) {
      const legacy = JSON.parse(legacyText) as Partial<UserSettings>;
      return sanitizeUserSettings(
        {
          defaultDifficulty: legacy.defaultDifficulty,
          defaultSpeed: legacy.defaultSpeed,
          soundEnabled: legacy.soundEnabled,
          autoPauseOnCritical: false,
        },
        allow20x,
      );
    }
    return sanitizeUserSettings(DEFAULT_USER_SETTINGS, allow20x);
  } catch {
    return sanitizeUserSettings(DEFAULT_USER_SETTINGS, allow20x);
  }
}

export function saveUserSettings(settings: UserSettings, allow20x: boolean = true): UserSettings {
  const normalized = sanitizeUserSettings(settings, allow20x);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Never block gameplay on storage failure
  }
  return normalized;
}
