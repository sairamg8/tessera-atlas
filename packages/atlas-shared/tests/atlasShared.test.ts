import test from "node:test";
import assert from "node:assert/strict";
import {
  ATLAS_ACTION_BLOB_PREFIX,
  ATLAS_ACTION_SYNC_FILENAME,
  ATLAS_DRIVE_FOLDER_NAME,
  ATLAS_KNOWLEDGE_BLOB_PREFIX,
  ATLAS_KNOWLEDGE_REGISTRY_FILENAME,
  ATLAS_KNOWLEDGE_WS_PREFIX,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  createAtlasBus,
  createDriveAuthedFetch,
  ensureAtlasDriveFolderId,
  escapeDriveQueryValue,
  openAtlasUri,
  parseAtlasUri,
  type AtlasMode
} from "../src/index.ts";

test("@atlas/shared bus handles typed pub/sub, unsubscribe, and void events", () => {
  const bus = createAtlasBus();
  const receivedModes: AtlasMode[] = [];
  let settingsOpened = 0;
  let syncOpened = 0;

  const offMode1 = bus.on("switch-mode", (p) => receivedModes.push(p.mode));
  const offMode2 = bus.on("switch-mode", (p) => receivedModes.push(p.mode));
  const offSettings = bus.on("open-global-settings", () => {
    settingsOpened++;
  });
  const offSync = bus.on("open-sync", () => {
    syncOpened++;
  });

  bus.emit("switch-mode", { mode: "knowledge" });
  bus.emit("open-global-settings");
  bus.emit("open-sync");

  assert.deepEqual(receivedModes, ["knowledge", "knowledge"]);
  assert.equal(settingsOpened, 1);
  assert.equal(syncOpened, 1);

  offMode1();
  bus.emit("switch-mode", { mode: "action" });
  assert.deepEqual(receivedModes, ["knowledge", "knowledge", "action"]);

  offMode2();
  offSettings();
  offSync();
  bus.emit("switch-mode", { mode: "knowledge" });
  bus.emit("open-global-settings");
  bus.emit("open-sync");
  assert.deepEqual(receivedModes, ["knowledge", "knowledge", "action"]);
  assert.equal(settingsOpened, 1);
  assert.equal(syncOpened, 1);
});

test("@atlas/shared bus publishes state and sync status updates", () => {
  const bus = createAtlasBus();
  let stateEvents = 0;
  let syncStatusEvents = 0;

  bus.on("tessera-state-updated", () => {
    stateEvents++;
  });
  bus.on("sync-status-changed", () => {
    syncStatusEvents++;
  });

  assert.equal(bus.getTesseraState(), null);
  assert.equal(bus.getTesseraSyncStatus(), null);
  assert.equal(bus.getLoreweftSyncStatus(), null);

  bus.setTesseraState({
    snapshot: { items: [{ id: "1", key: "TES-1", title: "Task", updatedAt: 10 }] },
    activeFocusItemId: "1",
    zenItemId: null
  });
  bus.setTesseraSyncStatus({
    connected: true,
    syncing: false,
    email: "user@example.com",
    lastSyncedAt: 123,
    lastSummary: "ok",
    itemCount: 1
  });
  bus.setLoreweftSyncStatus({
    connected: true,
    status: "idle",
    lastSyncedAt: 456,
    noteCount: 3
  });

  assert.equal(stateEvents, 1);
  assert.equal(syncStatusEvents, 2);
  assert.equal(bus.getTesseraState()?.activeFocusItemId, "1");
  assert.equal(bus.getTesseraSyncStatus()?.itemCount, 1);
  assert.equal(bus.getLoreweftSyncStatus()?.noteCount, 3);
});

test("@atlas/shared action registration avoids stale cleanup clobbering newer handlers", async () => {
  const bus = createAtlasBus();

  assert.equal(await bus.syncTessera(), null);
  assert.equal(await bus.syncLoreweft(), null);
  assert.equal(bus.handleTesseraBack(), false);
  assert.equal(bus.handleLoreweftBack(), false);

  const offOldTessera = bus.registerTesseraActions({
    handleBack: () => false,
    sync: async () => ({ ok: false, message: "old" })
  });
  const offNewTessera = bus.registerTesseraActions({
    handleBack: () => true,
    sync: async () => ({ ok: true, message: "new" })
  });

  // Cleaning up the older registration must NOT remove the newer registration
  offOldTessera();
  assert.equal(bus.handleTesseraBack(), true);
  assert.deepEqual(await bus.syncTessera(), { ok: true, message: "new" });

  offNewTessera();
  assert.equal(bus.handleTesseraBack(), false);
  assert.equal(await bus.syncTessera(), null);

  let resetCalled = 0;
  let previewedName = "";
  const offMisc = bus.registerTesseraActions({
    reset: () => {
      resetCalled++;
    },
    previewAttachment: (att) => {
      previewedName = att.name;
    }
  });
  bus.resetTessera();
  bus.previewTesseraAttachment({ id: "a1", name: "spec.pdf", size: 100 });
  assert.equal(resetCalled, 1);
  assert.equal(previewedName, "spec.pdf");
  offMisc();

  const offLore = bus.registerLoreweftActions({
    handleBack: () => true,
    sync: async () => ({ ok: true, message: "lore" })
  });
  assert.equal(bus.handleLoreweftBack(), true);
  assert.deepEqual(await bus.syncLoreweft(), { ok: true, message: "lore" });
  offLore();
  assert.equal(bus.handleLoreweftBack(), false);
  assert.equal(await bus.syncLoreweft(), null);
});

