import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "zustand/vanilla";
import {
  getWorkspaceSnapshotFilename,
  packVaultEnvelope,
  unpackVaultEnvelope,
} from "../src/lib/gdriveSync.ts";
import { idbPutWorkspace, idbPutWorkspaceRecord, idbSaveAttachmentAtExactPath } from "../src/lib/indexedDbStorage.ts";
import { createAttachmentsSlice } from "../src/store/slices/attachmentsSlice.ts";
import { createSyncSlice } from "../src/store/slices/syncSlice.ts";
import { createWorkspaceSlice } from "../src/store/slices/workspaceSlice.ts";
import {
  flushAllPendingWrites,
} from "../src/store/vaultPersistence.ts";
import { DEFAULT_TYPOGRAPHY, DEFAULT_WORKSPACE, makeDefaultBoard, makeDefaultCollections } from "../src/store/vaultConstants.ts";
import type { SyncPayload, VaultStore } from "../src/store/vaultTypes.ts";
import type { VaultAttachment, VaultNote, WorkspaceRecord } from "../src/types/vault.ts";

let activeMockDb: { onclose?: () => void } | null = null;

function installMemoryIndexedDb() {
  if (activeMockDb?.onclose) {
    activeMockDb.onclose();
    activeMockDb = null;
  }
  const stores: Record<string, Map<string, Record<string, unknown>>> = {
    workspaces: new Map(),
    registry: new Map(),
    blobs: new Map(),
  };

  function makeReq<T>(getter: () => T): IDBRequest<T> {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try {
        req.result = getter();
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === "function") (req.onerror as () => void)();
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  const fakeIdb = {
    open() {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const db = {
        objectStoreNames: { contains: (n: string) => n in stores },
        createObjectStore: (n: string) => {
          if (!stores[n]) stores[n] = new Map();
          return { createIndex: () => {} };
        },
        transaction(storeNames: string | string[]) {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore(name: string) {
              const map = stores[name] ?? new Map();
              const keyField =
                name === "workspaces" ? "workspaceId" : name === "registry" ? "id" : "key";
              return {
                get: (k: string) => makeReq(() => map.get(k)),
                getAll: () => makeReq(() => Array.from(map.values())),
                put: (val: Record<string, unknown>) => {
                  map.set(String(val[keyField]), val);
                  return makeReq(() => val[keyField]);
                },
                delete: (k: string) => {
                  map.delete(String(k));
                  return makeReq(() => undefined);
                },
                index: (idxName: string) => ({
                  getAll: (q: unknown) =>
                    makeReq(() => {
                      const list = Array.from(map.values());
                      if (idxName === "by_workspace") {
                        return list.filter((r) => r.workspaceId === q);
                      }
                      if (idxName === "by_ws_hash" && Array.isArray(q)) {
                        return list.filter((r) => r.workspaceId === q[0] && r.hash === q[1]);
                      }
                      return [];
                    }),
                  getAllKeys: (wsId: string) =>
                    makeReq(() =>
                      Array.from(map.entries())
                        .filter(([, r]) => r.workspaceId === wsId)
                        .map(([k]) => k)
                    ),
                }),
              };
            },
          };
          void names;
          setTimeout(() => {
            if (typeof tx.oncomplete === "function") (tx.oncomplete as () => void)();
          }, 0);
          return tx;
        },
      };
      queueMicrotask(() => {
        activeMockDb = db as unknown as { onclose?: () => void };
        req.result = db;
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  (globalThis as unknown as { indexedDB: unknown }).indexedDB = fakeIdb;
  return stores;
}

function installDriveMock(initialFiles: Record<string, { body: string; modifiedTime: string }> = {}) {
  const files = new Map<string, { id: string; name: string; body: string; modifiedTime: string }>();
  let seq = 1;
  for (const [name, entry] of Object.entries(initialFiles)) {
    files.set(name, { id: `file_${seq++}`, name, body: entry.body, modifiedTime: entry.modifiedTime });
  }

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.includes("/drive/v3/files?")) {
      const u = new URL(url);
      const q = decodeURIComponent(u.searchParams.get("q") ?? "");
      if (q.includes("mimeType='application/vnd.google-apps.folder'")) {
        return new Response(JSON.stringify({ files: [{ id: "folder_loreweft" }] }), { status: 200 });
      }
      const match = q.match(/name='([^']+)'/);
      const name = match?.[1] ?? "";
      const found = files.get(name);
      return new Response(
        JSON.stringify({
          files: found ? [{ id: found.id, modifiedTime: found.modifiedTime }] : [],
        }),
        { status: 200 }
      );
    }

    if (url.includes("/drive/v3/files/") && url.includes("alt=media")) {
      const fileId = url.split("/drive/v3/files/")[1].split("?")[0];
      const found = Array.from(files.values()).find((f) => f.id === fileId);
      if (!found) return new Response("Not found", { status: 404 });
      return new Response(found.body, { status: 200 });
    }

    if (url.includes("/upload/drive/v3/files/") && method === "PATCH") {
      const fileId = url.split("/upload/drive/v3/files/")[1].split("?")[0];
      const found = Array.from(files.values()).find((f) => f.id === fileId);
      if (!found) return new Response("Not found", { status: 404 });
      found.body = String(init?.body ?? "");
      found.modifiedTime = new Date(Date.now() + seq++ * 1000).toISOString();
      return new Response(JSON.stringify({ id: found.id, modifiedTime: found.modifiedTime }), {
        status: 200,
      });
    }

    if (url.includes("/upload/drive/v3/files") && method === "POST") {
      const raw = String(init?.body ?? "");
      const parts = raw.split("--loreweft_e2ee_boundary");
      const metaJson = parts[1]?.split("\r\n\r\n")[1]?.trim() ?? "{}";
      const bodyJson = parts[2]?.split("\r\n\r\n")[1]?.trim() ?? "{}";
      const meta = JSON.parse(metaJson) as { name: string };
      const id = `file_${seq++}`;
      const modifiedTime = new Date(Date.now() + seq * 1000).toISOString();
      files.set(meta.name, { id, name: meta.name, body: bodyJson, modifiedTime });
      return new Response(JSON.stringify({ id, modifiedTime }), { status: 200 });
    }

    return new Response("Unhandled mock fetch: " + url, { status: 500 });
  }) as typeof fetch;

  return {
    files,
    restore: () => {
      globalThis.fetch = origFetch;
    },
  };
}

