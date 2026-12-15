import type { CanvasBoard } from "../../types/vault.ts";
import { nextPostResetTimestamp, uid } from "../vaultHelpers.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createCanvasBoardActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "createCanvasBoard" | "switchCanvasBoard" | "renameCanvasBoard" | "deleteCanvasBoard"> {

  return {
    createCanvasBoard: (name) => {
      const id = uid("BRD");
      const board: CanvasBoard = {
        id,
        name: name.trim() || `Canvas ${get().canvasBoards.length + 1}`,
        nodes: [],
        edges: [],
        updatedAt: nextPostResetTimestamp(get().resetAt),
      };
      set((s) => {
        const nextBoards = [...s.canvasBoards, board];
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, id, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return {
          canvasBoards: nextBoards,
          activeCanvasBoardId: id,
          canvasNodes: [],
          canvasEdges: [],
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
        };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
      return id;
    },

    switchCanvasBoard: (boardId) => {
      const board = get().canvasBoards.find((b) => b.id === boardId);
      if (!board) return;
      set({
        activeCanvasBoardId: board.id,
        canvasNodes: board.nodes,
        canvasEdges: board.edges,
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
      });
      persistActiveWorkspaceSnapshot(get());
    },

    renameCanvasBoard: (boardId, name) => {
      set((s) => {
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === boardId
            ? {
                ...b,
                name: name.trim() || b.name,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { canvasBoards: nextBoards };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    deleteCanvasBoard: (boardId) => {
      const boards = get().canvasBoards;
      if (boards.length <= 1) return;
      const remaining = boards.filter((b) => b.id !== boardId);
      const nextActive = remaining[0];
      set((s) => {
        const nextId = s.activeCanvasBoardId === boardId ? nextActive.id : s.activeCanvasBoardId;
        const activeBoard = remaining.find((b) => b.id === nextId) ?? nextActive;
        scheduleDiskBoardsSave(s.diskVaultPath, remaining, nextId, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return {
          canvasBoards: remaining,
          activeCanvasBoardId: nextId,
          canvasNodes: activeBoard.nodes,
          canvasEdges: activeBoard.edges,
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
        };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },
  };
}