test("@atlas/shared parseAtlasUri and openAtlasUri emit onto injected AtlasShellBus", () => {
  const bus = createAtlasBus();
  const focusTessera: Array<{ itemIdOrKey?: string; whiteboardId?: string }> = [];
  const focusLoreweft: Array<{ noteId: string }> = [];
  bus.on("focus-tessera-item", (p) => focusTessera.push(p));
  bus.on("focus-loreweft-note", (p) => focusLoreweft.push(p));

  assert.deepEqual(parseAtlasUri("tessera://item/TES-7"), {
    app: "tessera",
    kind: "item",
    id: "TES-7"
  });
  assert.equal(parseAtlasUri("http://invalid"), null);
  assert.equal(parseAtlasUri("tessera://item/100%"), null);
  assert.equal(parseAtlasUri("loreweft://note/%E0%A4%A"), null);

  const switched: AtlasMode[] = [];
  const scheduled: Array<() => void> = [];
  const ok1 = openAtlasUri("tessera://whiteboard/wb%201", (m) => switched.push(m), "knowledge", {
    bus,
    schedule: (fn) => scheduled.push(fn)
  });
  const ok2 = openAtlasUri("loreweft://note/n%2F2", (m) => switched.push(m), "action", {
    bus,
    schedule: (fn) => scheduled.push(fn)
  });
  for (const fn of scheduled) fn();

  assert.equal(ok1, true);
  assert.equal(ok2, true);
  assert.deepEqual(switched, ["action", "knowledge"]);
  assert.deepEqual(focusTessera, [{ whiteboardId: "wb 1" }]);
  assert.deepEqual(focusLoreweft, [{ noteId: "n/2" }]);
});

