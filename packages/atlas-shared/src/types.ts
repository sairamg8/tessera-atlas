export type AtlasMode = "action" | "knowledge" | "split";

export type AtlasPaneId = "action" | "knowledge";

export interface ParsedAtlasUri {
  app: "tessera" | "loreweft";
  kind: string;
  id: string;
}

export interface AtlasAttachmentLike {
  id: string;
  name: string;
  size: number;
  type?: string;
  mime?: string;
  dataUrl?: string | null;
  localPath?: string | null;
  source?: "file" | "photo" | "video";
  thumbnailDataUrl?: string | null;
  createdAt?: number;
  [key: string]: unknown;
}

export interface AtlasTesseraItemLike {
  id: string;
  key: string;
  title: string;
  updatedAt: number;
  deletedAt?: number | null;
  attachments?: AtlasAttachmentLike[];
  [key: string]: unknown;
}

export interface AtlasTesseraSnapshotLike {
  items: AtlasTesseraItemLike[];
  [key: string]: unknown;
}

export interface AtlasTesseraState<TSnapshot = AtlasTesseraSnapshotLike> {
  snapshot: TSnapshot;
  activeFocusItemId: string | null;
  zenItemId: string | null;
}

export interface TesseraSyncStatus {
  connected: boolean;
  syncing: boolean;
  email: string | null;
  lastSyncedAt: number | null;
  lastSummary: string | null;
  itemCount: number;
  error?: boolean;
  lastError?: string | null;
  conflictCount?: number;
}

export interface LoreweftSyncStatus {
  connected: boolean;
  status: string;
  lastSyncedAt?: number;
  lastError?: string;
  noteCount: number;
}

export interface AtlasSyncResult {
  ok: boolean;
  message: string;
  skipped?: boolean;
  status?: "synced" | "conflicts" | "retry_conflict" | "local_preview" | "error";
}

export type SyncLogSource = "atlas" | "action" | "knowledge";

export type SyncLogLevel = "info" | "item" | "success" | "warn" | "error";

export interface SyncLogEntry {
  id: string;
  timestamp: number;
  source: SyncLogSource;
  level: SyncLogLevel;
  message: string;
  detail?: string;
}

export interface SyncLogInput {
  source: SyncLogSource;
  level: SyncLogLevel;
  message: string;
  detail?: string;
  timestamp?: number;
}

export interface SyncSourceProgress {
  source: SyncLogSource;
  phase: string;
  currentItem?: string | null;
  processed?: number;
  total?: number;
  updatedAt: number;
}

export interface AtlasEventMap {
  "switch-mode": { mode: AtlasMode };
  "navigate": { mode: "action" | "knowledge"; view: string; sub?: string };
  "view-changed": { mode: "action" | "knowledge"; view: string; sub?: string };
  "open-global-settings": void;
  "open-sync": void;
  "open-sync-cli": void;
  "open-command-palette": { mode?: AtlasMode };
  "toggle-wiki-sidebar": void;
  "open-wiki-inspector": void;
  "sync-status-changed": void;
  "sync-telemetry-changed": void;
  "sync-log-updated": void;
  "tessera-state-updated": void;
  "offline-changed": { offline: boolean };
  "auto-sync-changed": { enabled: boolean };
  "theme-sync": { source: "tessera" | "loreweft" | "shell"; dark: boolean; theme: string };
  "oauth-changed": {
    source: "tessera" | "loreweft";
    configured?: boolean;
    connected?: boolean;
    accessToken?: string;
    email?: string | null;
  };
  "create-tessera-task": {
    title: string;
    body?: string;
    tags?: string[];
    autoStart?: boolean;
    estimatedMin?: number;
  };
  "focus-tessera-item": { itemIdOrKey?: string; whiteboardId?: string };
  "focus-loreweft-note": { noteId: string };
  "bubble-setting-changed": { enabled: boolean };
  "focus-activity-setting-changed": { showOnTable: boolean };
  "todos-carryover-setting-changed": { enabled: boolean };
}

export interface TesseraActions {
  sync?: (opts?: { silent?: boolean }) => Promise<AtlasSyncResult>;
  reset?: () => void;
  restoreSnapshot?: (snapshotJson: string) => number | null;
  previewAttachment?: (att: AtlasAttachmentLike) => void;
  handleBack?: () => boolean;
}

export interface LoreweftActions {
  sync?: () => Promise<AtlasSyncResult>;
  handleBack?: () => boolean;
}
