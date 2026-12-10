import assert from "node:assert/strict";
import test from "node:test";
import { createInitialSnapshot, type PersistedSyncState } from "@tessera/core";
import {
  reconcileHydratedSnapshot,
  reconcilePersistedSnapshots,
  shouldHydrateSnapshot,
  shouldHydrateSyncState
} from "../src/hooks/persistenceHydration.ts";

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

test("reconcileHydratedSnapshot merges in-flight mount edits with persisted IDB/native data instead of dropping offline notes", () => {
  const persisted = createInitialSnapshot(1_700_000_000_000);
  const earlyMountEditSnap = createInitialSnapshot(1_800_000_000_000);
  const template = persisted.items[0]!;
  persisted.items = [
    ...persisted.items,
    { ...template, id: "offline-idb-note", key: "TES-88", title: "Saved Offline", createdAt: 1_700_000_000_500, updatedAt: 1_700_000_000_500 }
  ];
  earlyMountEditSnap.items = [
    { ...template, id: "early-mount-note", key: "TES-89", title: "Created Before Hydration Finished", createdAt: 1_800_000_000_500, updatedAt: 1_800_000_000_500 }
  ];

  const reconciled = reconcileHydratedSnapshot(earlyMountEditSnap, persisted, false, 3, 2);
  assert.ok(reconciled);
  const ids = reconciled.items.map((i) => i.id);
  assert.ok(ids.includes("offline-idb-note"));
  assert.ok(ids.includes("early-mount-note"));
});

test("reconcilePersistedSnapshots and reconcileHydratedSnapshot preserve unsynced items across native, IDB, and localStorage tiers", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const template = base.items[0]!;
  const nativeSnap = {
    ...base,
    updatedAt: 1_700_000_001_000,
    items: [{ ...template, id: "native-only", key: "TES-101", title: "Native Only", updatedAt: 1_700_000_001_000 }]
  };
  const idbSnap = {
    ...base,
    updatedAt: 1_700_000_002_000,
    items: [{ ...template, id: "idb-only", key: "TES-102", title: "IDB Only", updatedAt: 1_700_000_002_000 }]
  };
  const mergedPersisted = reconcilePersistedSnapshots(nativeSnap, idbSnap);
  assert.ok(mergedPersisted);
  const persistedIds = mergedPersisted.items.map((i) => i.id);
  assert.ok(persistedIds.includes("native-only"));
  assert.ok(persistedIds.includes("idb-only"));

  const localSnap = {
    ...base,
    updatedAt: 1_700_000_000_500,
    items: [{ ...template, id: "local-only", key: "TES-103", title: "Local Only", updatedAt: 1_700_000_000_500 }]
  };
  const finalSnap = reconcileHydratedSnapshot(localSnap, mergedPersisted, true, 0, 0);
  assert.ok(finalSnap);
  const finalIds = finalSnap.items.map((i) => i.id);
  assert.ok(finalIds.includes("native-only"));
  assert.ok(finalIds.includes("idb-only"));
  assert.ok(finalIds.includes("local-only"));
});
