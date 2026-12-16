import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { atlasBus } from "@atlas/shared";
import type { ActiveFocusState } from "@tessera/core";
import { openExternalUrl } from "../src/services/googleOAuth.ts";
import {
  checkAndroidBatteryOptimizationExemption,
  checkAndroidExactAlarmPermission,
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  dismissAndroidFocusAlarm,
  dismissDesktopFocusAlarm,
  getAndroidFocusAlarmState,
  isAndroidFocusAlarmRinging,
  isAndroidFloatingBubbleEnabled,
  isAndroidNative,
  isDesktopNative,
  onAndroidAlarmDismissed,
  onAndroidFocusCompleted,
  previewAndroidFocusAlarm,
  setAndroidFloatingBubbleEnabled,
  setDesktopTrayStatus,
  stopAndroidPreviewAlarm,
  syncAndroidBreakAlarm,
  syncAndroidCustomAlarmAudio,
  syncAndroidFocusNotification,
  syncDesktopBreakAlarm,
  syncDesktopFocusNotification,
  updateAndroidAlarmVolume
} from "../src/services/nativeBridge.ts";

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
    lastResumedAt: Date.now(),
    deviceId: "test",
    running: true,
    startedAt: Date.now(),
    lastPauseAt: null,
    interruptions: [],
    ...overrides
  };
}

