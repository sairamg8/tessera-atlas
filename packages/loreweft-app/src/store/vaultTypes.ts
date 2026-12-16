import type { EncryptedEnvelope } from "../lib/gdriveSync.ts";
import type { NoteSyncConflict } from "../lib/gdriveMerge.ts";
import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  NoteCheckpoint,
  NoteMode,
  NoteStatus,
  SavedCollection,
  SyncState,
  ThemeMode,
  TypographySettings,
  VaultAttachment,
  VaultNote,
  WorkspaceMode,
  WorkspaceRecord,
  WorkspaceStorageKind,
} from "../types/vault.ts";

export interface SyncPayload {
  workspaceId?: string;
  notes: VaultNote[];
  folders?: string[];
  deletedNotes?: Record<string, number>;
  resetAt?: number | null;
  canvasBoards?: CanvasBoard[];
  activeCanvasBoardId?: string;
  canvasNodes: CanvasNode[];
  canvasEdges: CanvasEdge[];
  savedCollections?: SavedCollection[];
  attachments?: VaultAttachment[];
  exportedAt: number;
}

export type SyncReason =
  | "startup"
  | "auto"
  | "manual"
  | "connect"
  | "online"
  | "resume"
  | "poll"
  | "workspace-switch";

export interface CreateWorkspaceInput {
  name: string;
  icon?: string;
  accentColor?: string;
  storageKind: WorkspaceStorageKind;
  folderPath?: string | null;
  attachmentsDir?: string;
}

export interface VaultStore {
  // Multi-workspace registry
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  workspacesReady: boolean;
  demoDataCleared: boolean;

  // Active workspace data
  notes: VaultNote[];
  deletedNotes: Record<string, number>;
  resetAt: number | null;
  folders: string[];
  checkpoints: NoteCheckpoint[];
  attachments: VaultAttachment[];
  activeNoteId: string;
  lastActiveNoteByWorkspace: Record<string, string>;
  activeMode: WorkspaceMode;
  theme: ThemeMode;
  typography: TypographySettings;
  /** Whether new notes open as a page or as a whiteboard. */
  newNoteMode: NoteMode;
  /** Editor setting: line numbers in code blocks (display only, not stored in notes). */
  codeLineNumbers: boolean;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  activeTagFilter: string | null;
  canvasNodes: CanvasNode[];
  canvasEdges: CanvasEdge[];
  canvasBoards: CanvasBoard[];
  activeCanvasBoardId: string;
  canvasHistoryPast: Array<{ nodes: CanvasNode[]; edges: CanvasEdge[] }>;
  canvasHistoryFuture: Array<{ nodes: CanvasNode[]; edges: CanvasEdge[] }>;
  savedCollections: SavedCollection[];
  sync: SyncState;
  autoSyncEnabled: boolean;
  diskVaultPath: string | null;
  // Kept in memory only (never persisted to localStorage) for security
  gdriveAccessToken: string;
  vaultPassphrase: string;

  // Workspace lifecycle actions
  initWorkspaces: () => Promise<void>;
  initDesktopVault: () => Promise<void>;
  createWorkspace: (input: CreateWorkspaceInput) => Promise<{ ok: boolean; message: string; workspaceId?: string }>;
  openLocalFolderWorkspace: (explicitPath?: string) => Promise<{ ok: boolean; message: string }>;
  openLocalVault: (explicitPath?: string) => Promise<{ ok: boolean; message: string }>;
  switchWorkspace: (workspaceId: string) => Promise<{ ok: boolean; message: string }>;
  updateWorkspaceMeta: (workspaceId: string, patch: Partial<WorkspaceRecord>) => Promise<void>;
  removeWorkspaceFromList: (workspaceId: string) => Promise<void>;
  revealActiveWorkspaceInOs: () => Promise<void>;

  // Attachments & File Upload actions
  uploadAttachmentFile: (file: File) => Promise<VaultAttachment>;
  uploadAttachmentBytes: (fileName: string, bytes: Uint8Array, mimeType?: string) => Promise<VaultAttachment>;
  importDesktopAttachments: (acceptKind?: "all" | "image" | "pdf" | "audio") => Promise<VaultAttachment[]>;
  deleteAttachment: (relPath: string) => Promise<void>;
  togglePinAttachment: (relPath: string) => void;
  openAttachmentExternal: (relPath: string) => Promise<void>;
  refreshAttachments: () => Promise<void>;

  // Core UI & Note actions
  setTheme: (theme: ThemeMode) => void;
  setMode: (mode: WorkspaceMode) => void;
  setActiveNote: (id: string, switchToPage?: boolean) => void;
  setTypography: (patch: Partial<TypographySettings>) => void;
  resetTypography: () => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorOpen: (open: boolean) => void;
  setTagFilter: (tag: string | null) => void;

