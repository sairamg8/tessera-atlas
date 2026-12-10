import { idbPutWorkspace, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { computeNoteRelPath, deleteDiskNote, isDesktopRuntime, saveDiskBoards, saveDiskCanvas, saveDiskNote, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import { DEMO_CANVAS_EDGE_IDS, DEMO_CANVAS_NODE_IDS } from "../vaultConstants.ts";
import { buildSnapshotFromState, dedupeCanvasBoards, expandFolderAncestors, isDemoNoteItem, makeBlankNote, nextPostResetTimestamp, selectLiveNotes } from "../vaultHelpers.ts";
import { bumpWorkspaceGen, clearPendingIdbSnapshotForWorkspace, flushAllPendingWrites, getWorkspaceGen, noteDiskPathMap, persistActiveWorkspaceSnapshot } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { cancelAutoPushTimer, clearAutoPushQueued } from "./syncHelpers.ts";

export function createWorkspaceDemoClearActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "deleteAllDemoData"> {

  return {
    deleteAllDemoData: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      const opGen = bumpWorkspaceGen();
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const demoNotes = state.notes.filter(isDemoNoteItem);
      const demoNoteIdSet = new Set(demoNotes.map((n) => n.id));
      const vaultPath = state.diskVaultPath;
      const tombstoneTs = nextPostResetTimestamp(state.resetAt);
      const nextDeleted: Record<string, number> = { ...state.deletedNotes };
      for (const dn of demoNotes) {
        nextDeleted[dn.id] = Math.max(
          nextDeleted[dn.id] ?? 0,
          dn.updatedAt ?? 0,
          tombstoneTs
        );
      }

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const dn of demoNotes) {
          const rel = noteDiskPathMap.get(dn.id) ?? computeNoteRelPath(dn.folder, dn.title);
          noteDiskPathMap.delete(dn.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
      }

      let remainingNotes = state.notes.filter((n) => !demoNoteIdSet.has(n.id));
      if (selectLiveNotes(remainingNotes).length === 0) {
        const blank = makeBlankNote(
          "Quick Note",
          "Inbox",
          nextPostResetTimestamp(state.resetAt)
        );
        remainingNotes = [blank, ...remainingNotes];
        if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          const rel = await saveDiskNote(vaultPath, blank).catch(() =>
            computeNoteRelPath(blank.folder, blank.title)
          );
          noteDiskPathMap.set(blank.id, rel);
        }
      }

      let removedCanvasItems = 0;
      const nextBoards = dedupeCanvasBoards(
        state.canvasBoards.map((board) => {
          const nextNodes = board.nodes.filter((cn) => {
            const isDemo =
              DEMO_CANVAS_NODE_IDS.has(cn.id) ||
              (cn.noteId ? demoNoteIdSet.has(cn.noteId) : false);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const keptIds = new Set(nextNodes.map((n) => n.id));
          const nextEdges = board.edges.filter((ce) => {
            const isDemo =
              DEMO_CANVAS_EDGE_IDS.has(ce.id) || !keptIds.has(ce.from) || !keptIds.has(ce.to);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const nextName =
            board.id === "board_arch" && nextNodes.length === 0 ? "Main Canvas" : board.name;
          return {
            ...board,
            name: nextName,
            nodes: nextNodes,
            edges: nextEdges,
            updatedAt: nextPostResetTimestamp(state.resetAt, (board.updatedAt ?? 0) + 1),
          };
        })
      );

      const activeBoard =
        nextBoards.find((b) => b.id === state.activeCanvasBoardId) ?? nextBoards[0];
      const nextCheckpoints = state.checkpoints.filter((cp) => !demoNoteIdSet.has(cp.noteId));
      const liveFolders = expandFolderAncestors(
        selectLiveNotes(remainingNotes).map((n) => n.folder)
      );
      const nextActiveNote =
        remainingNotes.find((n) => n.id === state.activeNoteId && !n.trashedAt) ??
        selectLiveNotes(remainingNotes)[0] ??
        remainingNotes[0];

      let nextWorkspaces = state.workspaces.map((w) =>
        w.id === state.activeWorkspaceId ? { ...w, deletedNotes: nextDeleted } : w
      );
      const updatedWsRecord = nextWorkspaces.find((w) => w.id === state.activeWorkspaceId);

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskBoards(vaultPath, nextBoards).catch(() => {});
        if (activeBoard) {
          await saveDiskCanvas(vaultPath, activeBoard.nodes, activeBoard.edges).catch(() => {});
        }
        if (updatedWsRecord) {
          await saveDiskWorkspaceMeta(vaultPath, updatedWsRecord).catch(() => {});
          const reg = await upsertDesktopWorkspace(updatedWsRecord).catch(() => nextWorkspaces);
          if (reg.length > 0) nextWorkspaces = reg;
        }
      } else if (updatedWsRecord) {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }

      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
        return { removedNotes: demoNotes.length, removedCanvasItems };
      }
      set({
        workspaces: nextWorkspaces,
        demoDataCleared: true,
        notes: remainingNotes,
        deletedNotes: nextDeleted,
        folders: liveFolders,
        activeNoteId: nextActiveNote?.id ?? "",
        checkpoints: nextCheckpoints,
        canvasBoards: nextBoards,
        canvasNodes: activeBoard?.nodes ?? [],
        canvasEdges: activeBoard?.edges ?? [],
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        activeTagFilter: null,
      });
      if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !vaultPath) {
        clearPendingIdbSnapshotForWorkspace(state.activeWorkspaceId);
        await idbPutWorkspace(buildSnapshotFromState(get())).catch(() => {});
        if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
          return { removedNotes: demoNotes.length, removedCanvasItems };
        }
      } else {
        persistActiveWorkspaceSnapshot(get());
      }
      get().markDirty();

      return { removedNotes: demoNotes.length, removedCanvasItems };
    },

  };
}
