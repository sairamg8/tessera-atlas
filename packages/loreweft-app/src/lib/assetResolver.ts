/**
 * Resolves vault-relative attachment paths (e.g. `Assets/arch-a1b2c3d4.png`)
 * to safe, displayable URLs across Desktop (custom `loreweft-asset://` protocol)
 * and Web/PWA (ref-managed IndexedDB Object URLs).
 */

import { idbGetAttachmentBlob } from "./indexedDbStorage.ts";
import { isDesktopRuntime } from "./nativeVault.ts";

const objectUrlCache = new Map<string, string>();
const inFlightResolves = new Map<string, Promise<string | null>>();
const workspaceGenerations = new Map<string, number>();
const keyGenerations = new Map<string, number>();

function normalizeRelPath(relPath: string): string {
  return relPath.replace(/^(?:\.\/|\/)+/, "");
}

function encodeRelPath(relPath: string): string {
  return normalizeRelPath(relPath)
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      try {
        return encodeURIComponent(decodeURIComponent(seg));
      } catch {
        return encodeURIComponent(seg);
      }
    })
    .join("/");
}

function usesHttpCustomProtocolHost(): boolean {
  if (typeof navigator === "undefined") return false;
  // Tauri v2 uses `http://<scheme>.localhost/` on Windows WebView2 and Android WebView
  return /windows|android/i.test(navigator.userAgent);
}

export function isExternalOrResolvedUrl(src: string): boolean {
  return /^(https?:|data:|blob:|loreweft-asset:|asset:)/i.test(src.trim());
}

/**
 * Synchronous URL resolution for Desktop/Android local-folder workspaces or already-cached Web blobs.
 */
export function resolveAssetUrlSync(
  relPath: string,
  workspaceId: string,
  isLocalDiskWorkspace: boolean
): string | null {
  if (!relPath) return null;
  if (isExternalOrResolvedUrl(relPath)) return relPath;

  if (isDesktopRuntime() && isLocalDiskWorkspace) {
    const encoded = encodeRelPath(relPath);
    const wsQuery = `?ws=${encodeURIComponent(workspaceId)}`;
    if (usesHttpCustomProtocolHost()) {
      return `http://loreweft-asset.localhost/${encoded}${wsQuery}`;
    }
    return `loreweft-asset://localhost/${encoded}${wsQuery}`;
  }

  const normPath = normalizeRelPath(relPath);
  return objectUrlCache.get(`${workspaceId}::${normPath}`) ?? null;
}

/**
 * Async URL resolution: immediately resolves on Desktop, or loads from IndexedDB and caches
 * an Object URL on Web/PWA/Browser-Local workspaces.
 */
export async function resolveAssetUrl(
  relPath: string,
  workspaceId: string,
  isLocalDiskWorkspace: boolean
): Promise<string | null> {
  const syncUrl = resolveAssetUrlSync(relPath, workspaceId, isLocalDiskWorkspace);
  if (syncUrl) return syncUrl;

  const normPath = normalizeRelPath(relPath);
  const cacheKey = `${workspaceId}::${normPath}`;
  const existingPromise = inFlightResolves.get(cacheKey);
  if (existingPromise) return existingPromise;

  const startWsGen = workspaceGenerations.get(workspaceId) ?? 0;
  const startKeyGen = keyGenerations.get(cacheKey) ?? 0;

  const promise = (async (): Promise<string | null> => {
    try {
      const blob = await idbGetAttachmentBlob(workspaceId, normPath);
      if (!blob) return null;

      // Abort if this workspace or asset key was invalidated while reading from IDB
      if (
        (workspaceGenerations.get(workspaceId) ?? 0) !== startWsGen ||
        (keyGenerations.get(cacheKey) ?? 0) !== startKeyGen
      ) {
        return null;
      }

      const prev = objectUrlCache.get(cacheKey);
      if (prev) return prev;

      const url = URL.createObjectURL(blob);
      objectUrlCache.set(cacheKey, url);
      return url;
    } finally {
      inFlightResolves.delete(cacheKey);
    }
  })();

  inFlightResolves.set(cacheKey, promise);
  return promise;
}

export function registerCachedBlobUrl(
  workspaceId: string,
  relPath: string,
  blob: Blob
): string {
  const key = `${workspaceId}::${normalizeRelPath(relPath)}`;
  keyGenerations.set(key, (keyGenerations.get(key) ?? 0) + 1);
  const prev = objectUrlCache.get(key);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(key, url);
  return url;
}

export function revokeAssetUrl(workspaceId: string, relPath: string): void {
  const key = `${workspaceId}::${normalizeRelPath(relPath)}`;
  keyGenerations.set(key, (keyGenerations.get(key) ?? 0) + 1);
  inFlightResolves.delete(key);
  const existing = objectUrlCache.get(key);
  if (existing) {
    URL.revokeObjectURL(existing);
    objectUrlCache.delete(key);
  }
}

export function revokeWorkspaceObjectUrls(workspaceId: string): void {
  workspaceGenerations.set(workspaceId, (workspaceGenerations.get(workspaceId) ?? 0) + 1);
  const prefix = `${workspaceId}::`;
  for (const key of Array.from(inFlightResolves.keys())) {
    if (key.startsWith(prefix)) {
      inFlightResolves.delete(key);
    }
  }
  for (const [key, url] of objectUrlCache.entries()) {
    if (key.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      objectUrlCache.delete(key);
    }
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getAttachmentKind(
  mimeType?: string,
  relPath?: string
): "image" | "pdf" | "audio" | "video" | "file" {
  const mime = (mimeType ?? "").toLowerCase();
  const ext = (relPath ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].includes(ext)) {
    return "image";
  }
  if (mime === "application/pdf" || ext === "pdf") {
    return "pdf";
  }
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "flac"].includes(ext)) {
    return "audio";
  }
  if (mime.startsWith("video/") || ["mp4", "webm", "mov"].includes(ext)) {
    return "video";
  }
  return "file";
}
