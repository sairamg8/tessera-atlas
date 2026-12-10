import { isSnapshotEquivalent, mergeSnapshots3Way } from "@tessera/core";
import type { PersistedSyncState, TesseraSnapshot } from "@tessera/core";

/**
 * Determines whether the IndexedDB/native syncState record should replace the synchronously loaded state.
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
 * Determines whether the IndexedDB/native snapshot should replace the synchronously loaded snapshot.
 * Any valid persisted snapshot wins over an unstored fallback seed when no edits occurred during mount.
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

/**
 * Reconciles native Rust snapshot and IndexedDB snapshot without dropping unsynced
 * items/sessions that were persisted to only one tier before a restart or update.
 */
export function reconcilePersistedSnapshots(
  nativeSnap: TesseraSnapshot | null,
  idbSnap: TesseraSnapshot | null
): TesseraSnapshot | null {
  if (!nativeSnap) return idbSnap;
  if (!idbSnap) return nativeSnap;
  if (isSnapshotEquivalent(nativeSnap, idbSnap)) {
    return nativeSnap.updatedAt >= idbSnap.updatedAt ? nativeSnap : idbSnap;
  }
  const older = nativeSnap.updatedAt >= idbSnap.updatedAt ? idbSnap : nativeSnap;
  const newer = nativeSnap.updatedAt >= idbSnap.updatedAt ? nativeSnap : idbSnap;
  const { merged } = mergeSnapshots3Way(null, older, newer, "auto");
  return merged;
}

/**
 * Safely reconciles a hydrated IndexedDB/native snapshot even if the user edited during mount
 * (`currentSeq !== mountSeq`), preventing blank-seed overwrites of offline data.
 */
export function reconcileHydratedSnapshot(
  current: TesseraSnapshot,
  persistedSnap: TesseraSnapshot | null,
  hasStoredLocalSnap: boolean,
  currentSeq: number,
  mountSeq: number
): TesseraSnapshot | null {
  if (!persistedSnap) return null;
  if (shouldHydrateSnapshot(current, persistedSnap, hasStoredLocalSnap, currentSeq, mountSeq)) {
    if (
      hasStoredLocalSnap &&
      (current.items.length > 0 || current.sessions.length > 0) &&
      !isSnapshotEquivalent(current, persistedSnap)
    ) {
      const { merged } = mergeSnapshots3Way(null, current, persistedSnap, "auto");
      return merged;
    }
    return persistedSnap;
  }
  if (
    (currentSeq !== mountSeq || (hasStoredLocalSnap && !isSnapshotEquivalent(current, persistedSnap))) &&
    (!hasStoredLocalSnap || persistedSnap.updatedAt > 0)
  ) {
    // Merge persisted snapshot with local/early edits instead of dropping unsynced items from either tier.
    const { merged } = mergeSnapshots3Way(null, current, persistedSnap, "auto");
    return isSnapshotEquivalent(current, merged) ? null : merged;
  }
  return null;
}