test("@atlas/shared Drive primitives handle 401 refresh retry, multipart payload, and query escaping", async () => {
  assert.equal(GOOGLE_DRIVE_FILES_API, "https://www.googleapis.com/drive/v3/files");
  assert.equal(GOOGLE_DRIVE_UPLOAD_API, "https://www.googleapis.com/upload/drive/v3/files");
  assert.equal(escapeDriveQueryValue("O'Reilly\\notes"), "O\\'Reilly\\\\notes");

  const mp = buildDriveMultipartBody(
    { name: "test.json", parents: ["appDataFolder"] },
    '{"ok":true}',
    { boundaryPrefix: "tessera" }
  );
  assert.ok(mp.boundary.startsWith("tessera_"));
  assert.equal(mp.contentTypeHeader, `multipart/related; boundary=${mp.boundary}`);
  assert.ok(mp.body.includes(`--${mp.boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`));
  assert.ok(mp.body.includes('{"name":"test.json","parents":["appDataFolder"]}'));
  assert.ok(mp.body.endsWith(`\r\n{"ok":true}\r\n--${mp.boundary}--`));

  const origFetch = globalThis.fetch;
  const authHeaders: string[] = [];
  let refreshCount = 0;
  try {
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      authHeaders.push(headers.Authorization ?? "");
      if (authHeaders.length === 1) {
        return new Response("unauthorized", { status: 401 });
      }
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const authedFetch = createDriveAuthedFetch("tok-1", async () => {
      refreshCount++;
      return "tok-2";
    });
    const res = await authedFetch("https://www.googleapis.com/drive/v3/files");
    assert.equal(res.status, 200);
    assert.equal(refreshCount, 1);
    assert.deepEqual(authHeaders, ["Bearer tok-1", "Bearer tok-2"]);

    // Verify 401 only retries once even if refreshed token also returns 401
    authHeaders.length = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      authHeaders.push(headers.Authorization ?? "");
      return new Response("unauthorized", { status: 401 });
    }) as typeof fetch;

    const authedFetch2 = createDriveAuthedFetch("tok-a", async () => "tok-b");
    const res2 = await authedFetch2("https://www.googleapis.com/drive/v3/files");
    assert.equal(res2.status, 401);
    assert.deepEqual(authHeaders, ["Bearer tok-a", "Bearer tok-b"]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("@atlas/shared bus offline state and Atlas Drive folder isolation helpers", async () => {
  const bus = createAtlasBus();
  const events: boolean[] = [];
  assert.equal(bus.isOffline(), false);

  const off = bus.on("offline-changed", (p) => events.push(p.offline));
  bus.setOffline(true);
  bus.setOffline(true); // no-op when unchanged
  bus.setOffline(false);
  off();
  assert.deepEqual(events, [true, false]);

  bus.setOffline(true);
  bus.reset();
  assert.equal(bus.isOffline(), false);

  assert.equal(ATLAS_DRIVE_FOLDER_NAME, "Tessera Atlas Sync");
  assert.equal(ATLAS_ACTION_SYNC_FILENAME, "atlas_action_v1.json");
  assert.equal(ATLAS_ACTION_BLOB_PREFIX, "atlas-action-blob-");
  assert.equal(ATLAS_KNOWLEDGE_REGISTRY_FILENAME, "atlas-knowledge-registry.enc.json");
  assert.equal(ATLAS_KNOWLEDGE_WS_PREFIX, "atlas-knowledge-ws-");
  assert.equal(ATLAS_KNOWLEDGE_BLOB_PREFIX, "atlas-knowledge-blob-");

  assert.equal(
    buildParentedDriveNameQuery("foo'bar.json", "folder_123"),
    "name='foo\\'bar.json' and 'folder_123' in parents and trashed=false"
  );
  assert.equal(
    buildAppDataDriveNameQuery("foo'bar.json"),
    "name='foo\\'bar.json' and 'appDataFolder' in parents and trashed=false"
  );

  // ensureAtlasDriveFolderId creates folder if missing, reuses existing folder if found
  let callIndex = 0;
  const mockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    callIndex++;
    if (callIndex === 1) {
      assert.ok(url.includes("mimeType%3D'application%2Fvnd.google-apps.folder'"));
      assert.ok(url.includes("Tessera+Atlas+Sync") || url.includes("Tessera%20Atlas%20Sync"));
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }
    assert.equal(init?.method, "POST");
    return new Response(JSON.stringify({ id: "atlas-folder-99" }), { status: 200 });
  };
  const createdId = await ensureAtlasDriveFolderId(mockFetch);
  assert.equal(createdId, "atlas-folder-99");

  const existingId = await ensureAtlasDriveFolderId(async () => {
    return new Response(JSON.stringify({ files: [{ id: "existing-atlas-folder" }] }), { status: 200 });
  });
  assert.equal(existingId, "existing-atlas-folder");

  await assert.rejects(
    () => ensureAtlasDriveFolderId(async () => new Response("unauthorized", { status: 401 })),
    /Drive folder lookup failed \(401\)/
  );
});

test("@atlas/shared bus manages autoSyncEnabled, sync logs, and per-source live progress", () => {
  const bus = createAtlasBus();
  assert.equal(bus.isAutoSyncEnabled(), true);

  const autoEvents: boolean[] = [];
  const offAuto = bus.on("auto-sync-changed", (p) => autoEvents.push(p.enabled));
  bus.setAutoSyncEnabled(false);
  bus.setAutoSyncEnabled(false); // no-op when unchanged
  bus.setAutoSyncEnabled(true);
  offAuto();
  assert.deepEqual(autoEvents, [false, true]);

  let logUpdateCount = 0;
  const offLog = bus.on("sync-log-updated", () => {
    logUpdateCount++;
  });

  bus.setSyncProgress("action", {
    phase: "Uploading Action snapshot",
    currentItem: "4 tasks",
    processed: 1,
    total: 2
  });
  bus.setSyncProgress("knowledge", {
    phase: "Downloading attachments",
    currentItem: "diagram.png",
    processed: 1,
    total: 3
  });
  assert.equal(bus.getSyncProgress().length, 2);

  bus.setSyncProgress("knowledge", null);
  assert.equal(bus.getSyncProgress().length, 1);
  assert.equal(bus.getSyncProgress()[0].source, "action");

  for (let i = 0; i < 260; i++) {
    bus.appendSyncLog({
      source: i % 2 === 0 ? "action" : "knowledge",
      level: i === 259 ? "error" : "item",
      message: `Log line ${i}`,
      ...(i === 259 ? { detail: "HTTP 503" } : {})
    });
  }
  const logs = bus.getSyncLogs();
  assert.equal(logs.length, 250);
  assert.equal(logs[0].message, "Log line 10");
  assert.equal(logs[logs.length - 1].level, "error");
  assert.equal(logs[logs.length - 1].detail, "HTTP 503");
  assert.ok(logUpdateCount > 0);

  bus.clearSyncLogs();
  assert.equal(bus.getSyncLogs().length, 0);

  offLog();
  bus.setAutoSyncEnabled(false);
  bus.setSyncProgress("action", { phase: "Testing" });
  bus.appendSyncLog({ source: "atlas", level: "info", message: "before reset" });
  bus.reset();

  assert.equal(bus.isAutoSyncEnabled(), true);
  assert.equal(bus.getSyncLogs().length, 0);
  assert.equal(bus.getSyncProgress().length, 0);
});

test("restoreTessera forwards to the registered Todos action", async () => {
  const { createAtlasBus } = await import("../src/bus.ts");
  const bus = createAtlasBus();
  assert.equal(bus.restoreTessera("{}"), null, "no Todos app registered");
  const off = bus.registerTesseraActions({ restoreSnapshot: (json) => json.length });
  assert.equal(bus.restoreTessera("{\"a\":1}"), 7);
  off();
});
