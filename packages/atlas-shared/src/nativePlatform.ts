export type TauriInvokeFn = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown>
) => Promise<T>;

export interface LoreweftAndroidBridge {
  setSystemBarTheme?: (light: boolean, bgHex: string) => void;
  openExternalUrl?: (url: string) => void;
  openLocalFile?: (path: string) => boolean;
  openLocalFileWithMime?: (path: string, mime: string) => boolean;
  exportTextFile?: (filename: string, content: string) => boolean;
  copyText?: (text: string) => void;
  getClampedFontScale?: () => number;
  hapticTick?: (kind: "tick" | "confirm" | "context") => void;
  moveToBack?: () => void;
  isNetworkOnline?: () => boolean;
}

export interface TesseraAndroidBridge {
  updateFocusNotification?: (
    running: boolean,
    taskTitle: string,
    endsAtEpochMs: number,
    remainingSec: number,
    alarmDurationSec: number,
    alarmVolume: number,
    alarmPreset: string,
    overtimeNudge15m: boolean,
    isOvertime: boolean,
    overtimeSec?: number
  ) => boolean;
  clearFocusNotification?: () => void;
  dismissFocusAlarm?: () => void;
  previewFocusAlarm?: (volume: number, preset: string, singleShot: boolean) => boolean;
  stopPreviewAlarm?: () => void;
  saveCustomAlarmAudio?: (dataUrl: string | null) => boolean;
  isFocusAlarmRingingJson?: () => string;
  scheduleBreakAlarm?: (
    endsAtEpochMs: number,
    label: string,
    alarmVolume: number,
    alarmPreset: string
  ) => void;
  cancelBreakAlarm?: () => void;
  updateAlarmVolume?: (volume: number) => void;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => void;
  hasExactAlarmPermission?: () => boolean;
  requestExactAlarmPermission?: () => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  hasOverlayPermission?: () => boolean;
  requestOverlayPermission?: () => void;
  isFloatingBubbleEnabled?: () => boolean;
  setFloatingBubbleEnabled?: (enabled: boolean) => void;
}

export interface AtlasWindowGlobals {
  __TAURI__?: { core?: { invoke?: TauriInvokeFn } };
  __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn };
  LoreweftAndroid?: LoreweftAndroidBridge;
  TesseraAndroid?: TesseraAndroidBridge;
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: { TesseraNative?: unknown };
  };
  __atlasHandleBack?: () => boolean;
  __tesseraOnNativeEvent?: (eventName: string, data?: { title?: string }) => void;
  __atlasOnConnectivity?: (detail: {
    online: boolean;
    validated?: boolean;
    metered?: boolean;
    transport?: string | null;
  }) => void;
}

function getGlobals(): AtlasWindowGlobals | null {
  if (typeof window === "undefined") return null;
  return window as unknown as AtlasWindowGlobals;
}

export function getTauriInvoke(): TauriInvokeFn | null {
  const w = getGlobals();
  if (!w) return null;
  return w.__TAURI__?.core?.invoke ?? w.__TAURI_INTERNALS__?.invoke ?? null;
}

export function isDesktopRuntime(): boolean {
  const w = getGlobals();
  if (!w) return false;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

export function getLoreweftAndroidBridge(): LoreweftAndroidBridge | null {
  return getGlobals()?.LoreweftAndroid ?? null;
}

export function getTesseraAndroidBridge(): TesseraAndroidBridge | null {
  return getGlobals()?.TesseraAndroid ?? null;
}

export function isAndroidTauriRuntime(): boolean {
  const w = getGlobals();
  if (!w) return false;
  if (w.TesseraAndroid || w.LoreweftAndroid) return true;
  return (
    Boolean(getTauriInvoke()) &&
    typeof navigator !== "undefined" &&
    /android/i.test(navigator.userAgent)
  );
}

export function getAndroidClampedFontScale(): number {
  const raw = getLoreweftAndroidBridge()?.getClampedFontScale?.();
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(1.35, Math.max(0.85, raw));
  }
  return 1;
}

export function triggerAndroidHaptic(kind: "tick" | "confirm" | "context" = "tick"): void {
  const bridge = getLoreweftAndroidBridge();
  if (bridge?.hapticTick) {
    bridge.hapticTick(kind);
    return;
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(kind === "confirm" ? 14 : 8);
  }
}

export function syncAndroidSystemBarTheme(isLight: boolean, bgHex: string): void {
  getLoreweftAndroidBridge()?.setSystemBarTheme?.(isLight, bgHex);
}

export function openAndroidExternalUrl(url: string): boolean {
  const bridge = getLoreweftAndroidBridge();
  if (bridge?.openExternalUrl) {
    bridge.openExternalUrl(url);
    return true;
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  return false;
}

export function copyTextWithNativeFallback(text: string): boolean {
  const bridge = getLoreweftAndroidBridge();
  let copied = false;
  if (bridge?.copyText) {
    bridge.copyText(text);
    copied = true;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
    copied = true;
  }
  return copied;
}

export function readAndroidNetworkOnline(): boolean | null {
  const fn = getLoreweftAndroidBridge()?.isNetworkOnline;
  if (typeof fn !== "function") return null;
  try {
    return Boolean(fn());
  } catch {
    return null;
  }
}
