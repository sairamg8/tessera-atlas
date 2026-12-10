import { idbGet, idbSet } from "./idbStore.ts";
import {
  ALL_WORKSPACES_ID,
  type ActiveFocusState,
  type AppPreferences,
  DEFAULT_MEDIA_SETTINGS,
  type DriveSyncMeta,
  type MediaSettings,
  type PersistedSyncState,
  type TesseraSnapshot,
  WORKFLOW_STATUSES,
  createBlankSnapshot,
  normalizeIsoDate,
  normalizeMediaSettings,
  sanitizeMediaFolderName,
  tickActiveFocus,
  toLocalIsoDate,
  sanitizeSnapshot
} from "@tessera/core";
import { scheduleNativeSnapshotSave, scheduleNativeSyncStateSave } from "./clientStorageNative.ts";

export const SNAPSHOT_STORAGE_KEY = "tessera_flow_snapshot_v1";
export const SYNC_STATE_STORAGE_KEY = "tessera_flow_sync_state_v1";
export const PREFS_STORAGE_KEY = "tessera_flow_prefs_v1";
export const FOCUS_STORAGE_KEY = "tessera_flow_active_focus_v1";
export const FOCUS_UPDATED_AT_STORAGE_KEY = "tessera_flow_active_focus_updated_at_v1";
export const DRIVE_STORAGE_KEY = "tessera_flow_drive_meta_v1";
export const SNAPSHOT_KEY = SNAPSHOT_STORAGE_KEY;
export const SYNC_STATE_KEY = SYNC_STATE_STORAGE_KEY;
export const PREFS_KEY = PREFS_STORAGE_KEY;
export const FOCUS_KEY = FOCUS_STORAGE_KEY;
export const FOCUS_UPDATED_AT_KEY = FOCUS_UPDATED_AT_STORAGE_KEY;
export const PREFS_UPDATED_AT_KEY = "tessera_flow_prefs_updated_at_v1";
export const DRIVE_KEY = DRIVE_STORAGE_KEY;

export function normalizeSnapshot(parsed: TesseraSnapshot): TesseraSnapshot {
  const seed = createBlankSnapshot();
  const boardTabs = parsed.boardTabs?.length ? parsed.boardTabs : seed.boardTabs;
  const upgradedTabs = boardTabs?.map((tab) => {
    if (tab.id !== "workflow") return tab;
    const keys = new Set(tab.columns.map((c) => c.key));
    if (keys.has("on_hold") && keys.has("blocked")) return tab;
    const extra = WORKFLOW_STATUSES.filter((s) => !keys.has(s.key)).map((s) => ({
      key: s.key,
      label: s.label,
      color: s.color
    }));
    const doneIdx = tab.columns.findIndex((c) => c.key === "done");
    if (doneIdx === -1) return { ...tab, columns: [...tab.columns, ...extra] };
    return {
      ...tab,
      columns: [...tab.columns.slice(0, doneIdx), ...extra, ...tab.columns.slice(doneIdx)]
    };
  });
  return {
    ...seed,
    ...parsed,
    boardTabs: upgradedTabs,
    deskTabs: parsed.deskTabs?.length ? parsed.deskTabs : seed.deskTabs
  };
}

export function parseStoredSnapshot(raw: string | null): TesseraSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TesseraSnapshot;
    if (parsed && Array.isArray(parsed.workspaces) && Array.isArray(parsed.items)) {
      return parsed;
    }
  } catch {
    // Ignore malformed localStorage snapshot JSON
  }
  return null;
}

export function hasLocalSnapshot(): boolean {
  try {
    return parseStoredSnapshot(localStorage.getItem(SNAPSHOT_KEY)) !== null;
  } catch {
    return false;
  }
}

export function loadSnapshot(): TesseraSnapshot {
  try {
    const parsed = parseStoredSnapshot(localStorage.getItem(SNAPSHOT_KEY));
    if (parsed) {
      return normalizeSnapshot(sanitizeSnapshot(parsed));
    }
  } catch {
    // Fallback to clean blank snapshot
  }
  return createBlankSnapshot();
}

export async function loadSnapshotFromIdb(): Promise<TesseraSnapshot | null> {
  const stored = await idbGet<TesseraSnapshot>(SNAPSHOT_KEY);
  if (stored && Array.isArray(stored.workspaces) && Array.isArray(stored.items)) {
    return normalizeSnapshot(sanitizeSnapshot(stored));
  }
  return null;
}

export function saveSnapshot(snapshot: TesseraSnapshot): {
  ok: boolean;
  quotaExceeded?: boolean;
  idbPromise: Promise<boolean>;
} {
  const idbPromise = idbSet(SNAPSHOT_KEY, snapshot);
  scheduleNativeSnapshotSave(snapshot);
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    return { ok: true, idbPromise };
  } catch (err) {
    const isQuota =
      err instanceof DOMException && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014);
    return { ok: false, quotaExceeded: isQuota, idbPromise };
  }
}

export function loadSyncState(): PersistedSyncState {
  const fallbackId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `web_${crypto.randomUUID().slice(0, 8)}`
      : `web_${Math.random().toString(36).slice(2, 10)}`;
  const defaults: PersistedSyncState = {
    deviceId: fallbackId,
    localSeq: 0,
    lastSyncedSeq: 0,
    lastSyncedFileId: null,
    lastSyncedRevId: null,
    baseSnapshot: null
  };
  try {
    const raw = localStorage.getItem(SYNC_STATE_KEY);
    if (raw) {
      return { ...defaults, ...(JSON.parse(raw) as Partial<PersistedSyncState>) };
    }
  } catch {
    // Use defaults
  }
  return defaults;
}

export async function loadSyncStateFromIdb(): Promise<PersistedSyncState | null> {
  return idbGet<PersistedSyncState>(SYNC_STATE_KEY);
}

export function saveSyncState(syncState: PersistedSyncState): void {
  void idbSet(SYNC_STATE_KEY, syncState);
  scheduleNativeSyncStateSave(syncState);
  try {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(syncState));
  } catch {
    // IndexedDB still persists baseSnapshot cleanly even if localStorage is full
  }
}
