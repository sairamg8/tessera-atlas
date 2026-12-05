import type { ActiveFocusState, MediaSettings } from "@tessera/core";
import { normalizeMediaSettings } from "@tessera/core";

export interface MediaStorageInfo {
  path: string;
  displayPath: string;
  folderName: string;
  hideFromGallery: boolean;
  noMediaPresent: boolean;
  fileCount: number;
  totalBytes: number;
}

export interface NativeCapturedMediaResult {
  cancelled: boolean;
  name?: string;
  size?: number;
  type?: string;
  localPath?: string;
  thumbnailDataUrl?: string | null;
  source?: "photo" | "video" | "file";
}

export interface LocalOAuthStatus {
  configured: boolean;
  clientId: string | null;
  hasRefreshToken: boolean;
  email: string | null;
}

export interface OAuthTokenResult {
  accessToken: string;
  expiresAt: number;
  email: string | null;
}

export interface DeviceCodePrompt {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export type TauriInvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface TesseraNativeCapacitorPlugin {
  oauthGoogleStatus(): Promise<LocalOAuthStatus>;
  oauthSaveConfig(opts: { jsonText: string }): Promise<LocalOAuthStatus>;
  oauthClearConfig(): Promise<LocalOAuthStatus>;
  oauthGoogleDisconnect(): Promise<{ ok: boolean }>;
  oauthGoogleDeviceStart(): Promise<DeviceCodePrompt>;
  oauthGoogleDevicePoll(opts: { deviceCode: string }): Promise<{
    status: "pending" | "slow_down" | "authorized" | "error";
    accessToken?: string;
    expiresAt?: number;
    email?: string | null;
    error?: string;
  }>;
  oauthGoogleToken(): Promise<OAuthTokenResult>;
  openExternalUrl(opts: { url: string }): Promise<void>;
  saveBackupFile(opts: { filename: string; content: string }): Promise<{ ok: boolean; location: string }>;
  updateFocusNotification(opts: {
    running: boolean;
    taskTitle: string;
    endsAtEpochMs: number;
    remainingSec: number;
    alarmDurationSec?: number;
    alarmVolume?: number;
    alarmPreset?: string;
    overtimeNudge15m?: boolean;
    isOvertime?: boolean;
  }): Promise<void>;
  dismissFocusAlarm(): Promise<void>;
  previewFocusAlarm?(opts: { volume: number; preset?: string; singleShot?: boolean }): Promise<{ playing?: boolean } | void>;
  stopPreviewAlarm?(): Promise<void>;
  saveCustomAlarmAudio?(opts: { dataUrl: string | null }): Promise<{ ok?: boolean } | void>;
  isFocusAlarmRinging?(): Promise<{ ringing: boolean; remainingSec?: number }>;
  scheduleBreakAlarm?(opts: { endsAtEpochMs: number; label: string; alarmVolume?: number; alarmPreset?: string }): Promise<void>;
  cancelBreakAlarm?(): Promise<void>;
  updateAlarmVolume?(opts: { volume: number }): Promise<void>;
  clearFocusNotification(): Promise<void>;
  hasNotificationPermission(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<void>;
  hasExactAlarmPermission?(): Promise<{ granted: boolean }>;
  requestExactAlarmPermission?(): Promise<void>;
  hasOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<void>;
  setSystemBarTheme(opts: { theme: "warm" | "obsidian" }): Promise<void>;
  getFontScale?(): Promise<{ fontScale: number }>;
  hapticFeedback?(opts: { style: "tick" | "confirm" | "warning" }): Promise<void>;
  copyToClipboard(opts: { text: string }): Promise<void>;
  syncMediaStorageSettings?(opts: { folderName: string; hideFromGallery: boolean }): Promise<MediaStorageInfo>;
  getMediaStorageInfo?(opts: { folderName: string; hideFromGallery: boolean }): Promise<MediaStorageInfo>;
  captureMedia?(opts: {
    mode: "photo" | "video";
    folderName: string;
    hideFromGallery: boolean;
    useDedicatedStorage: boolean;
  }): Promise<NativeCapturedMediaResult>;
  pickFilesToDedicatedStorage?(opts: {
    folderName: string;
    hideFromGallery: boolean;
    useDedicatedStorage: boolean;
  }): Promise<{
    cancelled: boolean;
    files: Array<{
      name: string;
      size: number;
      type: string;
      localPath: string;
      thumbnailDataUrl?: string | null;
      source?: "file";
    }>;
  }>;
  deleteManagedMediaFile?(opts: { localPath: string }): Promise<{ ok: boolean }>;
  openLocalMediaFile?(opts: { localPath: string; mimeType?: string }): Promise<void>;
  addListener?(
    eventName: "focusCompleted" | "alarmDismissed",
    listenerFunc: (data: { title?: string }) => void
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

export function getTauriInvoke(): TauriInvokeFn | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke?: TauriInvokeFn } };
    __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn };
  };
  return w.__TAURI__?.core?.invoke ?? w.__TAURI_INTERNALS__?.invoke ?? null;
}

