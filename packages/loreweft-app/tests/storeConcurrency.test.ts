import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "zustand/vanilla";
import {
  getEncryptedBlobFilename,
  getWorkspaceSnapshotFilename,
  packVaultEnvelope,
} from "../src/lib/gdriveSync.ts";
import {
  idbPutWorkspace,
  idbPutWorkspaceRecord,
} from "../src/lib/indexedDbStorage.ts";
import { createAttachmentsSlice } from "../src/store/slices/attachmentsSlice.ts";
import { createCanvasSlice } from "../src/store/slices/canvasSlice.ts";
import { createNotesSlice } from "../src/store/slices/notesSlice.ts";
import { createSyncSlice } from "../src/store/slices/syncSlice.ts";
import { createWorkspaceSlice } from "../src/store/slices/workspaceSlice.ts";
import {
  DEFAULT_TYPOGRAPHY,
  DEFAULT_WORKSPACE,
  makeDefaultBoard,
  makeDefaultCollections,
} from "../src/store/vaultConstants.ts";
import {
  bumpWorkspaceGen,
  flushAllPendingWrites,
  getWorkspaceGen,
  scheduleDiskAttachmentsMetaSave,
  scheduleDiskBoardsSave,
  scheduleDiskCheckpointsSave,
  scheduleDiskCollectionsSave,
  scheduleDiskNoteSave,
  scheduleIdbWorkspaceSave,
} from "../src/store/vaultPersistence.ts";
import type { SyncPayload, VaultStore } from "../src/store/vaultTypes.ts";
import type {
  CanvasBoard,
  NoteCheckpoint,
  SavedCollection,
  VaultNote,
  WorkspaceRecord,
} from "../src/types/vault.ts";

let activeMockDb: { onclose?: () => void } | null = null;

