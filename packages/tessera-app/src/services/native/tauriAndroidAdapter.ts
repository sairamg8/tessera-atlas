import type {
  LoreweftAndroidCompat,
  MediaStorageInfo,
  TauriAndroidJavascriptBridge,
  TauriInvokeFn,
  TesseraNativeCapacitorPlugin,
} from "./types.ts";

type NativeEventName = "focusCompleted" | "alarmDismissed";
type NativeEventListener = (data: { title?: string }) => void;

const tauriAndroidListeners: Record<NativeEventName, Set<NativeEventListener>> = {
  focusCompleted: new Set(),
  alarmDismissed: new Set(),
};

function ensureTauriAndroidEventDispatcher(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as {
    __tesseraOnNativeEvent?: (eventName: string, data?: { title?: string }) => void;
  };
  if (!w.__tesseraOnNativeEvent) {
    w.__tesseraOnNativeEvent = (eventName: string, data?: { title?: string }) => {
      if (eventName !== "focusCompleted" && eventName !== "alarmDismissed") return;
      for (const cb of tauriAndroidListeners[eventName]) {
        try {
          cb(data ?? {});
        } catch {
          // Ignore listener errors
        }
      }
    };
  }
}

export function getLoreweftAndroidCompat(): LoreweftAndroidCompat | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { LoreweftAndroid?: LoreweftAndroidCompat };
  return w.LoreweftAndroid ?? null;
}

export function getTauriAndroidRaw(): TauriAndroidJavascriptBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { TesseraAndroid?: TauriAndroidJavascriptBridge };
  return w.TesseraAndroid ?? null;
}

