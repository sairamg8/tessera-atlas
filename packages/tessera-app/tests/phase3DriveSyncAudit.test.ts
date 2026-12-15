import test from "node:test";
import assert from "node:assert/strict";
import { createInitialSnapshot, mergeSnapshots3Way, type PersistedSyncState, type TesseraSnapshot } from "@tessera/core";
import { syncWithGoogleDrive } from "../src/services/driveSync.ts";
import { upsertItemInBaseSnapshot } from "../src/hooks/driveConflictHelpers.ts";

test("syncWithGoogleDrive aborts without partial upload when OAuth expires mid-sync and refresh fails", async () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const local: TesseraSnapshot = structuredClone(base);
  local.items[0] = { ...local.items[0], title: "Edited locally", updatedAt: local.updatedAt + 10 };
  const syncState: PersistedSyncState = {
    deviceId: "dev_1",
    localSeq: 2,
    lastSyncedSeq: 1,
    lastSyncedFileId: "drive-file",
    lastSyncedRevId: "rev-1",
    baseSnapshot: base,
  };

  let uploadAttempted = false;
  let headChecks = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/files?")) {
      return new Response(JSON.stringify({ files: [{ id: "drive-file", headRevisionId: "rev-1" }] }), { status: 200 });
    }
    if (url.includes("alt=media")) {
      return new Response(JSON.stringify(base), { status: 200, headers: { etag: "etag-1" } });
    }
    if (url.includes("upload/drive")) {
      uploadAttempted = true;
      return new Response("unauthorized", { status: 401 });
    }
    headChecks += 1;
    if (headChecks === 1) {
      return new Response(JSON.stringify({ headRevisionId: "rev-1" }), { status: 200 });
    }
    // Token expires right before upload revision check
    return new Response("unauthorized", { status: 401 });
  }) as typeof fetch;

  try {
    await assert.rejects(
      syncWithGoogleDrive({
        local,
        syncState,
        accessToken: "expiring-tok",
        onRefreshToken: async () => null,
      }),
      /Drive revision check failed \(401\)|401|unauthorized/i
    );
    assert.equal(uploadAttempted, false, "must not attempt snapshot upload when token refresh fails");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("ConflictResolverModal baseSnapshot update prevents conflict loop on next 3-way merge", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const local = structuredClone(base);
  const remote = structuredClone(base);
  local.items[0] = { ...local.items[0], title: "Local Title", updatedAt: 2000 };
  remote.items[0] = { ...remote.items[0], title: "Remote Title", updatedAt: 2500 };

  const first = mergeSnapshots3Way(base, local, remote, "prompt");
  assert.equal(first.conflicts.length, 1);

  // User chooses "Keep Local" (as ConflictOverlay does)
  const resolvedLocal = structuredClone(first.merged);
  resolvedLocal.items = resolvedLocal.items.map((it) =>
    it.id === first.conflicts[0].itemId ? { ...first.conflicts[0].localItem, updatedAt: 3000 } : it
  );
  const nextBase = upsertItemInBaseSnapshot(
    base,
    first.conflicts[0].itemId,
    first.conflicts[0].remoteItem
  );

  // Next sync with unchanged remote must produce 0 conflicts and fast-forward local choice
  const second = mergeSnapshots3Way(nextBase, resolvedLocal, remote, "prompt");
  assert.equal(second.conflicts.length, 0);
  assert.equal(second.merged.items[0].title, "Local Title");
});
