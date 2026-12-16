import { test } from "node:test";
import assert from "node:assert/strict";
import { makeNoteWhiteboard } from "../src/store/slices/noteWhiteboardActions.ts";
import {
  dropNoteWhiteboards,
  leaveTrashedNoteWhiteboard,
  syncNoteWhiteboardName,
  visibleCanvasBoards,
} from "../src/store/slices/noteWhiteboardLifecycle.ts";
import type { CanvasBoard, VaultNote } from "../src/types/vault.ts";
import type { VaultGet } from "../src/store/vaultTypes.ts";

const plain: CanvasBoard = { id: "board_main", name: "Main Canvas", nodes: [], edges: [], updatedAt: 1 };
const note = (id: string, trashedAt: number | null = null) => ({ id, trashedAt }) as unknown as VaultNote;

/** A minimal store: just the fields the lifecycle helpers read, plus spies on the two actions they call. */
function fakeStore(boards: CanvasBoard[], notes: VaultNote[], activeCanvasBoardId: string) {
  const calls = { renamed: [] as [string, string][], switched: [] as string[] };
  const state = {
    canvasBoards: boards,
    notes,
    activeCanvasBoardId,
    renameCanvasBoard: (id: string, name: string) => calls.renamed.push([id, name]),
    switchCanvasBoard: (id: string) => calls.switched.push(id),
  };
  return { get: (() => state) as unknown as VaultGet, calls };
}

test("renaming a note renames its whiteboard while the board keeps its default name", () => {
  const board = makeNoteWhiteboard("N1", "Roadmap", 1);
  const { get, calls } = fakeStore([plain, board], [note("N1")], plain.id);
  syncNoteWhiteboardName(get, "N1", "Roadmap 2027");
  assert.deepEqual(calls.renamed, [[board.id, "Roadmap 2027 · Whiteboard"]]);
});

test("a whiteboard the user renamed by hand keeps its own name", () => {
  const board = { ...makeNoteWhiteboard("N1", "Roadmap", 1), name: "Planning wall" };
  const { get, calls } = fakeStore([board], [note("N1")], board.id);
  syncNoteWhiteboardName(get, "N1", "Roadmap 2027");
  assert.deepEqual(calls.renamed, []);
});

test("an untitled note's whiteboard is renamed when the note gets its first title", () => {
  const board = makeNoteWhiteboard("N1", "", 1);
  const { get, calls } = fakeStore([board], [note("N1")], board.id);
  syncNoteWhiteboardName(get, "N1", "Ideas");
  assert.deepEqual(calls.renamed, [[board.id, "Ideas · Whiteboard"]]);
});

test("a rename committed after the title was already saved still renames the board", () => {
  // The title field saves each keystroke, so at commit the note title is already new.
  const board = makeNoteWhiteboard("N1", "Untitled", 1);
  const { get, calls } = fakeStore([board], [note("N1")], board.id);
  syncNoteWhiteboardName(get, "N1", "WB rename check");
  assert.deepEqual(calls.renamed, [[board.id, "WB rename check · Whiteboard"]]);
});

test("renaming a note with no whiteboard changes no board", () => {
  const { get, calls } = fakeStore([plain], [note("N1")], plain.id);
  syncNoteWhiteboardName(get, "N1", "B");
  assert.deepEqual(calls.renamed, []);
});

test("board pickers hide a whiteboard while its note is in Trash, and show it again on restore", () => {
  const board = makeNoteWhiteboard("N1", "A", 1);
  assert.deepEqual(visibleCanvasBoards([plain, board], [note("N1", 5)]).map((b) => b.id), [plain.id]);
  assert.deepEqual(visibleCanvasBoards([plain, board], [note("N1")]).map((b) => b.id), [plain.id, board.id]);
});

test("a whiteboard whose note no longer exists is hidden too", () => {
  const board = makeNoteWhiteboard("GONE", "A", 1);
  assert.deepEqual(visibleCanvasBoards([plain, board], []).map((b) => b.id), [plain.id]);
});

test("trashing the note whose whiteboard is open moves the canvas to another visible board", () => {
  const board = makeNoteWhiteboard("N1", "A", 1);
  const other = makeNoteWhiteboard("N2", "B", 1);
  const { get, calls } = fakeStore([board, other, plain], [note("N1", 5), note("N2", 9)], board.id);
  leaveTrashedNoteWhiteboard(get, "N1");
  assert.deepEqual(calls.switched, [plain.id], "skips N2's board: its note is trashed too");
});

test("trashing a note leaves the canvas alone when another board is open", () => {
  const board = makeNoteWhiteboard("N1", "A", 1);
  const { get, calls } = fakeStore([board, plain], [note("N1", 5)], plain.id);
  leaveTrashedNoteWhiteboard(get, "N1");
  assert.deepEqual(calls.switched, []);
});

test("permanent delete drops the deleted notes' whiteboards and keeps every other board", () => {
  const a = makeNoteWhiteboard("N1", "A", 1);
  const b = makeNoteWhiteboard("N2", "B", 1);
  assert.deepEqual(dropNoteWhiteboards([plain, a, b], new Set(["N1"])).map((x) => x.id), [plain.id, b.id]);
});

test("permanent delete never leaves the canvas with zero boards", () => {
  const a = makeNoteWhiteboard("N1", "A", 1);
  assert.deepEqual(dropNoteWhiteboards([a], new Set(["N1"])), [a]);
});
