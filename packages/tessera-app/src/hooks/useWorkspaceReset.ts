import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { AppPreferences, PersistedSyncState, SyncConflict, TesseraItem, TesseraSnapshot } from "@tessera/core";
import { ALL_WORKSPACES_ID, buildResetSnapshot, createBlankSnapshot } from "@tessera/core";
import { saveActiveFocusUpdatedAt } from "../services/storage";

interface WorkspaceResetDependencies {
  snapshot: TesseraSnapshot;
  syncState: PersistedSyncState;
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  activeFocusUpdatedAtRef: MutableRefObject<number>;
  zenDirtyRef?: MutableRefObject<boolean>;
  setActiveFocus: Dispatch<SetStateAction<import("@tessera/core").ActiveFocusState | null>>;
  setZenTarget: Dispatch<SetStateAction<{ item: TesseraItem; isNew: boolean } | null>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
}

export function useWorkspaceReset({
  snapshot,
  syncState,
  setSnapshot,
  setSyncState,
  setPendingConflicts,
  activeFocusUpdatedAtRef,
  zenDirtyRef,
  setActiveFocus,
  setZenTarget,
  setPrefs
}: WorkspaceResetDependencies) {
  return useCallback(() => {
    const now = Math.max(Date.now(), snapshot.updatedAt + 1);
    const targetSeed = createBlankSnapshot(now);
    const resetSnap = buildResetSnapshot(targetSeed, snapshot, syncState.baseSnapshot, now);
    setSnapshot(resetSnap);
    setSyncState((s) => ({ ...s, baseSnapshot: null }));
    setPendingConflicts([]);
    activeFocusUpdatedAtRef.current = now;
    saveActiveFocusUpdatedAt(now);
    setActiveFocus(null);
    if (zenDirtyRef) zenDirtyRef.current = false;
    setZenTarget(null);
    setPrefs((p) => ({
      ...p,
      activeWorkspaceId: ALL_WORKSPACES_ID,
      clusterFilter: "all",
      vitalityFilter: "all",
      statusFilter: "all",
      activeBoardTabId: "workflow",
      activeDeskTabId: "desk_all",
      activeWhiteboardId: null,
      wbCollapsedFolders: {},
      nextKeyNum: 1
    }));
  }, [
    snapshot,
    syncState.baseSnapshot,
    setSnapshot,
    setSyncState,
    setPendingConflicts,
    activeFocusUpdatedAtRef,
    zenDirtyRef,
    setActiveFocus,
    setZenTarget,
    setPrefs
  ]);
}
