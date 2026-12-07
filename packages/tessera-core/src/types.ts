export const ALL_WORKSPACES_ID = "all" as const;

export type ThemeMode = "warm" | "obsidian";
export type ViewLens = "table" | "board" | "desk" | "whiteboard" | "constellation" | "river" | "settings";
export type TimeFilter = "all" | "today" | "this_week" | "last_week" | "this_month" | "this_year";

export type CardType = "note" | "checklist" | "quote" | "code" | "sketch";
export type VitalityState = "spark" | "active" | "crystallized" | "patina";
export type TaskStatus = "todo" | "inprogress" | "on_hold" | "blocked" | "done" | (string & {});
export type TaskPriority = "high" | "medium" | "low";
export type CardAccent = "default" | "amber" | "emerald" | "sky" | "rose" | "violet";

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

export interface Workspace {
  id: string;
  name: string;
  icon: string;
  colorHex: string;
  isDefault: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface ClusterZone {
  id: string;
  workspaceId: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: "sky" | "amber" | "emerald" | "violet";
  updatedAt: number;
  deletedAt?: number | null;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface TesseraItem {
  id: string;
  key: string;
  workspaceId: string;
  clusterId: string | null;
  type: CardType;
  title: string;
  body: string;
  attribution?: string;
  items?: ChecklistItem[];
  sketchDataUrl?: string;
  attachments?: Attachment[];
  tags: string[];
  /** Knowledge maturity axis (decoupled from workflow status) */
  vitality: VitalityState;
  /** Execution workflow axis (Jira/FlexPomo) */
  status: TaskStatus;
  priority: TaskPriority;
  estimatedMin: number;
  loggedMin: number;
  /** Optional YYYY-MM-DD local date anchoring execution to Today */
  dueDate?: string | null;
  accent: CardAccent;
  x: number;
  y: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface Tether {
  id: string;
  workspaceId: string;
  from: string;
  to: string;
  label: string;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface Interruption {
  pausedAt: number;
  resumedAt?: number | null;
  durationSeconds: number;
}

export interface FocusSession {
  id: string;
  itemId: string;
  itemKey: string;
  itemTitle: string;
  workspaceId: string;
  startTime: number;
  endTime: number;
  plannedMinutes: number;
  actualMinutes: number;
  interruptions: Interruption[];
  /** Focus Quality Score (0-100) */
  fqs: number;
  completed: boolean;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface ActiveFocusState {
  itemId: string;
  workspaceId: string;
  plannedSec: number;
  remainingSec: number;
  overtimeSec: number;
  isOvertime: boolean;
  completedSoundPlayed: boolean;
  activeElapsedSec: number;
  /** Wall-clock anchor fields for accurate tracking across sleep/reload/mobile Doze */
  accumulatedActiveMs: number;
  lastResumedAt: number | null;
  deviceId?: string;
  running: boolean;
  startedAt: number;
  lastPauseAt: number | null;
  interruptions: Interruption[];
}

export interface WhiteboardDoc {
  id: string;
  workspaceId: string;
  /** Immutable parent task UUID (preferred cross-device foreign key) */
  taskId?: string | null;
  taskKey?: string | null;
  name: string;
  /** Serialized Excalidraw scene payload { elements, appState, files } */
  sceneJson: string;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface DriveSyncMeta {
  connected: boolean;
  accountEmail: string | null;
  clientId: string;
  oauthMode?: OAuthMode;
  conflictPolicy?: ConflictPolicy;
  lastSyncedAt: number | null;
  syncCount: number;
  lastSummary?: string | null;
}

export interface TesseraSnapshot {
  schemaVersion: 1;
  workspaces: Workspace[];
  clusters: ClusterZone[];
  items: TesseraItem[];
  tethers: Tether[];
  sessions: FocusSession[];
  whiteboards: WhiteboardDoc[];
  boardTabs?: BoardTab[];
  deskTabs?: DeskTab[];
  activeFocus?: ActiveFocusState | null;
  activeFocusUpdatedAt?: number;
  updatedAt: number;
}

export type UiDensityMode = "compact" | "default" | "large";

export interface AppPreferences {
  activeWorkspaceId: string;
  theme: ThemeMode;
  view: ViewLens;
  timeFilter: TimeFilter;
  selectedDateIso?: string | null;
  deskTimeFilter: TimeFilter;
  vitalityFilter: VitalityState | "all";
  statusFilter: TaskStatus | "all";
  clusterFilter: string | "all";
  tablePageSize: number;
  nextKeyNum: number;
  controlsHidden: boolean;
  singleWipMode?: boolean;
  autoStartNewTasks?: boolean;
  uiDensity?: UiDensityMode;
  docFontSize?: number;
  activeBoardTabId?: string;
  activeDeskTabId?: string;
  activeWhiteboardId?: string | null;
  wbSidebarCollapsed?: boolean;
  wbCollapsedFolders?: Record<string, boolean>;
  toneSettings?: ToneSettings;
  mediaSettings?: MediaSettings;
}
