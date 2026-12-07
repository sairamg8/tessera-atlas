import test from "node:test";
import assert from "node:assert/strict";
import { mergeNotesSafely } from "../src/lib/gdriveSync.ts";
import type { VaultNote } from "../src/types/vault.ts";

function makeNote(overrides: Partial<VaultNote> = {}): VaultNote {
  return {
    id: "n1",
    folder: "Inbox",
    title: "Test Note",
    status: "backlog",
    tags: ["tag1"],
    body: "Body content",
    createdAt: 1000,
    updatedAt: 1000,
    favorite: false,
    pinned: false,
    ...overrides,
  };
}

test("mergeNotesSafely treats pinned difference as content difference (creates conflict when both changed)", () => {
  const lastSyncedAt = 1000;
  const local = [makeNote({ id: "n1", pinned: true, updatedAt: 1500 })];
  const remote = [makeNote({ id: "n1", pinned: false, updatedAt: 1600 })];

  const { merged, conflictCount } = mergeNotesSafely(local, remote, lastSyncedAt);
  assert.equal(conflictCount, 1);
  assert.equal(merged.length, 2);
  const primary = merged.find((n) => n.id === "n1");
  const conflict = merged.find((n) => n.id !== "n1");
  assert.equal(primary?.pinned, false);
  assert.equal(conflict?.pinned, true);
  assert.ok(conflict?.tags.includes("sync-conflict"));
});

test("mergeNotesSafely picks newer pinned state when only one side changed after lastSyncedAt", () => {
  const lastSyncedAt = 1000;
  const local = [makeNote({ id: "n1", pinned: true, updatedAt: 1500 })];
  const remote = [makeNote({ id: "n1", pinned: false, updatedAt: 900 })];

  const res = mergeNotesSafely(local, remote, lastSyncedAt);
  assert.equal(res.conflictCount, 0);
  assert.equal(res.merged.length, 1);
  assert.equal(res.merged[0].pinned, true);

  const localOlder = [makeNote({ id: "n1", pinned: false, updatedAt: 900 })];
  const remoteNewer = [makeNote({ id: "n1", pinned: true, updatedAt: 1500 })];
  const res2 = mergeNotesSafely(localOlder, remoteNewer, lastSyncedAt);
  assert.equal(res2.conflictCount, 0);
  assert.equal(res2.merged.length, 1);
  assert.equal(res2.merged[0].pinned, true);
});

test("mergeNotesSafely skips deleted tombstones and pre-reset notes while keeping post-reset notes", () => {
  const remote = [
    makeNote({ id: "deleted_old", updatedAt: 900 }),
    makeNote({ id: "pre_reset", updatedAt: 1000 }),
    makeNote({ id: "post_reset", updatedAt: 1200 }),
  ];

  const { merged } = mergeNotesSafely(
    [],
    remote,
    800,
    { deleted_old: 950 },
    1000
  );

  assert.deepEqual(
    merged.map((n) => n.id),
    ["post_reset"]
  );
});