export function getCapacitorNativePlugin(): TesseraNativeCapacitorPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: { TesseraNative?: TesseraNativeCapacitorPlugin };
    };
  }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return cap.Plugins?.TesseraNative ?? null;
}

export function isAndroidNative(): boolean {
  return Boolean(getCapacitorNativePlugin());
}

export function isDesktopNative(): boolean {
  return Boolean(getTauriInvoke());
}

interface LoreweftAndroidCompat {
  setSystemBarTheme?: (isLight: boolean, bgHex: string) => void;
  getClampedFontScale?: () => number;
  hapticTick?: (kind: string) => void;
  copyText?: (text: string) => void;
}

function getLoreweftAndroidCompat(): LoreweftAndroidCompat | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { LoreweftAndroid?: LoreweftAndroidCompat };
  return w.LoreweftAndroid ?? null;
}

export function syncAndroidSystemBarTheme(theme: "warm" | "obsidian"): void {
  const plugin = getCapacitorNativePlugin();
  if (plugin) {
    void plugin.setSystemBarTheme({ theme }).catch(() => {});
    return;
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.setSystemBarTheme) {
    try {
      compat.setSystemBarTheme(theme === "warm", theme === "warm" ? "#f6f8fc" : "#0a0d14");
    } catch {
      // Ignore Android bridge errors
    }
  }
}

export async function getAndroidOsFontScale(): Promise<number> {
  const plugin = getCapacitorNativePlugin();
  if (plugin?.getFontScale) {
    try {
      const res = await plugin.getFontScale();
      const val = Number(res?.fontScale);
      if (!Number.isFinite(val) || val <= 0) return 1;
      return Math.max(0.85, Math.min(1.35, val));
    } catch {
      return 1;
    }
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.getClampedFontScale) {
    try {
      const val = Number(compat.getClampedFontScale());
      if (Number.isFinite(val) && val > 0) {
        return Math.max(0.85, Math.min(1.35, val));
      }
    } catch {
      return 1;
    }
  }
  return 1;
}

export function triggerHaptic(style: "tick" | "confirm" | "warning" = "tick"): void {
  const plugin = getCapacitorNativePlugin();
  if (plugin?.hapticFeedback) {
    void plugin.hapticFeedback({ style }).catch(() => {});
    return;
  }
  const compat = getLoreweftAndroidCompat();
  if (compat?.hapticTick) {
    try {
      compat.hapticTick(style === "confirm" ? "confirm" : style === "warning" ? "context" : "tick");
      return;
    } catch {
      // Fall through to vibrate
    }
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(style === "confirm" ? 18 : style === "warning" ? [14, 24, 14] : 10);
    } catch {
      // Ignore vibrate blocks
    }
  }
}

export async function saveLocalOAuthConfig(jsonText: string): Promise<LocalOAuthStatus> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<LocalOAuthStatus>("tessera_oauth_save_config", { jsonText });
  }
  const plugin = getCapacitorNativePlugin();
  if (plugin) {
    return plugin.oauthSaveConfig({ jsonText });
  }
  throw new Error("Native OAuth config is only supported on Desktop or Android");
}

export async function clearLocalOAuthConfig(): Promise<LocalOAuthStatus> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<LocalOAuthStatus>("tessera_oauth_clear_config");
  }
  const plugin = getCapacitorNativePlugin();
  if (plugin?.oauthClearConfig) {
    return plugin.oauthClearConfig();
  }
  return { configured: false, clientId: null, hasRefreshToken: false, email: null };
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
  // Keep the native alarm scheduled after the JS timer reaches zero. The WebView
  // may be backgrounded with suspended audio, so canceling here can silence both
  // completion paths before Android has a chance to ring.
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
      isOvertime: focus.isOvertime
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
      remainingSec: ringing ? rawRem : 0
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
    alarmPreset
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

export async function checkAndroidNotificationPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasNotificationPermission) return true;
  try {
    const res = await plugin.hasNotificationPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidNotificationPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestNotificationPermission) return;
  await plugin.requestNotificationPermission().catch(() => {});
}

export async function checkAndroidExactAlarmPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasExactAlarmPermission) return true;
  try {
    const res = await plugin.hasExactAlarmPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidExactAlarmPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestExactAlarmPermission) return;
  await plugin.requestExactAlarmPermission().catch(() => {});
}