function createTestStore(initial: Partial<VaultStore> = {}) {
  const store = createStore<VaultStore>()((set, get) => ({
    workspaces: [{ ...DEFAULT_WORKSPACE, storageKind: "browser-local", path: null }],
    activeWorkspaceId: DEFAULT_WORKSPACE.id,
    workspacesReady: true,
    demoDataCleared: true,
    notes: [],
    deletedNotes: {},
    resetAt: null,
    folders: ["Inbox"],
    checkpoints: [],
    attachments: [],
    activeNoteId: "",
    activeMode: "page",
    theme: "light",
    typography: DEFAULT_TYPOGRAPHY,
    sidebarOpen: true,
    inspectorOpen: true,
    activeTagFilter: null,
    canvasNodes: [],
    canvasEdges: [],
    canvasBoards: [makeDefaultBoard("board_main")],
    activeCanvasBoardId: "board_main",
    canvasHistoryPast: [],
    canvasHistoryFuture: [],
    savedCollections: makeDefaultCollections(),
    autoSyncEnabled: true,
    diskVaultPath: null,
    gdriveAccessToken: "mock_oauth_token_123456",
    vaultPassphrase: "",
    sync: {
      offline: false,
      autoSyncEnabled: true,
      status: "local",
      pendingDeltas: 0,
      lastSyncedAt: 900,
      googleConnected: true,
      passphraseConfigured: false,
      remoteEncrypted: false,
      passphraseRequired: false,
    },
    setTheme: () => {},
    setMode: () => {},
    setActiveNote: () => {},
    setTypography: () => {},
    resetTypography: () => {},
    toggleSidebar: () => {},
    setSidebarOpen: () => {},
    toggleInspector: () => {},
    setInspectorOpen: () => {},
    setTagFilter: () => {},
    ...createWorkspaceSlice(set, get),
    ...createAttachmentsSlice(set, get),
    ...createSyncSlice(set, get),
    ...initial,
  } as VaultStore));

  return store;
}

