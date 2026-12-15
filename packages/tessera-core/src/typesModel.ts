import type { ThemeMode, TasksSubView, ViewLens, TimeFilter, CardType, VitalityState, TaskStatus, TaskPriority, CardAccent, Attachment, MediaSettings, BoardTab, DeskTab, ToneSettings, OAuthMode, ConflictPolicy } from "./typesCore.ts";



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
  /** Optional HH:mm 24h local time for precise scheduled task execution */
  dueTime?: string | null;
  /** Optional minutes before dueTime to trigger an individual alert (0 = at time, 5, 10, or custom) */
  alertBeforeMin?: number | null;
  /** Original YYYY-MM-DD due date when automatically or manually carried forward */
  carriedFromDate?: string | null;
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
  tasksMode?: TasksSubView;
  timeFilter: TimeFilter;
  selectedDateIso?: string | null;
  deskTimeFilter: TimeFilter;
  vitalityFilter: VitalityState | "all";
  statusFilter: TaskStatus | "all";
  priorityFilter?: TaskPriority | "all";
  clusterFilter: string | "all";
  tablePageSize: number;
  nextKeyNum: number;
  controlsHidden: boolean;
  singleWipMode?: boolean;
  autoStartNewTasks?: boolean;
  autoStartNextTask?: boolean;
  autoStartNextDelaySec?: number;
  autoCarryForwardTodos?: boolean;
  expandedPlanning?: boolean;
  showTableFocusActivity?: boolean;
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
