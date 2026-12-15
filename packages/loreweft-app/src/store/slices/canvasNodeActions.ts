import type { CanvasEdge, CanvasNode } from "../../types/vault.ts";
import { nextPostResetTimestamp, uid } from "../vaultHelpers.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createCanvasNodeActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "addStickyNode" | "addNoteCard" | "updateStickyNode" | "updateStickyTitle" | "deleteCanvasNode" | "deleteCanvasSelection" | "duplicateCanvasNodes" | "promoteStickyToNote" | "addCanvasEdge"> {

  return {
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return {
          canvasNodes: nextNodes,
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get(), true);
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return {
          canvasNodes: nextNodes,
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get(), true);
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
        scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return {
          canvasEdges: nextEdges,
          canvasBoards: nextBoards,
        };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
      return id;
    },

  };
}
