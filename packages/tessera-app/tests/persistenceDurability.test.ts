import test from "node:test";
import assert from "node:assert/strict";
import type { TesseraItem } from "@tessera/core";
import {
  clearZenDraftJournal,
  loadZenDraftJournal,
  saveZenDraftJournal,
} from "../src/services/zenDraftJournal.ts";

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

function makeItem(id = "item_1", title = "Draft Task"): TesseraItem {
  return {
    id,
    title,
    body: "- [x] Pending check",
    kind: "task",
    status: "todo",
    priority: "normal",
    tags: ["focus"],
    estimatedMin: 25,
    loggedMin: 0,
    loggedSec: 0,
    subtasks: [],
    createdAt: 1000,
    updatedAt: 2000,
  };
}

test("zenDraftJournal saves, loads, and selectively clears drafts by itemId", () => {
  const storage = makeMemoryStorage();
  const draft = makeItem("task_a", "Unsaved Edit");

  saveZenDraftJournal(
    {
      itemId: "task_a",
      isNew: false,
      draft,
      tagInput: "urgent",
      updatedAt: 5000,
    },
    storage
  );

  const loaded = loadZenDraftJournal(storage);
  assert.ok(loaded);
  assert.equal(loaded.itemId, "task_a");
  assert.equal(loaded.isNew, false);
  assert.equal(loaded.tagInput, "urgent");
  assert.equal(loaded.draft.title, "Unsaved Edit");
  assert.equal(loaded.updatedAt, 5000);

  // Clearing a different itemId preserves task_a
  clearZenDraftJournal("task_b", storage);
  assert.ok(loadZenDraftJournal(storage));

  // Clearing matching itemId removes it
  clearZenDraftJournal("task_a", storage);
  assert.equal(loadZenDraftJournal(storage), null);
});
