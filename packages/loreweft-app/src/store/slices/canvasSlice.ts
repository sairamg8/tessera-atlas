import type { CanvasBoard, CanvasEdge, CanvasNode } from "../../types/vault.ts";
import { nextPostResetTimestamp, uid } from "../vaultHelpers.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createCanvasSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "pushCanvasHistory"
  | "commitCanvasSave"
  | "undoCanvas"
  | "redoCanvas"
  | "moveCanvasNode"
  | "addCanvasNode"
  | "updateCanvasNodes"
  | "updateCanvasEdges"
  | "addStickyNode"
  | "addNoteCard"
  | "updateStickyNode"
  | "updateStickyTitle"
  | "deleteCanvasNode"
  | "deleteCanvasSelection"
  | "duplicateCanvasNodes"
  | "promoteStickyToNote"
  | "addCanvasEdge"
  | "createCanvasBoard"
  | "switchCanvasBoard"
  | "renameCanvasBoard"
  | "deleteCanvasBoard"
> {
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
      scheduleDiskBoardsSave(s.diskVaultPath, s.canvasBoards, s.activeCanvasBoardId);
      persistActiveWorkspaceSnapshot(s);
      get().markDirty();
    },

    undoCanvas: () => {
      const { canvasHistoryPast, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath } = get();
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
        scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId);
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
      const { canvasHistoryFuture, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath } = get();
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
        scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId);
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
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
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
        return {
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    addStickyNode: (pos) => {
      return get().addCanvasNode({
        type: "sticky",
        title: "New Idea",
        text: "Click to edit this canvas card...",
        x: pos?.x ?? 160 + Math.round(Math.random() * 160),
        y: pos?.y ?? 160 + Math.round(Math.random() * 120),
        w: 260,
        h: 140,
      });
    },

    addNoteCard: (noteId, pos) => {
      return get().addCanvasNode({
        type: "note",
        noteId,
        x: pos?.x ?? 120 + Math.round(Math.random() * 200),
        y: pos?.y ?? 120 + Math.round(Math.random() * 140),
        w: 340,
        h: 220,
      });
    },

    updateStickyNode: (id, text) => {
      get().updateCanvasNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, text } : n)));
    },

    updateStickyTitle: (id, title) => {
      get().updateCanvasNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, title } : n)));
    },

    deleteCanvasNode: (id) => {
      get().deleteCanvasSelection([id]);
    },

    deleteCanvasSelection: (nodeIds, edgeIds = []) => {
      if (nodeIds.length === 0 && edgeIds.length === 0) return;
      get().pushCanvasHistory();
      const nodeSet = new Set(nodeIds);
      const edgeSet = new Set(edgeIds);
      set((s) => {
        const nextNodes = s.canvasNodes.filter((n) => !nodeSet.has(n.id) || n.locked);
        const removedIds = new Set(
          s.canvasNodes.filter((n) => nodeSet.has(n.id) && !n.locked).map((n) => n.id)
        );
        const nextEdges = s.canvasEdges.filter(
          (e) => !edgeSet.has(e.id) && !removedIds.has(e.from) && !removedIds.has(e.to)
        );
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                nodes: nextNodes,
                edges: nextEdges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
        return {
          canvasNodes: nextNodes,
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    duplicateCanvasNodes: (nodeIds) => {
      const nodeSet = new Set(nodeIds);
      const sources = get().canvasNodes.filter((n) => nodeSet.has(n.id));
      if (sources.length === 0) return [];
      get().pushCanvasHistory();
      const idMap = new Map<string, string>();
      const copies: CanvasNode[] = sources.map((n) => {
        const newId = uid("CN");
        idMap.set(n.id, newId);
        return { ...n, id: newId, x: n.x + 28, y: n.y + 28, locked: false };
      });
      const edgeCopies: CanvasEdge[] = get()
        .canvasEdges.filter((e) => idMap.has(e.from) && idMap.has(e.to))
        .map((e) => ({
          ...e,
          id: uid("CE"),
          from: idMap.get(e.from)!,
          to: idMap.get(e.to)!,
        }));
      set((s) => {
        const nextNodes = [...s.canvasNodes, ...copies];
        const nextEdges = [...s.canvasEdges, ...edgeCopies];
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                nodes: nextNodes,
                edges: nextEdges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
        return {
          canvasNodes: nextNodes,
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return copies.map((c) => c.id);
    },

    promoteStickyToNote: (nodeId) => {
      const node = get().canvasNodes.find((n) => n.id === nodeId && n.type === "sticky");
      if (!node) return;
      const newNoteId = get().createNote("Inbox", node.title || "Canvas Note", false, "backlog");
      get().updateNote(newNoteId, { body: node.text || "" });
      get().updateCanvasNodes(
        (nodes) =>
          nodes.map((n) =>
            n.id === nodeId
              ? { ...n, type: "note", noteId: newNoteId, w: Math.max(n.w, 320), h: Math.max(n.h, 200) }
              : n
          ),
        true
      );
    },

    addCanvasEdge: (from, to, label = "", opts) => {
      if (from === to) return null;
      const exists = get().canvasEdges.some((e) => e.from === from && e.to === to);
      if (exists) return null;
      get().pushCanvasHistory();
      const id = uid("CE");
      const edge: CanvasEdge = {
        id,
        from,
        to,
        label,
        routing: opts?.routing ?? "curve",
        startMarker: opts?.startMarker ?? "none",
        endMarker: opts?.endMarker ?? "arrow",
      };
      set((s) => {
        const nextEdges = [...s.canvasEdges, edge];
        const nextBoards = s.canvasBoards.map((b) =>
          b.id === s.activeCanvasBoardId
            ? {
                ...b,
                edges: nextEdges,
                updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
              }
            : b
        );
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
        return {
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return id;
    },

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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, id);
        return {
          canvasBoards: nextBoards,
          activeCanvasBoardId: id,
          canvasNodes: [],
          canvasEdges: [],
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
        };
      });
      persistActiveWorkspaceSnapshot(get());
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
        return { canvasBoards: nextBoards };
      });
      persistActiveWorkspaceSnapshot(get());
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
        scheduleDiskBoardsSave(s.diskVaultPath, remaining, nextId);
        return {
          canvasBoards: remaining,
          activeCanvasBoardId: nextId,
          canvasNodes: activeBoard.nodes,
          canvasEdges: activeBoard.edges,
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },
  };
}
