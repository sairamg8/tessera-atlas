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
    overtimeSec?: number;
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
  hasBatteryOptimizationExemption?(): Promise<{ granted: boolean }>;
  requestBatteryOptimizationExemption?(): Promise<void>;
  hasOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<void>;
  openAppDetailsSettings?(): Promise<void>;
  isFloatingBubbleEnabled?(): Promise<{ enabled: boolean }>;
  setFloatingBubbleEnabled?(opts: { enabled: boolean }): Promise<void>;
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

export interface TauriAndroidJavascriptBridge {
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
    overtimeSec: number
  ) => boolean;
  clearFocusNotification?: () => void;
  dismissFocusAlarm?: () => void;
  previewFocusAlarm?: (volume: number, preset: string, singleShot: boolean) => boolean;
  stopPreviewAlarm?: () => void;
  saveCustomAlarmAudio?: (dataUrl: string | null) => boolean;
  isFocusAlarmRingingJson?: () => string;
  scheduleBreakAlarm?: (endsAtEpochMs: number, label: string, alarmVolume: number, alarmPreset: string) => void;
  cancelBreakAlarm?: () => void;
  updateAlarmVolume?: (volume: number) => void;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => void;
  hasExactAlarmPermission?: () => boolean;
  requestExactAlarmPermission?: () => void;
  hasOverlayPermission?: () => boolean;
  requestOverlayPermission?: () => void;
  openAppDetailsSettings?: () => void;
  isFloatingBubbleEnabled?: () => boolean;
  setFloatingBubbleEnabled?: (enabled: boolean) => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  consumePendingNotificationTap?: () => boolean;
  consumePendingFocusAction?: () => string | null;
  consumePendingFocusActionsJson?: () => string | null;
}

export interface LoreweftAndroidCompat {
  setSystemBarTheme?: (isLight: boolean, bgHex: string) => void;
  getClampedFontScale?: () => number;
  hapticTick?: (kind: string) => void;
  copyText?: (text: string) => void;
  openExternalUrl?: (url: string) => void;
  openLocalFile?: (absPath: string) => boolean;
  openLocalFileWithMime?: (absPath: string, mimeType: string) => boolean;
  exportTextFile?: (fileName: string, content: string) => boolean;
  setCanHandleBack?: (canHandle: boolean) => void;
  copyContentUriToCacheJson?: (uri: string) => string | null;
  deleteCachedImportFile?: (absPath: string) => boolean;
}
