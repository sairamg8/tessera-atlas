/**
 * Keeps a note's whiteboard (a CanvasBoard tagged `noteId`) in step with the
 * note itself:
 *
 * - rename: the board's name follows the note's title, unless the user gave
 *   the board a name of their own (its name no longer matches the default);
 * - trash: the board is hidden from board pickers while its note is in Trash,
 *   and the canvas leaves it if it was open, so restoring the note brings the
 *   board back untouched;
 * - permanent delete / empty Trash: the board is removed with its note, so no
 *   empty orphan board is left behind.
 */
import type { CanvasBoard, VaultNote } from "../../types/vault.ts";
import type { VaultGet } from "../vaultTypes.ts";
import { findNoteWhiteboard, whiteboardNameFor } from "./noteWhiteboardActions.ts";

const DEFAULT_NAME_SUFFIX = whiteboardNameFor("x").slice(1);

/**
 * Rename the note's whiteboard to match the note's title, if the board still
 * has a default name ("<title> · Whiteboard"). The old title is not used: the
 * title field saves on every keystroke, so by the time a rename is committed
 * the note already holds the new title.
 */
export function syncNoteWhiteboardName(get: VaultGet, noteId: string, newTitle: string): void {
  const board = findNoteWhiteboard(get().canvasBoards, noteId);
  if (!board || !board.name.endsWith(DEFAULT_NAME_SUFFIX)) return;
  const nextName = whiteboardNameFor(newTitle);
  if (nextName === board.name) return;
  get().renameCanvasBoard(board.id, nextName);
}

/** Boards to offer in board pickers: a note's whiteboard is hidden while its note is trashed or gone. */
export function visibleCanvasBoards(boards: CanvasBoard[], notes: VaultNote[]): CanvasBoard[] {
  if (!boards.some((b) => b.noteId)) return boards;
  const live = new Set(notes.filter((n) => !n.trashedAt).map((n) => n.id));
  return boards.filter((b) => !b.noteId || live.has(b.noteId));
}

/** After a note goes to Trash: if its whiteboard is the open board, move the canvas to another visible board. */
export function leaveTrashedNoteWhiteboard(get: VaultGet, noteId: string): void {
  const s = get();
  const active = s.canvasBoards.find((b) => b.id === s.activeCanvasBoardId);
  if (!active || active.noteId !== noteId) return;
  const fallback = visibleCanvasBoards(s.canvasBoards, s.notes).find((b) => b.id !== active.id);
  if (fallback) s.switchCanvasBoard(fallback.id);
}

/**
 * Drop the whiteboards of permanently deleted notes. Never returns an empty
 * list: if every board would go, the input is returned unchanged so the
 * canvas always has a board.
 */
export function dropNoteWhiteboards(boards: CanvasBoard[], deletedNoteIds: Set<string>): CanvasBoard[] {
  const remaining = boards.filter((b) => !b.noteId || !deletedNoteIds.has(b.noteId));
  return remaining.length > 0 ? remaining : boards;
}
