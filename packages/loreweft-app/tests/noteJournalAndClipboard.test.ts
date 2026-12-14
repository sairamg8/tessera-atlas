import test from "node:test";
import assert from "node:assert/strict";
import { Schema, Slice } from "@tiptap/pm/model";
import {
  clearDirtyNoteIfNotNewer,
  reconcileNotesWithDirtyJournal,
  recordDirtyNote,
} from "../src/store/dirtyNoteJournal.ts";
import { serializeSliceToPlainText } from "../src/components/editor/clipboardSerializer.ts";
import { editorJsonToMarkdown } from "../src/lib/editorJsonToMarkdown.ts";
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