function sampleNote(id: string, title: string, updatedAt: number): VaultNote {
  return {
    id,
    folder: "Projects",
    title,
    status: "backlog",
    tags: [],
    body: `Content for ${title}`,
    createdAt: updatedAt - 100,
    updatedAt,
  };
}

test("resetActiveWorkspaceToBlank tombstones notes, persists resetAt, and auto-push does not resurrect remote notes/boards/collections", async () => {
  const idbStores = installMemoryIndexedDb();
  const wsId = DEFAULT_WORKSPACE.id;
  const remoteSnapshot: SyncPayload = {
    workspaceId: wsId,
    notes: [
      sampleNote("n1", "Note 1", 800),
      sampleNote("n2", "Note 2", 850),
      sampleNote("n_remote_only", "Remote Only", 880),
    ],
    folders: ["Inbox", "Projects", "RemoteFolder"],
    deletedNotes: {},
    canvasBoards: [
      { id: "board_custom", name: "Old Board", nodes: [{ id: "node1", type: "text", x: 0, y: 0, w: 100, h: 50 }], edges: [], updatedAt: 870 },
    ],
    activeCanvasBoardId: "board_custom",
    canvasNodes: [],
    canvasEdges: [],
    savedCollections: [{ id: "col_custom", name: "Old Col", viewMode: "table" }],
    attachments: [],
    exportedAt: 890,
  };
  const remoteEnvelope = await packVaultEnvelope(remoteSnapshot, "");
  const drive = installDriveMock({
    [getWorkspaceSnapshotFilename(wsId)]: {
      body: JSON.stringify(remoteEnvelope),
      modifiedTime: "2026-12-01T00:00:00Z",
    },
  });

  try {
    const store = createTestStore({
      notes: [sampleNote("n1", "Note 1", 800), sampleNote("n2", "Note 2", 850)],
      folders: ["Inbox", "Projects"],
      autoSyncEnabled: false,
    });

    await store.getState().resetActiveWorkspaceToBlank();
    const afterReset = store.getState();
    assert.equal(afterReset.notes.length, 0);
    assert.ok((afterReset.resetAt ?? 0) >= 901);
    assert.ok(afterReset.deletedNotes["n1"] >= (afterReset.resetAt ?? 0));
    assert.ok(afterReset.deletedNotes["n2"] >= (afterReset.resetAt ?? 0));

    // Verify IDB already has deletedNotes & resetAt before sync
    const savedSnap = idbStores.workspaces.get(wsId) as { resetAt?: number; deletedNotes?: Record<string, number> } | undefined;
    assert.equal(savedSnap?.resetAt, afterReset.resetAt);
    assert.equal(savedSnap?.deletedNotes?.["n1"], afterReset.deletedNotes["n1"]);

    // Simulate Drive auto-push running after reset
    const pushRes = await store.getState().pushToGoogleDrive();
    assert.equal(pushRes.ok, true);
    assert.equal(store.getState().notes.length, 0);
    assert.equal(store.getState().canvasBoards.some((b) => b.id === "board_custom"), false);
    assert.equal(store.getState().savedCollections.some((c) => c.id === "col_custom"), false);
    assert.deepEqual(store.getState().folders, ["Inbox"]);

    const pushedRaw = drive.files.get(getWorkspaceSnapshotFilename(wsId))?.body;
    assert.ok(pushedRaw);
    const unpacked = await unpackVaultEnvelope<SyncPayload>(JSON.parse(pushedRaw), "");
    assert.equal(unpacked.payload.notes.length, 0);
    assert.equal(unpacked.payload.resetAt, afterReset.resetAt);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
  }
});

