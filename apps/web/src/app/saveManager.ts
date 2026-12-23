import {
  ENGINE_VERSION,
  SAVE_FORMAT_VERSION,
  type SaveSlotEnvelope,
  type SaveSlotSummary,
  type ScenarioBundle,
} from '@pitwall/contracts';
import { computeBundleContentHash } from '@pitwall/scenarios/loader';
import { FIXED_STEP_MS } from '@pitwall/simulation';

export const PRIMARY_SAVE_SLOT_ID = 'autosave_latest';
export const SCENARIO_SAVE_SLOT_PREFIX = 'scenario:';
const IDB_NAME = 'pitwall_saves_v1';
const IDB_STORE = 'slots';
export const LS_FALLBACK_KEY = 'pitwall_save_envelope_v1';

interface LocalStorageSlotContainer {
  version: 2;
  slots: Record<string, SaveSlotEnvelope>;
}

export interface SaveCompatibilityTarget {
  id: string;
  version: string;
  rulesetVersion: string;
  circuitVersion: string;
  contentHash: string;
}

export type SaveCompatibilityResult =
  | { compatible: true }
  | { compatible: false; reason: string };

export function getScenarioSaveSlotId(scenarioId: string): string {
  return `${SCENARIO_SAVE_SLOT_PREFIX}${scenarioId}`;
}

export function checkSaveCompatibilityWithTarget(
  summary: SaveSlotSummary,
  target: SaveCompatibilityTarget | null,
): SaveCompatibilityResult {
  if (summary.saveFormatVersion !== SAVE_FORMAT_VERSION) {
    return {
      compatible: false,
      reason: `存档格式版本不兼容（v${summary.saveFormatVersion} ≠ v${SAVE_FORMAT_VERSION}），建议重新开始挑战。`,
    };
  }
  if (summary.engineVersion !== ENGINE_VERSION) {
    return {
      compatible: false,
      reason: `模拟引擎已升级（v${summary.engineVersion} → v${ENGINE_VERSION}），旧存档不可恢复，请重新开赛。`,
    };
  }
  if (summary.fixedStepMs !== FIXED_STEP_MS) {
    return {
      compatible: false,
      reason: `模拟时间步不匹配（${summary.fixedStepMs}ms ≠ ${FIXED_STEP_MS}ms），请重新开赛。`,
    };
  }
  if (!target) {
    return {
      compatible: false,
      reason: `当前版本未包含关卡 "${summary.scenarioId}"，无法恢复该存档。`,
    };
  }
  if (
    summary.scenarioId !== target.id ||
    summary.scenarioVersion !== target.version ||
    summary.rulesetVersion !== target.rulesetVersion ||
    summary.circuitVersion !== target.circuitVersion
  ) {
    return {
      compatible: false,
      reason: `关卡或规则已更新（存档 v${summary.scenarioVersion}，当前 v${target.version}），请重新开始挑战。`,
    };
  }
  if (summary.contentHash !== target.contentHash) {
    return {
      compatible: false,
      reason: '关卡校准内容已变更，旧存档无法保证确定性续跑，请重新开始挑战。',
    };
  }
  return { compatible: true };
}

export function checkSaveCompatibility(
  summary: SaveSlotSummary,
  bundle: ScenarioBundle | null,
): SaveCompatibilityResult {
  const target: SaveCompatibilityTarget | null = bundle
    ? {
        id: bundle.scenario.id,
        version: bundle.scenario.version,
        rulesetVersion: bundle.ruleset.version,
        circuitVersion: bundle.circuit.version,
        contentHash: computeBundleContentHash(bundle),
      }
    : null;
  return checkSaveCompatibilityWithTarget(summary, target);
}

function openSaveDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'summary.slotId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function isValidEnvelopeShape(raw: unknown): raw is SaveSlotEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  const summary = obj.summary as Record<string, unknown> | undefined;
  const state = obj.state as Record<string, unknown> | undefined;
  return Boolean(
    summary &&
      typeof summary.slotId === 'string' &&
      typeof summary.scenarioId === 'string' &&
      typeof summary.saveFormatVersion === 'number' &&
      state &&
      typeof state.revision === 'number' &&
      Array.isArray(state.cars),
  );
}

function readLocalStorageSlotsMap(): Record<string, SaveSlotEnvelope> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (isValidEnvelopeShape(parsed)) {
      return { [parsed.summary.slotId]: parsed };
    }
    if (parsed && typeof parsed === 'object') {
      const container = parsed as Partial<LocalStorageSlotContainer>;
      if (container.version === 2 && container.slots && typeof container.slots === 'object') {
        const out: Record<string, SaveSlotEnvelope> = {};
        for (const value of Object.values(container.slots)) {
          if (isValidEnvelopeShape(value)) {
            out[value.summary.slotId] = value;
          }
        }
        return out;
      }
    }
    return {};
  } catch {
    return {};
  }
}

