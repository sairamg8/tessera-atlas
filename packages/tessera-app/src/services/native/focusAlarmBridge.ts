import type { ActiveFocusState } from "@tessera/core";
import {
  getCapacitorNativePlugin,
  getTauriAndroidRaw,
  getTauriInvoke,
  isDesktopNative,
} from "./tauriAndroidAdapter.ts";

const BUBBLE_ENABLED_STORAGE_KEY = "tessera_floating_bubble_enabled_v1";

export function isAndroidFloatingBubbleEnabled(): boolean {
  const raw = getTauriAndroidRaw();
  if (raw?.isFloatingBubbleEnabled) {
    try {
      const nativeEnabled = Boolean(raw.isFloatingBubbleEnabled());
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(BUBBLE_ENABLED_STORAGE_KEY, nativeEnabled ? "true" : "false");
        } catch {
          // Ignore storage sync errors
        }
      }
      return nativeEnabled;
    } catch {
      // Fall back to localStorage
    }
  }
  if (typeof window !== "undefined") {
    try {
      return localStorage.getItem(BUBBLE_ENABLED_STORAGE_KEY) !== "false";
    } catch {
      // Ignore storage read errors
    }
  }
  return true;
}

export async function setAndroidFloatingBubbleEnabled(enabled: boolean): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(BUBBLE_ENABLED_STORAGE_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage write errors
    }
  }
  const plugin = getCapacitorNativePlugin();
  if (plugin?.setFloatingBubbleEnabled) {
    await plugin.setFloatingBubbleEnabled({ enabled }).catch(() => {});
  } else {
    getTauriAndroidRaw()?.setFloatingBubbleEnabled?.(Boolean(enabled));
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("atlas:bubble-setting-changed", { detail: { enabled } }));
  }
}

export function computeFocusEndsAtEpochMs(focus: ActiveFocusState, nowTs: number = Date.now()): number {
  if (!focus.running) {
    return nowTs + Math.max(0, focus.remainingSec) * 1000;
  }
  const elapsedMs = focus.accumulatedActiveMs + (focus.lastResumedAt ? Math.max(0, nowTs - focus.lastResumedAt) : 0);
  if (focus.isOvertime || elapsedMs >= focus.plannedSec * 1000) {
    const overtimeMs = Math.max(0, elapsedMs - focus.plannedSec * 1000);
    return Math.round(nowTs - overtimeMs);
  }
  const remainingMs = Math.max(0, focus.plannedSec * 1000 - elapsedMs);
  return Math.round(nowTs + remainingMs);
}

export async function syncAndroidFocusNotification(
  focus: ActiveFocusState | null,
  taskTitle?: string,
  alarmDurationSec = 30,
  alarmVolume = 85,
  alarmPreset = "chime",
  overtimeNudge15m = false
): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin) return true;
  if (focus && !focus.running && focus.completedSoundPlayed &&
      focus.remainingSec === 0 && !focus.isOvertime) return true;
  if (!focus) {
    try {
      await plugin.clearFocusNotification();
      return true;
    } catch {
      return false;
    }
  }
  const endsAtEpochMs = computeFocusEndsAtEpochMs(focus);
  const clampedVolume = Math.max(0, Math.min(100, Math.round(Number.isFinite(alarmVolume) ? alarmVolume : 85)));
  try {
    await plugin.updateFocusNotification({
      running: focus.running,
      taskTitle: taskTitle || "Deep Focus",
      endsAtEpochMs,
      remainingSec: focus.remainingSec,
      alarmDurationSec,
      alarmVolume: clampedVolume,
      alarmPreset,
      overtimeNudge15m,
      isOvertime: focus.isOvertime,
    });
    return true;
  } catch {
    return false;
  }
}

export function dismissAndroidFocusAlarm(): void {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.dismissFocusAlarm) return;
  void plugin.dismissFocusAlarm().catch(() => {});
}

export async function previewAndroidFocusAlarm(
  volume = 85,
  preset = "chime",
  singleShot = false
): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.previewFocusAlarm) return false;
  const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(volume) ? volume : 85)));
  try {
    const res = await plugin.previewFocusAlarm({ volume: clamped, preset, singleShot });
    if (res && typeof res === "object" && "playing" in res) {
      return Boolean(res.playing);
    }
    return clamped > 0;
  } catch {
    return false;
  }
}

export function stopAndroidPreviewAlarm(): void {
  const plugin = getCapacitorNativePlugin();
  if (plugin?.stopPreviewAlarm) {
    void plugin.stopPreviewAlarm().catch(() => {});
    return;
  }
  if (plugin?.dismissFocusAlarm) {
    void plugin.dismissFocusAlarm().catch(() => {});
  }
}

export async function syncAndroidCustomAlarmAudio(dataUrl: string | null): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.saveCustomAlarmAudio) return true;
  try {
    const res = await plugin.saveCustomAlarmAudio({ dataUrl });
    return res && typeof res === "object" && "ok" in res ? Boolean(res.ok) : true;
  } catch {
    return false;
  }
}

export async function getAndroidFocusAlarmState(): Promise<{ ringing: boolean; remainingSec: number }> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.isFocusAlarmRinging) return { ringing: false, remainingSec: 0 };
  try {
    const res = await plugin.isFocusAlarmRinging();
    const ringing = Boolean(res?.ringing);
    const rawRem = typeof res?.remainingSec === "number" && Number.isFinite(res.remainingSec)
      ? Math.max(0, Math.ceil(res.remainingSec))
      : 0;
    return {
      ringing: ringing && (res?.remainingSec === undefined || rawRem > 0),
      remainingSec: ringing ? rawRem : 0,
    };
  } catch {
    return { ringing: false, remainingSec: 0 };
  }
}

