import test from "node:test";
import assert from "node:assert/strict";
import { createBlankSnapshot, mergeSnapshots3Way, type TesseraItem } from "../src/index.ts";

function makeItem(id: string, title: string, updatedAt: number, extra: Partial<TesseraItem> = {}): TesseraItem {
  return {
    id,
    key: `TS-${id}`,
    workspaceId: "ws_1",
    type: "task",
    title,
    body: "",
    status: "todo",
    priority: "normal",
    estimatedMin: 25,
    loggedMin: 0,
    loggedSec: 0,
    tags: [],
    subtasks: [],
    createdAt: 1000,
    updatedAt,
    ...extra,
  };
}

test("mergeSnapshots3Way with null base respects tombstones and same-ms deletions across entities", () => {
  const local = {
    ...createBlankSnapshot(),
    items: [
      makeItem("item_1", "Deleted locally", 2000, { deletedAt: 2000 }),
      makeItem("item_2", "Active", 1500),
    ],
    workspaces: [
      { id: "ws_1", name: "Default", color: "#fff", updatedAt: 1000 },
      { id: "ws_2", name: "Keep", color: "#000", updatedAt: 2000 },
    ],
    boardTabs: [{ id: "bt_1", name: "Tab", filter: "all", workspaceId: "ws_1", updatedAt: 2000 }],
    updatedAt: 2000,
  };

  const remote = {
    ...createBlankSnapshot(),
    items: [
      makeItem("item_1", "Deleted locally", 1000),
      makeItem("item_2", "Active", 1500),
    ],
    workspaces: [
      { id: "ws_1", name: "Default", color: "#fff", updatedAt: 1000 },
      { id: "ws_2", name: "Keep", color: "#000", updatedAt: 2000, deletedAt: 2000 },
    ],
    boardTabs: [{ id: "bt_1", name: "Tab", filter: "all", workspaceId: "ws_1", updatedAt: 2000, deletedAt: 2000 }],
    updatedAt: 2000,
  };

  const { merged } = mergeSnapshots3Way(null, local as never, remote as never, "auto");
  const item1 = merged.items.find((i) => i.id === "item_1");
  assert.ok(item1?.deletedAt, "tombstoned item must not be resurrected");

  const ws2 = merged.workspaces.find((w) => w.id === "ws_2") as { deletedAt?: number } | undefined;
  assert.equal(ws2?.deletedAt, 2000, "same-ms workspace tombstone must win over non-deleted");

  const bt1 = merged.boardTabs?.find((t) => t.id === "bt_1") as { deletedAt?: number } | undefined;
  assert.equal(bt1?.deletedAt, 2000, "same-ms boardTab tombstone must win over non-deleted");
});

test("mergeSnapshots3Way with base prevents skewed-clock remote from resurrecting local deletion", () => {
  const baseItem = makeItem("item_skew", "Task", 5000);
  const base = { ...createBlankSnapshot(), items: [baseItem], updatedAt: 5000 };
  // Local deleted at t=3000 (clock behind remote's 5000)
  const local = {
    ...createBlankSnapshot(),
    items: [makeItem("item_skew", "Task", 3000, { deletedAt: 3000 })],
    updatedAt: 3000,
  };
  // Remote unchanged relative to base (still has skewed updatedAt=5000)
  const remote = {
    ...createBlankSnapshot(),
    items: [baseItem],
    updatedAt: 5000,
  };

  const { merged } = mergeSnapshots3Way(base as never, local as never, remote as never, "auto");
  const res = merged.items.find((i) => i.id === "item_skew");
  assert.equal(res?.deletedAt, 3000, "3-way base must let local deletion win despite remote clock skew");
});