function installMemoryIndexedDb(opts?: {
  onWorkspaceGet?: (wsId: string) => Promise<void>;
  onRecordPut?: (record: Record<string, unknown>) => Promise<void>;
  onWorkspacePut?: (snap: Record<string, unknown>) => Promise<void>;
}) {
  if (activeMockDb?.onclose) {
    activeMockDb.onclose();
    activeMockDb = null;
  }
  const stores: Record<string, Map<string, Record<string, unknown>>> = {
    workspaces: new Map(),
    registry: new Map(),
    blobs: new Map(),
  };

  function makeReq<T>(getter: () => T | Promise<T>): IDBRequest<T> {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(async () => {
      try {
        req.result = await getter();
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
          let txPending = Promise.resolve();
          const track = (p: Promise<unknown>) => {
            txPending = txPending.then(() => p.then(() => {}, () => {}));
          };
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore(name: string) {
              const map = stores[name] ?? new Map();
              const keyField =
                name === "workspaces" ? "workspaceId" : name === "registry" ? "id" : "key";
              return {
                get: (k: string) =>
                  makeReq(async () => {
                    if (name === "workspaces" && opts?.onWorkspaceGet) {
                      await opts.onWorkspaceGet(String(k));
                    }
                    return map.get(k);
                  }),
                getAll: () => makeReq(() => Array.from(map.values())),
                put: (val: Record<string, unknown>) => {
                  const p = (async () => {
                    if (name === "registry" && opts?.onRecordPut) {
                      await opts.onRecordPut(val);
                    }
                    if (name === "workspaces" && opts?.onWorkspacePut) {
                      await opts.onWorkspacePut(val);
                    }
                    map.set(String(val[keyField]), val);
                    return val[keyField];
                  })();
                  track(p);
                  return makeReq(() => p);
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
          void storeNames;
          setTimeout(() => {
            void txPending.then(() => {
              if (typeof tx.oncomplete === "function") (tx.oncomplete as () => void)();
            });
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

  const prevIdb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = fakeIdb;
  return {
    stores,
    restore: () => {
      if (activeMockDb?.onclose) {
        activeMockDb.onclose();
        activeMockDb = null;
      }
      if (prevIdb === undefined) {
        delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
      } else {
        (globalThis as unknown as { indexedDB: unknown }).indexedDB = prevIdb;
      }
    },
  };
}

function installDriveMock(
  initialFiles: Record<string, { body: string; modifiedTime: string }> = {},
  hooks?: {
    onDownload?: (fileName: string) => Promise<void>;
    onUpload?: (fileName: string) => Promise<void>;
  }
) {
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
      if (hooks?.onDownload) await hooks.onDownload(found.name);
      return new Response(found.body, { status: 200 });
    }

    if (url.includes("/upload/drive/v3/files/") && method === "PATCH") {
      const fileId = url.split("/upload/drive/v3/files/")[1].split("?")[0];
      const found = Array.from(files.values()).find((f) => f.id === fileId);
      if (!found) return new Response("Not found", { status: 404 });
      if (hooks?.onUpload) await hooks.onUpload(found.name);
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
      if (hooks?.onUpload) await hooks.onUpload(meta.name);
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
  return createStore<VaultStore>()((set, get) => ({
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
    ...createNotesSlice(set, get),
    ...createCanvasSlice(set, get),
    addSavedCollection: (col) => {
      set((s) => ({
        savedCollections: [...s.savedCollections, { ...col, id: `COL_${Date.now()}` }],
      }));
      get().markDirty();
    },
    renameSavedCollection: (id, name) => {
      set((s) => ({
        savedCollections: s.savedCollections.map((c) => (c.id === id ? { ...c, name } : c)),
      }));
      get().markDirty();
    },
    deleteSavedCollection: (id) => {
      set((s) => ({
        savedCollections: s.savedCollections.filter((c) => c.id !== id),
      }));
      get().markDirty();
    },
    ...createSyncSlice(set, get),
    ...initial,
  } as VaultStore));
}

function makeNote(id: string, title: string, updatedAt: number): VaultNote {
  return {
    id,
    folder: "Inbox",
    title,
    status: "backlog",
    tags: [],
    body: `Body for ${title}`,
    createdAt: updatedAt - 10,
    updatedAt,
  };
}

function makeWs(id: string, name: string): WorkspaceRecord {
  return {
    id,
    name,
    icon: "📚",
    accentColor: "#4aa38b",
    storageKind: "browser-local",
    path: null,
    attachmentsDir: "Assets",
    pinned: false,
    createdAt: 500,
    lastOpenedAt: 500,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("switchWorkspace increments activeWorkspaceGen and latest switch supersedes slower in-flight switch", async () => {
  const gateWsA = deferred();
  const idb = installMemoryIndexedDb({
    onWorkspaceGet: async (wsId) => {
      if (wsId === "ws_a") {
        await gateWsA.promise;
      }
    },
  });

  try {
    const ws1 = makeWs("ws_1", "One");
    const wsA = makeWs("ws_a", "Alpha");
    const wsB = makeWs("ws_b", "Beta");
    await idbPutWorkspaceRecord(ws1);
    await idbPutWorkspaceRecord(wsA);
    await idbPutWorkspaceRecord(wsB);
    await idbPutWorkspace({
      workspaceId: "ws_a",
      notes: [makeNote("n_a", "Alpha Note", 1000)],
      checkpoints: [],
      activeNoteId: "n_a",
      canvasBoards: [makeDefaultBoard("board_main")],
      activeCanvasBoardId: "board_main",
      savedCollections: makeDefaultCollections(),
      attachments: [],
      updatedAt: 1000,
    });
    await idbPutWorkspace({
      workspaceId: "ws_b",
      notes: [makeNote("n_b", "Beta Note", 1000)],
      checkpoints: [],
      activeNoteId: "n_b",
      canvasBoards: [makeDefaultBoard("board_main")],
      activeCanvasBoardId: "board_main",
      savedCollections: makeDefaultCollections(),
      attachments: [],
      updatedAt: 1000,
    });

    const store = createTestStore({
      workspaces: [ws1, wsA, wsB],
      activeWorkspaceId: "ws_1",
      notes: [makeNote("n_1", "One Note", 900)],
      autoSyncEnabled: false,
    });

    const genBefore = getWorkspaceGen();
    const switchA = store.getState().switchWorkspace("ws_a");
    // Wait a tick so switchA passes flushAllPendingWrites and blocks on idbGetWorkspace("ws_a")
    await new Promise((r) => setTimeout(r, 15));
    const genDuringA = getWorkspaceGen();
    assert.equal(genDuringA, genBefore + 1);

    const switchB = store.getState().switchWorkspace("ws_b");
    const resB = await switchB;
    assert.equal(resB.ok, true);
    assert.equal(store.getState().activeWorkspaceId, "ws_b");
    assert.deepEqual(
      store.getState().notes.map((n) => n.id),
      ["n_b"]
    );
    const genAfterB = getWorkspaceGen();
    assert.equal(genAfterB, genBefore + 2);

    // Unblock slower switchA: it must detect supersession and NOT clobber ws_b
    gateWsA.resolve();
    const resA = await switchA;
    assert.equal(resA.ok, false);
    assert.equal(store.getState().activeWorkspaceId, "ws_b");
    assert.deepEqual(
      store.getState().notes.map((n) => n.id),
      ["n_b"]
    );
  } finally {
    await flushAllPendingWrites();
    idb.restore();
  }
});

test("stale async attachment actions (upload, delete, refresh, uploadAttachmentFile) abort after switchWorkspace", async () => {
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  const uploadGate = deferred();
  const deleteGate = deferred();
  const refreshGate = deferred();

  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        if (cmd === "vault_save_attachment_bytes") {
          await uploadGate.promise;
          return {
            hash: "h_old",
            relPath: "Assets/old.png",
            fileName: "old.png",
            mimeType: "image/png",
            sizeBytes: 3,
            createdAt: 1000,
          };
        }
        if (cmd === "vault_delete_attachment") {
          await deleteGate.promise;
          return null;
        }
        if (cmd === "vault_list_attachments") {
          await refreshGate.promise;
          return [
            {
              hash: "h_stale",
              relPath: "Assets/stale.png",
              fileName: "stale.png",
              mimeType: "image/png",
              sizeBytes: 10,
              createdAt: 1000,
            },
          ];
        }
        if (cmd === "vault_open") {
          return {
            vaultPath: "/tmp/ws2",
            notes: [],
            folders: ["Inbox"],
            attachments: [
              {
                hash: "h_shared",
                relPath: "Assets/shared.png",
                fileName: "shared.png",
                mimeType: "image/png",
                sizeBytes: 5,
                createdAt: 2000,
              },
            ],
            boardsJson: null,
            canvasJson: null,
            collectionsJson: null,
            checkpointsJson: null,
            manifestJson: null,
          };
        }
        if (cmd === "workspace_upsert_registry") {
          return [
            {
              id: "ws_1",
              name: "Disk 1",
              icon: "📚",
              accentColor: "#4aa38b",
              storageKind: "local-folder",
              path: "/tmp/ws1",
              attachmentsDir: "Assets",
              pinned: false,
              createdAt: 500,
              lastOpenedAt: 500,
            },
            {
              id: "ws_2",
              name: "Disk 2",
              icon: "📚",
              accentColor: "#4aa38b",
              storageKind: "local-folder",
              path: "/tmp/ws2",
              attachmentsDir: "Assets",
              pinned: false,
              createdAt: 500,
              lastOpenedAt: 500,
            },
          ];
        }
        if (cmd === "vault_save_workspace_meta") {
          return null;
        }
        return null;
      },
    },
  };

  try {
    const ws1: WorkspaceRecord = {
      ...makeWs("ws_1", "Disk 1"),
      storageKind: "local-folder",
      path: "/tmp/ws1",
    };
    const ws2: WorkspaceRecord = {
      ...makeWs("ws_2", "Disk 2"),
      storageKind: "local-folder",
      path: "/tmp/ws2",
    };

    const store = createTestStore({
      workspaces: [ws1, ws2],
      activeWorkspaceId: "ws_1",
      diskVaultPath: "/tmp/ws1",
      attachments: [
        {
          hash: "h_shared",
          relPath: "Assets/shared.png",
          fileName: "shared.png",
          mimeType: "image/png",
          sizeBytes: 5,
          createdAt: 1000,
        },
      ],
      autoSyncEnabled: false,
    });

    const pUpload = store.getState().uploadAttachmentBytes("old.png", new Uint8Array([1, 2, 3]), "image/png");
    const pDelete = store.getState().deleteAttachment("Assets/shared.png");
    const pRefresh = store.getState().refreshAttachments();

    const fileGate = deferred();
    const fakeFile = {
      name: "late.png",
      type: "image/png",
      arrayBuffer: async () => {
        await fileGate.promise;
        return new Uint8Array([9, 8]).buffer;
      },
    } as unknown as File;
    const pFileUpload = store.getState().uploadAttachmentFile(fakeFile);

    await store.getState().switchWorkspace("ws_2");
    assert.equal(store.getState().activeWorkspaceId, "ws_2");
    assert.deepEqual(
      store.getState().attachments.map((a) => a.relPath),
      ["Assets/shared.png"]
    );
    const pendingAfterSwitch = store.getState().sync.pendingDeltas;

    uploadGate.resolve();
    deleteGate.resolve();
    refreshGate.resolve();
    fileGate.resolve();

    await pUpload;
    await pDelete;
    await pRefresh;
    await assert.rejects(pFileUpload, /Workspace changed/);

    // ws_2 attachments and dirty count must remain completely untouched
    assert.deepEqual(
      store.getState().attachments.map((a) => a.relPath),
      ["Assets/shared.png"]
    );
    assert.equal(store.getState().sync.pendingDeltas, pendingAfterSwitch);
  } finally {
    await flushAllPendingWrites();
    if (origWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = origWindow;
    }
  }
});

test("executePullFromGoogleDrive preserves concurrent local edits across Drive download, blob fetch, and IDB metadata phases", async () => {
  const wsId = DEFAULT_WORKSPACE.id;
  const blobHash = "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81"; // sha256 of bytes 01 02 03 (B-05 integrity check)
  const blobBody = JSON.stringify({
    version: 1,
    alg: "NONE",
    dataB64: "AQID",
    updatedAt: 2000,
  });

  const remotePayload: SyncPayload = {
    workspaceId: wsId,
    notes: [
      makeNote("n_remote_new", "Remote New", 2000),
      makeNote("n_shared", "Shared Remote", 2000),
      makeNote("n_phase_c_delete", "Will Be Deleted Locally", 1500),
    ],
    folders: ["Inbox", "RemoteFolder"],
    deletedNotes: {},
    canvasBoards: [
      {
        id: "board_remote",
        name: "Remote Board",
        nodes: [{ id: "rn1", type: "text", x: 10, y: 10, w: 120, h: 60, text: "Remote" }],
        edges: [],
        updatedAt: 2000,
      },
    ],
    activeCanvasBoardId: "board_main",
    canvasNodes: [],
    canvasEdges: [],
    savedCollections: [
      ...makeDefaultCollections(),
      { id: "col_remote", name: "Remote Collection", viewMode: "table" },
    ],
    attachments: [
      {
        hash: blobHash,
        relPath: "Assets/remote.png",
        fileName: "remote.png",
        mimeType: "image/png",
        sizeBytes: 3,
        createdAt: 2000,
      },
    ],
    exportedAt: 2000,
  };
  const remoteEnv = await packVaultEnvelope(remotePayload, "");

  const phaseAGate = deferred();
  const phaseBGate = deferred();
  const phaseCGate = deferred();
  const phaseAStarted = deferred();
  const phaseBStarted = deferred();
  const phaseCStarted = deferred();

  const snapshotFilename = getWorkspaceSnapshotFilename(wsId);
  const blobFilename = getEncryptedBlobFilename(blobHash);

  const idb = installMemoryIndexedDb({
    onRecordPut: async (record) => {
      if (record.id === wsId && typeof record.lastSyncedAt === "number") {
        phaseCStarted.resolve();
        await phaseCGate.promise;
      }
    },
  });

  const drive = installDriveMock(
    {
      [snapshotFilename]: { body: JSON.stringify(remoteEnv), modifiedTime: "2026-12-07T00:00:00Z" },
      [blobFilename]: { body: blobBody, modifiedTime: "2026-12-07T00:00:00Z" },
    },
    {
      onDownload: async (fileName) => {
        if (fileName === snapshotFilename) {
          phaseAStarted.resolve();
          await phaseAGate.promise;
        }
        if (fileName === blobFilename) {
          phaseBStarted.resolve();
          await phaseBGate.promise;
        }
      },
    }
  );

  try {
    const store = createTestStore({
      notes: [
        makeNote("n_shared", "Shared Initial", 900),
        makeNote("n_phase_c_delete", "Will Be Deleted Locally", 1500),
      ],
      autoSyncEnabled: false,
    });

    const pullPromise = store.getState().pullFromGoogleDrive();

    // Phase A: while Drive snapshot is downloading
    await phaseAStarted.promise;
    const phaseANoteId = store.getState().createNote("LocalPhaseA", "Phase A Note", false);
    phaseAGate.resolve();

    // Phase B: while Drive attachment blob is downloading
    await phaseBStarted.promise;
    const phaseBNoteId = store.getState().createNote("LocalPhaseB", "Phase B Note", false);
    store.getState().updateNote("n_shared", { body: "Phase B local body" });
    phaseBGate.resolve();

    // Phase C: while IDB workspace record is persisting
    await phaseCStarted.promise;
    const phaseCNoteId = store.getState().createNote("LocalPhaseC", "Phase C Note", false);
    store.getState().permanentlyDeleteNote("n_phase_c_delete");
    store.getState().addSavedCollection({ name: "Phase C Collection", viewMode: "kanban" });
    store.getState().addStickyNode({ x: 42, y: 84 });
    phaseCGate.resolve();

    const pullRes = await pullPromise;
    assert.equal(pullRes.ok, true);

    const finalState = store.getState();
    const noteIds = new Set(finalState.notes.map((n) => n.id));
    // All concurrent local notes & remote new note survived
    assert.equal(noteIds.has("n_remote_new"), true);
    assert.equal(noteIds.has(phaseANoteId), true);
    assert.equal(noteIds.has(phaseBNoteId), true);
    assert.equal(noteIds.has(phaseCNoteId), true);
    // Permanently deleted note during Phase C was NOT resurrected
    assert.equal(noteIds.has("n_phase_c_delete"), false);
    assert.ok((finalState.deletedNotes["n_phase_c_delete"] ?? 0) > 0);
    // Concurrent board sticky node + remote board both preserved
    assert.equal(
      finalState.canvasBoards.some((b) => b.id === "board_remote"),
      true
    );
    assert.equal(
      finalState.canvasBoards.find((b) => b.id === "board_main")?.nodes.length,
      1
    );
    // Concurrent collection + remote collection both preserved
    assert.equal(
      finalState.savedCollections.some((c) => c.id === "col_remote"),
      true
    );
    assert.equal(
      finalState.savedCollections.some((c) => c.name === "Phase C Collection"),
      true
    );
    // Downloaded blob preserved
    assert.equal(
      finalState.attachments.some((a) => a.hash === blobHash),
      true
    );
    // Pending deltas & status reflect unpushed concurrent local edits
    assert.ok(finalState.sync.pendingDeltas > 0);
    assert.equal(finalState.sync.status, "local");
  } finally {
    await flushAllPendingWrites();
    drive.restore();
    idb.restore();
  }
});

test("executePullFromGoogleDrive accepts valid 0-note remote snapshots and rejects invalid empty/null payloads", async () => {
  const idb = installMemoryIndexedDb();
  const wsId = DEFAULT_WORKSPACE.id;
  const snapFile = getWorkspaceSnapshotFilename(wsId);

  const zeroNotesDeletedEnv = await packVaultEnvelope<SyncPayload>(
    {
      workspaceId: wsId,
      notes: [],
      folders: ["Inbox"],
      deletedNotes: { n_local: 2000 },
      resetAt: null,
      canvasBoards: [makeDefaultBoard("board_main")],
      activeCanvasBoardId: "board_main",
      canvasNodes: [],
      canvasEdges: [],
      savedCollections: makeDefaultCollections(),
      attachments: [],
      exportedAt: 2000,
    },
    ""
  );
  const corruptEnv = await packVaultEnvelope(
    { workspaceId: wsId, notes: null } as unknown as SyncPayload,
    ""
  );

  const drive = installDriveMock({
    [snapFile]: { body: JSON.stringify(zeroNotesDeletedEnv), modifiedTime: "2026-12-07T00:00:00Z" },
  });

  try {
    const store = createTestStore({
      notes: [makeNote("n_local", "Deleted On Other Device", 800)],
      sync: {
        offline: false,
        autoSyncEnabled: false,
        status: "local",
        pendingDeltas: 0,
        lastSyncedAt: 900,
        googleConnected: true,
        passphraseConfigured: false,
        remoteEncrypted: false,
        passphraseRequired: false,
      },
      autoSyncEnabled: false,
    });

    const pullZero = await store.getState().pullFromGoogleDrive();
    assert.equal(pullZero.ok, true);
    assert.equal(store.getState().notes.length, 0);
    assert.equal(store.getState().deletedNotes["n_local"], 2000);

    // Corrupt payload with non-array notes is still rejected
    drive.files.set(snapFile, {
      id: "file_1",
      name: snapFile,
      body: JSON.stringify(corruptEnv),
      modifiedTime: "2026-12-07T00:01:00Z",
    });
    const pullCorrupt = await store.getState().pullFromGoogleDrive();
    assert.equal(pullCorrupt.ok, false);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
    idb.restore();
  }
});

test("removeSyncPassphrase aborts cleanly if workspace switches mid-flight without clearing new workspace passphrase or state", async () => {
  const idb = installMemoryIndexedDb();
  const ws1 = makeWs("ws_1", "Encrypted One");
  const ws2 = makeWs("ws_2", "Other Two");
  await idbPutWorkspaceRecord(ws1);
  await idbPutWorkspaceRecord(ws2);
  await idbPutWorkspace({
    workspaceId: "ws_2",
    notes: [makeNote("n_ws2", "WS2 Note", 1500)],
    checkpoints: [],
    activeNoteId: "n_ws2",
    canvasBoards: [makeDefaultBoard("board_main")],
    activeCanvasBoardId: "board_main",
    savedCollections: makeDefaultCollections(),
    attachments: [],
    updatedAt: 1500,
  });

  const ws1Env = await packVaultEnvelope<SyncPayload>(
    {
      workspaceId: "ws_1",
      notes: [makeNote("n_ws1", "WS1 Secret", 1000)],
      folders: ["Inbox"],
      deletedNotes: {},
      canvasNodes: [],
      canvasEdges: [],
      exportedAt: 1000,
    },
    "secret123"
  );
  const pullGate = deferred();
  const pullStarted = deferred();
  const snapWs1 = getWorkspaceSnapshotFilename("ws_1");
  const drive = installDriveMock(
    {
      [snapWs1]: { body: JSON.stringify(ws1Env), modifiedTime: "2026-12-07T00:00:00Z" },
    },
    {
      onDownload: async (name) => {
        if (name === snapWs1) {
          pullStarted.resolve();
          await pullGate.promise;
        }
      },
    }
  );

  try {
    const store = createTestStore({
      workspaces: [ws1, ws2],
      activeWorkspaceId: "ws_1",
      notes: [makeNote("n_ws1", "WS1 Secret", 1000)],
      vaultPassphrase: "secret123",
      sync: {
        offline: false,
        autoSyncEnabled: false,
        status: "local",
        pendingDeltas: 0,
        lastSyncedAt: 900,
        googleConnected: true,
        passphraseConfigured: true,
        remoteEncrypted: true,
        passphraseRequired: false,
      },
      autoSyncEnabled: false,
    });

    const removePromise = store.getState().removeSyncPassphrase();
    await pullStarted.promise;

    // Switch to ws_2 while removeSyncPassphrase is awaiting Drive pull
    await store.getState().switchWorkspace("ws_2");
    assert.equal(store.getState().activeWorkspaceId, "ws_2");

    pullGate.resolve();
    const removeRes = await removePromise;
    assert.equal(removeRes.ok, false);

    // ws_2 state and vaultPassphrase must NOT be overwritten by ws_1's aborted removeSyncPassphrase
    assert.equal(store.getState().activeWorkspaceId, "ws_2");
    assert.deepEqual(
      store.getState().notes.map((n) => n.id),
      ["n_ws2"]
    );
    assert.equal(store.getState().vaultPassphrase, "secret123");
    assert.equal(store.getState().sync.passphraseConfigured, true);
  } finally {
    await flushAllPendingWrites();
    drive.restore();
    idb.restore();
  }
});

test("scheduleDisk*Save and scheduleIdbWorkspaceSave skip stale debounced writes after activeWorkspaceGen advances", async () => {
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  const invokedWrites: Array<{ cmd: string; vaultPath: string }> = [];

  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Record<string, unknown>) => {
        if (
          cmd === "vault_save_boards" ||
          cmd === "vault_save_canvas" ||
          cmd === "vault_save_collections" ||
          cmd === "vault_save_checkpoints" ||
          cmd === "vault_save_note" ||
          cmd === "vault_save_attachments_meta"
        ) {
          invokedWrites.push({ cmd, vaultPath: String(args.vaultPath ?? "") });
        }
        return "Notes/sample.md";
      },
    },
  };

  const idb = installMemoryIndexedDb();

  try {
    const boards: CanvasBoard[] = [makeDefaultBoard("board_main")];
    const collections: SavedCollection[] = makeDefaultCollections();
    const checkpoints: NoteCheckpoint[] = [
      { id: "cp_1", noteId: "n_1", label: "v1", body: "hi", createdAt: 1000 },
    ];
    const note = makeNote("n_1", "Sample", 1000);

    // 1. Schedule writes at current generation, then bump gen -> ALL must be skipped!
    scheduleDiskBoardsSave("/tmp/stale-vault", boards, "board_main");
    scheduleDiskCollectionsSave("/tmp/stale-vault", collections);
    scheduleDiskCheckpointsSave("/tmp/stale-vault", checkpoints);
    scheduleDiskNoteSave("/tmp/stale-vault", note);
    scheduleDiskAttachmentsMetaSave("/tmp/stale-vault", []);
    scheduleIdbWorkspaceSave({
      workspaceId: "ws_stale",
      notes: [note],
      checkpoints: [],
      activeNoteId: "n_1",
      canvasBoards: boards,
      activeCanvasBoardId: "board_main",
      savedCollections: collections,
      attachments: [],
      updatedAt: 1000,
    });

    bumpWorkspaceGen();
    await new Promise((r) => setTimeout(r, 420));

    assert.equal(invokedWrites.length, 0);
    assert.equal(idb.stores.workspaces.has("ws_stale"), false);

    // 2. Schedule writes at the NEW generation without bumping -> ALL must execute cleanly!
    scheduleDiskBoardsSave("/tmp/active-vault", boards, "board_main");
    scheduleDiskCollectionsSave("/tmp/active-vault", collections);
    scheduleDiskCheckpointsSave("/tmp/active-vault", checkpoints);
    scheduleDiskNoteSave("/tmp/active-vault", note);
    scheduleDiskAttachmentsMetaSave("/tmp/active-vault", []);
    scheduleIdbWorkspaceSave({
      workspaceId: "ws_active",
      notes: [note],
      checkpoints: [],
      activeNoteId: "n_1",
      canvasBoards: boards,
      activeCanvasBoardId: "board_main",
      savedCollections: collections,
      attachments: [],
      updatedAt: 2000,
    });

    await new Promise((r) => setTimeout(r, 420));
    await flushAllPendingWrites();

    const activeCmds = new Set(
      invokedWrites.filter((w) => w.vaultPath === "/tmp/active-vault").map((w) => w.cmd)
    );
    assert.equal(activeCmds.has("vault_save_boards"), true);
    assert.equal(activeCmds.has("vault_save_canvas"), true);
    assert.equal(activeCmds.has("vault_save_collections"), true);
    assert.equal(activeCmds.has("vault_save_checkpoints"), true);
    assert.equal(activeCmds.has("vault_save_note"), true);
    assert.equal(activeCmds.has("vault_save_attachments_meta"), true);
    assert.equal(idb.stores.workspaces.has("ws_active"), true);
  } finally {
    await flushAllPendingWrites();
    idb.restore();
    if (origWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = origWindow;
    }
  }
});

test("executePullFromGoogleDrive aborts without clobbering new workspace when switchWorkspace runs mid-pull", async () => {
  const idb = installMemoryIndexedDb();
  const ws1 = makeWs("ws_1", "One");
  const ws2 = makeWs("ws_2", "Two");
  await idbPutWorkspaceRecord(ws1);
  await idbPutWorkspaceRecord(ws2);
  await idbPutWorkspace({
    workspaceId: "ws_2",
    notes: [makeNote("n_ws2", "WS2 Clean", 1500)],
    checkpoints: [],
    activeNoteId: "n_ws2",
    canvasBoards: [makeDefaultBoard("board_main")],
    activeCanvasBoardId: "board_main",
    savedCollections: makeDefaultCollections(),
    attachments: [],
    updatedAt: 1500,
  });

  const ws1Env = await packVaultEnvelope<SyncPayload>(
    {
      workspaceId: "ws_1",
      notes: [makeNote("n_ws1_remote", "WS1 Remote", 2000)],
      folders: ["Inbox"],
      deletedNotes: {},
      canvasNodes: [],
      canvasEdges: [],
      exportedAt: 2000,
    },
    ""
  );
  const pullGate = deferred();
  const pullStarted = deferred();
  const snapWs1 = getWorkspaceSnapshotFilename("ws_1");
  const drive = installDriveMock(
    {
      [snapWs1]: { body: JSON.stringify(ws1Env), modifiedTime: "2026-12-07T00:00:00Z" },
    },
    {
      onDownload: async (name) => {
        if (name === snapWs1) {
          pullStarted.resolve();
          await pullGate.promise;
        }
      },
    }
  );

  try {
    const store = createTestStore({
      workspaces: [ws1, ws2],
      activeWorkspaceId: "ws_1",
      notes: [makeNote("n_ws1_local", "WS1 Local", 1000)],
      autoSyncEnabled: false,
    });

    const pullPromise = store.getState().pullFromGoogleDrive();
    await pullStarted.promise;

    await store.getState().switchWorkspace("ws_2");
    // Simulate ws_2 entering syncing state concurrently
    store.setState((s) => ({ sync: { ...s.sync, status: "syncing" } }));

    pullGate.resolve();
    const pullRes = await pullPromise;
    assert.equal(pullRes.ok, false);
    assert.equal(store.getState().activeWorkspaceId, "ws_2");
    assert.deepEqual(
      store.getState().notes.map((n) => n.id),
      ["n_ws2"]
    );
    // Aborted ws_1 pull must NOT clobber ws_2's active sync status
    assert.equal(store.getState().sync.status, "syncing");
  } finally {
    await flushAllPendingWrites();
    drive.restore();
    idb.restore();
  }
});

test("importDesktopAttachments aborts cleanly if workspace switches while file picker or import is in flight", async () => {
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  const pickerGate = deferred();
  const pickerStarted = deferred();

  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        if (cmd === "plugin:dialog|open") {
          pickerStarted.resolve();
          await pickerGate.promise;
          return ["/tmp/source/photo.png"];
        }
        if (cmd === "vault_import_attachment_file") {
          return {
            hash: "h_late_import",
            relPath: "Assets/photo.png",
            fileName: "photo.png",
            mimeType: "image/png",
            sizeBytes: 50,
            createdAt: 1000,
          };
        }
        if (cmd === "vault_open") {
          return {
            vaultPath: "/tmp/ws2",
            notes: [],
            folders: ["Inbox"],
            attachments: [],
            boardsJson: null,
            canvasJson: null,
            collectionsJson: null,
            checkpointsJson: null,
            manifestJson: null,
          };
        }
        if (cmd === "workspace_upsert_registry") {
          return [
            { ...makeWs("ws_1", "One"), storageKind: "local-folder", path: "/tmp/ws1" },
            { ...makeWs("ws_2", "Two"), storageKind: "local-folder", path: "/tmp/ws2" },
          ];
        }
        return null;
      },
    },
  };

  try {
    const ws1: WorkspaceRecord = { ...makeWs("ws_1", "One"), storageKind: "local-folder", path: "/tmp/ws1" };
    const ws2: WorkspaceRecord = { ...makeWs("ws_2", "Two"), storageKind: "local-folder", path: "/tmp/ws2" };
    const store = createTestStore({
      workspaces: [ws1, ws2],
      activeWorkspaceId: "ws_1",
      diskVaultPath: "/tmp/ws1",
      autoSyncEnabled: false,
    });

    const importPromise = store.getState().importDesktopAttachments("image");
    await pickerStarted.promise;

    await store.getState().switchWorkspace("ws_2");
    pickerGate.resolve();

    const imported = await importPromise;
    assert.deepEqual(imported, []);
    assert.equal(store.getState().activeWorkspaceId, "ws_2");
    assert.equal(store.getState().attachments.length, 0);
  } finally {
    await flushAllPendingWrites();
    if (origWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = origWindow;
    }
  }
});
