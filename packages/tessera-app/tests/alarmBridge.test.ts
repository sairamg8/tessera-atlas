import test from "node:test";
import assert from "node:assert/strict";
import type { ActiveFocusState } from "@tessera/core";
import {
  dismissAndroidFocusAlarm,
  dismissDesktopFocusAlarm,
  getAndroidFocusAlarmState,
  isAndroidFocusAlarmRinging,
  onAndroidAlarmDismissed,
  previewAndroidFocusAlarm,
  stopAndroidPreviewAlarm,
  syncAndroidBreakAlarm,
  syncAndroidCustomAlarmAudio,
  syncAndroidFocusNotification,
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
