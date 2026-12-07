import assert from "node:assert/strict";
import test from "node:test";
import type { ActiveFocusState } from "@tessera/core";
import { resolveFocusAlarmDismissPlan } from "../src/hooks/focusPlatformSync.ts";
import {
  dismissAndroidFocusAlarm,
  dismissDesktopFocusAlarm,
  syncAndroidFocusNotification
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

test("resolveFocusAlarmDismissPlan never dismisses Android alarm on start, resume, task switch, extend, or clear", () => {
  const onMountRunning = resolveFocusAlarmDismissPlan({ itemId: "item-1", running: true }, "");
  assert.deepEqual(onMountRunning, {
    nextDismissKey: "item-1:true",
    shouldDismissDesktop: true,
    shouldDismissAndroid: false
  });

  const onPause = resolveFocusAlarmDismissPlan({ itemId: "item-1", running: false }, onMountRunning.nextDismissKey);
  assert.deepEqual(onPause, {
    nextDismissKey: "item-1:false",
    shouldDismissDesktop: false,
    shouldDismissAndroid: false
  });

  const onResume = resolveFocusAlarmDismissPlan({ itemId: "item-1", running: true }, onPause.nextDismissKey);
  assert.deepEqual(onResume, {
    nextDismissKey: "item-1:true",
    shouldDismissDesktop: true,
    shouldDismissAndroid: false
  });

  const onTaskSwitch = resolveFocusAlarmDismissPlan({ itemId: "item-2", running: true }, onResume.nextDismissKey);
  assert.deepEqual(onTaskSwitch, {
    nextDismissKey: "item-2:true",
    shouldDismissDesktop: true,
    shouldDismissAndroid: false
  });

  const onTargetReachedWait = resolveFocusAlarmDismissPlan({ itemId: "item-2", running: false }, onTaskSwitch.nextDismissKey);
  assert.deepEqual(onTargetReachedWait, {
    nextDismissKey: "item-2:false",
    shouldDismissDesktop: false,
    shouldDismissAndroid: false
  });

  const onExtendOrOvertime = resolveFocusAlarmDismissPlan({ itemId: "item-2", running: true }, onTargetReachedWait.nextDismissKey);
  assert.deepEqual(onExtendOrOvertime, {
    nextDismissKey: "item-2:true",
    shouldDismissDesktop: true,
    shouldDismissAndroid: false
  });

  const onDuplicateRender = resolveFocusAlarmDismissPlan({ itemId: "item-2", running: true }, onExtendOrOvertime.nextDismissKey);
  assert.deepEqual(onDuplicateRender, {
    nextDismissKey: "item-2:true",
    shouldDismissDesktop: false,
    shouldDismissAndroid: false
  });

  const onClear = resolveFocusAlarmDismissPlan(null, onDuplicateRender.nextDismissKey);
  assert.deepEqual(onClear, {
    nextDismissKey: "none",
    shouldDismissDesktop: true,
    shouldDismissAndroid: false
  });
});

test("Android focus sync updates notification without invoking dismissFocusAlarm across lifecycle transitions", async () => {
  const nativeCalls: string[] = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI_INTERNALS__: { invoke: async () => null },
    TesseraAndroid: {
      updateFocusNotification: () => {
        nativeCalls.push("updateFocusNotification");
        return true;
      },
      clearFocusNotification: () => {
        nativeCalls.push("clearFocusNotification");
      },
      dismissFocusAlarm: () => {
        nativeCalls.push("dismissFocusAlarm");
      }
    }
  };
  try {
    let lastKey = "";
    const steps: Array<ActiveFocusState | null> = [
      makeFocus({ itemId: "task-a", running: true }),
      makeFocus({ itemId: "task-a", running: false, remainingSec: 900 }),
      makeFocus({ itemId: "task-a", running: true, remainingSec: 900 }),
      makeFocus({ itemId: "task-b", running: true }),
      makeFocus({ itemId: "task-b", running: false, remainingSec: 0, completedSoundPlayed: true }),
      makeFocus({ itemId: "task-b", running: true, isOvertime: true, remainingSec: 0 }),
      null
    ];

    for (const focus of steps) {
      await syncAndroidFocusNotification(focus, "Focus Task", 30, 85, "chime", false);
      const plan = resolveFocusAlarmDismissPlan(focus, lastKey);
      lastKey = plan.nextDismissKey;
      if (plan.shouldDismissAndroid) {
        dismissAndroidFocusAlarm();
      }
      if (plan.shouldDismissDesktop) {
        dismissDesktopFocusAlarm();
      }
    }

    assert.equal(nativeCalls.includes("dismissFocusAlarm"), false);
    assert.deepEqual(nativeCalls, [
      "updateFocusNotification",
      "updateFocusNotification",
      "updateFocusNotification",
      "updateFocusNotification",
      // completedSoundPlayed && !running && remainingSec === 0 && !isOvertime short-circuits syncAndroidFocusNotification
      "updateFocusNotification",
      "clearFocusNotification"
    ]);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});

test("Desktop focus sync still triggers dismissDesktopFocusAlarm on running transitions and clear", () => {
  const tauriCalls: string[] = [];
  (globalThis as Record<string, unknown>).window = {
    __TAURI__: {
      core: {
        invoke: async (cmd: string) => {
          tauriCalls.push(cmd);
          return null;
        }
      }
    }
  };
  try {
    let lastKey = "";
    for (const focus of [
      { itemId: "t1", running: true },
      { itemId: "t1", running: false },
      { itemId: "t1", running: true },
      null
    ]) {
      const plan = resolveFocusAlarmDismissPlan(focus, lastKey);
      lastKey = plan.nextDismissKey;
      if (plan.shouldDismissDesktop) {
        dismissDesktopFocusAlarm();
      }
    }
    assert.deepEqual(tauriCalls, [
      "dismiss_desktop_focus_alarm",
      "dismiss_desktop_focus_alarm",
      "dismiss_desktop_focus_alarm"
    ]);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }
});
