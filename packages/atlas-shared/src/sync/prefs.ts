import type { SmartSyncPreferences, SyncTabId } from "./types.ts";

export const ATLAS_SMART_SYNC_PREFS_KEY = "atlas_smart_sync_prefs_v1";
export const ATLAS_SMART_SYNC_DIRTY_KEY = "atlas_smart_sync_dirty_v1";

export const DEFAULT_SMART_SYNC_PREFS: SmartSyncPreferences = {
  autoSyncEnabled: true,
  manualOffline: false,
  pollIntervalMs: 120_000,
  debounceMs: 2_500,
};

function getSafeStorage(explicit?: Storage | null): Storage | null {
  if (explicit) return explicit;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return null;
}

export function normalizeSmartSyncPrefs(
  raw?: Partial<SmartSyncPreferences> | null
): SmartSyncPreferences {
  const poll =
    typeof raw?.pollIntervalMs === "number" && Number.isFinite(raw.pollIntervalMs)
      ? Math.max(30_000, Math.min(600_000, Math.round(raw.pollIntervalMs)))
      : DEFAULT_SMART_SYNC_PREFS.pollIntervalMs;
  const debounce =
    typeof raw?.debounceMs === "number" && Number.isFinite(raw.debounceMs)
      ? Math.max(400, Math.min(30_000, Math.round(raw.debounceMs)))
      : DEFAULT_SMART_SYNC_PREFS.debounceMs;
  return {
    autoSyncEnabled:
      typeof raw?.autoSyncEnabled === "boolean"
        ? raw.autoSyncEnabled
        : DEFAULT_SMART_SYNC_PREFS.autoSyncEnabled,
    manualOffline:
      typeof raw?.manualOffline === "boolean"
        ? raw.manualOffline
        : DEFAULT_SMART_SYNC_PREFS.manualOffline,
    pollIntervalMs: poll,
    debounceMs: debounce,
  };
}

export function loadSmartSyncPrefs(storage?: Storage | null): SmartSyncPreferences {
  const store = getSafeStorage(storage);
  if (!store) return { ...DEFAULT_SMART_SYNC_PREFS };
  try {
    const raw = store.getItem(ATLAS_SMART_SYNC_PREFS_KEY);
    if (raw) {
      return normalizeSmartSyncPrefs(JSON.parse(raw) as Partial<SmartSyncPreferences>);
    }
    // Preserve explicit manual offline setting from legacy stores while defaulting auto-sync ON.
    let legacyOffline = false;
    const lwRaw = store.getItem("loreweft-vault-storage");
    if (lwRaw) {
      const parsed = JSON.parse(lwRaw) as { state?: { sync?: { offline?: boolean } } };
      legacyOffline = Boolean(parsed?.state?.sync?.offline);
    }
    return normalizeSmartSyncPrefs({ manualOffline: legacyOffline });
  } catch {
    return { ...DEFAULT_SMART_SYNC_PREFS };
  }
}

export function saveSmartSyncPrefs(
  prefs: SmartSyncPreferences,
  storage?: Storage | null
): SmartSyncPreferences {
  const normalized = normalizeSmartSyncPrefs(prefs);
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.setItem(ATLAS_SMART_SYNC_PREFS_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  return normalized;
}

export function loadPersistedDirtyTabs(
  storage?: Storage | null
): Record<SyncTabId, boolean> {
  const store = getSafeStorage(storage);
  const empty: Record<SyncTabId, boolean> = { action: false, knowledge: false };
  if (!store) return empty;
  try {
    const raw = store.getItem(ATLAS_SMART_SYNC_DIRTY_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<Record<SyncTabId, unknown>>;
    return {
      action: Boolean(parsed?.action),
      knowledge: Boolean(parsed?.knowledge),
    };
  } catch {
    return empty;
  }
}

export function savePersistedDirtyTabs(
  dirty: Record<SyncTabId, boolean>,
  storage?: Storage | null
): Record<SyncTabId, boolean> {
  const normalized: Record<SyncTabId, boolean> = {
    action: Boolean(dirty.action),
    knowledge: Boolean(dirty.knowledge),
  };
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.setItem(ATLAS_SMART_SYNC_DIRTY_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage write errors
    }
  }
  return normalized;
}