test("factoryResetAllWorkspaces tombstones ws_default notes even when another workspace is active", async () => {
  installMemoryIndexedDb();
  const defaultWs: WorkspaceRecord = {
    ...DEFAULT_WORKSPACE,
    storageKind: "browser-local",
    path: null,
    lastSyncedAt: 900,
    deletedNotes: { n_prev_del: 700 },
  };
  const otherWs: WorkspaceRecord = {
    id: "ws_other",
    name: "Other",
    icon: "📁",
    accentColor: "#5b8def",
    storageKind: "browser-local",
    path: null,
    attachmentsDir: "Assets",
    pinned: false,
    createdAt: 500,
    lastOpenedAt: 900,
  };

  await idbPutWorkspaceRecord(defaultWs);
  await idbPutWorkspaceRecord(otherWs);
  await idbPutWorkspace({
    workspaceId: DEFAULT_WORKSPACE.id,
    notes: [sampleNote("n_default_1", "Default Note", 850)],
    checkpoints: [],
    activeNoteId: "n_default_1",
    canvasBoards: [makeDefaultBoard("board_main")],
    activeCanvasBoardId: "board_main",
    savedCollections: makeDefaultCollections(),
    attachments: [],
    lastSyncedAt: 900,
    deletedNotes: { n_prev_del: 700 },
    updatedAt: 900,
  });

  const remoteDefault = await packVaultEnvelope<SyncPayload>(
    {
      workspaceId: DEFAULT_WORKSPACE.id,
      notes: [
        sampleNote("n_default_1", "Default Note", 850),
        sampleNote("n_default_remote", "Remote Default Note", 890),
      ],
      folders: ["Inbox", "Projects"],
      deletedNotes: {},
      canvasNodes: [],
      canvasEdges: [],
      exportedAt: 895,
    },
    ""
  );
  const drive = installDriveMock({
    [getWorkspaceSnapshotFilename(DEFAULT_WORKSPACE.id)]: {
      body: JSON.stringify(remoteDefault),
      modifiedTime: "2026-12-01T00:00:00Z",
    },
  });

  try {
    const store = createTestStore({
      workspaces: [defaultWs, otherWs],
      activeWorkspaceId: "ws_other",
      notes: [sampleNote("n_other", "Other Note", 800)],
      autoSyncEnabled: false,
    });

    await store.getState().factoryResetAllWorkspaces();
    const s = store.getState();
    assert.equal(s.activeWorkspaceId, DEFAULT_WORKSPACE.id);
    assert.equal(s.notes.length, 0);
    assert.ok(s.deletedNotes["n_default_1"] >= (s.resetAt ?? 0));
    assert.equal(s.deletedNotes["n_prev_del"], 700);

    const pushRes = await store.getState().pushToGoogleDrive();
    assert.equal(pushRes.ok, true);
    assert.equal(store.getState().notes.length, 0);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
  }
});

