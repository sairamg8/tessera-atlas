import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ActiveFocusState, AppPreferences, PersistedSyncState, SyncConflict, TesseraItem, TesseraSnapshot } from "@tessera/core";
import { ALL_WORKSPACES_ID, buildImportedSnapshot } from "@tessera/core";
import { saveActiveFocusUpdatedAt } from "../services/storage";

interface SnapshotRestoreDependencies {
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  syncStateRef: MutableRefObject<PersistedSyncState>;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  activeFocusUpdatedAtRef: MutableRefObject<number>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setZenTarget: Dispatch<SetStateAction<{ item: TesseraItem; isNew: boolean } | null>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  allocateNextKeyNum: (items: TesseraItem[], currentNext: number) => number;
}

/**
 * Replaces Todos with a saved snapshot (e.g. a factory-reset backup). Every record is stamped
 * "now" by `buildImportedSnapshot`, so the restored data wins over the reset on Google Drive.
 * Returns the number of live items, or null when the JSON is not a Todos snapshot.
 */
export function useSnapshotRestore(deps: SnapshotRestoreDependencies) {
  const {
    snapshotRef, syncStateRef, setSnapshot, setSyncState, setPendingConflicts,
    activeFocusUpdatedAtRef, setActiveFocus, setZenTarget, setPrefs, allocateNextKeyNum
  } = deps;
  return useCallback(
    (snapshotJson: string): number | null => {
      let parsed: Partial<TesseraSnapshot>;
      try {
        parsed = JSON.parse(snapshotJson) as Partial<TesseraSnapshot>;
      } catch {
        return null;
      }
      if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.workspaces)) return null;
      const now = Math.max(Date.now(), snapshotRef.current.updatedAt + 1);
      const nextSnap = buildImportedSnapshot(parsed, snapshotRef.current, syncStateRef.current.baseSnapshot, now);
      setSnapshot(nextSnap);
      setSyncState((s) => ({ ...s, baseSnapshot: null }));
      setPendingConflicts([]);
      activeFocusUpdatedAtRef.current = nextSnap.activeFocusUpdatedAt ?? now;
      saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
      setActiveFocus(nextSnap.activeFocus ?? null);
      setZenTarget(null);
      const nextKey = allocateNextKeyNum(nextSnap.items, 1);
      setPrefs((p) => ({ ...p, activeWorkspaceId: ALL_WORKSPACES_ID, nextKeyNum: nextKey }));
      return nextSnap.items.filter((i) => !i.deletedAt).length;
    },
    [snapshotRef, syncStateRef, setSnapshot, setSyncState, setPendingConflicts, activeFocusUpdatedAtRef, setActiveFocus, setZenTarget, setPrefs, allocateNextKeyNum]
  );
}
