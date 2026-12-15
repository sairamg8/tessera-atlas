import type { MediaSettings } from "@tessera/core";
import { normalizeMediaSettings } from "@tessera/core";
import {
  getCapacitorNativePlugin,
  getLoreweftAndroidCompat,
  getTauriInvoke,
} from "./tauriAndroidAdapter.ts";
import type { LocalOAuthStatus, MediaStorageInfo, NativeCapturedMediaResult } from "./types.ts";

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

export async function exportBackupFile(filename: string, content: string): Promise<string | null> {
  const androidCompat = getLoreweftAndroidCompat();
  if (androidCompat?.exportTextFile) {
    const ok = androidCompat.exportTextFile(filename, content);
    if (!ok) {
      throw new Error("Unable to launch Android Share Sheet for backup export.");
    }
    return filename;
  }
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

function buildTesseraMediaProtocolUrl(localPath: string): string {
  const isHttpHost =
    typeof navigator !== "undefined" && /windows|android/i.test(navigator.userAgent);
  const encoded = encodeURIComponent(localPath);
  return isHttpHost
    ? `http://tessera-media.localhost/media?path=${encoded}`
    : `tessera-media://localhost/media?path=${encoded}`;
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
    if (getTauriInvoke()) {
      return buildTesseraMediaProtocolUrl(trimmed);
    }
  }
  return null;
}

export function canCaptureNativeMedia(): boolean {
  return Boolean(getCapacitorNativePlugin()?.captureMedia);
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
    useDedicatedStorage: normalized.useDedicatedStorage,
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
    useDedicatedStorage: normalized.useDedicatedStorage,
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
      hideFromGallery: normalized.hideFromGallery,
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
      hideFromGallery: normalized.hideFromGallery,
    });
  } catch {
    return null;
  }
}

export async function deleteAndroidMediaFile(localPath: string): Promise<boolean> {
  if (!localPath) return false;
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      await invoke("tessera_delete_media_file", { path: localPath });
      return true;
    } catch {
      // Fall through to plugin check
    }
  }
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.deleteManagedMediaFile) return false;
  try {
    const res = await plugin.deleteManagedMediaFile({ localPath });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function saveNativeMediaFile(
  folderName: string,
  fileName: string,
  base64Data: string,
  hideFromGallery = true
): Promise<string | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<string>("tessera_save_media_file", {
      folderName,
      fileName,
      base64Data,
      hideFromGallery,
    });
  } catch {
    return null;
  }
}

export async function readNativeMediaDataUrl(
  localPath: string,
  mimeType = "application/octet-stream"
): Promise<string | null> {
  if (!localPath) return null;
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    const b64 = await invoke<string>("tessera_read_media_file_b64", { path: localPath });
    if (!b64) return null;
    return `data:${mimeType || "application/octet-stream"};base64,${b64}`;
  } catch {
    return null;
  }
}

export async function openAndroidLocalMedia(localPath: string, mimeType?: string): Promise<void> {
  const plugin = getCapacitorNativePlugin();
  if (!plugin?.openLocalMediaFile || !localPath) {
    throw new Error("Opening local media files is only supported on Android.");
  }
  await plugin.openLocalMediaFile({ localPath, mimeType });
}
