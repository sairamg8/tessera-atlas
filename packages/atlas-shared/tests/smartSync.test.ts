import test from "node:test";
import assert from "node:assert/strict";
import {
  AtlasSyncCoordinator,
  ReachabilityMonitor,
  atlasSyncCoordinator,
  classifySyncError,
  createAtlasBus,
  invalidateAtlasDriveFolderCache,
  loadPersistedDirtyTabs,
  loadSmartSyncPrefs,
  resolveAtlasDriveFolderId,
} from "../src/index.ts";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
}

test("SmartSync defaults autoSyncEnabled=true, keeps manualOffline=false automatically, and reflects reachability on bus", () => {
  const storage = createMemoryStorage();
  const initial = loadSmartSyncPrefs(storage);
  assert.equal(initial.autoSyncEnabled, true);
  assert.equal(initial.manualOffline, false);

  storage.setItem(
    "loreweft-vault-storage",
    JSON.stringify({ state: { sync: { offline: true }, autoSyncEnabled: false } })
  );
  const migrated = loadSmartSyncPrefs(storage);
  assert.equal(migrated.manualOffline, false);
  assert.equal(migrated.autoSyncEnabled, true);

  const bus = createAtlasBus();
  const reach = new ReachabilityMonitor({ probeFn: async () => true });
  reach.handleNativeSignal({ online: false, validated: false });
  const coord = new AtlasSyncCoordinator({
    bus,
    reachability: reach,
    storage,
    bindLifecycle: false,
  });
  assert.equal(bus.isOffline(), true);
  reach.handleNativeSignal({ online: true, validated: true });
  assert.equal(bus.isOffline(), false);
  coord.destroy();
  reach.destroy();
});

test("resolveAtlasDriveFolderId deduplicates concurrent Action & Knowledge lookups", async () => {
  invalidateAtlasDriveFolderCache();
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ files: [{ id: "shared-folder-1" }] }), { status: 200 });
  };
  const [a, b] = await Promise.all([
    resolveAtlasDriveFolderId(fetchFn, "user@example.com"),
    resolveAtlasDriveFolderId(fetchFn, "user@example.com"),
  ]);
  assert.equal(a, "shared-folder-1");
  assert.equal(b, "shared-folder-1");
  assert.equal(calls, 1);
  invalidateAtlasDriveFolderCache();
});

test("AtlasSyncCoordinator runs single-flight sequential Action+Knowledge sync, persists dirty queue, and flushes on reconnect", async () => {
  const storage = createMemoryStorage();
  const bus = createAtlasBus();
  const reach = new ReachabilityMonitor({ probeFn: async () => true });
  reach.handleNativeSignal({ online: false, validated: false });

  const coord = new AtlasSyncCoordinator({
    bus,
    reachability: reach,
    storage,
    bindLifecycle: false,
  });

  const events: string[] = [];
  let activeRuns = 0;
  let maxConcurrent = 0;

  coord.registerTab({
    tab: "action",
    isConnected: () => true,
    isDirty: () => false,
    runSync: async ({ reason, forceUpload }) => {
      activeRuns++;
      maxConcurrent = Math.max(maxConcurrent, activeRuns);
      events.push(`action:${reason}:${forceUpload}`);
      await new Promise((r) => setTimeout(r, 15));
      activeRuns--;
      return { ok: true, status: "synced", message: "ok" };
    },
  });

  coord.registerTab({
    tab: "knowledge",
    isConnected: () => true,
    isDirty: () => false,
    runSync: async ({ reason, forceUpload }) => {
      activeRuns++;
      maxConcurrent = Math.max(maxConcurrent, activeRuns);
      events.push(`knowledge:${reason}:${forceUpload}`);
      await new Promise((r) => setTimeout(r, 10));
      activeRuns--;
      return { ok: true, status: "synced", message: "ok" };
    },
  });

  // Offline edit queues cleanly without running network sync
  coord.markDirty("knowledge", { scheduleDebounce: false });
  assert.equal(loadPersistedDirtyTabs(storage).knowledge, true);

  // Coming online automatically flushes queued knowledge edits and runs single-flight Action+Knowledge
  reach.handleNativeSignal({ online: true, validated: true });
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(maxConcurrent, 1);
  assert.equal(loadPersistedDirtyTabs(storage).knowledge, false);
  assert.ok(events.some((e) => e.startsWith("knowledge:reconnect:true")));

  // Auth 401 opens circuit breaker and stops auto-sync until OAuth reconnects
  const failingCoord = new AtlasSyncCoordinator({
    bus: createAtlasBus(),
    reachability: new ReachabilityMonitor({ probeFn: async () => true }),
    storage: createMemoryStorage(),
    bindLifecycle: false,
  });
  let authCalls = 0;
  failingCoord.registerTab({
    tab: "action",
    isConnected: () => true,
    isDirty: () => false,
    runSync: async () => {
      authCalls++;
      return { ok: false, status: "error", message: "Drive HTTP 401 invalid_grant" };
    },
  });
  await failingCoord.syncNow("action", "manual");
  await failingCoord.syncNow("action", "poll");
  assert.equal(authCalls, 1);
  assert.equal(failingCoord.getTelemetry().pausedReason, "auth-expired");

  failingCoord.destroy();
  coord.destroy();
  reach.destroy();
});

