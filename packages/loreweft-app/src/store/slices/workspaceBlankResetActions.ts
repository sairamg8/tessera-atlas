import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import { idbDeleteAttachment, idbPutWorkspace, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { computeNoteRelPath, deleteDiskAttachment, deleteDiskFolder, deleteDiskNote, isDesktopRuntime, saveDiskAttachmentsMeta, saveDiskBoards, saveDiskCanvas, saveDiskCheckpoints, saveDiskCollections, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { buildSnapshotFromState } from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  clearPendingIdbSnapshotForWorkspace,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  noteWriteChains,
  persistActiveWorkspaceSnapshot,
} from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import {
  cancelAutoPushTimer,
  clearAutoPushQueued,
  lastRemoteModifiedByWs,
  lastSyncCheckByWs,
} from "./syncHelpers.ts";

export function createWorkspaceBlankResetActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "resetActiveWorkspaceToBlank"> {

  return {
    resetActiveWorkspaceToBlank: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      const opGen = bumpWorkspaceGen();
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const vaultPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

      const maxNoteUpdatedAt = state.notes.reduce(
        (max, n) => Math.max(max, n.updatedAt ?? 0),
        0
      );
      const resetAt = Math.max(
        Date.now(),
        maxNoteUpdatedAt + 1,
        (state.sync.lastSyncedAt ?? 0) + 1,
        (state.resetAt ?? 0) + 1
      );
      const nextDeleted: Record<string, number> = { ...state.deletedNotes };
      for (const n of state.notes) {
        nextDeleted[n.id] = Math.max(nextDeleted[n.id] ?? 0, n.updatedAt ?? 0, resetAt);
      }

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const n of state.notes) {
          const rel = noteDiskPathMap.get(n.id) ?? computeNoteRelPath(n.folder, n.title);
          noteDiskPathMap.delete(n.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
        for (const att of state.attachments) {
          await deleteDiskAttachment(vaultPath, att.relPath).catch(() => {});
        }
        const topFolders = Array.from(
          new Set(state.folders.map((f) => f.split("/")[0]).filter(Boolean))
        );
        for (const top of topFolders) {
          await deleteDiskFolder(vaultPath, top, true).catch(() => {});
        }
      } else {
        for (const att of state.attachments) {
          await idbDeleteAttachment(state.activeWorkspaceId, att.relPath).catch(() => {});
        }
        revokeWorkspaceObjectUrls(state.activeWorkspaceId);
      }

      const cleanBoard = makeDefaultBoard("board_main");
      cleanBoard.updatedAt = resetAt;
      const cleanCollections = makeDefaultCollections();
      const effectiveLastSyncedAt = state.sync.lastSyncedAt ?? activeWs?.lastSyncedAt ?? null;

      lastRemoteModifiedByWs.delete(state.activeWorkspaceId);
      lastSyncCheckByWs.delete(state.activeWorkspaceId);

      let nextWorkspaces = state.workspaces.map((w) =>
        w.id === state.activeWorkspaceId
          ? {
              ...w,
              deletedNotes: nextDeleted,
              resetAt,
              lastSyncedAt: effectiveLastSyncedAt,
            }
          : w
      );
      const updatedWsRecord = nextWorkspaces.find((w) => w.id === state.activeWorkspaceId);

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskBoards(vaultPath, [cleanBoard]).catch(() => {});
        await saveDiskCanvas(vaultPath, [], []).catch(() => {});
        await saveDiskCollections(vaultPath, cleanCollections).catch(() => {});
        await saveDiskCheckpoints(vaultPath, []).catch(() => {});
        await saveDiskAttachmentsMeta(vaultPath, []).catch(() => {});
        if (updatedWsRecord) {
          await saveDiskWorkspaceMeta(vaultPath, updatedWsRecord).catch(() => {});
          const reg = await upsertDesktopWorkspace(updatedWsRecord).catch(() => nextWorkspaces);
          if (reg.length > 0) nextWorkspaces = reg;
        }
      } else if (updatedWsRecord) {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }

      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
        return;
      }
      noteDiskPathMap.clear();
      noteWriteChains.clear();
      set((s) => ({
        workspaces: nextWorkspaces,
        demoDataCleared: true,
        notes: [],
        deletedNotes: nextDeleted,
        resetAt,
        folders: ["Inbox"],
        activeNoteId: "",
        checkpoints: [],
        attachments: [],
        canvasBoards: [cleanBoard],
        activeCanvasBoardId: cleanBoard.id,
        canvasNodes: [],
        canvasEdges: [],
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        savedCollections: cleanCollections,
        activeTagFilter: null,
        sync: {
          ...s.sync,
          pendingDeltas: 0,
          status: s.sync.offline ? "offline" : "local",
          lastError: undefined,
        },
      }));

      if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !vaultPath) {
        clearPendingIdbSnapshotForWorkspace(state.activeWorkspaceId);
        await idbPutWorkspace(buildSnapshotFromState(get())).catch(() => {});
        if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
          return;
        }
      } else {
        persistActiveWorkspaceSnapshot(get());
      }
      get().markDirty();
    },

  };
}
