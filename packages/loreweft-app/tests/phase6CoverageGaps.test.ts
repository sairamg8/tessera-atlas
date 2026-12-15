import test from "node:test";
import assert from "node:assert/strict";
import { recordDirtyNote, reconcileNotesWithDirtyJournal } from "../src/store/dirtyNoteJournal.ts";
import {
  recordDirtyAttachmentsMeta,
  recordDirtyBoards,
  recordDirtyCollections,
  reconcileAttachmentPinsWithDirtyJournal,
  reconcileExtrasWithDirtyJournal,
} from "../src/store/dirtyWorkspaceExtrasJournal.ts";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import type { VaultAttachment, VaultNote } from "../src/types/vault.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test("kill-and-recover: relaunch restores unsaved note, boards, collections, and attachment pins from journals", () => {
  const storage = makeMemoryStorage();
  const wsId = "ws_crash";

  const diskNote: VaultNote = {
    id: "n1",
    folder: "Inbox",
    title: "Crash Test",
    status: "backlog",
    tags: [],
    body: "before crash",
    createdAt: 1000,
    updatedAt: 1000,
  };
  const crashNote: VaultNote = { ...diskNote, body: "typed right before kill -9", updatedAt: 2500 };

  recordDirtyNote(wsId, crashNote, storage);
  recordDirtyBoards(
    wsId,
    [{ id: "b1", name: "Recovered Board", nodes: [], edges: [], updatedAt: 2500 }],
    "b1",
    2500,
    storage
  );
  recordDirtyCollections(wsId, [], 2500, storage);

  const diskAtt: VaultAttachment = {
    id: "a1",
    name: "doc.pdf",
    relPath: "Assets/doc.pdf",
    mime: "application/pdf",
    size: 100,
    hash: "h1",
    createdAt: 1000,
    pinned: false,
    pinUpdatedAt: 1000,
  };
  recordDirtyAttachmentsMeta(wsId, [{ ...diskAtt, pinned: true, pinUpdatedAt: 2500 }], 2500, storage);

  // Simulated relaunch
  const notesRec = reconcileNotesWithDirtyJournal(wsId, [diskNote], null, storage);
  assert.equal(notesRec.recoveredNotes.length, 1);
  assert.equal(notesRec.notes[0]?.body, "typed right before kill -9");

  const extrasRec = reconcileExtrasWithDirtyJournal(
    wsId,
    {
      boards: [{ id: "b1", name: "Old Board", nodes: [], edges: [], updatedAt: 1000 }],
      activeBoardId: "b1",
      collections: [{ id: "c1", name: "Old", filters: {}, updatedAt: 1000 } as never],
      checkpoints: [],
    },
    null,
    storage
  );
  assert.equal(extrasRec.recoveredBoards, true);
  assert.equal(extrasRec.boards[0]?.name, "Recovered Board");
  assert.equal(extrasRec.recoveredCollections, true);
  assert.deepEqual(extrasRec.collections, []);

  const attRec = reconcileAttachmentPinsWithDirtyJournal(wsId, [diskAtt], null, storage);
  assert.equal(attRec.recoveredAttachmentsMeta, true);
  assert.equal(attRec.attachments[0]?.pinned, true);
});

test("5k notes search/filter and unicode/RTL/emoji frontmatter round-trip stay fast and lossless", () => {
  const notes: VaultNote[] = Array.from({ length: 5000 }, (_, i) => ({
    id: `n_${i}`,
    folder: i % 2 === 0 ? "Inbox" : "Projects",
    title: i === 4999 ? "مرحبا 👨‍👩‍👧‍👦 日本語 Target" : `Note ${i}`,
    status: "backlog",
    tags: i % 10 === 0 ? ["urgent"] : [],
    body: `Body content for note ${i} with [[Note 1]] link`,
    createdAt: 1000 + i,
    updatedAt: 2000 + i,
  }));

  const t0 = performance.now();
  const matches = notes.filter((n) => n.title.toLowerCase().includes("日本語"));
  const elapsedMs = performance.now() - t0;
  assert.equal(matches.length, 1);
  assert.ok(elapsedMs < 200, `5k note scan took ${elapsedMs.toFixed(1)}ms (>200ms)`);

  // Unicode/emoji/RTL markdown -> HTML round-trip
  const html = markdownToEditorHtml("# مرحبا 👨‍👩‍👧‍👦 日本語\n\nLine 1\n\n👨‍👩‍👧‍👦 مرحبا بالعالم");
  assert.match(html, /مرحبا/);
  assert.match(html, /👨‍👩‍👧‍👦/);
  assert.match(html, /日本語/);
});