test("classifySyncError distinguishes auth, rate_limit, network, and passphrase", () => {
  assert.equal(classifySyncError(new Error("HTTP 401 invalid_grant")).kind, "auth");
  assert.equal(classifySyncError(new Error("HTTP 429 Too Many Requests"), 429, "12").kind, "rate_limit");
  assert.equal(classifySyncError(new Error("Failed to fetch")).kind, "network");
  assert.equal(classifySyncError(new Error("PASSPHRASE_REQUIRED")).kind, "passphrase");
  assert.equal(typeof atlasSyncCoordinator.getTelemetry().prefs.autoSyncEnabled, "boolean");
});

test("AtlasSyncCoordinator.syncNow drains queued targets without self-deadlock", async () => {
  const reach = new ReachabilityMonitor({ probeFn: async () => true });
  reach.handleNativeSignal({ online: true, validated: true });
  const coord = new AtlasSyncCoordinator({
    bus: createAtlasBus(),
    reachability: reach,
    storage: createMemoryStorage(),
    bindLifecycle: false,
  });

  const runs: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => {
    releaseFirst = r;
  });
  let firstCall = true;

  coord.registerTab({
    tab: "action",
    isConnected: () => true,
    isDirty: () => false,
    runSync: async ({ reason }) => {
      runs.push(`action:${reason}`);
      if (firstCall) {
        firstCall = false;
        await firstGate;
      }
      return { ok: true, status: "synced", message: "action ok" };
    },
  });
  coord.registerTab({
    tab: "knowledge",
    isConnected: () => true,
    isDirty: () => false,
    runSync: async ({ reason }) => {
      runs.push(`knowledge:${reason}`);
      return { ok: true, status: "synced", message: "knowledge ok" };
    },
  });

  const p1 = coord.syncNow("action", "manual");
  // Queue both knowledge and action while p1 is in flight
  const p2 = coord.syncNow("knowledge", "manual");
  const p3 = coord.syncNow("action", "debounce");

  releaseFirst();
  const [res] = await Promise.all([p1, p2, p3]);
  assert.equal(res.action?.status, "synced");
  assert.equal(res.knowledge?.status, "synced");
  assert.deepEqual(runs, ["action:manual", "action:debounce", "knowledge:debounce"]);

  coord.destroy();
  reach.destroy();
});

test("ReachabilityMonitor.refresh treats unvalidated Android __atlasNetworkStatus as offline", async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    __atlasNetworkStatus: { online: true, validated: false, metered: false, transport: "wifi" },
  };
  try {
    const reach = new ReachabilityMonitor({ probeFn: async () => true });
    assert.equal(reach.getStatus().online, false);
    const refreshed = await reach.refresh({ probe: false });
    assert.equal(refreshed.online, false);
    reach.destroy();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});
