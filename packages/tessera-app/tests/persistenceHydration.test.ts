import assert from "node:assert/strict";
import test from "node:test";
import { createInitialSnapshot, type PersistedSyncState } from "@tessera/core";
import { shouldHydrateSnapshot, shouldHydrateSyncState } from "../src/hooks/persistenceHydration.ts";

function makeSync(overrides: Partial<PersistedSyncState> = {}): PersistedSyncState {
  return {
    deviceId: "dev-1",
    localSeq: 3,
    lastSyncedSeq: 2,
    lastSyncedFileId: "file-1",
    lastSyncedRevId: "rev-1",
    baseSnapshot: null,
    ...overrides
  };
}

test("shouldHydrateSyncState accepts Drive sync progress from IDB when localSeq is equal", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const current = makeSync({ localSeq: 5, lastSyncedSeq: 4, lastSyncedRevId: null, baseSnapshot: null });
  const idbSync = makeSync({ localSeq: 5, lastSyncedSeq: 5, lastSyncedRevId: "rev-9", baseSnapshot: base });
  assert.equal(shouldHydrateSyncState(current, idbSync, 5), true);
});

test("shouldHydrateSyncState preserves in-flight mount edits when localSeq advanced", () => {
  const current = makeSync({ localSeq: 6, lastSyncedSeq: 4 });
  const idbSync = makeSync({ localSeq: 5, lastSyncedSeq: 5 });
  assert.equal(shouldHydrateSyncState(current, idbSync, 5), false);
});

test("shouldHydrateSnapshot prefers older IDB snapshot over fallback seed when localStorage had no snapshot", () => {
  const fallbackSeed = createInitialSnapshot(1_800_000_000_000);
  const olderIdb = createInitialSnapshot(1_700_000_000_000);
  assert.equal(shouldHydrateSnapshot(fallbackSeed, olderIdb, false, 0, 0), true);
  assert.equal(shouldHydrateSnapshot(fallbackSeed, olderIdb, true, 0, 0), false);
});

test("shouldHydrateSnapshot prefers newer IDB snapshot when localStorage had stale snapshot, unless edited during mount", () => {
  const staleLocal = createInitialSnapshot(1_700_000_000_000);
  const newerIdb = createInitialSnapshot(1_750_000_000_000);
  assert.equal(shouldHydrateSnapshot(staleLocal, newerIdb, true, 2, 2), true);
  assert.equal(shouldHydrateSnapshot(staleLocal, newerIdb, true, 3, 2), false);
});