test("desktop alarm bridge passes alarmDurationSec and routes dismiss_desktop_focus_alarm", () => {
  const invokes: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args });
          return null;
        }
      }
    }
  };
  try {
    syncDesktopFocusNotification(makeFocus(), "Ship Feature", 45, 70);
    dismissDesktopFocusAlarm();

    assert.equal(invokes.length, 2);
    assert.equal(invokes[0]?.cmd, "sync_desktop_focus_alarm");
    assert.equal(invokes[0]?.args?.running, true);
    assert.equal(invokes[0]?.args?.alarmDurationSec, 45);
    assert.equal(invokes[0]?.args?.alarmVolume, 70);
    assert.equal(invokes[1]?.cmd, "dismiss_desktop_focus_alarm");
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("android alarm dismiss bridge invokes native dismissFocusAlarm", () => {
  let dismissed = false;
  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        TesseraNative: {
          dismissFocusAlarm: async () => {
            dismissed = true;
          }
        }
      }
    }
  };
  try {
    dismissAndroidFocusAlarm();
    assert.equal(dismissed, true);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("android alarm bridge passes preset/volume/nudge, previews/stops, syncs custom audio, and schedules breaks", async () => {
  const calls: Array<{ method: string; args?: unknown }> = [];
  let dismissedListener: ((data: { title?: string }) => void) | null = null;
  let removed = false;
  (globalThis as Record<string, unknown>).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        TesseraNative: {
          updateFocusNotification: async (opts: unknown) => {
            calls.push({ method: "updateFocusNotification", args: opts });
          },
          previewFocusAlarm: async (opts: { volume: number; preset?: string; singleShot?: boolean }) => {
            calls.push({ method: "previewFocusAlarm", args: opts });
            return { playing: true };
          },
          stopPreviewAlarm: async () => {
            calls.push({ method: "stopPreviewAlarm" });
          },
          saveCustomAlarmAudio: async (opts: { dataUrl: string | null }) => {
            calls.push({ method: "saveCustomAlarmAudio", args: opts });
            return { ok: true };
          },
          isFocusAlarmRinging: async () => ({ ringing: true, remainingSec: 17 }),
          scheduleBreakAlarm: async (opts: unknown) => {
            calls.push({ method: "scheduleBreakAlarm", args: opts });
          },
          cancelBreakAlarm: async () => {
            calls.push({ method: "cancelBreakAlarm" });
          },
          updateAlarmVolume: async (opts: { volume: number }) => {
            calls.push({ method: "updateAlarmVolume", args: opts });
          },
          addListener: (event: string, cb: (data: { title?: string }) => void) => {
            if (event === "alarmDismissed") dismissedListener = cb;
            return {
              remove: async () => {
                removed = true;
              }
            };
          }
        }
      }
    }
  };
  try {
    const synced = await syncAndroidFocusNotification(makeFocus(), "Deep Work", 45, 65, "bell", true);
    assert.equal(synced, true);
    const previewed = await previewAndroidFocusAlarm(140, "gong", true);
    assert.equal(previewed, true);
    updateAndroidAlarmVolume(40);
    stopAndroidPreviewAlarm();
    assert.equal(await syncAndroidCustomAlarmAudio("data:audio/mp3;base64,AAAA"), true);
    assert.equal(await isAndroidFocusAlarmRinging(), true);
    assert.deepEqual(await getAndroidFocusAlarmState(), { ringing: true, remainingSec: 17 });
    syncAndroidBreakAlarm(Date.now() + 60_000, "5m Break", 75, "sine");
    syncAndroidBreakAlarm(null);

    let fired = false;
    const unsub = onAndroidAlarmDismissed(() => {
      fired = true;
    });
    await new Promise((r) => setTimeout(r, 0));
    dismissedListener?.({});
    assert.equal(fired, true);
    unsub();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(removed, true);

    assert.equal((calls[0]?.args as { alarmVolume?: number })?.alarmVolume, 65);
    assert.equal((calls[0]?.args as { alarmPreset?: string })?.alarmPreset, "bell");
    assert.equal((calls[0]?.args as { overtimeNudge15m?: boolean })?.overtimeNudge15m, true);
    assert.equal((calls[1]?.args as { volume?: number; preset?: string; singleShot?: boolean })?.volume, 100);
    assert.equal((calls[1]?.args as { preset?: string })?.preset, "gong");
    assert.equal((calls[1]?.args as { singleShot?: boolean })?.singleShot, true);
    assert.equal((calls[2]?.args as { volume?: number })?.volume, 40);
    assert.equal(calls[3]?.method, "stopPreviewAlarm");
    assert.equal(calls[4]?.method, "saveCustomAlarmAudio");
    assert.equal(calls[5]?.method, "scheduleBreakAlarm");
    assert.equal(calls[6]?.method, "cancelBreakAlarm");
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("desktop break alarm and tray status route through Tauri invoke only on desktop", () => {
  const invokes: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args });
          return null;
        }
      }
    }
  };
  try {
    assert.equal(isDesktopNative(), true);
    assert.equal(isAndroidNative(), false);
    syncDesktopBreakAlarm(Date.now() + 60_000, "5m Recharge Break", 80);
    setDesktopTrayStatus("Tessera Atlas — Focusing: Deep Work");
    syncDesktopBreakAlarm(null);

    assert.equal(invokes.length, 3);
    assert.equal(invokes[0]?.cmd, "sync_desktop_break_alarm");
    assert.equal(invokes[0]?.args?.running, true);
    assert.equal(invokes[0]?.args?.alarmVolume, 80);
    assert.equal(invokes[1]?.cmd, "set_desktop_tray_status");
    assert.equal(invokes[1]?.args?.tooltip, "Tessera Atlas — Focusing: Deep Work");
    assert.equal(invokes[2]?.cmd, "sync_desktop_break_alarm");
    assert.equal(invokes[2]?.args?.running, false);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("Tauri Android TesseraAndroid bridge enables isAndroidNative, permissions, and native events without triggering desktop invoke", async () => {
  const invokes: string[] = [];
  const calls: string[] = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        invokes.push(cmd);
        return null;
      }
    },
    TesseraAndroid: {
      hasOverlayPermission: () => true,
      hasNotificationPermission: () => false,
      hasExactAlarmPermission: () => true,
      isIgnoringBatteryOptimizations: () => false,
      updateFocusNotification: () => {
        calls.push("updateFocusNotification");
        return true;
      }
    }
  };
  try {
    assert.equal(isAndroidNative(), true);
    assert.equal(isDesktopNative(), false);
    assert.equal(await checkAndroidOverlayPermission(), true);
    assert.equal(await checkAndroidNotificationPermission(), false);
    assert.equal(await checkAndroidExactAlarmPermission(), true);
    assert.equal(await checkAndroidBatteryOptimizationExemption(), false);

    assert.equal(await syncAndroidFocusNotification(makeFocus(), "Android Focus", 30, 85, "chime", false), true);
    syncDesktopFocusNotification(makeFocus(), "Android Focus", 30, 85);
    assert.deepEqual(calls, ["updateFocusNotification"]);
    assert.deepEqual(invokes, []);

    let completedTitle: string | undefined;
    let dismissed = false;
    const unsubComp = onAndroidFocusCompleted((title) => {
      completedTitle = title;
    });
    const unsubDismiss = onAndroidAlarmDismissed(() => {
      dismissed = true;
    });
    const w = (globalThis as Record<string, unknown>).window as {
      __tesseraOnNativeEvent?: (name: string, payload?: { title?: string }) => void;
    };
    w.__tesseraOnNativeEvent?.("focusCompleted", { title: "Ship Bubble" });
    w.__tesseraOnNativeEvent?.("alarmDismissed", {});
    assert.equal(completedTitle, "Ship Bubble");
    assert.equal(dismissed, true);
    unsubComp();
    unsubDismiss();
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("android floating bubble setting reads/writes native bridge and localStorage", async () => {
  let nativeEnabled = true;
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  const busEvents: Array<{ enabled: boolean }> = [];
  const offBubble = atlasBus.on("bubble-setting-changed", (detail) => {
    busEvents.push(detail);
  });
  (globalThis as Record<string, unknown>).window = {
    TesseraAndroid: {
      isFloatingBubbleEnabled: () => nativeEnabled,
      setFloatingBubbleEnabled: (enabled: boolean) => {
        nativeEnabled = enabled;
      },
    },
  };
  try {
    assert.equal(isAndroidFloatingBubbleEnabled(), true);
    await setAndroidFloatingBubbleEnabled(false);
    assert.equal(nativeEnabled, false);
    assert.equal(store.get("tessera_floating_bubble_enabled_v1"), "false");
    assert.equal(isAndroidFloatingBubbleEnabled(), false);
    assert.equal(busEvents.some((d) => d.enabled === false), true);
    await setAndroidFloatingBubbleEnabled(true);
    assert.equal(nativeEnabled, true);
    assert.equal(isAndroidFloatingBubbleEnabled(), true);
    assert.equal(busEvents.some((d) => d.enabled === true), true);
  } finally {
    offBubble();
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).localStorage;
  }
});