export async function exportBackupFile(filename: string, content: string): Promise<string | null> {
  const invoke = getTauriInvoke();
  if (invoke) {
    const res = await invoke<{ ok: boolean; location: string }>("save_backup_file", { filename, content });
    return res?.location ?? filename;
  }
  const plugin = getCapacitorNativePlugin();
  if (plugin?.saveBackupFile) {
    const res = await plugin.saveBackupFile({ filename, content });
    return res?.location ?? filename;
  }
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

export async function checkAndroidOverlayPermission(): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.hasOverlayPermission) return false;
  try {
    const res = await plugin.hasOverlayPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestAndroidOverlayPermission(): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.requestOverlayPermission) return;
  await plugin.requestOverlayPermission().catch(() => {});
}

export function syncDesktopFocusNotification(
  focus: ActiveFocusState | null,
  taskTitle?: string,
  alarmDurationSec = 30,
  alarmVolume = 85
): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  // Keep Rust's alarm alive when the renderer reaches zero first.
  if (focus && !focus.running && focus.completedSoundPlayed &&
      focus.remainingSec === 0 && !focus.isOvertime) return;
  const clampedVolume = Math.max(0, Math.min(100, Math.round(Number.isFinite(alarmVolume) ? alarmVolume : 85)));
  if (!focus || !focus.running || focus.isOvertime) {
    void invoke("sync_desktop_focus_alarm", {
      running: false,
      delayMs: 0,
      taskTitle: taskTitle || "Deep Focus",
      alarmDurationSec,
      alarmVolume: clampedVolume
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
    alarmVolume: clampedVolume
  }).catch(() => {});
}

export function dismissDesktopFocusAlarm(): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  void invoke("dismiss_desktop_focus_alarm").catch(() => {});
}

export function sendDesktopNotification(title: string, body: string): void {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  void invoke("send_desktop_notification", { title, body }).catch(() => {});
}

export async function copyTextToClipboard(text: string): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (plugin) {
    try {
      await plugin.copyToClipboard({ text });
      return;
    } catch {
      // Also try web clipboard below
    }
  }
  try {
    await navigator.clipboard?.writeText(text);
  } catch {
    // Ignore when clipboard API is blocked
  }
}

export function resolveNativeMediaSrc(localPath?: string | null): string | null {
  if (!localPath || typeof localPath !== "string") return null;
  const trimmed = localPath.trim();
  if (!trimmed) return null;
  if (typeof window !== "undefined") {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        convertFileSrc?: (path: string) => string;
      };
    }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      if (typeof cap.convertFileSrc === "function") {
        return cap.convertFileSrc(trimmed);
      }
      const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
      return `https://localhost/_capacitor_file_${encodeURI(normalized)}`;
    }
  }
  return null;
}

export async function captureNativeMedia(
  mode: "photo" | "video",
  settings?: Partial<MediaSettings>
): Promise<NativeCapturedMediaResult> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.captureMedia) {
    throw new Error("Native camera capture is only supported on Android.");
  }
  const normalized = normalizeMediaSettings(settings);
  return plugin.captureMedia({
    mode,
    folderName: normalized.storageFolderName,
    hideFromGallery: normalized.hideFromGallery,
    useDedicatedStorage: normalized.useDedicatedStorage
  });
}

export async function pickNativeFiles(settings?: Partial<MediaSettings>) {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.pickFilesToDedicatedStorage) {
    return null;
  }
  const normalized = normalizeMediaSettings(settings);
  return plugin.pickFilesToDedicatedStorage({
    folderName: normalized.storageFolderName,
    hideFromGallery: normalized.hideFromGallery,
    useDedicatedStorage: normalized.useDedicatedStorage
  });
}

export async function syncAndroidMediaStorage(
  settings?: Partial<MediaSettings>
): Promise<MediaStorageInfo | null> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.syncMediaStorageSettings) return null;
  const normalized = normalizeMediaSettings(settings);
  try {
    return await plugin.syncMediaStorageSettings({
      folderName: normalized.storageFolderName,
      hideFromGallery: normalized.hideFromGallery
    });
  } catch {
    return null;
  }
}

export async function getAndroidMediaStorageInfo(
  settings?: Partial<MediaSettings>
): Promise<MediaStorageInfo | null> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.getMediaStorageInfo) return null;
  const normalized = normalizeMediaSettings(settings);
  try {
    return await plugin.getMediaStorageInfo({
      folderName: normalized.storageFolderName,
      hideFromGallery: normalized.hideFromGallery
    });
  } catch {
    return null;
  }
}

export async function deleteAndroidMediaFile(localPath: string): Promise<boolean> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.deleteManagedMediaFile || !localPath) return false;
  try {
    const res = await plugin.deleteManagedMediaFile({ localPath });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function openAndroidLocalMedia(localPath: string, mimeType?: string): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.openLocalMediaFile || !localPath) {
    throw new Error("Opening local media files is only supported on Android.");
  }
  await plugin.openLocalMediaFile({ localPath, mimeType });
}