function writeLocalStorageSlotsMap(slots: Record<string, SaveSlotEnvelope>): void {
  const keys = Object.keys(slots);
  if (keys.length === 0) {
    localStorage.removeItem(LS_FALLBACK_KEY);
    return;
  }
  const container: LocalStorageSlotContainer = { version: 2, slots };
  localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(container));
}

function sortEnvelopesNewestFirst(envelopes: SaveSlotEnvelope[]): SaveSlotEnvelope[] {
  return [...envelopes].sort((a, b) => {
    const tA = Date.parse(a.summary.savedAtIso);
    const tB = Date.parse(b.summary.savedAtIso);
    const safeA = Number.isFinite(tA) ? tA : 0;
    const safeB = Number.isFinite(tB) ? tB : 0;
    if (safeB !== safeA) return safeB - safeA;
    return a.summary.slotId.localeCompare(b.summary.slotId);
  });
}

export async function writeSaveSlot(
  envelope: SaveSlotEnvelope,
): Promise<{ ok: boolean; backend: 'indexeddb' | 'localstorage' | 'none' }> {
  if (!isValidEnvelopeShape(envelope)) {
    return { ok: false, backend: 'none' };
  }

  // Try atomic IndexedDB transaction first
  const db = await openSaveDb();
  if (db) {
    const idbOk = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(envelope);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    db.close();
    if (idbOk) {
      // Mirror lightweight fallback only if small enough; primary truth is IndexedDB
      try {
        const lsSlots = readLocalStorageSlotsMap();
        lsSlots[envelope.summary.slotId] = envelope;
        writeLocalStorageSlotsMap(lsSlots);
      } catch {
        try {
          writeLocalStorageSlotsMap({ [envelope.summary.slotId]: envelope });
        } catch {
          // Ignore quota error on secondary mirror
        }
      }
      return { ok: true, backend: 'indexeddb' };
    }
  }

  // Fallback to localStorage atomic setItem (leaves old value intact on JSON/quota failure)
  try {
    const lsSlots = readLocalStorageSlotsMap();
    lsSlots[envelope.summary.slotId] = envelope;
    writeLocalStorageSlotsMap(lsSlots);
    return { ok: true, backend: 'localstorage' };
  } catch {
    return { ok: false, backend: 'none' };
  }
}

export async function readAllSaveSlots(): Promise<SaveSlotEnvelope[]> {
  const merged = new Map<string, SaveSlotEnvelope>();
  const lsSlots = readLocalStorageSlotsMap();
  for (const envelope of Object.values(lsSlots)) {
    merged.set(envelope.summary.slotId, envelope);
  }

  const db = await openSaveDb();
  if (db) {
    const fromIdb = await new Promise<SaveSlotEnvelope[]>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          const items = Array.isArray(req.result) ? req.result : [];
          resolve(items.filter(isValidEnvelopeShape));
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    db.close();
    for (const envelope of fromIdb) {
      merged.set(envelope.summary.slotId, envelope);
    }
  }

  return sortEnvelopesNewestFirst([...merged.values()]);
}

export async function readLatestSaveSlot(
  slotId: string = PRIMARY_SAVE_SLOT_ID,
): Promise<SaveSlotEnvelope | null> {
  const db = await openSaveDb();
  if (db) {
    const fromIdb = await new Promise<SaveSlotEnvelope | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(slotId);
        req.onsuccess = () => {
          resolve(isValidEnvelopeShape(req.result) ? req.result : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (fromIdb) return fromIdb;
  }

  const lsSlots = readLocalStorageSlotsMap();
  return lsSlots[slotId] ?? null;
}

export async function deleteSaveSlot(slotId: string = PRIMARY_SAVE_SLOT_ID): Promise<void> {
  const db = await openSaveDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(slotId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }
  try {
    const lsSlots = readLocalStorageSlotsMap();
    if (slotId in lsSlots) {
      delete lsSlots[slotId];
      writeLocalStorageSlotsMap(lsSlots);
    } else if (slotId === PRIMARY_SAVE_SLOT_ID && Object.keys(lsSlots).length === 0) {
      localStorage.removeItem(LS_FALLBACK_KEY);
    }
  } catch {
    // ignore
  }
}

export async function clearAllSaveSlots(): Promise<void> {
  const db = await openSaveDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }
  try {
    localStorage.removeItem(LS_FALLBACK_KEY);
  } catch {
    // ignore
  }
}