  createNote: (folder?: string, title?: string, switchToNew?: boolean, status?: NoteStatus) => string;
  updateNote: (id: string, patch: Partial<VaultNote>, opts?: { immediate?: boolean }) => void;
  renameNoteAndLinks: (id: string, nextTitle: string) => void;
  duplicateNote: (id: string) => string | null;
  deleteNote: (id: string) => void;
  togglePinNote: (id: string) => void;
  openDailyNote: () => void;
  openTomorrowNote: () => void;
  createFolder: (folderPath: string) => Promise<{ ok: boolean; message?: string }>;
  renameFolder: (oldPath: string, newPath: string) => Promise<{ ok: boolean; message?: string }>;
  deleteFolder: (folderPath: string, mode?: "move-to-inbox" | "trash-notes") => Promise<void>;
  moveNoteToFolder: (noteId: string, targetFolder: string) => void;

  saveCheckpoint: (noteId: string, label?: string) => void;
  restoreCheckpoint: (checkpointId: string) => void;
  deleteCheckpoint: (checkpointId: string) => void;

  moveCanvasNode: (id: string, x: number, y: number) => void;
  addStickyNode: (pos?: { x: number; y: number }) => string;
  addNoteCard: (noteId: string, pos?: { x: number; y: number }) => string;
  addCanvasNode: (node: Omit<CanvasNode, "id">) => string;
  updateCanvasNodes: (
    updater: (nodes: CanvasNode[]) => CanvasNode[],
    recordHistory?: boolean,
    persistNow?: boolean
  ) => void;
  updateCanvasEdges: (updater: (edges: CanvasEdge[]) => CanvasEdge[], recordHistory?: boolean) => void;
  commitCanvasSave: () => void;
  pushCanvasHistory: () => void;
  undoCanvas: () => void;
  redoCanvas: () => void;
  updateStickyNode: (id: string, text: string) => void;
  updateStickyTitle: (id: string, title: string) => void;
  deleteCanvasNode: (id: string) => void;
  deleteCanvasSelection: (nodeIds: string[], edgeIds?: string[]) => void;
  duplicateCanvasNodes: (nodeIds: string[]) => string[];
  promoteStickyToNote: (nodeId: string) => void;
  addCanvasEdge: (
    from: string,
    to: string,
    label?: string,
    opts?: { routing?: ConnectorRouting; startMarker?: ConnectorMarker; endMarker?: ConnectorMarker }
  ) => string | null;
  createCanvasBoard: (name: string) => string;
  openNoteWhiteboard: (noteId: string) => void;
  openNotePage: (noteId: string) => void;
  toggleNoteMode: () => void;
  setNewNoteMode: (mode: NoteMode) => void;
  setCodeLineNumbers: (on: boolean) => void;
  switchCanvasBoard: (boardId: string) => void;
  renameCanvasBoard: (boardId: string, name: string) => void;
  deleteCanvasBoard: (boardId: string) => void;
  toggleFavoriteNote: (id: string) => void;
  restoreTrashedNote: (id: string) => void;
  permanentlyDeleteNote: (id: string) => void;
  emptyTrash: () => Promise<void>;
  addSavedCollection: (col: Omit<SavedCollection, "id">) => void;
  renameSavedCollection: (id: string, name: string) => void;
  deleteSavedCollection: (id: string) => void;

  setOffline: (offline: boolean) => void;
  pendingNoteConflicts: NoteSyncConflict[];
  resolveNoteConflict: (noteId: string, choice: "local" | "remote" | "merged") => void;
  dismissNoteConflicts: () => void;
  setAutoSyncEnabled: (enabled: boolean) => void;
  configureSyncCredentials: (token: string, passphrase: string) => void;
  disconnectGoogleDrive: () => void;
  removeSyncPassphrase: () => Promise<{ ok: boolean; message: string }>;
  pushToGoogleDrive: () => Promise<{ ok: boolean; message: string }>;
  pullFromGoogleDrive: () => Promise<{ ok: boolean; message: string }>;
  syncWithGoogleDrive: (
    reason?: SyncReason
  ) => Promise<{ ok: boolean; message: string; skipped?: boolean }>;
  flushAutoSyncNow: () => void;
  exportEncryptedBackup: (passphrase: string) => Promise<EncryptedEnvelope>;
  importEncryptedBackup: (envelope: EncryptedEnvelope, passphrase: string) => Promise<void>;
  deleteAllDemoData: () => Promise<{ removedNotes: number; removedCanvasItems: number }>;
  resetActiveWorkspaceToBlank: () => Promise<void>;
  factoryResetAllWorkspaces: () => Promise<void>;
  markDirty: () => void;
}

export type VaultSet = (
  partial:
    | VaultStore
    | Partial<VaultStore>
    | ((state: VaultStore) => VaultStore | Partial<VaultStore>),
  replace?: false
) => void;

export type VaultGet = () => VaultStore;