export async function isAndroidFocusAlarmRinging(): Promise<boolean> {
  const state = await getAndroidFocusAlarmState();
  return state.ringing;
}

export function syncAndroidBreakAlarm(
  endsAtEpochMs: number | null,
  label = "Recharge Break",
  alarmVolume = 85,
  alarmPreset = "chime"
): void {
  const plugin = getCapacitorNativePlugin();
  if (!plugin) return;
  if (!endsAtEpochMs || endsAtEpochMs <= Date.now()) {
    void plugin.cancelBreakAlarm?.().catch(() => {});
    return;
  }
  const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(alarmVolume) ? alarmVolume : 85)));
  void plugin.scheduleBreakAlarm?.({
    endsAtEpochMs: Math.round(endsAtEpochMs),
    label,
    alarmVolume: clamped,
    alarmPreset,
  }).catch(() => {});
}

export function updateAndroidAlarmVolume(volume = 85): void {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.updateAlarmVolume) return;
  const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(volume) ? volume : 85)));
  void plugin.updateAlarmVolume({ volume: clamped }).catch(() => {});
}

export function onAndroidFocusCompleted(cb: (title?: string) => void): () => void {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.addListener) return () => {};
  let handle: { remove: () => Promise<void> } | null = null;
  let disposed = false;
  try {
    const maybeHandle = plugin.addListener("focusCompleted", (data) => {
      if (!disposed) cb(data?.title);
    });
    void Promise.resolve(maybeHandle)
      .then((h) => {
        if (disposed) void h?.remove?.().catch(() => {});
        else handle = h;
      })
      .catch(() => {});
  } catch {
    // Ignore if plugin listener registration is unavailable
  }
  return () => {
    disposed = true;
    if (handle) void handle.remove().catch(() => {});
  };
}

export function onAndroidAlarmDismissed(cb: () => void): () => void {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.addListener) return () => {};
  let handle: { remove: () => Promise<void> } | null = null;
  let disposed = false;
  try {
    const maybeHandle = plugin.addListener("alarmDismissed", () => {
      if (!disposed) cb();
    });
    void Promise.resolve(maybeHandle)
      .then((h) => {
        if (disposed) void h?.remove?.().catch(() => {});
        else handle = h;
      })
      .catch(() => {});
  } catch {
    // Ignore if plugin listener registration is unavailable
  }
  return () => {
    disposed = true;
    if (handle) void handle.remove().catch(() => {});
  };
}

export function syncDesktopFocusNotification(
  focus: ActiveFocusState | null,
  taskTitle?: string,
  alarmDurationSec = 30,
  alarmVolume = 85
): void {
  if (!isDesktopNative()) return;
  const invoke = getTauriInvoke();
  if (!invoke) return;
  if (focus && !focus.running && focus.completedSoundPlayed &&
      focus.remainingSec === 0 && !focus.isOvertime) return;
  const clampedVolume = Math.max(0, Math.min(100, Math.round(Number.isFinite(alarmVolume) ? alarmVolume : 85)));
  if (!focus || !focus.running || focus.isOvertime) {
    void invoke("sync_desktop_focus_alarm", {
      running: false,
      delayMs: 0,
      taskTitle: taskTitle || "Deep Focus",
      alarmDurationSec,
      alarmVolume: clampedVolume,
    }).catch(() => {});
    return;
  }
  const elapsedMs = focus.accumulatedActiveMs + (focus.lastResumedAt ? Math.max(0, Date.now() - focus.lastResumedAt) : 0);
  const delayMs = Math.max(0, Math.round(focus.plannedSec * 1000 - elapsedMs));
  void invoke("sync_desktop_focus_alarm", {
    running: delayMs > 0,
    delayMs,
    taskTitle: taskTitle || "Deep Focus",
    alarmDurationSec,
    alarmVolume: clampedVolume,
  }).catch(() => {});
}

export function dismissDesktopFocusAlarm(): void {
  if (!isDesktopNative()) return;
  const invoke = getTauriInvoke();
  if (!invoke) return;
  void invoke("dismiss_desktop_focus_alarm").catch(() => {});
}

export function sendDesktopNotification(title: string, body: string): void {
  if (!isDesktopNative()) return;
  const invoke = getTauriInvoke();
  if (!invoke) return;
  void invoke("send_desktop_notification", { title, body }).catch(() => {});
}

export function syncDesktopBreakAlarm(
  endsAtEpochMs: number | null,
  label = "Recharge Break",
  alarmVolume = 85
): void {
  if (!isDesktopNative()) return;
  const invoke = getTauriInvoke();
  if (!invoke) return;
  const clampedVolume = Math.max(0, Math.min(100, Math.round(Number.isFinite(alarmVolume) ? alarmVolume : 85)));
  if (!endsAtEpochMs || endsAtEpochMs <= Date.now()) {
    void invoke("sync_desktop_break_alarm", {
      running: false,
      delayMs: 0,
      label,
      alarmVolume: clampedVolume,
    }).catch(() => {});
    return;
  }
  const delayMs = Math.max(0, Math.round(endsAtEpochMs - Date.now()));
  void invoke("sync_desktop_break_alarm", {
    running: delayMs > 0,
    delayMs,
    label,
    alarmVolume: clampedVolume,
  }).catch(() => {});
}

export function setDesktopTrayStatus(tooltipText: string): void {
  if (!isDesktopNative()) return;
  const invoke = getTauriInvoke();
  if (!invoke) return;
  void invoke("set_desktop_tray_status", { tooltip: tooltipText }).catch(() => {});
}