test("executePullFromGoogleDrive accepts valid 0-note reset snapshot and preserves post-reset local edits", async () => {
  installMemoryIndexedDb();
  const wsId = DEFAULT_WORKSPACE.id;
  const remoteResetPayload: SyncPayload = {
    workspaceId: wsId,
    notes: [],
    folders: ["Inbox"],
    deletedNotes: { n_old: 1000 },
    resetAt: 1000,
    canvasBoards: [{ ...makeDefaultBoard("board_main"), updatedAt: 1000 }],
    activeCanvasBoardId: "board_main",
    canvasNodes: [],
    canvasEdges: [],
    savedCollections: makeDefaultCollections(),
    attachments: [],
    exportedAt: 1005,
  };
  const remoteEnvelope = await packVaultEnvelope(remoteResetPayload, "");
  const drive = installDriveMock({
    [getWorkspaceSnapshotFilename(wsId)]: {
      body: JSON.stringify(remoteEnvelope),
      modifiedTime: "2026-12-02T00:00:00Z",
    },
  });

  try {
    const store = createTestStore({
      notes: [
        sampleNote("n_old", "Pre-reset", 800),
        sampleNote("n_new_post", "Post-reset edit", 1500),
      ],
      deletedNotes: {},
      resetAt: null,
      autoSyncEnabled: false,
    });

    const pullRes = await store.getState().pullFromGoogleDrive();
    assert.equal(pullRes.ok, true);
    assert.deepEqual(
      store.getState().notes.map((n) => n.id),
      ["n_new_post"]
    );
    assert.equal(store.getState().resetAt, 1000);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
  }
});

test("attachment pins survive IDB reload, two-way Drive pin/unpin sync, encrypted backup restore, and refreshAttachments", async () => {
  installMemoryIndexedDb();
  const wsId = DEFAULT_WORKSPACE.id;
  const att1: VaultAttachment = {
    hash: "h1",
    relPath: "Assets/img1.png",
    fileName: "img1.png",
    mimeType: "image/png",
    sizeBytes: 4,
    createdAt: 500,
    pinned: false,
    pinUpdatedAt: 1000,
  };
  await idbSaveAttachmentAtExactPath(wsId, att1, new Uint8Array([1, 2, 3, 4]));

  const remoteSnap = await packVaultEnvelope<SyncPayload>(
    {
      workspaceId: wsId,
      notes: [sampleNote("n1", "Keep", 1000)],
      folders: ["Inbox"],
      deletedNotes: {},
      canvasNodes: [],
      canvasEdges: [],
      attachments: [{ ...att1, pinned: true, pinUpdatedAt: 2000 }],
      exportedAt: 2000,
    },
    ""
  );
  const drive = installDriveMock({
    [getWorkspaceSnapshotFilename(wsId)]: {
      body: JSON.stringify(remoteSnap),
      modifiedTime: "2026-12-03T00:00:00Z",
    },
  });

  try {
    const store = createTestStore({
      notes: [sampleNote("n1", "Keep", 1000)],
      attachments: [att1],
      autoSyncEnabled: false,
    });

    // Push merges newer remote pin onto local attachment
    const pushRes = await store.getState().pushToGoogleDrive();
    assert.equal(pushRes.ok, true);
    assert.equal(store.getState().attachments[0].pinned, true);
    assert.equal(store.getState().attachments[0].pinUpdatedAt, 2000);

    // Toggle pin off locally (stamps newer pinUpdatedAt), reload workspace via switchWorkspace -> unpin survives!
    store.getState().togglePinAttachment(att1.relPath);
    const unpinnedTs = store.getState().attachments[0].pinUpdatedAt!;
    assert.equal(store.getState().attachments[0].pinned, false);
    assert.ok(unpinnedTs > 2000);

    await store.getState().switchWorkspace(wsId);
    assert.equal(store.getState().attachments[0].pinned, false);
    assert.equal(store.getState().attachments[0].pinUpdatedAt, unpinnedTs);

    // Remote unpin on pull overrides local older pin
    store.getState().togglePinAttachment(att1.relPath);
    const localPinTs = store.getState().attachments[0].pinUpdatedAt!;
    const newerRemoteUnpin = await packVaultEnvelope<SyncPayload>(
      {
        workspaceId: wsId,
        notes: [sampleNote("n1", "Keep", 1000)],
        folders: ["Inbox"],
        deletedNotes: {},
        canvasNodes: [],
        canvasEdges: [],
        attachments: [{ ...att1, pinned: false, pinUpdatedAt: localPinTs + 5000 }],
        exportedAt: localPinTs + 5000,
      },
      ""
    );
    drive.files.set(getWorkspaceSnapshotFilename(wsId), {
      id: "file_1",
      name: getWorkspaceSnapshotFilename(wsId),
      body: JSON.stringify(newerRemoteUnpin),
      modifiedTime: "2026-12-04T00:00:00Z",
    });

    const pullRes = await store.getState().pullFromGoogleDrive();
    assert.equal(pullRes.ok, true);
    assert.equal(store.getState().attachments[0].pinned, false);
    assert.equal(store.getState().attachments[0].pinUpdatedAt, localPinTs + 5000);

    // Export backup with pinned: true, unpin locally, import backup -> restores pinned: true
    store.getState().togglePinAttachment(att1.relPath);
    assert.equal(store.getState().attachments[0].pinned, true);
    const backupEnv = await store.getState().exportEncryptedBackup("secret123");

    store.getState().togglePinAttachment(att1.relPath);
    assert.equal(store.getState().attachments[0].pinned, false);

    await store.getState().importEncryptedBackup(backupEnv, "secret123");
    assert.equal(store.getState().attachments[0].pinned, true);

    // refreshAttachments preserves newer in-memory unpin
    store.getState().togglePinAttachment(att1.relPath);
    const expectedUnpin = store.getState().attachments[0].pinUpdatedAt;
    await store.getState().refreshAttachments();
    assert.equal(store.getState().attachments[0].pinned, false);
    assert.equal(store.getState().attachments[0].pinUpdatedAt, expectedUnpin);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
  }
});

