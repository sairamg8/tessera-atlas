import type { PersistedSyncState, TesseraSnapshot } from "@tessera/core";

/**
 * Determines whether the IndexedDB syncState record should replace the synchronously loaded state.
 * Handles both newer local mutations and Drive sync updates where localSeq stayed unchanged.
 */
export function shouldHydrateSyncState(
  current: PersistedSyncState,
  idbSync: PersistedSyncState | null,
  mountSeq: number
): boolean {
  if (!idbSync) return false;
  if (idbSync.localSeq > current.localSeq) return true;
  if (current.localSeq !== mountSeq || idbSync.localSeq !== current.localSeq) return false;
  return (
    idbSync.lastSyncedSeq > current.lastSyncedSeq ||
    (!current.baseSnapshot && Boolean(idbSync.baseSnapshot)) ||
    (!current.lastSyncedRevId && Boolean(idbSync.lastSyncedRevId)) ||
    (!current.lastSyncedFileId && Boolean(idbSync.lastSyncedFileId))
  );
}

/**
 * Determines whether the IndexedDB snapshot should replace the synchronously loaded snapshot.
 * Any valid IDB snapshot wins over an unstored fallback seed when no edits occurred during mount.
 */
export function shouldHydrateSnapshot(
  current: TesseraSnapshot,
  idbSnap: TesseraSnapshot | null,
  hasStoredLocalSnap: boolean,
  currentSeq: number,
  mountSeq: number
): boolean {
  if (!idbSnap || currentSeq !== mountSeq) return false;
  if (!hasStoredLocalSnap) return true;
  return idbSnap.updatedAt > current.updatedAt;
}
