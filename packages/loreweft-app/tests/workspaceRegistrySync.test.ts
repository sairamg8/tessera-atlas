import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeWorkspaceRegistries,
  type RemoteWorkspaceEntry,
} from "../src/store/slices/syncWorkspaceRegistry.ts";
import type { WorkspaceRecord } from "../src/types/vault.ts";

function makeLocalWs(overrides: Partial<WorkspaceRecord> = {}): WorkspaceRecord {
  return {
    id: "ws_default",
    name: "Personal Lore",
    icon: "🧭",
    accentColor: "#d49b54",
    storageKind: "browser-local",
    path: null,
    attachmentsDir: "Assets",
    pinned: true,
    createdAt: 1000,
    lastOpenedAt: 1000,
    ...overrides,
  };
}

function makeRemoteWs(overrides: Partial<RemoteWorkspaceEntry> = {}): RemoteWorkspaceEntry {
  return {
    id: "ws_default",
    name: "Personal Lore",
    icon: "🧭",
    accentColor: "#d49b54",
    attachmentsDir: "Assets",
    pinned: true,
    createdAt: 1000,
    updatedAt: 0,
    deletedAt: null,
    ...overrides,
  };
}

test("discovers new remote workspace and flags local-only workspace for push", () => {
  const local = [
    makeLocalWs({ id: "ws_default" }),
    makeLocalWs({ id: "ws_local_new", name: "Local Notes", createdAt: 2000, updatedAt: 2000 }),
  ];
  const remote = [
    makeRemoteWs({ id: "ws_default" }),
    makeRemoteWs({ id: "ws_remote_new", name: "Work Vault", icon: "💼", createdAt: 3000, updatedAt: 3000 }),
  ];

  const res = mergeWorkspaceRegistries(local, {}, remote);
  assert.equal(res.toMaterialize.length, 1);
  assert.equal(res.toMaterialize[0].id, "ws_remote_new");
  assert.equal(res.toMaterialize[0].name, "Work Vault");
  assert.equal(res.needsPush, true);
  assert.ok(res.mergedRemoteEntries.some((e) => e.id === "ws_local_new"));
  assert.ok(res.mergedRemoteEntries.some((e) => e.id === "ws_remote_new"));
});

test("remote explicit updatedAt wins over untouched fresh default workspace", () => {
  const freshLocalDefault = makeLocalWs({
    id: "ws_default",
    name: "Personal Lore",
    createdAt: 99999,
    updatedAt: undefined,
  });
  const remoteRenamed = makeRemoteWs({
    id: "ws_default",
    name: "Main Brain",
    icon: "🧠",
    createdAt: 1000,
    updatedAt: 5000,
  });

  const res = mergeWorkspaceRegistries([freshLocalDefault], {}, [remoteRenamed]);
  assert.equal(res.toUpdateLocal.length, 1);
  assert.equal(res.toUpdateLocal[0].id, "ws_default");
  assert.equal(res.toUpdateLocal[0].patch.name, "Main Brain");
  assert.equal(res.toUpdateLocal[0].patch.icon, "🧠");
  assert.equal(res.needsPush, false);
});

test("propagates workspace deletions via tombstones and never deletes last surviving workspace", () => {
  const local = [
    makeLocalWs({ id: "ws_default", updatedAt: 1000 }),
    makeLocalWs({ id: "ws_work", name: "Work", updatedAt: 2000 }),
  ];
  const remote = [
    makeRemoteWs({ id: "ws_default", updatedAt: 1000 }),
    makeRemoteWs({ id: "ws_work", name: "Work", updatedAt: 3000, deletedAt: 3000 }),
  ];

  const res = mergeWorkspaceRegistries(local, {}, remote);
  assert.deepEqual(res.toRemoveLocal, ["ws_work"]);
  assert.equal(res.mergedDeleted["ws_work"], 3000);

  // Guard: if all local workspaces are marked deleted remotely, keep at least 1 alive
  const allDeletedRes = mergeWorkspaceRegistries(
    [makeLocalWs({ id: "ws_default", updatedAt: 1000 })],
    {},
    [makeRemoteWs({ id: "ws_default", updatedAt: 5000, deletedAt: 5000 })]
  );
  assert.deepEqual(allDeletedRes.toRemoveLocal, []);
});

test("local deletion tombstone wins over older remote workspace and pushes to Drive", () => {
  const local = [makeLocalWs({ id: "ws_default", updatedAt: 1000 })];
  const remote = [
    makeRemoteWs({ id: "ws_default", updatedAt: 1000 }),
    makeRemoteWs({ id: "ws_old", name: "Old", createdAt: 1000, updatedAt: 2000 }),
  ];

  const res = mergeWorkspaceRegistries(local, { ws_old: 4000 }, remote);
  assert.equal(res.toMaterialize.length, 0);
  assert.equal(res.needsPush, true);
  const oldEntry = res.mergedRemoteEntries.find((e) => e.id === "ws_old");
  assert.equal(oldEntry?.deletedAt, 4000);
});
