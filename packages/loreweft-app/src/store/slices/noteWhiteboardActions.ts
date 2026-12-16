/**
 * Page <-> Whiteboard for one note (AFFiNE's Page / Edgeless switch).
 *
 * A note's whiteboard is an ordinary canvas board tagged with `noteId`. It is
 * created the first time the note is opened as a whiteboard and holds the note
 * itself as a live, editable note card, so the page text and the whiteboard are
 * the same note. Everything else about boards (disk save, Drive sync, export)
 * works unchanged because the board is a normal CanvasBoard.
 */
import type { CanvasBoard, CanvasNode, NoteMode } from "../../types/vault.ts";
import { nextPostResetTimestamp, uid } from "../vaultHelpers.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskBoardsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export const NOTE_CARD_SIZE = { w: 460, h: 340 } as const;

export function findNoteWhiteboard(boards: CanvasBoard[], noteId: string): CanvasBoard | undefined {
  return boards.find((b) => b.noteId === noteId);
}

export function whiteboardNameFor(title: string): string {
  return `${title.trim() || "Untitled"} · Whiteboard`;
}

export function makeNoteWhiteboard(noteId: string, title: string, ts: number): CanvasBoard {
  const card: CanvasNode = {
    id: uid("CN"),
    type: "note",
    noteId,
    x: 0,
    y: 0,
    w: NOTE_CARD_SIZE.w,
    h: NOTE_CARD_SIZE.h,
  };
  return { id: uid("BRD"), name: whiteboardNameFor(title), noteId, nodes: [card], edges: [], updatedAt: ts };
}

export function createNoteWhiteboardActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "openNoteWhiteboard" | "openNotePage" | "toggleNoteMode" | "setNewNoteMode"> {
  return {
    openNoteWhiteboard: (noteId) => {
      const note = get().notes.find((n) => n.id === noteId && !n.trashedAt);
      if (!note) return;
      let board = findNoteWhiteboard(get().canvasBoards, noteId);
      if (!board) {
        const created = makeNoteWhiteboard(noteId, note.title, nextPostResetTimestamp(get().resetAt));
        board = created;
        set((s) => {
          const nextBoards = [...s.canvasBoards, created];
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, created.id, {
            workspaceId: s.activeWorkspaceId,
            immediate: true,
          });
          return { canvasBoards: nextBoards };
        });
        get().markDirty();
      }
      get().switchCanvasBoard(board.id);
      set((s) => ({
        activeNoteId: noteId,
        lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: noteId },
        activeMode: "canvas",
      }));
      persistActiveWorkspaceSnapshot(get(), true);
    },

    openNotePage: (noteId) => {
      const note = get().notes.find((n) => n.id === noteId && !n.trashedAt);
      if (!note) return;
      get().setActiveNote(noteId, true);
    },

    toggleNoteMode: () => {
      const s = get();
      if (s.activeMode === "page" && s.activeNoteId) {
        s.openNoteWhiteboard(s.activeNoteId);
        return;
      }
      if (s.activeMode === "canvas") {
        const board = s.canvasBoards.find((b) => b.id === s.activeCanvasBoardId);
        if (board?.noteId) s.openNotePage(board.noteId);
      }
    },

    setNewNoteMode: (mode: NoteMode) => set({ newNoteMode: mode }),
  };
}