test("importDesktopAttachments preserves existing pinned & pinUpdatedAt on deduplicated relPath", async () => {
  const savedMetas: Array<{ relPath: string; pinned: boolean; pinUpdatedAt?: number }> = [];
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Record<string, unknown>) => {
        if (cmd === "plugin:dialog|open") {
          return ["/tmp/source/diagram.png"];
        }
        if (cmd === "vault_import_attachment_file") {
          return {
            hash: "h_dup",
            relPath: "Assets/diagram-h_dup.png",
            fileName: "diagram-h_dup.png",
            mimeType: "image/png",
            sizeBytes: 100,
            createdAt: 1000,
          };
        }
        if (cmd === "vault_save_attachments_meta") {
          const parsed = JSON.parse(String(args.attachmentsJson)) as Record<
            string,
            { pinned: boolean; pinUpdatedAt?: number }
          >;
          for (const [relPath, v] of Object.entries(parsed)) {
            savedMetas.push({ relPath, pinned: v.pinned, pinUpdatedAt: v.pinUpdatedAt });
          }
          return null;
        }
        return null;
      },
    },
  };

  try {
    const store = createTestStore({
      workspaces: [{ ...DEFAULT_WORKSPACE, storageKind: "local-folder", path: "/tmp/vault" }],
      diskVaultPath: "/tmp/vault",
      attachments: [
        {
          hash: "h_dup",
          relPath: "Assets/diagram-h_dup.png",
          fileName: "diagram-h_dup.png",
          mimeType: "image/png",
          sizeBytes: 100,
          createdAt: 1000,
          pinned: true,
          pinUpdatedAt: 4242,
        },
      ],
      autoSyncEnabled: false,
    });

    await store.getState().importDesktopAttachments("image");
    assert.equal(store.getState().attachments.length, 1);
    assert.equal(store.getState().attachments[0].pinned, true);
    assert.equal(store.getState().attachments[0].pinUpdatedAt, 4242);
    // Allow scheduled disk save timer to flush
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(savedMetas[0]?.pinned, true);
    assert.equal(savedMetas[0]?.pinUpdatedAt, 4242);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = origWindow;
    }
  }
});