function getTauriAndroidPlugin(): TesseraNativeCapacitorPlugin | null {
  const raw = getTauriAndroidRaw();
  if (!raw) return null;
  ensureTauriAndroidEventDispatcher();
  const compat = getLoreweftAndroidCompat();
  return {
    oauthGoogleStatus: async () => ({ configured: false, clientId: null, hasRefreshToken: false, email: null }),
    oauthSaveConfig: async () => {
      throw new Error("OAuth config handled by Tauri Rust commands");
    },
    oauthClearConfig: async () => ({ configured: false, clientId: null, hasRefreshToken: false, email: null }),
    oauthGoogleDisconnect: async () => ({ ok: true }),
    oauthGoogleDeviceStart: async () => {
      throw new Error("OAuth handled by Tauri Rust commands");
    },
    oauthGoogleDevicePoll: async () => ({ status: "error", error: "OAuth handled by Tauri Rust commands" }),
    oauthGoogleToken: async () => {
      throw new Error("OAuth handled by Tauri Rust commands");
    },
    openExternalUrl: async (opts) => {
      if (compat?.openExternalUrl) {
        compat.openExternalUrl(opts.url);
        return;
      }
      if (typeof window !== "undefined") {
        window.open(opts.url, "_blank", "noopener,noreferrer");
      }
    },
    saveBackupFile: async () => ({ ok: false, location: "" }),
    updateFocusNotification: async (opts) => {
      const ok = raw.updateFocusNotification?.(
        Boolean(opts.running),
        opts.taskTitle || "Deep Focus",
        Number(opts.endsAtEpochMs) || Date.now(),
        Number(opts.remainingSec) || 0,
        Number(opts.alarmDurationSec ?? 30),
        Number(opts.alarmVolume ?? 85),
        opts.alarmPreset || "chime",
        Boolean(opts.overtimeNudge15m),
        Boolean(opts.isOvertime),
        Math.max(0, Math.round(Number(opts.overtimeSec) || 0))
      );
      if (ok === false) {
        throw new Error("Unable to start the Android focus service");
      }
    },
    dismissFocusAlarm: async () => {
      raw.dismissFocusAlarm?.();
    },
    previewFocusAlarm: async (opts) => {
      const playing = Boolean(
        raw.previewFocusAlarm?.(
          Number(opts.volume ?? 85),
          opts.preset || "chime",
          Boolean(opts.singleShot)
        )
      );
      return { playing };
    },
    stopPreviewAlarm: async () => {
      raw.stopPreviewAlarm?.();
    },
    saveCustomAlarmAudio: async (opts) => ({
      ok: Boolean(raw.saveCustomAlarmAudio?.(opts.dataUrl ?? null)),
    }),
    isFocusAlarmRinging: async () => {
      try {
        const json = raw.isFocusAlarmRingingJson?.();
        if (!json) return { ringing: false, remainingSec: 0 };
        const parsed = JSON.parse(json) as { ringing?: boolean; remainingSec?: number };
        return {
          ringing: Boolean(parsed.ringing),
          remainingSec: Number(parsed.remainingSec) || 0,
        };
      } catch {
        return { ringing: false, remainingSec: 0 };
      }
    },
    scheduleBreakAlarm: async (opts) => {
      raw.scheduleBreakAlarm?.(
        Number(opts.endsAtEpochMs) || Date.now(),
        opts.label || "Recharge Break",
        Number(opts.alarmVolume ?? 85),
        opts.alarmPreset || "chime"
      );
    },
    cancelBreakAlarm: async () => {
      raw.cancelBreakAlarm?.();
    },
    updateAlarmVolume: async (opts) => {
      raw.updateAlarmVolume?.(Number(opts.volume ?? 85));
    },
    clearFocusNotification: async () => {
      raw.clearFocusNotification?.();
    },
    hasNotificationPermission: async () => ({
      granted: Boolean(raw.hasNotificationPermission?.()),
    }),
    requestNotificationPermission: async () => {
      raw.requestNotificationPermission?.();
    },
    hasExactAlarmPermission: async () => ({
      granted: raw.hasExactAlarmPermission ? Boolean(raw.hasExactAlarmPermission()) : true,
    }),
    requestExactAlarmPermission: async () => {
      raw.requestExactAlarmPermission?.();
    },
    hasBatteryOptimizationExemption: async () => ({
      granted: raw.isIgnoringBatteryOptimizations ? Boolean(raw.isIgnoringBatteryOptimizations()) : true,
    }),
    requestBatteryOptimizationExemption: async () => {
      raw.requestIgnoreBatteryOptimizations?.();
    },
    hasOverlayPermission: async () => ({
      granted: Boolean(raw.hasOverlayPermission?.()),
    }),
    requestOverlayPermission: async () => {
      raw.requestOverlayPermission?.();
    },
    openAppDetailsSettings: async () => {
      raw.openAppDetailsSettings?.();
    },
    isFloatingBubbleEnabled: async () => ({
      enabled: raw.isFloatingBubbleEnabled ? Boolean(raw.isFloatingBubbleEnabled()) : true,
    }),
    setFloatingBubbleEnabled: async (opts) => {
      raw.setFloatingBubbleEnabled?.(Boolean(opts.enabled));
    },
    setSystemBarTheme: async (opts) => {
      compat?.setSystemBarTheme?.(opts.theme === "warm", opts.theme === "warm" ? "#f3f1ec" : "#1f2023");
    },
    getFontScale: async () => ({
      fontScale: compat?.getClampedFontScale ? Number(compat.getClampedFontScale()) || 1 : 1,
    }),
    hapticFeedback: async (opts) => {
      compat?.hapticTick?.(opts.style === "confirm" ? "confirm" : opts.style === "warning" ? "context" : "tick");
    },
    copyToClipboard: async (opts) => {
      compat?.copyText?.(opts.text);
    },
    syncMediaStorageSettings: async (opts) => {
      const invoke = getTauriInvoke();
      if (!invoke) {
        throw new Error("Tauri media storage command unavailable");
      }
      return invoke<MediaStorageInfo>("tessera_media_storage_info", {
        folderName: opts.folderName,
        hideFromGallery: opts.hideFromGallery,
      });
    },
    getMediaStorageInfo: async (opts) => {
      const invoke = getTauriInvoke();
      if (!invoke) {
        throw new Error("Tauri media storage command unavailable");
      }
      return invoke<MediaStorageInfo>("tessera_media_storage_info", {
        folderName: opts.folderName,
        hideFromGallery: opts.hideFromGallery,
      });
    },
    deleteManagedMediaFile: async (opts) => {
      const invoke = getTauriInvoke();
      if (!invoke) return { ok: false };
      await invoke("tessera_delete_media_file", { path: opts.localPath });
      return { ok: true };
    },
    openLocalMediaFile: async (opts) => {
      const opened = compat?.openLocalFileWithMime
        ? compat.openLocalFileWithMime(opts.localPath, opts.mimeType || "application/octet-stream")
        : compat?.openLocalFile?.(opts.localPath);
      if (opened === false) {
        throw new Error("No installed app can open this file type.");
      }
    },
    addListener: (eventName, listenerFunc) => {
      tauriAndroidListeners[eventName].add(listenerFunc);
      return {
        remove: async () => {
          tauriAndroidListeners[eventName].delete(listenerFunc);
        },
      };
    },
  };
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
  if (cap?.isNativePlatform?.()) {
    return cap.Plugins?.TesseraNative ?? null;
  }
  return getTauriAndroidPlugin();
}

export function isAndroidNative(): boolean {
  if (getCapacitorNativePlugin() || getLoreweftAndroidCompat()) return true;
  return (
    Boolean(getTauriInvoke()) &&
    typeof navigator !== "undefined" &&
    /android/i.test(navigator.userAgent)
  );
}

export function isDesktopNative(): boolean {
  return Boolean(getTauriInvoke()) && !isAndroidNative();
}

export interface PendingNativeFocusAction {
  action: string;
  atMs?: number;
}

export function consumePendingAndroidFocusActions(): PendingNativeFocusAction[] {
  const raw = getTauriAndroidRaw();
  if (!raw) return [];
  try {
    const json = raw.consumePendingFocusActionsJson?.();
    if (json) {
      const parsed = JSON.parse(json) as Array<{ action?: unknown; atMs?: unknown }>;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item) => typeof item?.action === "string" && item.action.length > 0)
          .map((item) => ({
            action: String(item.action),
            ...(typeof item.atMs === "number" && Number.isFinite(item.atMs) ? { atMs: item.atMs } : {}),
          }));
      }
    }
  } catch {
    // Fall back to single legacy action getter
  }
  const single = raw.consumePendingFocusAction?.();
  return single ? [{ action: single }] : [];
}
