import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "zustand/vanilla";
import { idbPutWorkspace, idbPutWorkspaceRecord } from "../src/lib/indexedDbStorage.ts";
import { createAttachmentsSlice } from "../src/store/slices/attachmentsSlice.ts";
import { createNotesSlice } from "../src/store/slices/notesSlice.ts";
import { createSyncSlice } from "../src/store/slices/syncSlice.ts";
import { createWorkspaceSlice } from "../src/store/slices/workspaceSlice.ts";
import { DEFAULT_TYPOGRAPHY, DEFAULT_WORKSPACE, makeDefaultBoard, makeDefaultCollections } from "../src/store/vaultConstants.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskNoteSave } from "../src/store/vaultPersistence.ts";
import type { VaultStore } from "../src/store/vaultTypes.ts";
import type { VaultNote } from "../src/types/vault.ts";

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
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = {
    open() {
      const req: Record<string, unknown> = { result: null, error: null, onsuccess: null };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({ createIndex: () => {} }),
        transaction(storeNames: string | string[]) {
          void storeNames;
          const tx: Record<string, unknown> = {
            oncomplete: null,
            objectStore(name: string) {
              const map = stores[name] ?? new Map();
              const keyField = name === "workspaces" ? "workspaceId" : name === "registry" ? "id" : "key";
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
  return stores;
}

function makeNote(id: string, title: string, updatedAt: number): VaultNote {
  return {
    id,
    folder: "Inbox",
    title,
    status: "backlog",
    tags: [],
    body: `- [x] ${title}`,
    createdAt: updatedAt - 50,
    updatedAt,
  };
}

function createStoreForTest(initial: Partial<VaultStore> = {}) {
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
    lastActiveNoteByWorkspace: {},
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
    autoSyncEnabled: false,
    diskVaultPath: null,
    gdriveAccessToken: null,
    vaultPassphrase: "",
    sync: {
      offline: false,
      autoSyncEnabled: false,
      status: "local",
      pendingDeltas: 0,
      lastSyncedAt: 0,
      googleConnected: false,
      passphraseConfigured: false,
      remoteEncrypted: false,
      passphraseRequired: false,
    },
    setTheme: () => {},
    setMode: () => {},
    setActiveNote: (id) =>
      set((s) => ({
        activeNoteId: id,
        lastActiveNoteByWorkspace: id
          ? { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: id }
          : s.lastActiveNoteByWorkspace ?? {},
      })),
    setTypography: () => {},
    resetTypography: () => {},
    toggleSidebar: () => {},
    setSidebarOpen: () => {},
    toggleInspector: () => {},
    setInspectorOpen: () => {},
    setTagFilter: () => {},
    ...createNotesSlice(set, get),
    ...createWorkspaceSlice(set, get),
    ...createAttachmentsSlice(set, get),
    ...createSyncSlice(set, get),
    ...initial,
  } as VaultStore));
}

test("persistActiveWorkspaceSnapshot skips IndexedDB writes while workspacesReady is false", async () => {
  const stores = installMemoryIndexedDb();
  const store = createStoreForTest({
    workspacesReady: false,
    notes: [makeNote("n1", "Placeholder", 1000)],
  });

  persistActiveWorkspaceSnapshot(store.getState(), true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(stores.workspaces.size, 0);

  store.setState({ workspacesReady: true });
  persistActiveWorkspaceSnapshot(store.getState(), true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(stores.workspaces.size, 1);
});

test("switchWorkspace preserves lastActiveNoteByWorkspace across workspace hops", async () => {
  installMemoryIndexedDb();
  const wsA = { ...DEFAULT_WORKSPACE, id: "ws_a", name: "Alpha", storageKind: "browser-local" as const, path: null };
  const wsB = { ...DEFAULT_WORKSPACE, id: "ws_b", name: "Beta", storageKind: "browser-local" as const, path: null };

  const noteA1 = makeNote("a1", "Alpha First", 1000);
  const noteA2 = makeNote("a2", "Alpha Second", 2000);
  const noteB1 = makeNote("b1", "Beta Only", 3000);

  await idbPutWorkspaceRecord(wsA);
  await idbPutWorkspaceRecord(wsB);
  await idbPutWorkspace({
    workspaceId: "ws_a",
    notes: [noteA1, noteA2],
    deletedNotes: {},
    resetAt: null,
    folders: ["Inbox"],
    checkpoints: [],
    attachments: [],
    canvasNodes: [],
    canvasEdges: [],
    canvasBoards: [makeDefaultBoard("board_a")],
    activeCanvasBoardId: "board_a",
    savedCollections: makeDefaultCollections(),
    activeNoteId: "a1",
    updatedAt: 2000,
  });
  await idbPutWorkspace({
    workspaceId: "ws_b",
    notes: [noteB1],
    deletedNotes: {},
    resetAt: null,
    folders: ["Inbox"],
    checkpoints: [],
    attachments: [],
    canvasNodes: [],
    canvasEdges: [],
    canvasBoards: [makeDefaultBoard("board_b")],
    activeCanvasBoardId: "board_b",
    savedCollections: makeDefaultCollections(),
    activeNoteId: "b1",
    updatedAt: 3000,
  });

  const store = createStoreForTest({
    workspaces: [wsA, wsB],
    activeWorkspaceId: "ws_a",
    notes: [noteA1, noteA2],
    activeNoteId: "a2",
    lastActiveNoteByWorkspace: { ws_a: "a2", ws_b: "b1" },
  });

  await store.getState().switchWorkspace("ws_b");
  assert.equal(store.getState().activeNoteId, "b1");

  await store.getState().switchWorkspace("ws_a");
  assert.equal(store.getState().activeNoteId, "a2");
});

test("scheduleDiskNoteSave with immediate:true writes synchronously without waiting 250ms", async () => {
  const calls: string[] = [];
  const origWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        calls.push(cmd);
        return "Inbox/Checkbox Note.md";
      },
    },
  };
  try {
    const note = makeNote("n_imm", "Checkbox Note", 5000);
    scheduleDiskNoteSave("/tmp/mock-vault", note, { workspaceId: "ws_disk", immediate: true });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(calls.includes("vault_save_note"));
  } finally {
    (globalThis as unknown as { window?: unknown }).window = origWindow;
  }
});
