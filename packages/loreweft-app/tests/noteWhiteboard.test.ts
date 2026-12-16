import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findNoteWhiteboard,
  makeNoteWhiteboard,
  NOTE_CARD_SIZE,
  whiteboardNameFor,
} from "../src/store/slices/noteWhiteboardActions.ts";
import type { CanvasBoard } from "../src/types/vault.ts";

test("a note's whiteboard holds the note itself as a live card", () => {
  const board = makeNoteWhiteboard("N1", "Roadmap", 1000);
  assert.equal(board.noteId, "N1");
  assert.equal(board.name, "Roadmap · Whiteboard");
  assert.equal(board.updatedAt, 1000);
  assert.equal(board.nodes.length, 1);
  assert.deepEqual(
    { type: board.nodes[0].type, noteId: board.nodes[0].noteId, w: board.nodes[0].w, h: board.nodes[0].h },
    { type: "note", noteId: "N1", w: NOTE_CARD_SIZE.w, h: NOTE_CARD_SIZE.h }
  );
  assert.deepEqual(board.edges, []);
});

test("untitled notes still get a readable whiteboard name", () => {
  assert.equal(whiteboardNameFor("   "), "Untitled · Whiteboard");
});

test("findNoteWhiteboard only matches boards tagged with that note", () => {
  const plain: CanvasBoard = { id: "board_main", name: "Main Canvas", nodes: [], edges: [], updatedAt: 1 };
  const mine = makeNoteWhiteboard("N1", "A", 2);
  const other = makeNoteWhiteboard("N2", "B", 3);
  const boards = [plain, other, mine];
  assert.equal(findNoteWhiteboard(boards, "N1")?.id, mine.id);
  assert.equal(findNoteWhiteboard(boards, "N3"), undefined);
});

test("the note link survives the JSON round trip boards take to disk and Drive", () => {
  const board = makeNoteWhiteboard("N9", "Z", 5);
  const back = JSON.parse(JSON.stringify([board])) as CanvasBoard[];
  assert.equal(findNoteWhiteboard(back, "N9")?.id, board.id);
});
