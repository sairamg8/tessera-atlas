import type { CanvasNode } from "../../types/vault.ts";
import { nextPostResetTimestamp, uid } from "../vaultHelpers.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createCanvasHistoryActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "pushCanvasHistory" | "commitCanvasSave" | "undoCanvas" | "redoCanvas" | "moveCanvasNode" | "addCanvasNode" | "updateCanvasNodes" | "updateCanvasEdges"> {

  return {
    pushCanvasHistory: () => {
      set((s) => ({
        canvasHistoryPast: [
          ...s.canvasHistoryPast.slice(-59),
          { nodes: s.canvasNodes, edges: s.canvasEdges },
        ],
        canvasHistoryFuture: [],
      }));
    },

    commitCanvasSave: () => {
      const s = get();
      scheduleDiskBoardsSave(s.diskVaultPath, s.canvasBoards, s.activeCanvasBoardId, {
        workspaceId: s.activeWorkspaceId,
      });
      persistActiveWorkspaceSnapshot(s);
      get().markDirty();
    },

    undoCanvas: () => {
      const { canvasHistoryPast, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath, activeWorkspaceId } = get();
      if (canvasHistoryPast.length === 0) return;
      const previous = canvasHistoryPast[canvasHistoryPast.length - 1];
      set((s) => {
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === activeCanvasBoardId
            ? {
                ...b,
                nodes: previous.nodes,
                edges: previous.edges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId, {
          workspaceId: activeWorkspaceId,
        });
        return {
          canvasNodes: previous.nodes,
          canvasEdges: previous.edges,
          canvasBoards: nextBoards,
          canvasHistoryPast: s.canvasHistoryPast.slice(0, -1),
          canvasHistoryFuture: [
            { nodes: canvasNodes, edges: canvasEdges },
            ...s.canvasHistoryFuture.slice(0, 59),
          ],
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    redoCanvas: () => {
      const { canvasHistoryFuture, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath, activeWorkspaceId } = get();
      if (canvasHistoryFuture.length === 0) return;
      const next = canvasHistoryFuture[0];
      set((s) => {
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === activeCanvasBoardId
            ? {
                ...b,
                nodes: next.nodes,
                edges: next.edges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId, {
          workspaceId: activeWorkspaceId,
        });
        return {
          canvasNodes: next.nodes,
          canvasEdges: next.edges,
          canvasBoards: nextBoards,
          canvasHistoryPast: [
            ...s.canvasHistoryPast.slice(-59),
            { nodes: canvasNodes, edges: canvasEdges },
          ],
          canvasHistoryFuture: s.canvasHistoryFuture.slice(1),
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    moveCanvasNode: (id, x, y) => {
      set((s) => {
        const nextNodes = s.canvasNodes.map((n) => (n.id === id ? { ...n, x, y } : n));
        return {
          canvasNodes: nextNodes,
          canvasBoards: s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId
              ? {
                  ...b,
                  nodes: nextNodes,
                  updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
                }
              : b
          ),
        };
      });
    },

    addCanvasNode: (nodeInput) => {
      get().pushCanvasHistory();
      const id = uid("CN");
      const maxZ = get().canvasNodes.reduce((m, n) => Math.max(m, n.zIndex ?? 0), 0);
      const created: CanvasNode = {
        ...nodeInput,
        id,
        zIndex: nodeInput.zIndex ?? (nodeInput.type === "frame" ? -1 : maxZ + 1),
      };
      set((s) => {
        const nextNodes = [...s.canvasNodes, created];
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                nodes: nextNodes,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
        });
        return {
          canvasNodes: nextNodes,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return id;
    },

    updateCanvasNodes: (updater, recordHistory = false, persistNow = true) => {
      if (recordHistory) get().pushCanvasHistory();
      set((s) => {
        const nextNodes = updater(s.canvasNodes);
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                nodes: nextNodes,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        if (persistNow) {
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
            workspaceId: s.activeWorkspaceId,
          });
        }
        return {
          canvasNodes: nextNodes,
          canvasBoards: nextBoards,
        };
      });
      if (persistNow) {
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      }
    },

    updateCanvasEdges: (updater, recordHistory = false) => {
      if (recordHistory) get().pushCanvasHistory();
      set((s) => {
        const nextEdges = updater(s.canvasEdges);
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                edges: nextEdges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
        });
        return {
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

  };
}
