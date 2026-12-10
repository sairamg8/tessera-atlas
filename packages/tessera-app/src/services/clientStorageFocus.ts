import {
  ALL_WORKSPACES_ID,
  type ActiveFocusState,
  type AppPreferences,
  DEFAULT_MEDIA_SETTINGS,
  type DriveSyncMeta,
  type MediaSettings,
  type PersistedSyncState,
  type TesseraSnapshot,
  WORKFLOW_STATUSES,
  createBlankSnapshot,
  normalizeIsoDate,
  normalizeMediaSettings,
  sanitizeMediaFolderName,
  tickActiveFocus,
  toLocalIsoDate,
  sanitizeSnapshot
} from "@tessera/core";
import { DRIVE_KEY, FOCUS_KEY, FOCUS_UPDATED_AT_KEY } from "./clientStorageSnapshot.ts";

export function loadActiveFocus(): ActiveFocusState | null {
  try {
    const raw = localStorage.getItem(FOCUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ActiveFocusState>;
      if (parsed && typeof parsed.itemId === "string" && parsed.itemId) {
        const now = Date.now();
        const isRunning = Boolean(parsed.running);
        const finiteNum = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
        const plannedSec = Math.max(1, finiteNum(parsed.plannedSec, 1500));
        const activeElapsedSec = Math.max(0, finiteNum(parsed.activeElapsedSec, 0));
        const accumulatedActiveMs = Math.max(0, finiteNum(parsed.accumulatedActiveMs, activeElapsedSec * 1000));
        const restored: ActiveFocusState = {
          itemId: parsed.itemId,
          workspaceId: typeof parsed.workspaceId === "string" ? parsed.workspaceId : "ws_eng",
          plannedSec,
          remainingSec: Math.max(0, finiteNum(parsed.remainingSec, plannedSec)),
          overtimeSec: Math.max(0, finiteNum(parsed.overtimeSec, 0)),
          isOvertime: Boolean(parsed.isOvertime),
          completedSoundPlayed: Boolean(parsed.completedSoundPlayed),
          activeElapsedSec,
          accumulatedActiveMs,
          lastResumedAt: isRunning ? finiteNum(parsed.lastResumedAt, now) : null,
          deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "web",
          running: isRunning,
          startedAt: finiteNum(parsed.startedAt, now),
          lastPauseAt: isRunning ? null : (typeof parsed.lastPauseAt === "number" && Number.isFinite(parsed.lastPauseAt) ? parsed.lastPauseAt : null),
          interruptions: Array.isArray(parsed.interruptions) ? parsed.interruptions : []
        };
        return isRunning ? tickActiveFocus(restored, now).next : restored;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

export function loadActiveFocusUpdatedAt(fallback = 0): number {
  try {
    const value = Number(localStorage.getItem(FOCUS_UPDATED_AT_KEY));
    return Number.isFinite(value) ? Math.max(fallback, value) : fallback;
  } catch { return fallback; }
}

export function saveActiveFocusUpdatedAt(updatedAt: number): void {
  try { localStorage.setItem(FOCUS_UPDATED_AT_KEY, String(updatedAt)); } catch { /* Snapshot timestamp remains a fallback. */ }
}

export function saveActiveFocus(focus: ActiveFocusState | null): void {
  try {
    if (!focus) localStorage.removeItem(FOCUS_KEY);
    else localStorage.setItem(FOCUS_KEY, JSON.stringify(focus));
  } catch {
    // Ignore
  }
}

export function loadDriveMeta(): DriveSyncMeta {
  const defaults: DriveSyncMeta = {
    connected: false,
    accountEmail: null,
    clientId: "",
    oauthMode: "device_code",
    conflictPolicy: "auto",
    lastSyncedAt: null,
    syncCount: 0
  };
  try {
    const raw = localStorage.getItem(DRIVE_KEY);
    if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<DriveSyncMeta>) };
  } catch {
    // Ignore
  }
  return defaults;
}

export function saveDriveMeta(meta: DriveSyncMeta): void {
  try {
    localStorage.setItem(DRIVE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore
  }
}
