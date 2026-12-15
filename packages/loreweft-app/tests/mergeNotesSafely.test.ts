import test from "node:test";
import assert from "node:assert/strict";
import {
  computeNoteContentDigest,
  getEncryptedBlobFilename,
  getWorkspaceSnapshotFilename,
  mergeNotesSafely,
  pullVaultFromDrive,
  pushVaultSnapshotToDrive,
} from "../src/lib/gdriveSync.ts";
import { mergeCanvasBoardsSafely, mergeCollectionsSafely } from "../src/store/vaultHelpers.ts";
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

test("mergeNotesSafely auto-merges metadata-only differences (pinned, tags) without conflict or duplicate", () => {
  const lastSyncedAt = 1000;
  const local = [makeNote({ id: "n1", pinned: true, tags: ["b", "a"], updatedAt: 1500 })];
  const remote = [makeNote({ id: "n1", pinned: false, tags: ["a", "c"], updatedAt: 1600 })];

  const { merged, conflictCount, conflicts } = mergeNotesSafely(local, remote, lastSyncedAt);
  assert.equal(conflictCount, 0);
  assert.equal(conflicts.length, 0);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.pinned, false);
  assert.deepEqual(merged[0]?.tags.sort(), ["a", "b", "c"]);
});

test("mergeNotesSafely flags unbaselined prefix/suffix differences as conflict so deletions are not undone", () => {
  const local = [makeNote({ id: "n_ext", body: "Initial paragraph", updatedAt: 1500 })];
  const remote = [makeNote({ id: "n_ext", body: "Initial paragraph\n\nAppended from phone", updatedAt: 1600 })];

  const { merged, conflictCount, conflicts } = mergeNotesSafely(local, remote, null, {}, null, {});
  assert.equal(conflictCount, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(merged.length, 1);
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

test("mergeNotesSafely uses baseNoteHashes to prevent mtime/clock-skew false conflicts and lost edits", () => {
  const baseNote = makeNote({ id: "n_hash", body: "Initial", updatedAt: 1000 });
  const baseHashes = { [baseNote.id]: computeNoteContentDigest(baseNote) };

  // Local mtime bumped (5000) without content change; remote modified with earlier wall clock (2000)
  const localUnchanged = [makeNote({ id: "n_hash", body: "Initial", updatedAt: 5000 })];
  const remoteModified = [makeNote({ id: "n_hash", body: "Remote Edit", updatedAt: 2000 })];
  const resRemoteWins = mergeNotesSafely(localUnchanged, remoteModified, 1000, {}, null, baseHashes);
  assert.equal(resRemoteWins.conflictCount, 0);
  assert.equal(resRemoteWins.merged.length, 1);
  assert.equal(resRemoteWins.merged[0]?.body, "Remote Edit");

  // Local edited with skewed older clock (900), remote unchanged with newer clock (5000)
  const localModified = [makeNote({ id: "n_hash", body: "Local Offline Edit", updatedAt: 900 })];
  const remoteUnchanged = [makeNote({ id: "n_hash", body: "Initial", updatedAt: 5000 })];
  const resLocalWins = mergeNotesSafely(localModified, remoteUnchanged, 1000, {}, null, baseHashes);
  assert.equal(resLocalWins.conflictCount, 0);
  assert.equal(resLocalWins.merged.length, 1);
  assert.equal(resLocalWins.merged[0]?.body, "Local Offline Edit");
});

test("Knowledge Drive filenames are isolated and ETag If-Match 412 returns conflict instead of overwriting", async () => {
  assert.equal(getWorkspaceSnapshotFilename("ws_1"), "atlas-knowledge-ws-ws_1.enc.json");
  assert.equal(getEncryptedBlobFilename("ABCD"), "atlas-knowledge-blob-abcd.enc");

  const origFetch = globalThis.fetch;
  let sentIfMatch: string | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/drive/v3/files?") && url.includes("application%2Fvnd.google-apps.folder")) {
      return new Response(JSON.stringify({ files: [{ id: "atlas-folder" }] }), { status: 200 });
    }
    if (url.includes("/drive/v3/files?")) {
      return new Response(
        JSON.stringify({ files: [{ id: "snap-1", modifiedTime: "2026-12-07T00:00:00Z" }] }),
        { status: 200 }
      );
    }
    if (url.includes("alt=media")) {
      return new Response(
        JSON.stringify({ version: 1, alg: "NONE", payload: { notes: [] }, updatedAt: 100 }),
        { status: 200, headers: { etag: '"etag-v1"' } }
      );
    }
    if (url.includes("/upload/drive/v3/files/") && method === "PATCH") {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      sentIfMatch = headers["If-Match"] ?? null;
      return new Response("Precondition Failed", { status: 412 });
    }
    return new Response("unhandled", { status: 500 });
  }) as typeof fetch;

  try {
    const pulled = await pullVaultFromDrive<{ notes: unknown[] }>("tok", "", "ws_1");
    assert.equal(pulled?.etag, '"etag-v1"');

    const pushed = await pushVaultSnapshotToDrive(
      "tok",
      { version: 1, alg: "NONE", payload: { notes: [] }, updatedAt: 200 },
      "ws_1",
      { expectedEtag: pulled?.etag }
    );
    assert.equal(sentIfMatch, '"etag-v1"');
    assert.equal(pushed.conflict, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("mergeCanvasBoardsSafely merges distinct nodes and mergeCollectionsSafely respects updatedAt", () => {
  const localBoards = [
    {
      id: "board_main",
      name: "Main Canvas",
      nodes: [{ id: "node-local", type: "text" as const, x: 10, y: 10, w: 100, h: 50, text: "A" }],
      edges: [],
      updatedAt: 1000,
    },
  ];
  const remoteBoards = [
    {
      id: "board_main",
      name: "Main Canvas",
      nodes: [{ id: "node-remote", type: "text" as const, x: 50, y: 50, w: 100, h: 50, text: "B" }],
      edges: [],
      updatedAt: 2000,
    },
  ];
  const mergedBoards = mergeCanvasBoardsSafely(localBoards, remoteBoards);
  assert.equal(mergedBoards[0]?.nodes.length, 2);

  const mergedCols = mergeCollectionsSafely(
    [{ id: "c1", name: "Newer Local", viewMode: "table", updatedAt: 5000 }],
    [{ id: "c1", name: "Older Remote", viewMode: "kanban", updatedAt: 2000 }]
  );
  assert.equal(mergedCols[0]?.name, "Newer Local");
});

test("mergeNotesSafely surfaces in-place conflict on unbaselined divergent edits without duplicating notes", () => {
  const local = [makeNote({ id: "shared-id", body: "Local unsynced body", updatedAt: 1000 })];
  const remote = [makeNote({ id: "shared-id", body: "Remote body", updatedAt: 2000 })];

  const { merged, conflictCount, conflicts } = mergeNotesSafely(local, remote, null, {}, null, {});
  assert.equal(conflictCount, 1);
  assert.equal(merged.length, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0]?.localNote.body, "Local unsynced body");
  assert.equal(conflicts[0]?.remoteNote.body, "Remote body");
  assert.ok(conflicts[0]?.mergedSuggestion.body.includes("Local unsynced body"));
  assert.ok(conflicts[0]?.mergedSuggestion.body.includes("Remote body"));
});