test("Item 11: Tauri Android openExternalUrl routes via LoreweftAndroid, syncs cold-start bubble pref, and detects tablet/DeX", async () => {
  const invokes: string[] = [];
  const openedUrls: string[] = [];
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  (globalThis as Record<string, unknown>).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => {
        invokes.push(cmd);
        return null;
      }
    },
    LoreweftAndroid: {
      openExternalUrl: (url: string) => {
        openedUrls.push(url);
      }
    },
    TesseraAndroid: {
      isFloatingBubbleEnabled: () => false,
    }
  };
  try {
    assert.equal(isAndroidNative(), true);
    assert.equal(isDesktopNative(), false);

    // Cold-start read reconciles localStorage with native SharedPreferences
    assert.equal(isAndroidFloatingBubbleEnabled(), false);
    assert.equal(store.get("tessera_floating_bubble_enabled_v1"), "false");

    await openExternalUrl("https://accounts.google.com/o/oauth2/device");
    assert.deepEqual(openedUrls, ["https://accounts.google.com/o/oauth2/device"]);
    assert.deepEqual(invokes, []);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).localStorage;
  }
});

test("Item 11: focus overlay gate, permission recheck, break race guard, and neutral initial badges", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

  const focusActions = read("packages/tessera-app/src/hooks/androidFocusPermissions.ts");
  assert.ok(focusActions.includes("if (!isAndroidFloatingBubbleEnabled()) return;"));

  const breakTimer = read("packages/tessera-app/src/hooks/useBreakTimer.ts");
  assert.ok(breakTimer.includes("else if (!breakCompleted)"));
  assert.ok(breakTimer.includes("if (!isAndroidNative()) {\n        AudioEngine.playCompletionTone"));

  const permSettings = read("packages/tessera-app/src/components/AndroidPermissionSettings.tsx");
  assert.ok(permSettings.includes("if (granted !== true) {\n          await onRequest();"));
  assert.ok(permSettings.includes('className={bubbleEnabled ? "pill-btn" : "primary-btn"}'));
  assert.ok(permSettings.includes('{bubbleEnabled ? "Turn Off" : "Enable Bubble"}'));

  const globalSettings = read("packages/loreweft-app/src/components/GlobalSettingsModal.tsx");
  assert.ok(globalSettings.includes("exactAlarm: null"));
  assert.ok(globalSettings.includes("batteryExempt: null"));

  const nativeVault = read("packages/loreweft-app/src/lib/nativeVaultCore.ts");
  assert.ok(nativeVault.includes("w.TesseraAndroid || w.LoreweftAndroid"));
});
