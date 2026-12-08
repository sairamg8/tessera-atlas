import test from "node:test";
import assert from "node:assert/strict";
import type { ActiveFocusState } from "@tessera/core";
import {
  checkAndroidNotificationPermission,
  clearLocalOAuthConfig,
  computeFocusEndsAtEpochMs,
  dismissAndroidFocusAlarm,
  dismissDesktopFocusAlarm,
  exportBackupFile,
  getAndroidOsFontScale,
  isAndroidNative,
  isDesktopNative,
  onAndroidAlarmDismissed,
  onAndroidFocusCompleted,
  openExternalUrl,
  previewAndroidFocusAlarm,
  saveLocalOAuthConfig,
  syncAndroidFocusNotification,
  syncDesktopFocusNotification,
  triggerHaptic
} from "../src/services/storage.ts";

function makeFocus(overrides: Partial<ActiveFocusState> = {}): ActiveFocusState {
  return {
    itemId: "item-1",
    workspaceId: "ws-1",
    plannedSec: 1500,
    remainingSec: 1500,
    overtimeSec: 0,
    isOvertime: false,
    completedSoundPlayed: false,
    activeElapsedSec: 0,
    accumulatedActiveMs: 0,
    lastResumedAt: 1_000_000,
    deviceId: "test",
    running: true,
    startedAt: 1_000_000,
    lastPauseAt: null,
    interruptions: [],
    ...overrides
  };
}

function resetGlobals() {
  delete (globalThis as Record<string, unknown>).window;
}

test("computeFocusEndsAtEpochMs handles countdown, paused, and overtime states", () => {
  const running = makeFocus({ plannedSec: 1500, accumulatedActiveMs: 300_000, lastResumedAt: 1_000_000 });
  assert.equal(computeFocusEndsAtEpochMs(running, 1_100_000), 2_200_000);

  const paused = makeFocus({ running: false, remainingSec: 420 });
  assert.equal(computeFocusEndsAtEpochMs(paused, 5_000_000), 5_420_000);

  // Overtime: 1600s elapsed on a 1500s planned block -> 100s into overtime (past timestamp)
  const overtime = makeFocus({
    running: true,
    isOvertime: true,
    plannedSec: 1500,
    accumulatedActiveMs: 1_550_000,
    lastResumedAt: 2_000_000
  });
  assert.equal(computeFocusEndsAtEpochMs(overtime, 2_050_000), 1_950_000);
});

test("Android Capacitor bridge routes notifications, OAuth config, backup export, and alarm dismiss", async () => {
  const calls: Array<{ method: string; args?: unknown }> = [];
  const listeners = new Map<string, (data: { title?: string }) => void>();
  let removedCount = 0;

  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        TesseraNative: {
          oauthSaveConfig: async (opts: { jsonText: string }) => {
            calls.push({ method: "oauthSaveConfig", args: opts });
            return { configured: true, clientId: "cid", hasRefreshToken: false, email: null };
          },
          oauthClearConfig: async () => {
            calls.push({ method: "oauthClearConfig" });
            return { configured: false, clientId: null, hasRefreshToken: false, email: null };
          },
          updateFocusNotification: async (opts: unknown) => {
            calls.push({ method: "updateFocusNotification", args: opts });
          },
          clearFocusNotification: async () => {
            calls.push({ method: "clearFocusNotification" });
          },
          dismissFocusAlarm: async () => {
            calls.push({ method: "dismissFocusAlarm" });
          },
          previewFocusAlarm: async (opts: { volume: number }) => {
            calls.push({ method: "previewFocusAlarm", args: opts });
          },
          hasNotificationPermission: async () => ({ granted: false }),
          saveBackupFile: async (opts: { filename: string; content: string }) => {
            calls.push({ method: "saveBackupFile", args: opts });
            return { ok: true, location: "Downloads/tessera-flow-backup.json" };
          },
          openExternalUrl: async (opts: { url: string }) => {
            calls.push({ method: "openExternalUrl", args: opts });
          },
          addListener: (event: string, cb: (data: { title?: string }) => void) => {
            listeners.set(event, cb);
            return {
              remove: async () => {
                removedCount += 1;
              }
            };
          }
        }
      }
    }
  };

  try {
    assert.equal(isAndroidNative(), true);
    assert.equal(isDesktopNative(), false);

    const saved = await saveLocalOAuthConfig('{"installed":{"client_id":"a","client_secret":"b"}}');
    assert.equal(saved.configured, true);

    const cleared = await clearLocalOAuthConfig();
    assert.equal(cleared.configured, false);

    await syncAndroidFocusNotification(makeFocus(), "Write Tests", 45, 70);
    await syncAndroidFocusNotification(null);
    dismissAndroidFocusAlarm();
    assert.equal(await previewAndroidFocusAlarm(120), true);

    assert.equal(await checkAndroidNotificationPermission(), false);
    const loc = await exportBackupFile("backup.json", "{}");
    assert.equal(loc, "Downloads/tessera-flow-backup.json");

    await openExternalUrl("https://www.google.com/device");

    let completedTitle: string | undefined;
    let dismissedFired = false;
    const unsub = onAndroidFocusCompleted((t) => {
      completedTitle = t;
    });
    const unsubDismiss = onAndroidAlarmDismissed(() => {
      dismissedFired = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    listeners.get("focusCompleted")?.({ title: "Deep Work" });
    listeners.get("alarmDismissed")?.({});
    assert.equal(completedTitle, "Deep Work");
    assert.equal(dismissedFired, true);
    unsub();
    unsubDismiss();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(removedCount, 2);

    const methods = calls.map((c) => c.method);
    assert.deepEqual(methods, [
      "oauthSaveConfig",
      "oauthClearConfig",
      "updateFocusNotification",
      "clearFocusNotification",
      "dismissFocusAlarm",
      "previewFocusAlarm",
      "saveBackupFile",
      "openExternalUrl"
    ]);
    assert.equal((calls[2]?.args as { alarmVolume?: number })?.alarmVolume, 70);
    assert.equal((calls[5]?.args as { volume?: number })?.volume, 100);
  } finally {
    resetGlobals();
  }
});

