import test from "node:test";
import assert from "node:assert/strict";
import { Schema, Slice } from "@tiptap/pm/model";
import {
  clearDirtyNoteIfNotNewer,
  reconcileNotesWithDirtyJournal,
  recordDirtyNote,
} from "../src/store/dirtyNoteJournal.ts";
import {
  clearDirtyExtrasFieldIfNotNewer,
  reconcileExtrasWithDirtyJournal,
  recordDirtyBoards,
  recordDirtyCheckpoints,
  recordDirtyCollections,
} from "../src/store/dirtyWorkspaceExtrasJournal.ts";
import { serializeSliceToPlainText } from "../src/components/editor/clipboardSerializer.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";
import { EMPTY_TASK_SENTINEL, preprocessEmptyTaskItems } from "../src/lib/markdownHtmlHelpers.ts";
import { markdownToEditorHtml } from "../src/lib/markdownToEditorHtml.ts";
import type { VaultNote } from "../src/types/vault.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
}

function makeNote(overrides: Partial<VaultNote> = {}): VaultNote {
  return {
    id: "n1",
    folder: "Inbox",
    title: "Draft",
    status: "backlog",
    tags: [],
    body: "Initial",
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

test("dirtyNoteJournal recovers newer edits, ignores older entries, and preserves concurrent updates on clear", () => {
  const storage = makeMemoryStorage();
  const newer = makeNote({ id: "n1", body: "Latest unsaved typing", updatedAt: 2500 });
  recordDirtyNote("ws1", newer, storage);

  const loadedOlder = [makeNote({ id: "n1", body: "Stale disk", updatedAt: 1500 })];
  const recovered = reconcileNotesWithDirtyJournal("ws1", loadedOlder, null, storage);
  assert.equal(recovered.recoveredNotes.length, 1);
  assert.equal(recovered.notes[0].body, "Latest unsaved typing");

  // Clearing with an older timestamp must NOT wipe the newer journal entry
  clearDirtyNoteIfNotNewer("ws1", "n1", 2000, storage);
  const stillThere = reconcileNotesWithDirtyJournal("ws1", loadedOlder, null, storage);
  assert.equal(stillThere.recoveredNotes.length, 1);

  // Clearing with matching timestamp removes it
  clearDirtyNoteIfNotNewer("ws1", "n1", 2500, storage);
  const cleared = reconcileNotesWithDirtyJournal("ws1", [newer], null, storage);
  assert.equal(cleared.recoveredNotes.length, 0);

  // Entries older than resetAt are ignored
  recordDirtyNote("ws1", makeNote({ id: "n2", body: "Pre-reset", updatedAt: 3000 }), storage);
  const postReset = reconcileNotesWithDirtyJournal("ws1", [], 4000, storage);
  assert.equal(postReset.notes.length, 0);
});

test("serializeSliceToPlainText preserves ordered list numbering, bullets, task checkboxes, and blank spacing", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "inline*" },
      heading: { group: "block", attrs: { level: { default: 1 } }, content: "inline*" },
      orderedList: { group: "block", attrs: { start: { default: 1 } }, content: "listItem+" },
      bulletList: { group: "block", content: "listItem+" },
      listItem: { content: "paragraph block*" },
      taskList: { group: "block", content: "taskItem+" },
      taskItem: { attrs: { checked: { default: false } }, content: "paragraph block*" },
      text: { group: "inline" },
      hardBreak: { inline: true, group: "inline", selectable: false },
    },
  });

  const doc = schema.node("doc", null, [
    schema.node("heading", { level: 1 }, [schema.text("Checklist")]),
    schema.node("orderedList", { start: 1 }, [
      schema.node("listItem", null, [
        schema.node("paragraph", null, [schema.text("First step")]),
        schema.node("orderedList", { start: 1 }, [
          schema.node("listItem", null, [schema.node("paragraph", null, [schema.text("Sub step A")])]),
        ]),
      ]),
      schema.node("listItem", null, [schema.node("paragraph", null, [schema.text("Second step")])]),
    ]),
    schema.node("paragraph", null, []),
    schema.node("taskList", null, [
      schema.node("taskItem", { checked: true }, [schema.node("paragraph", null, [schema.text("Done item")])]),
      schema.node("taskItem", { checked: false }, [schema.node("paragraph", null, [schema.text("Open item")])]),
    ]),
  ]);

  const plain = serializeSliceToPlainText(new Slice(doc.content, 0, 0));
  assert.equal(
    plain,
    [
      "Checklist",
      "1. First step\n   1. Sub step A\n2. Second step",
      "",
      "- [x] Done item\n- [ ] Open item",
    ].join("\n\n")
  );
});

