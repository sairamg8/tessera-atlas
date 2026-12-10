import { atlasBus } from "@atlas/shared";
import type { ActiveFocusState } from "@tessera/core";
import {
  getCapacitorNativePlugin,
  getTauriAndroidRaw,
  getTauriInvoke,
  isDesktopNative,
} from "./tauriAndroidAdapter.ts";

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
