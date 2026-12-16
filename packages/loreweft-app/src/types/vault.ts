export type ThemeMode = "light" | "warm-light" | "dark" | "comfort-dark";

export type FontPreset = "humanist" | "editorial" | "geometric" | "mono";

export type WorkspaceMode = "page" | "board" | "canvas" | "graph" | "attachments";

export type NoteStatus = "backlog" | "in-progress" | "done";

export type WorkspaceStorageKind = "local-folder" | "browser-local";

export interface WorkspaceRecord {
  id: string;
  name: string;
  icon: string;
  accentColor: string;
  storageKind: WorkspaceStorageKind;
  path: string | null;
  attachmentsDir: string;
  pinned: boolean;
  createdAt: number;
  updatedAt?: number;
  lastOpenedAt: number;
  lastSyncedAt?: number | null;
  pendingDeltas?: number;
  deletedNotes?: Record<string, number>;
  deletedBoards?: Record<string, number>;
  deletedCollections?: Record<string, number>;
  deletedFolders?: Record<string, number>;
  deletedAttachments?: Record<string, number>;
  baseNoteHashes?: Record<string, string>;
  resetAt?: number | null;
}

export interface VaultAttachment {
  hash: string;
  relPath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
  pinned?: boolean;
  pinUpdatedAt?: number;
}

export interface VaultNote {
  id: string;
  folder: string;
  title: string;
  status: NoteStatus;
  tags: string[];
  body: string;
  updatedAt: number;
  createdAt: number;
  favorite?: boolean;
  pinned?: boolean;
  icon?: string;
  trashedAt?: number | null;
  properties?: Record<string, string>;
}

export interface NoteCheckpoint {
  id: string;
  noteId: string;
  label: string;
  title: string;
  body: string;
  createdAt: number;
}

export type CanvasNodeType =
  | "note"
  | "sticky"
  | "shape"
  | "text"
  | "frame"
  | "stroke"
  | "image"
  | "file";
export type ShapeKind = "rect" | "roundedRect" | "ellipse" | "diamond" | "triangle";
export type RenderStyle = "general" | "scribbled";
export type StrokeStyle = "solid" | "dashed" | "none";
export type ConnectorRouting = "curve" | "elbowed" | "straight";
export type ConnectorMarker = "none" | "arrow" | "triangle" | "circle" | "diamond";
export type AnchorPort = "auto" | "top" | "right" | "bottom" | "left";

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  noteId?: string;
  title?: string;
  text?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  shapeKind?: ShapeKind;
  renderStyle?: RenderStyle;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: StrokeStyle;
  textColor?: string;
  fontSize?: number;
  textAlign?: "left" | "center" | "right";
  rotation?: number;
  locked?: boolean;
  groupId?: string;
  zIndex?: number;
  strokeKind?: "pen" | "highlighter";
  /** Points relative to (x, y): [dx, dy, pressure?] */
  points?: Array<[number, number, number?]>;
  collapsed?: boolean;
  presentationOrder?: number;
  /** Attachment fields for image/file canvas nodes */
  attachmentPath?: string;
  mimeType?: string;
  fileName?: string;
  sizeBytes?: number;
}

export interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  routing?: ConnectorRouting;
  startMarker?: ConnectorMarker;
  endMarker?: ConnectorMarker;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed";
  renderStyle?: RenderStyle;
  fromPort?: AnchorPort;
  toPort?: AnchorPort;
}

/** How a note opens: as a page, or as its own whiteboard (AFFiNE "Edgeless"). */
export type NoteMode = "page" | "whiteboard";

export interface CanvasBoard {
  id: string;
  name: string;
  /** Set when this board is the whiteboard view of one note. */
  noteId?: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  updatedAt: number;
}

export interface SavedCollection {
  id: string;
  name: string;
  filterStatus?: NoteStatus | "all";
  filterTag?: string;
  filterFolder?: string;
  filterQuery?: string;
  onlyFavorites?: boolean;
  viewMode: "table" | "kanban";
  updatedAt?: number;
}

export interface WorkspaceSnapshotData {
  workspaceId: string;
  notes: VaultNote[];
  folders?: string[];
  checkpoints: NoteCheckpoint[];
  activeNoteId: string;
  canvasBoards: CanvasBoard[];
  activeCanvasBoardId: string;
  savedCollections: SavedCollection[];
  attachments: VaultAttachment[];
  lastSyncedAt?: number | null;
  pendingDeltas?: number;
  deletedNotes?: Record<string, number>;
  deletedBoards?: Record<string, number>;
  deletedCollections?: Record<string, number>;
  deletedFolders?: Record<string, number>;
  deletedAttachments?: Record<string, number>;
  baseNoteHashes?: Record<string, string>;
  resetAt?: number | null;
  updatedAt: number;
}

export type UiScaleMode = "auto" | "compact" | "default" | "large";

export interface TypographySettings {
  fontPreset: FontPreset;
  fontSize: number;
  lineHeight: number;
  measure: "62ch" | "70ch" | "100%";
  uiScale?: UiScaleMode;
}

export interface SyncState {
  offline: boolean;
  autoSyncEnabled: boolean;
  status: "local" | "synced" | "syncing" | "offline" | "error";
  pendingDeltas: number;
  lastSyncedAt: number | null;
  googleConnected: boolean;
  passphraseConfigured: boolean;
  remoteEncrypted: boolean;
  passphraseRequired: boolean;
  lastError?: string;
}
