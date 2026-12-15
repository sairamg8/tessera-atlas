import test from "node:test";
import assert from "node:assert/strict";
import {
  clearDirtyWorkspaceJournal,
  readDirtyNoteJournal,
  recordDirtyNote,
} from "../src/store/dirtyNoteJournal.ts";
import {
  clearDirtyWorkspaceExtrasJournal,
  readDirtyExtrasJournal,
  reconcileAttachmentPinsWithDirtyJournal,
  recordDirtyAttachmentsMeta,
  recordDirtyBoards,
} from "../src/store/dirtyWorkspaceExtrasJournal.ts";
import {
  flushAllPendingWrites,
  noteWriteChains,
  scheduleDiskAttachmentsMetaSave,
  scheduleDiskNoteSave,
} from "../src/store/vaultPersistence.ts";
import type { VaultAttachment, VaultNote, WorkspaceSnapshotData } from "../src/types/vault.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test("same-ms journal-clear edge preserves newer same-millisecond note and extras edits", () => {
  const storage = makeMemoryStorage();
  const sameTs = 1_700_000_000_500;

  const savedV1: VaultNote = {
    id: "n_same_ms",
    folder: "Inbox",
    title: "Same MS",
    status: "backlog",
    tags: [],
    body: "v1-saved",
    createdAt: sameTs - 100,
    updatedAt: sameTs,
  };
  const dirtyV2: VaultNote = { ...savedV1, body: "v2-typed-same-ms" };

  recordDirtyNote("ws_ms", dirtyV2, storage);
  // Snapshot with v1 at exact same updatedAt must NOT clear v2
  clearDirtyWorkspaceJournal("ws_ms", sameTs, storage, [savedV1]);
  const afterMismatch = readDirtyNoteJournal("ws_ms", storage);
  assert.equal(afterMismatch["n_same_ms"]?.body, "v2-typed-same-ms");

  // Snapshot with matching v2 at same updatedAt DOES clear it
  clearDirtyWorkspaceJournal("ws_ms", sameTs, storage, [dirtyV2]);
  assert.equal(readDirtyNoteJournal("ws_ms", storage)["n_same_ms"], undefined);

  // Same-ms check for boards in dirtyWorkspaceExtrasJournal
  const b1 = [{ id: "b1", name: "Board v1", nodes: [], edges: [], updatedAt: sameTs }];
  const b2 = [{ id: "b1", name: "Board v2", nodes: [], edges: [], updatedAt: sameTs }];
  recordDirtyBoards("ws_ms", b2, "b1", sameTs, storage);

  const snapWithB1 = {
    workspaceId: "ws_ms",
    updatedAt: sameTs,
    notes: [],
    folders: [],
    canvasBoards: b1,
    activeCanvasBoardId: "b1",
    savedCollections: [],
    checkpoints: [],
    attachments: [],
  } as unknown as WorkspaceSnapshotData;

  clearDirtyWorkspaceExtrasJournal("ws_ms", sameTs, storage, snapWithB1);
  assert.equal(readDirtyExtrasJournal("ws_ms", storage).boards?.boards[0]?.name, "Board v2");

  const snapWithB2 = { ...snapWithB1, canvasBoards: b2 };
  clearDirtyWorkspaceExtrasJournal("ws_ms", sameTs, storage, snapWithB2);
  assert.equal(readDirtyExtrasJournal("ws_ms", storage).boards, undefined);
});

test("attachmentsMeta journal recovers pin state after crash and immediate option flushes synchronously", async () => {
  const storage = makeMemoryStorage();
  const att: VaultAttachment = {
    id: "a1",
    name: "spec.png",
    relPath: "Assets/spec.png",
    mime: "image/png",
    size: 128,
    hash: "abc",
    createdAt: 1000,
    pinned: false,
    pinUpdatedAt: 1000,
  };
  const pinnedAtt: VaultAttachment = { ...att, pinned: true, pinUpdatedAt: 2000 };

  recordDirtyAttachmentsMeta("ws_att", [pinnedAtt], 2000, storage);
  const rec = reconcileAttachmentPinsWithDirtyJournal("ws_att", [att], null, storage);
  assert.equal(rec.recoveredAttachmentsMeta, true);
  assert.equal(rec.attachments[0]?.pinned, true);
  assert.equal(rec.attachments[0]?.pinUpdatedAt, 2000);

  // Verify scheduleDiskAttachmentsMetaSave with immediate:true invokes without 200ms wait
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const prevWindow = g.window;
  let savedMetaCalls = 0;
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        if (cmd === "vault_save_attachments_meta") savedMetaCalls += 1;
        return null;
      },
    },
    dispatchEvent: () => true,
  };
  try {
    scheduleDiskAttachmentsMetaSave("/tmp/atlas-audit-vault-att", [pinnedAtt], { immediate: true });
    await flushAllPendingWrites();
    assert.equal(savedMetaCalls, 1);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test("noteWriteChains is pruned after disk note write settles", async () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const prevWindow = g.window;
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: async () => "Inbox/Pruned.md",
    },
    dispatchEvent: () => true,
  };
  try {
    scheduleDiskNoteSave(
      "/tmp/atlas-audit-vault-prune",
      {
        id: "n_prune_1",
        folder: "Inbox",
        title: "Pruned",
        status: "backlog",
        tags: [],
        body: "hello",
        createdAt: 1000,
        updatedAt: 2000,
      },
      { immediate: true }
    );
    await flushAllPendingWrites();
    assert.equal(noteWriteChains.size, 0);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});
