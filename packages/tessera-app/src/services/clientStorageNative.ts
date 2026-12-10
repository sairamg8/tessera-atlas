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

export { DEFAULT_MEDIA_SETTINGS, normalizeMediaSettings, sanitizeMediaFolderName };
import { idbGet, idbSet } from "./idbStore.ts";
import { getTauriInvoke } from "./nativeBridge.ts";
import { normalizeSnapshot, parseStoredSnapshot } from "./clientStorageSnapshot.ts";
import { loadSyncState } from "./clientStorageSnapshot.ts";

export let nativeSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
export let nativeSyncStateTimer: ReturnType<typeof setTimeout> | null = null;
export let pendingNativeSnapshot: TesseraSnapshot | null = null;
export let pendingNativeSyncState: PersistedSyncState | null = null;

export function scheduleNativeSnapshotSave(snapshot: TesseraSnapshot): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  pendingNativeSnapshot = snapshot;
  if (nativeSnapshotTimer) clearTimeout(nativeSnapshotTimer);
  nativeSnapshotTimer = setTimeout(() => {
    nativeSnapshotTimer = null;
    const snap = pendingNativeSnapshot;
    pendingNativeSnapshot = null;
    if (!snap) return;
    void invoke("tessera_save_snapshot", { snapshotJson: JSON.stringify(snap) }).catch(() => {});
  }, 250);
}

export function scheduleNativeSyncStateSave(syncState: PersistedSyncState): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  pendingNativeSyncState = syncState;
  if (nativeSyncStateTimer) clearTimeout(nativeSyncStateTimer);
  nativeSyncStateTimer = setTimeout(() => {
    nativeSyncStateTimer = null;
    const st = pendingNativeSyncState;
    pendingNativeSyncState = null;
    if (!st) return;
    void invoke("tessera_save_sync_state", { syncStateJson: JSON.stringify(st) }).catch(() => {});
  }, 250);
}

export async function flushNativeSnapshotSaves(
  latestSnapshot?: TesseraSnapshot,
  latestSyncState?: PersistedSyncState
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  if (nativeSnapshotTimer) {
    clearTimeout(nativeSnapshotTimer);
    nativeSnapshotTimer = null;
  }
  if (nativeSyncStateTimer) {
    clearTimeout(nativeSyncStateTimer);
    nativeSyncStateTimer = null;
  }
  const snap = latestSnapshot ?? pendingNativeSnapshot;
  const syncSt = latestSyncState ?? pendingNativeSyncState;
  pendingNativeSnapshot = null;
  pendingNativeSyncState = null;
  await Promise.all([
    snap ? invoke("tessera_save_snapshot", { snapshotJson: JSON.stringify(snap) }).catch(() => {}) : Promise.resolve(),
    syncSt ? invoke("tessera_save_sync_state", { syncStateJson: JSON.stringify(syncSt) }).catch(() => {}) : Promise.resolve()
  ]);
}

export async function loadSnapshotFromNative(): Promise<TesseraSnapshot | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = await invoke<string | null>("tessera_load_snapshot");
    const parsed = parseStoredSnapshot(raw);
    return parsed ? normalizeSnapshot(sanitizeSnapshot(parsed)) : null;
  } catch {
    return null;
  }
}

export async function loadSyncStateFromNative(): Promise<PersistedSyncState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    const raw = await invoke<string | null>("tessera_load_sync_state");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSyncState>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      ...loadSyncState(),
      ...parsed
    };
  } catch {
    return null;
  }
}