test("Desktop Tauri bridge routes OAuth config, backup export, focus alarm, and external URL", async () => {
  const invokes: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args });
          if (cmd === "tessera_oauth_save_config") {
            return { configured: true, clientId: "desk-id", hasRefreshToken: false, email: null };
          }
          if (cmd === "tessera_oauth_clear_config") {
            return { configured: false, clientId: null, hasRefreshToken: false, email: null };
          }
          if (cmd === "save_backup_file") {
            return { ok: true, location: "/home/user/Downloads/tessera-flow-backup.json" };
          }
          return null;
        }
      }
    }
  };

  try {
    assert.equal(isDesktopNative(), true);
    assert.equal(isAndroidNative(), false);

    const saved = await saveLocalOAuthConfig('{"installed":{"client_id":"a","client_secret":"b"}}');
    assert.equal(saved.clientId, "desk-id");

    const cleared = await clearLocalOAuthConfig();
    assert.equal(cleared.configured, false);

    syncDesktopFocusNotification(null, "Task", 30);
    syncDesktopFocusNotification(makeFocus({ running: true, isOvertime: false, plannedSec: 600, accumulatedActiveMs: 0, lastResumedAt: Date.now() }), "Task", 45);
    dismissDesktopFocusAlarm();

    const loc = await exportBackupFile("tessera-flow-backup.json", "{}");
    assert.equal(loc, "/home/user/Downloads/tessera-flow-backup.json");

    await openExternalUrl("https://www.google.com/device");

    assert.deepEqual(
      invokes.map((i) => i.cmd),
      [
        "tessera_oauth_save_config",
        "tessera_oauth_clear_config",
        "sync_desktop_focus_alarm",
        "sync_desktop_focus_alarm",
        "dismiss_desktop_focus_alarm",
        "save_backup_file",
        "open_external_url"
      ]
    );
    assert.equal(invokes[2]?.args?.running, false);
    assert.equal(invokes[3]?.args?.running, true);
    assert.equal(invokes[3]?.args?.alarmDurationSec, 45);
  } finally {
    resetGlobals();
  }
});

test("Android fontScale clamping and haptic feedback bridge", async () => {
  const hapticStyles: string[] = [];
  let reportedScale = 1.6;
  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        TesseraNative: {
          getFontScale: async () => ({ fontScale: reportedScale }),
          hapticFeedback: async ({ style }: { style: string }) => {
            hapticStyles.push(style);
          }
        }
      }
    }
  };
  try {
    assert.equal(await getAndroidOsFontScale(), 1.35);
    reportedScale = 0.6;
    assert.equal(await getAndroidOsFontScale(), 0.85);
    reportedScale = 1.15;
    assert.equal(await getAndroidOsFontScale(), 1.15);

    triggerHaptic("tick");
    triggerHaptic("confirm");
    triggerHaptic("warning");
    assert.deepEqual(hapticStyles, ["tick", "confirm", "warning"]);
  } finally {
    resetGlobals();
  }
});
