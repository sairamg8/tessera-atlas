import test from "node:test";
import assert from "node:assert/strict";
import { createAtlasBus, openAtlasUri, parseAtlasUri, type AtlasMode } from "../src/index.ts";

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
