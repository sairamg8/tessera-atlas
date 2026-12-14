import { type TesseraSnapshot } from "./typesModel.ts";


export const ALL_WORKSPACES_ID = "all" as const;

export type ThemeMode = "warm" | "obsidian";
export type TasksSubView = "todos" | "table" | "board";
export type ViewLens = "tasks" | "desk" | "whiteboard" | "constellation" | "river" | "settings";
export type TimeFilter = "all" | "today" | "this_week" | "last_week" | "this_month" | "this_year";

export type CardType = "note" | "checklist" | "quote" | "code" | "sketch";
export type VitalityState = "spark" | "active" | "crystallized" | "patina";
export type TaskStatus = "todo" | "inprogress" | "on_hold" | "blocked" | "done" | (string & {});
export type TaskPriority = "critical" | "high" | "medium" | "low";
export type CardAccent = "default" | "amber" | "emerald" | "sky" | "rose" | "violet";

export const PRIORITY_FOLDERS: Array<{
  key: TaskPriority;
  code: "P0" | "P1" | "P2" | "P3";
  label: string;
  shortLabel: string;
  color: string;
}> = [
  { key: "critical", code: "P0", label: "P0 · Critical", shortLabel: "Critical", color: "var(--danger)" },
  { key: "high", code: "P1", label: "P1 · High", shortLabel: "High", color: "var(--spark)" },
  { key: "medium", code: "P2", label: "P2 · Normal", shortLabel: "Normal", color: "var(--active)" },
  { key: "low", code: "P3", label: "P3 · Low", shortLabel: "Low", color: "var(--text-muted)" }
];

export const WORKFLOW_STATUSES: Array<{ key: TaskStatus; label: string; color: string }> = [
  { key: "todo", label: "To Do", color: "var(--text-secondary)" },
  { key: "inprogress", label: "In Progress", color: "var(--active)" },
  { key: "on_hold", label: "On Hold", color: "var(--spark)" },
  { key: "blocked", label: "Blocked", color: "var(--danger)" },
  { key: "done", label: "Done", color: "var(--crystal)" }
];

/** Builds unified status options combining built-in workflow statuses with custom status columns from alive BoardTabs. */
export function buildStatusOptions(boardTabs: BoardTab[] = []): Array<{ key: TaskStatus; label: string }> {
  const map = new Map<TaskStatus, string>(WORKFLOW_STATUSES.map((s) => [s.key, s.label]));
  for (const tab of boardTabs) {
    if (tab.deletedAt || tab.field !== "status") continue;
    for (const col of tab.columns) {
      if (!map.has(col.key)) map.set(col.key, col.label);
    }
  }
  return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl?: string | null;
  blobHash?: string | null;
  localPath?: string | null;
  source?: "file" | "photo" | "video";
  thumbnailDataUrl?: string | null;
}

export interface MediaSettings {
  enableCameraCapture: boolean;
  useDedicatedStorage: boolean;
  storageFolderName: string;
  hideFromGallery: boolean;
}

export const DEFAULT_MEDIA_SETTINGS: MediaSettings = {
  enableCameraCapture: true,
  useDedicatedStorage: true,
  storageFolderName: "TesseraMedia",
  hideFromGallery: true
};

export function sanitizeMediaFolderName(raw?: string | null): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 48);
  return cleaned || DEFAULT_MEDIA_SETTINGS.storageFolderName;
}

export function normalizeMediaSettings(raw?: Partial<MediaSettings> | null): MediaSettings {
  return {
    enableCameraCapture: raw?.enableCameraCapture !== false,
    useDedicatedStorage: raw?.useDedicatedStorage !== false,
    storageFolderName: sanitizeMediaFolderName(raw?.storageFolderName),
    hideFromGallery: raw?.hideFromGallery !== false
  };
}

export interface BoardColumn {
  key: string;
  label: string;
  color: string;
}

export interface BoardTab {
  id: string;
  label: string;
  field: "status" | "vitality";
  locked: boolean;
  columns: BoardColumn[];
  updatedAt?: number;
  deletedAt?: number | null;
}

export interface DeskTab {
  id: string;
  label: string;
  clusterId: string;
  locked: boolean;
  updatedAt?: number;
  deletedAt?: number | null;
}

export type TonePreset = "chime" | "bell" | "sine" | "gong" | "system" | "custom";

export interface ToneSettings {
  preset: TonePreset;
  customName: string;
  customDataUrl: string | null;
  overtimeNudge15m: boolean;
  alarmDurationSec?: number;
  alarmVolume?: number;
}

export type OAuthMode = "one_click" | "device_code";
export type ConflictPolicy = "auto" | "prompt" | "copy" | "lww";

export interface SyncDirectionStats {
  cloudToLocal: number;
  localToCloud: number;
  autoResolved: number;
}

export interface PersistedSyncState {
  deviceId: string;
  localSeq: number;
  lastSyncedSeq: number;
  lastSyncedFileId: string | null;
  lastSyncedRevId: string | null;
  baseSnapshot: TesseraSnapshot | null;
}
