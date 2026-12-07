import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeAttachmentPins,
  mergeWorkspaceManifestRecord,
} from "../src/store/vaultHelpers.ts";
import type { VaultAttachment, WorkspaceRecord } from "../src/types/vault.ts";

function makeAtt(overrides: Partial<VaultAttachment> = {}): VaultAttachment {
  return {
    hash: "abc123",
    relPath: "Assets/diagram.png",
    fileName: "diagram.png",
    mimeType: "image/png",
    sizeBytes: 128,
    createdAt: 1000,
    ...overrides,
  };
}

test("mergeAttachmentPins supports two-way pin and unpin via pinUpdatedAt LWW", () => {
  // Remote pins an attachment -> local picks up pin + timestamp
  const res1 = mergeAttachmentPins(
    [makeAtt({ pinned: false, pinUpdatedAt: 1000 })],
    [makeAtt({ pinned: true, pinUpdatedAt: 2000 })]
  );
  assert.equal(res1[0].pinned, true);
  assert.equal(res1[0].pinUpdatedAt, 2000);

  // Remote unpins an attachment later -> local unpins cleanly
  const res2 = mergeAttachmentPins(
    [makeAtt({ pinned: true, pinUpdatedAt: 2000 })],
    [makeAtt({ pinned: false, pinUpdatedAt: 3000 })]
  );
  assert.equal(res2[0].pinned, false);
  assert.equal(res2[0].pinUpdatedAt, 3000);

  // Local unpin is newer than remote pin -> local unpin wins
  const res3 = mergeAttachmentPins(
    [makeAtt({ pinned: false, pinUpdatedAt: 4000 })],
    [makeAtt({ pinned: true, pinUpdatedAt: 2500 })]
  );
  assert.equal(res3[0].pinned, false);
  assert.equal(res3[0].pinUpdatedAt, 4000);
});

test("mergeAttachmentPins lets explicit pinUpdatedAt override legacy timestamp-less state, with OR fallback only when neither has timestamp", () => {
  // Explicit unpin supersedes legacy pinned: true without pinUpdatedAt
  const resExplicit = mergeAttachmentPins(
    [makeAtt({ pinned: false, pinUpdatedAt: 5000 })],
    [makeAtt({ pinned: true })]
  );
  assert.equal(resExplicit[0].pinned, false);
  assert.equal(resExplicit[0].pinUpdatedAt, 5000);

  // Remote explicit unpin supersedes local legacy pinned: true
  const resRemoteExplicit = mergeAttachmentPins(
    [makeAtt({ pinned: true })],
    [makeAtt({ pinned: false, pinUpdatedAt: 5000 })]
  );
  assert.equal(resRemoteExplicit[0].pinned, false);
  assert.equal(resRemoteExplicit[0].pinUpdatedAt, 5000);

  // Neither has pinUpdatedAt -> legacy OR fallback preserves pinned: true
  const resLegacy = mergeAttachmentPins(
    [makeAtt({ pinned: false })],
    [makeAtt({ pinned: true })]
  );
  assert.equal(resLegacy[0].pinned, true);
  assert.equal(resLegacy[0].pinUpdatedAt, undefined);
});

test("mergeAttachmentPins falls back to hash matching when relPath differs", () => {
  const res = mergeAttachmentPins(
    [makeAtt({ hash: "hash_xyz", relPath: "Media/pic.png", pinned: false, pinUpdatedAt: 1000 })],
    [makeAtt({ hash: "hash_xyz", relPath: "Assets/pic.png", pinned: true, pinUpdatedAt: 2500 })]
  );
  assert.equal(res[0].relPath, "Media/pic.png");
  assert.equal(res[0].pinned, true);
  assert.equal(res[0].pinUpdatedAt, 2500);
});

test("mergeWorkspaceManifestRecord merges deletedNotes, resetAt, and lastSyncedAt from manifestJson", () => {
  const target: WorkspaceRecord = {
    id: "ws_1",
    name: "Vault",
    icon: "🧭",
    accentColor: "#d49b54",
    storageKind: "local-folder",
    path: "/tmp/vault",
    attachmentsDir: "Assets",
    pinned: false,
    createdAt: 1000,
    lastOpenedAt: 2000,
    deletedNotes: { n1: 3000, n2: 4000 },
    resetAt: 3500,
    lastSyncedAt: 3200,
  };
  const manifestJson = JSON.stringify({
    deletedNotes: { n1: 5000, n3: 4500 },
    resetAt: 5100,
    lastSyncedAt: 4800,
  });

  const merged = mergeWorkspaceManifestRecord(target, manifestJson);
  assert.deepEqual(merged.deletedNotes, { n1: 5000, n2: 4000, n3: 4500 });
  assert.equal(merged.resetAt, 5100);
  assert.equal(merged.lastSyncedAt, 4800);
});
