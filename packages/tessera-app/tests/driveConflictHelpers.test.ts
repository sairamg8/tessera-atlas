import assert from "node:assert/strict";
import test from "node:test";
import { createInitialSnapshot, mergeSnapshots3Way, type SyncConflict } from "@tessera/core";
import { buildConflictBaseSnapshot, upsertItemInBaseSnapshot } from "../src/hooks/driveConflictHelpers.ts";

test("buildConflictBaseSnapshot advances non-conflicting items while holding conflicted items at prior base", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const local = structuredClone(base);
  const remote = structuredClone(base);

  const conflictId = base.items[0].id;
  const cleanId = base.items[1].id;

  local.items[0] = { ...local.items[0], title: "Local edit 1", updatedAt: base.updatedAt + 100 };
  remote.items[0] = { ...remote.items[0], title: "Remote edit 1", updatedAt: base.updatedAt + 200 };
  remote.items[1] = { ...remote.items[1], title: "Remote edit 2", updatedAt: base.updatedAt + 200 };

  const firstMerge = mergeSnapshots3Way(base, local, remote, "prompt");
  assert.equal(firstMerge.conflicts.length, 1);
  assert.equal(firstMerge.merged.items.find((i) => i.id === cleanId)?.title, "Remote edit 2");

  const nextBase = buildConflictBaseSnapshot(base, remote, firstMerge.conflicts);
  assert.ok(nextBase);
  assert.equal(nextBase.items.find((i) => i.id === cleanId)?.title, "Remote edit 2");
  assert.equal(nextBase.items.find((i) => i.id === conflictId)?.title, base.items[0].title);

  // If user closes modal without resolving conflictId, non-conflicting item stays synced while conflictId still prompts
  const secondMerge = mergeSnapshots3Way(nextBase, firstMerge.merged, remote, "prompt");
  assert.equal(secondMerge.conflicts.length, 1);
  assert.equal(secondMerge.conflicts[0].itemId, conflictId);
  assert.equal(secondMerge.merged.items.find((i) => i.id === cleanId)?.title, "Remote edit 2");
});

test("upsertItemInBaseSnapshot inserts new remote item when absent from prior base", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const newRemoteItem = { ...base.items[0], id: "new-both-sides", key: "TES-999", title: "Remote copy" };
  const conflict: SyncConflict = {
    itemId: newRemoteItem.id,
    itemKey: newRemoteItem.key,
    itemTitle: newRemoteItem.title,
    localItem: { ...newRemoteItem, title: "Local copy" },
    remoteItem: newRemoteItem
  };
  const baseWithoutNew = buildConflictBaseSnapshot(base, { ...base, items: [...base.items, newRemoteItem] }, [conflict]);
  assert.equal(baseWithoutNew?.items.some((i) => i.id === "new-both-sides"), false);

  const updatedBase = upsertItemInBaseSnapshot(baseWithoutNew, newRemoteItem.id, newRemoteItem);
  assert.equal(updatedBase?.items.find((i) => i.id === "new-both-sides")?.title, "Remote copy");
});