test("Markdown round-trip preserves soft line breaks and interior blank paragraphs", () => {
  const md = editorJsonToMarkdown({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "Line one" }, { type: "hardBreak" }, { type: "text", text: "Line two" }],
      },
      { type: "paragraph", content: [] },
      { type: "paragraph", content: [{ type: "text", text: "After gap" }] },
    ],
  });
  assert.equal(md, "Line one  \nLine two\n\n<br>\n\nAfter gap");

  const html = markdownToEditorHtml("Line one\nLine two\n\n<br>\n\nAfter gap");
  assert.ok(html.includes("<br>"));
  assert.ok(html.includes("<p></p>"));
});

test("empty and trailing GFM checkboxes emit checkbox inputs while ignoring fenced code blocks", () => {
  const src = "- [x] \n- [x]\n- [ ] \n- [X] Done\n\n```\n- [ ] code\n```\n\n> [!note] Callout\n> - [x]";
  const pre = preprocessEmptyTaskItems(src);
  assert.ok(pre.includes(`- [x] ${EMPTY_TASK_SENTINEL}`));
  assert.ok(pre.includes("```\n- [ ] code\n```"));

  const html = markdownToEditorHtml(src);
  assert.equal(html.includes(EMPTY_TASK_SENTINEL), false);
  const checkboxCount = html.match(/type="checkbox"/g)?.length ?? 0;
  assert.equal(checkboxCount, 5);
  assert.ok(html.includes("<code>- [ ] code"));
});

test("dirtyWorkspaceExtrasJournal recovers newer boards/collections/checkpoints and ignores pre-reset entries", () => {
  const storage = makeMemoryStorage();
  const baseBoard = {
    id: "b1",
    name: "Main",
    nodes: [],
    edges: [],
    createdAt: 1000,
    updatedAt: 1000,
  };
  const baseCol = {
    id: "c1",
    name: "Saved",
    rules: [],
    sort: "updated_desc" as const,
    view: "table" as const,
    visibleColumns: [],
    groupBy: null,
    createdAt: 1000,
    updatedAt: 1000,
  };
  const baseCp = {
    id: "cp1",
    noteId: "n1",
    label: "Snapshot",
    body: "Body",
    createdAt: 2500,
  };

  recordDirtyBoards("ws1", [{ ...baseBoard, name: "Latest Board", updatedAt: 2500 }], "b1", 2500, storage);
  recordDirtyCollections("ws1", [{ ...baseCol, name: "Latest Col", updatedAt: 2500 }], 2500, storage);
  recordDirtyCheckpoints("ws1", [baseCp], 2500, storage);

  const recovered = reconcileExtrasWithDirtyJournal(
    "ws1",
    {
      boards: [{ ...baseBoard, updatedAt: 1500 }],
      activeBoardId: "b1",
      collections: [{ ...baseCol, updatedAt: 1500 }],
      checkpoints: [],
    },
    null,
    storage
  );
  assert.equal(recovered.recoveredBoards, true);
  assert.equal(recovered.recoveredCollections, true);
  assert.equal(recovered.recoveredCheckpoints, true);
  assert.equal(recovered.boards[0].name, "Latest Board");
  assert.equal(recovered.collections[0].name, "Latest Col");
  assert.equal(recovered.checkpoints.length, 1);

  // Older clear must not erase newer journal entry
  clearDirtyExtrasFieldIfNotNewer("ws1", "boards", 2000, storage);
  const afterStaleClear = reconcileExtrasWithDirtyJournal(
    "ws1",
    {
      boards: [baseBoard],
      activeBoardId: "b1",
      collections: [baseCol],
      checkpoints: [],
    },
    null,
    storage
  );
  assert.equal(afterStaleClear.boards[0].name, "Latest Board");

  // Pre-reset entries must be ignored
  const afterReset = reconcileExtrasWithDirtyJournal(
    "ws1",
    {
      boards: [baseBoard],
      activeBoardId: "b1",
      collections: [baseCol],
      checkpoints: [],
    },
    3000,
    storage
  );
  assert.equal(afterReset.recoveredBoards, false);
  assert.equal(afterReset.recoveredCollections, false);
  assert.equal(afterReset.recoveredCheckpoints, false);
  assert.equal(afterReset.boards[0].name, "Main");
});
