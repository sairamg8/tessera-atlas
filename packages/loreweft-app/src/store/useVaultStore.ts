import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  registerCachedBlobUrl,
  revokeAssetUrl,
  revokeWorkspaceObjectUrls,
} from "../lib/assetResolver";
import {
  addDaysToDateStr,
  computePendingCarryForwards,
  formatLocalDate,
  mergeCarryForwardsIntoBody,
} from "../lib/dailyTasks";
import {
  decryptVaultPayload,
  encryptVaultPayload,
  getRemoteWorkspaceSyncMeta,
  mergeNotesSafely,
  packVaultEnvelope,
  PassphraseRequiredError,
  pullBlobFromDrive,
  pullVaultFromDrive,
  pushBlobToDrive,
  pushVaultSnapshotToDrive,
  WrongPassphraseError,
  type EncryptedEnvelope,
} from "../lib/gdriveSync";
import {
  idbDeleteAttachment,
  idbDeleteWorkspaceRecord,
  idbGetAttachmentBlob,
  idbGetWorkspace,
  idbListAttachments,
  idbListWorkspaceRecords,
  idbPutWorkspace,
  idbPutWorkspaceRecord,
  idbSaveAttachment,
  idbSaveAttachmentAtExactPath,
} from "../lib/indexedDbStorage";
import {
  computeNoteRelPath,
  createDiskFolder,
  createSandboxWorkspacePath,
  deleteDiskAttachment,
  deleteDiskFolder,
  deleteDiskNote,
  dtoToVaultNote,
  getDefaultVaultPath,
  getDesktopGoogleAccessToken,
  getDesktopGoogleOAuthStatus,
  importDiskAttachmentFile,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  listDesktopWorkspaces,
  listDiskAttachments,
  openDiskAttachmentExternal,
  openDiskVault,
  pickFilesForUpload,
  pickVaultFolder,
  readDiskAttachmentBytes,
  removeDesktopWorkspace,
  renameDiskFolder,
  revealPathInOs,
  saveDiskAttachmentAtRelPath,
  saveDiskAttachmentBytes,
  saveDiskBoards,
  saveDiskCanvas,
  saveDiskCheckpoints,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../lib/nativeVault";
import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  FontPreset,
  NoteCheckpoint,
  NoteStatus,
  SavedCollection,
  SyncState,
  ThemeMode,
  TypographySettings,
  VaultAttachment,
  VaultNote,
  WorkspaceMode,
  WorkspaceRecord,
  WorkspaceSnapshotData,
  WorkspaceStorageKind,
} from "../types/vault";

// ── Pending write queues (flushed cleanly before every workspace switch & app pause/exit) ──
const diskSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingDiskNotes = new Map<string, { vaultPath: string; note: VaultNote; gen: number }>();
const noteDiskPathMap = new Map<string, string>();
const noteWriteChains = new Map<string, Promise<void>>();
const inFlightWrites = new Set<Promise<void>>();
let activeWorkspaceGen = 0;

let diskBoardsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingBoardsSave: { vaultPath: string; boards: CanvasBoard[]; activeBoardId: string } | null = null;
let diskCollectionsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCollectionsSave: { vaultPath: string; collections: SavedCollection[] } | null = null;
let diskCheckpointsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCheckpointsSave: { vaultPath: string; checkpoints: NoteCheckpoint[] } | null = null;
let idbSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingIdbSnapshot: WorkspaceSnapshotData | null = null;

function trackInFlight(p: Promise<void>): Promise<void> {
  inFlightWrites.add(p);
  return p.finally(() => {
    inFlightWrites.delete(p);
  });
}

function enqueueDiskNoteWrite(vaultPath: string, note: VaultNote, gen: number): Promise<void> {
  const prevChain = noteWriteChains.get(note.id) ?? Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      if (gen !== activeWorkspaceGen) return;
      const prevRel = noteDiskPathMap.get(note.id);
      const nextRel = await saveDiskNote(vaultPath, note, prevRel);
      if (gen === activeWorkspaceGen) {
        noteDiskPathMap.set(note.id, nextRel);
      }
    })
    .catch(() => {});
  const tracked = trackInFlight(nextChain);
  noteWriteChains.set(note.id, tracked);
  return tracked;
}

function cancelPendingNoteWrite(noteId: string): void {
  const t = diskSaveTimers.get(noteId);
  if (t) {
    clearTimeout(t);
    diskSaveTimers.delete(noteId);
  }
  pendingDiskNotes.delete(noteId);
}

function uid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}${Date.now().toString(36).toUpperCase()}${rand}`;
}

export function selectLiveNotes(notes: VaultNote[]): VaultNote[] {
  return notes.filter((n) => !n.trashedAt);
}

function makeDefaultCollections(): SavedCollection[] {
  return [
    { id: "col_all", name: "All Notes", filterStatus: "all", viewMode: "table" },
    { id: "col_active", name: "In Progress", filterStatus: "in-progress", viewMode: "kanban" },
    { id: "col_fav", name: "Favorites", onlyFavorites: true, viewMode: "table" },
  ];
}

function makeDefaultBoard(id?: string): CanvasBoard {
  return {
    id: id ?? uid("BRD"),
    name: "Main Canvas",
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

const DEFAULT_WORKSPACE: WorkspaceRecord = {
  id: "ws_default",
  name: "Personal Lore",
  icon: "🧭",
  accentColor: "#d49b54",
  storageKind: isDesktopRuntime() ? "local-folder" : "browser-local",
  path: null,
  attachmentsDir: "Assets",
  pinned: true,
  createdAt: Date.now(),
  lastOpenedAt: Date.now(),
};

export const WORKSPACE_ACCENT_COLORS = [
  "#d49b54",
  "#4aa38b",
  "#5b8def",
  "#a371f7",
  "#e06c75",
  "#e5a93c",
  "#3fb950",
];

export const WORKSPACE_ICONS = ["🧭", "📚", "🚀", "🧠", "🔬", "🎨", "💼", "🌿", "⚡", "🏛️"];

interface SyncPayload {
  workspaceId?: string;
  notes: VaultNote[];
  folders?: string[];
  deletedNotes?: Record<string, number>;
  canvasBoards?: CanvasBoard[];
  activeCanvasBoardId?: string;
  canvasNodes: CanvasNode[];
  canvasEdges: CanvasEdge[];
  savedCollections?: SavedCollection[];
  attachments?: VaultAttachment[];
  exportedAt: number;
}

let lastPushedPassphraseValue: string | null = null;
let autoPushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<unknown> | null = null;
let autoPushQueued = false;
const lastRemoteModifiedByWs = new Map<string, string>();
const lastSyncCheckByWs = new Map<string, number>();

type SyncReason =
  | "startup"
  | "auto"
  | "manual"
  | "connect"
  | "online"
  | "resume"
  | "poll"
  | "workspace-switch";

function canAutoSync(s: {
  autoSyncEnabled: boolean;
  gdriveAccessToken: string;
  vaultPassphrase: string;
  sync: SyncState;
}): boolean {
  if (!s.autoSyncEnabled || s.sync.offline || s.sync.passphraseRequired) return false;
  if (!(s.sync.googleConnected || s.gdriveAccessToken.trim().length > 10)) return false;
  const passLen = s.vaultPassphrase.trim().length;
  if (passLen > 0 && passLen < 6) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  return true;
}

function cancelAutoPushTimer(): void {
  if (autoPushTimer) {
    clearTimeout(autoPushTimer);
    autoPushTimer = null;
  }
}

function scheduleAutoPush(delayMs = 3000): void {
  cancelAutoPushTimer();
  const st = useVaultStore.getState();
  if (!canAutoSync(st)) return;
  autoPushTimer = setTimeout(() => {
    autoPushTimer = null;
    const latest = useVaultStore.getState();
    if (latest.sync.pendingDeltas > 0 && canAutoSync(latest)) {
      void latest.syncWithGoogleDrive("auto");
    }
  }, delayMs);
}

async function runSerializedSync<
  T extends { ok: boolean; message: string; skipped?: boolean }
>(mode: "auto" | "manual", task: () => Promise<T>): Promise<T> {
  if (syncInFlight) {
    if (mode === "auto") {
      autoPushQueued = true;
      return {
        ok: true,
        message: "Sync already in progress.",
        skipped: true,
      } as T;
    }
    try {
      await syncInFlight;
    } catch {
      // Ignore prior error and continue with manual sync
    }
  }

  const p = task();
  syncInFlight = p;
  try {
    return await p;
  } finally {
    if (syncInFlight === p) {
      syncInFlight = null;
    }
    if (autoPushQueued) {
      autoPushQueued = false;
      const latest = useVaultStore.getState();
      if (latest.sync.pendingDeltas > 0 && canAutoSync(latest)) {
        scheduleAutoPush(1200);
      }
    }
  }
}

async function runDriveOpWithRefresh<T>(fn: (tk: string) => Promise<T>): Promise<T> {
  const fetchFreshToken = async (forceRefresh = false): Promise<string> => {
    if (isDesktopRuntime()) {
      const fresh = await getDesktopGoogleAccessToken(forceRefresh);
      useVaultStore.setState({ gdriveAccessToken: fresh });
      return fresh;
    }
    return useVaultStore.getState().gdriveAccessToken.trim();
  };

  let tk = await fetchFreshToken(false);
  if (!tk) {
    throw new Error(
      isDesktopRuntime()
        ? "Sign in with Google Drive first."
        : "Provide a Google Drive OAuth token."
    );
  }
  try {
    return await fn(tk);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (isDesktopRuntime() && /\(401\)/.test(msg)) {
      tk = await fetchFreshToken(true);
      return await fn(tk);
    }
    throw err;
  }
}

function mergeCanvasBoardsSafely(localBoards: CanvasBoard[], remoteBoards?: CanvasBoard[]): CanvasBoard[] {
  if (!remoteBoards || remoteBoards.length === 0) return localBoards;
  const byId = new Map<string, CanvasBoard>();
  for (const lb of localBoards) {
    byId.set(lb.id, lb);
  }
  for (const rb of remoteBoards) {
    const lb = byId.get(rb.id);
    if (!lb || (rb.updatedAt ?? 0) >= (lb.updatedAt ?? 0)) {
      byId.set(rb.id, rb);
    }
  }
  return Array.from(byId.values());
}

function mergeCollectionsSafely(
  localCols: SavedCollection[],
  remoteCols?: SavedCollection[]
): SavedCollection[] {
  if (!remoteCols || remoteCols.length === 0) return localCols;
  const byId = new Map<string, SavedCollection>();
  for (const lc of localCols) byId.set(lc.id, lc);
  for (const rc of remoteCols) byId.set(rc.id, rc);
  return Array.from(byId.values());
}

function scheduleDiskNoteSave(vaultPath: string | null, note: VaultNote) {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingDiskNotes.set(note.id, { vaultPath, note, gen });
  const existing = diskSaveTimers.get(note.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    diskSaveTimers.delete(note.id);
    const entry = pendingDiskNotes.get(note.id);
    pendingDiskNotes.delete(note.id);
    if (!entry || entry.gen !== activeWorkspaceGen) return;
    void enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen);
  }, 250);
  diskSaveTimers.set(note.id, timer);
}

function scheduleDiskBoardsSave(
  vaultPath: string | null,
  boards: CanvasBoard[],
  activeBoardId: string
) {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingBoardsSave = { vaultPath, boards, activeBoardId };
  if (diskBoardsTimer) clearTimeout(diskBoardsTimer);
  diskBoardsTimer = setTimeout(() => {
    diskBoardsTimer = null;
    const pending = pendingBoardsSave;
    pendingBoardsSave = null;
    if (!pending) return;
    const active = pending.boards.find((b) => b.id === pending.activeBoardId) ?? pending.boards[0];
    void trackInFlight(saveDiskBoards(pending.vaultPath, pending.boards).catch(() => {}));
    if (active) {
      void trackInFlight(saveDiskCanvas(pending.vaultPath, active.nodes, active.edges).catch(() => {}));
    }
  }, 350);
}

function scheduleDiskCollectionsSave(vaultPath: string | null, collections: SavedCollection[]) {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingCollectionsSave = { vaultPath, collections };
  if (diskCollectionsTimer) clearTimeout(diskCollectionsTimer);
  diskCollectionsTimer = setTimeout(() => {
    diskCollectionsTimer = null;
    const pending = pendingCollectionsSave;
    pendingCollectionsSave = null;
    if (!pending) return;
    void trackInFlight(saveDiskCollections(pending.vaultPath, pending.collections).catch(() => {}));
  }, 300);
}

function scheduleDiskCheckpointsSave(vaultPath: string | null, checkpoints: NoteCheckpoint[]) {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingCheckpointsSave = { vaultPath, checkpoints };
  if (diskCheckpointsTimer) clearTimeout(diskCheckpointsTimer);
  diskCheckpointsTimer = setTimeout(() => {
    diskCheckpointsTimer = null;
    const pending = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    if (!pending) return;
    void trackInFlight(saveDiskCheckpoints(pending.vaultPath, pending.checkpoints).catch(() => {}));
  }, 300);
}

function scheduleIdbWorkspaceSave(snapshot: WorkspaceSnapshotData) {
  pendingIdbSnapshot = snapshot;
  if (idbSaveTimer) clearTimeout(idbSaveTimer);
  idbSaveTimer = setTimeout(() => {
    idbSaveTimer = null;
    const snap = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    if (!snap) return;
    void trackInFlight(idbPutWorkspace(snap).catch(() => {}));
  }, 250);
}

export async function flushAllPendingWrites(): Promise<void> {
  // 1. Flush notes to disk
  const notePromises: Promise<void>[] = [];
  for (const [noteId, timer] of diskSaveTimers.entries()) {
    clearTimeout(timer);
    diskSaveTimers.delete(noteId);
  }
  for (const [, entry] of pendingDiskNotes.entries()) {
    pendingDiskNotes.delete(entry.note.id);
    if (entry.gen === activeWorkspaceGen) {
      notePromises.push(enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen));
    }
  }

  // 2. Flush boards
  if (diskBoardsTimer) {
    clearTimeout(diskBoardsTimer);
    diskBoardsTimer = null;
  }
  if (pendingBoardsSave) {
    const p = pendingBoardsSave;
    pendingBoardsSave = null;
    const active = p.boards.find((b) => b.id === p.activeBoardId) ?? p.boards[0];
    notePromises.push(trackInFlight(saveDiskBoards(p.vaultPath, p.boards).catch(() => {})));
    if (active) {
      notePromises.push(trackInFlight(saveDiskCanvas(p.vaultPath, active.nodes, active.edges).catch(() => {})));
    }
  }

  // 3. Flush collections
  if (diskCollectionsTimer) {
    clearTimeout(diskCollectionsTimer);
    diskCollectionsTimer = null;
  }
  if (pendingCollectionsSave) {
    const p = pendingCollectionsSave;
    pendingCollectionsSave = null;
    notePromises.push(trackInFlight(saveDiskCollections(p.vaultPath, p.collections).catch(() => {})));
  }

  // 4. Flush checkpoints
  if (diskCheckpointsTimer) {
    clearTimeout(diskCheckpointsTimer);
    diskCheckpointsTimer = null;
  }
  if (pendingCheckpointsSave) {
    const p = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    notePromises.push(trackInFlight(saveDiskCheckpoints(p.vaultPath, p.checkpoints).catch(() => {})));
  }

  // 5. Flush IndexedDB snapshot
  if (idbSaveTimer) {
    clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  if (pendingIdbSnapshot) {
    const snap = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    notePromises.push(trackInFlight(idbPutWorkspace(snap).catch(() => {})));
  }

  await Promise.all([...notePromises, ...Array.from(inFlightWrites)]);
}

if (typeof window !== "undefined") {
  const w = window as unknown as {
    __loreweftFlushPendingWrites?: () => void;
    __loreweftLifecycleBound?: boolean;
  };
  w.__loreweftFlushPendingWrites = () => {
    void flushAllPendingWrites();
  };
  if (!w.__loreweftLifecycleBound) {
    w.__loreweftLifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void flushAllPendingWrites();
      }
    });
    window.addEventListener("pagehide", () => {
      void flushAllPendingWrites();
    });
    window.addEventListener("beforeunload", () => {
      void flushAllPendingWrites();
    });
  }
}

export const MAX_FOLDER_DEPTH = 8;

export function normalizeFolderPath(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .map((seg) =>
      seg
        .replace(/[<>:"|?*]/g, "-")
        .trim()
        .replace(/^\.+|\.+$/g, "")
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .slice(0, MAX_FOLDER_DEPTH)
    .join("/");
}

function expandFolderAncestors(folderList: string[]): string[] {
  const set = new Set<string>();
  for (const raw of folderList) {
    const clean = normalizeFolderPath(raw);
    if (!clean) continue;
    const parts = clean.split("/");
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export const DEMO_NOTE_IDS = new Set([
  "01JE5X9K2M",
  "01JE5X9K3P",
  "01JE5X9K4R",
  "01JE5X9K5T",
  "01JE5X9K6V",
]);

const DEMO_NOTE_KEYS = new Set([
  "Projects::Loreweft Architecture",
  "Projects::Google Drive E2EE Sync",
  "Knowledge::Typography & Reading Comfort",
  "Knowledge::Local-First Software",
  "Daily::2026-12-03",
  "Daily::2026-12-02",
]);

export const DEMO_CANVAS_NODE_IDS = new Set(["c1", "c2", "c3", "c4"]);
export const DEMO_CANVAS_EDGE_IDS = new Set(["e1", "e2", "e3"]);

export function isDemoNoteItem(note: VaultNote): boolean {
  return DEMO_NOTE_IDS.has(note.id) || DEMO_NOTE_KEYS.has(`${note.folder}::${note.title}`);
}

function makeBlankNote(title = "Quick Note", folder = "Inbox"): VaultNote {
  const ts = Date.now();
  return {
    id: uid("01LW"),
    folder,
    title,
    status: "backlog",
    tags: [],
    createdAt: ts,
    updatedAt: ts,
    body: "",
  };
}

interface CreateWorkspaceInput {
  name: string;
  icon?: string;
  accentColor?: string;
  storageKind: WorkspaceStorageKind;
  folderPath?: string | null;
  attachmentsDir?: string;
}

interface VaultStore {
  // Multi-workspace registry
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  workspacesReady: boolean;
  demoDataCleared: boolean;

  // Active workspace data
  notes: VaultNote[];
  deletedNotes: Record<string, number>;
  folders: string[];
  checkpoints: NoteCheckpoint[];
  attachments: VaultAttachment[];
  activeNoteId: string;
  activeMode: WorkspaceMode;
  theme: ThemeMode;
  typography: TypographySettings;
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
  updateNote: (id: string, patch: Partial<VaultNote>) => void;
  renameNoteAndLinks: (id: string, nextTitle: string) => void;
  duplicateNote: (id: string) => string | null;
  deleteNote: (id: string) => void;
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

const DEFAULT_TYPOGRAPHY: TypographySettings = {
  fontPreset: "humanist",
  fontSize: 16,
  lineHeight: 1.74,
  measure: "70ch",
  uiScale: "auto",
};

function buildSnapshotFromState(s: VaultStore): WorkspaceSnapshotData {
  return {
    workspaceId: s.activeWorkspaceId,
    notes: s.notes,
    folders: s.folders,
    checkpoints: s.checkpoints,
    activeNoteId: s.activeNoteId,
    canvasBoards: s.canvasBoards,
    activeCanvasBoardId: s.activeCanvasBoardId,
    savedCollections: s.savedCollections,
    attachments: s.attachments,
    lastSyncedAt: s.sync.lastSyncedAt,
    deletedNotes: s.deletedNotes,
    updatedAt: Date.now(),
  };
}

function persistActiveWorkspaceSnapshot(s: VaultStore): void {
  const activeWs = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !s.diskVaultPath) {
    scheduleIdbWorkspaceSave(buildSnapshotFromState(s));
  }
}

function parseBoardsFromDisk(
  boardsJson: string | null,
  legacyCanvasJson: string | null
): CanvasBoard[] {
  if (boardsJson) {
    try {
      const parsed = JSON.parse(boardsJson) as CanvasBoard[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // Fallback
    }
  }
  if (legacyCanvasJson) {
    try {
      const legacy = JSON.parse(legacyCanvasJson) as { nodes?: CanvasNode[]; edges?: CanvasEdge[] };
      if (Array.isArray(legacy.nodes) || Array.isArray(legacy.edges)) {
        return [
          {
            id: "board_main",
            name: "Main Canvas",
            nodes: legacy.nodes ?? [],
            edges: legacy.edges ?? [],
            updatedAt: Date.now(),
          },
        ];
      }
    } catch {
      // Fallback
    }
  }
  return [makeDefaultBoard()];
}

function parseCollectionsFromDisk(collectionsJson: string | null): SavedCollection[] {
  if (collectionsJson) {
    try {
      const parsed = JSON.parse(collectionsJson) as SavedCollection[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // Fallback
    }
  }
  return makeDefaultCollections();
}

export const useVaultStore = create<VaultStore>()(
  persist(
    (set, get) => ({
      workspaces: [DEFAULT_WORKSPACE],
      activeWorkspaceId: DEFAULT_WORKSPACE.id,
      workspacesReady: false,
      demoDataCleared: true,

      notes: [],
      deletedNotes: {},
      folders: ["Inbox"],
      checkpoints: [],
      attachments: [],
      activeNoteId: "",
      activeMode: "page",
      theme: "light",
      typography: DEFAULT_TYPOGRAPHY,
      sidebarOpen: typeof window !== "undefined" ? window.innerWidth > 900 : true,
      inspectorOpen: typeof window !== "undefined" ? window.innerWidth > 1100 : true,
      activeTagFilter: null,
      canvasNodes: [],
      canvasEdges: [],
      canvasBoards: [makeDefaultBoard("board_main")],
      activeCanvasBoardId: "board_main",
      canvasHistoryPast: [],
      canvasHistoryFuture: [],
      savedCollections: makeDefaultCollections(),
      autoSyncEnabled: true,
      diskVaultPath: null,
      gdriveAccessToken: "",
      vaultPassphrase: "",
      sync: {
        offline: false,
        autoSyncEnabled: true,
        status: "local",
        pendingDeltas: 0,
        lastSyncedAt: null,
        googleConnected: false,
        passphraseConfigured: false,
        remoteEncrypted: false,
        passphraseRequired: false,
      },

      initWorkspaces: async () => {
        set((s) => ({
          sync: { ...s.sync, autoSyncEnabled: s.autoSyncEnabled },
        }));
        if (isDesktopRuntime()) {
          try {
            const diskRegistry = await listDesktopWorkspaces();
            const defaultPath = get().diskVaultPath ?? (await getDefaultVaultPath());

            let registry = diskRegistry;
            if (registry.length === 0) {
              const rawName = defaultPath.split(/[\\/]/).filter(Boolean).pop() || "Personal Lore";
              const initial: WorkspaceRecord = {
                ...DEFAULT_WORKSPACE,
                storageKind: "local-folder",
                path: defaultPath,
                name: rawName.toLowerCase() === "default" ? "Personal Lore" : rawName,
              };
              registry = await upsertDesktopWorkspace(initial);
            }

            const preferredId = get().activeWorkspaceId;
            const target =
              registry.find((w) => w.id === preferredId) ?? registry[0];

            set({ workspaces: registry, activeWorkspaceId: target.id });
            await get().switchWorkspace(target.id);
          } catch {
            // Keep graceful fallback
          }

          let connected = false;
          try {
            const status = await getDesktopGoogleOAuthStatus();
            if (status.connected) {
              connected = true;
              set((s) => ({ sync: { ...s.sync, googleConnected: true } }));
            }
          } catch {
            // Ignore OAuth probe errors
          }
          set({ workspacesReady: true });
          if (connected && canAutoSync(get())) {
            setTimeout(() => {
              void get().syncWithGoogleDrive("startup");
            }, 800);
          }
          return;
        }

        // Web / Browser runtime: load registry + snapshots from IndexedDB (migrating legacy localStorage if present)
        try {
          let registry = await idbListWorkspaceRecords();
          if (registry.length === 0) {
            // One-time migration from legacy v1 localStorage if present
            let legacyNotes: VaultNote[] = [];
            let legacyBoards = [makeDefaultBoard("board_main")];
            let legacyBoardId = legacyBoards[0].id;
            let legacyCollections = makeDefaultCollections();
            let legacyCheckpoints: NoteCheckpoint[] = [];
            let legacyActiveNoteId = "";

            try {
              const rawLegacy = localStorage.getItem("loreweft-local-vault-v1");
              if (rawLegacy) {
                const parsed = JSON.parse(rawLegacy) as { state?: Partial<VaultStore> };
                if (parsed.state?.notes && parsed.state.notes.length > 0) {
                  legacyNotes = parsed.state.notes;
                  legacyActiveNoteId = parsed.state.activeNoteId ?? legacyNotes[0].id;
                }
                if (parsed.state?.canvasBoards && parsed.state.canvasBoards.length > 0) {
                  legacyBoards = parsed.state.canvasBoards;
                  legacyBoardId = parsed.state.activeCanvasBoardId ?? legacyBoards[0].id;
                }
                if (parsed.state?.savedCollections && parsed.state.savedCollections.length > 0) {
                  legacyCollections = parsed.state.savedCollections;
                }
                if (parsed.state?.checkpoints) {
                  legacyCheckpoints = parsed.state.checkpoints;
                }
              }
            } catch {
              // Ignore malformed legacy storage
            }

            const webDefault: WorkspaceRecord = {
              ...DEFAULT_WORKSPACE,
              storageKind: "browser-local",
              path: null,
            };
            await idbPutWorkspaceRecord(webDefault);
            await idbPutWorkspace({
              workspaceId: webDefault.id,
              notes: legacyNotes,
              checkpoints: legacyCheckpoints,
              activeNoteId: legacyActiveNoteId,
              canvasBoards: legacyBoards,
              activeCanvasBoardId: legacyBoardId,
              savedCollections: legacyCollections,
              attachments: [],
              updatedAt: Date.now(),
            });
            registry = [webDefault];
          }

          const preferredId = get().activeWorkspaceId;
          const target = registry.find((w) => w.id === preferredId) ?? registry[0];
          set({ workspaces: registry, activeWorkspaceId: target.id });
          await get().switchWorkspace(target.id);
        } catch {
          // Fallback to in-memory seed
        }
        set({ workspacesReady: true });
      },

      initDesktopVault: async () => {
        await get().initWorkspaces();
      },

      createWorkspace: async (input) => {
        await flushAllPendingWrites();
        const prevWsId = get().activeWorkspaceId;
        const cleanName = input.name.trim() || "New Workspace";
        const wsId = uid("WS_");
        const ts = Date.now();
        const attachmentsDir = (input.attachmentsDir || "Assets").trim() || "Assets";

        let targetPath: string | null = null;
        if (input.storageKind === "local-folder") {
          if (!isDesktopRuntime()) {
            return { ok: false, message: "Local folder workspaces require the Loreweft Desktop or Android app." };
          }
          if (isAndroidTauriRuntime()) {
            targetPath = input.folderPath ?? (await createSandboxWorkspacePath(wsId));
          } else {
            targetPath = input.folderPath ?? (await pickVaultFolder(`Choose folder for "${cleanName}"`));
          }
          if (!targetPath) {
            return { ok: false, message: "Folder selection cancelled." };
          }
        }

        const record: WorkspaceRecord = {
          id: wsId,
          name: cleanName,
          icon: input.icon || "📚",
          accentColor: input.accentColor || "#4aa38b",
          storageKind: input.storageKind,
          path: targetPath,
          attachmentsDir,
          pinned: false,
          createdAt: ts,
          lastOpenedAt: ts,
        };

        const starterNotes: VaultNote[] = [];
        const starterBoard = makeDefaultBoard();
        const starterCollections = makeDefaultCollections();

        try {
          if (record.storageKind === "local-folder" && record.path) {
            const snap = await openDiskVault(record.path, record.attachmentsDir);
            await saveDiskWorkspaceMeta(record.path, record);

            if (snap.notes.length === 0 && !snap.boardsJson) {
              await saveDiskBoards(record.path, [starterBoard]);
              await saveDiskCollections(record.path, starterCollections);
            }

            const updatedReg = await upsertDesktopWorkspace(record);
            set({ workspaces: updatedReg });
          } else {
            await idbPutWorkspaceRecord(record);
            await idbPutWorkspace({
              workspaceId: record.id,
              notes: starterNotes,
              checkpoints: [],
              activeNoteId: "",
              canvasBoards: [starterBoard],
              activeCanvasBoardId: starterBoard.id,
              savedCollections: starterCollections,
              attachments: [],
              updatedAt: ts,
            });
            const updatedReg = await idbListWorkspaceRecords();
            set({ workspaces: updatedReg });
          }

          revokeWorkspaceObjectUrls(prevWsId);
          await get().switchWorkspace(record.id);
          return { ok: true, message: `Created workspace "${cleanName}"`, workspaceId: record.id };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Failed to create workspace.",
          };
        }
      },

      openLocalFolderWorkspace: async (explicitPath) => {
        if (!isDesktopRuntime()) {
          return { ok: false, message: "Local folder vaults require the Loreweft Desktop app." };
        }
        try {
          const chosen = explicitPath ?? (await pickVaultFolder("Open Existing Markdown Folder / Obsidian Vault"));
          if (!chosen) return { ok: false, message: "Folder selection cancelled." };

          await flushAllPendingWrites();

          // Reuse existing registry entry if already known
          const existing = get().workspaces.find(
            (w) => w.storageKind === "local-folder" && w.path === chosen
          );
          if (existing) {
            return await get().switchWorkspace(existing.id);
          }

          const snap = await openDiskVault(chosen, "Assets");
          let record: WorkspaceRecord | null = null;
          if (snap.manifestJson) {
            try {
              const parsed = JSON.parse(snap.manifestJson) as Partial<WorkspaceRecord>;
              if (parsed.id && parsed.name) {
                record = {
                  id: parsed.id,
                  name: parsed.name,
                  icon: parsed.icon || "📁",
                  accentColor: parsed.accentColor || "#4aa38b",
                  storageKind: "local-folder",
                  path: chosen,
                  attachmentsDir: parsed.attachmentsDir || "Assets",
                  pinned: Boolean(parsed.pinned),
                  createdAt: parsed.createdAt || Date.now(),
                  lastOpenedAt: Date.now(),
                };
              }
            } catch {
              // Ignore malformed manifest
            }
          }

          if (!record) {
            const folderName = chosen.split(/[\\/]/).filter(Boolean).pop() || "Local Vault";
            record = {
              id: uid("WS_"),
              name: folderName,
              icon: "📁",
              accentColor: "#5b8def",
              storageKind: "local-folder",
              path: chosen,
              attachmentsDir: "Assets",
              pinned: false,
              createdAt: Date.now(),
              lastOpenedAt: Date.now(),
            };
            await saveDiskWorkspaceMeta(chosen, record);
          }

          const updatedReg = await upsertDesktopWorkspace(record);
          set({ workspaces: updatedReg });
          return await get().switchWorkspace(record.id);
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Failed to open local workspace.",
          };
        }
      },

      openLocalVault: async (explicitPath) => {
        return get().openLocalFolderWorkspace(explicitPath);
      },

      switchWorkspace: async (workspaceId) => {
        const target = get().workspaces.find((w) => w.id === workspaceId);
        if (!target) {
          return { ok: false, message: "Workspace not found." };
        }

        const prevWsId = get().activeWorkspaceId;
        cancelAutoPushTimer();
        autoPushQueued = false;
        await flushAllPendingWrites();
        activeWorkspaceGen += 1;
        if (prevWsId !== workspaceId) {
          revokeWorkspaceObjectUrls(prevWsId);
        }
        noteDiskPathMap.clear();
        noteWriteChains.clear();

        const updatedRecord: WorkspaceRecord = {
          ...target,
          lastOpenedAt: Date.now(),
        };

        try {
          if (target.storageKind === "local-folder" && target.path && isDesktopRuntime()) {
            const snap = await openDiskVault(target.path, target.attachmentsDir || "Assets");

            let loadedNotes: VaultNote[] = snap.notes.map((dto) => {
              noteDiskPathMap.set(dto.id, dto.relPath);
              return dtoToVaultNote(dto);
            });

            const boards = parseBoardsFromDisk(snap.boardsJson, snap.canvasJson);
            const activeBoard = boards[0];
            const collections = parseCollectionsFromDisk(snap.collectionsJson);
            let checkpoints: NoteCheckpoint[] = [];
            if (snap.checkpointsJson) {
              try {
                const parsedCp = JSON.parse(snap.checkpointsJson) as NoteCheckpoint[];
                if (Array.isArray(parsedCp)) checkpoints = parsedCp;
              } catch {
                // ignore malformed checkpoints
              }
            }

            await saveDiskWorkspaceMeta(target.path, updatedRecord).catch(() => {});
            const updatedReg = await upsertDesktopWorkspace(updatedRecord);

            const firstLive = selectLiveNotes(loadedNotes)[0];

            set((s) => ({
              workspaces: updatedReg,
              activeWorkspaceId: updatedRecord.id,
              diskVaultPath: target.path,
              notes: loadedNotes,
              deletedNotes: target.deletedNotes ?? {},
              folders: expandFolderAncestors([
                ...(snap.folders ?? []),
                ...loadedNotes.map((n) => n.folder),
              ]),
              activeNoteId: firstLive?.id ?? "",
              checkpoints,
              attachments: snap.attachments,
              canvasBoards: boards,
              activeCanvasBoardId: activeBoard.id,
              canvasNodes: activeBoard.nodes,
              canvasEdges: activeBoard.edges,
              canvasHistoryPast: [],
              canvasHistoryFuture: [],
              savedCollections: collections,
              activeTagFilter: null,
              sync: {
                ...s.sync,
                pendingDeltas: 0,
                lastSyncedAt: target.lastSyncedAt ?? null,
                status: s.sync.offline ? "offline" : "local",
                passphraseRequired: false,
                lastError: undefined,
              },
            }));

            if (canAutoSync(get())) {
              setTimeout(() => {
                void get().syncWithGoogleDrive("workspace-switch");
              }, 500);
            }
            return { ok: true, message: `Switched to workspace "${updatedRecord.name}"` };
          }

          // Browser-local IndexedDB workspace
          const snap = await idbGetWorkspace(target.id);
          const attachments = await idbListAttachments(target.id);
          await idbPutWorkspaceRecord(updatedRecord);
          const updatedReg = await idbListWorkspaceRecords();

          const loadedNotes = snap?.notes ?? [];
          const boards =
            snap && snap.canvasBoards.length > 0
              ? snap.canvasBoards
              : [makeDefaultBoard()];
          const activeBoard =
            boards.find((b) => b.id === snap?.activeCanvasBoardId) ?? boards[0];
          const collections =
            snap && snap.savedCollections.length > 0
              ? snap.savedCollections
              : makeDefaultCollections();
          const firstLive =
            loadedNotes.find((n) => n.id === snap?.activeNoteId && !n.trashedAt) ??
            selectLiveNotes(loadedNotes)[0] ??
            loadedNotes[0];

          set((s) => ({
            workspaces: updatedReg.length > 0 ? updatedReg : s.workspaces,
            activeWorkspaceId: updatedRecord.id,
            diskVaultPath: null,
            notes: loadedNotes,
            deletedNotes: snap?.deletedNotes ?? updatedRecord.deletedNotes ?? {},
            folders: expandFolderAncestors([
              ...(snap?.folders ?? []),
              ...loadedNotes.map((n) => n.folder),
            ]),
            activeNoteId: firstLive?.id ?? "",
            checkpoints: snap?.checkpoints ?? [],
            attachments,
            canvasBoards: boards,
            activeCanvasBoardId: activeBoard.id,
            canvasNodes: activeBoard.nodes,
            canvasEdges: activeBoard.edges,
            canvasHistoryPast: [],
            canvasHistoryFuture: [],
            savedCollections: collections,
            activeTagFilter: null,
            sync: {
              ...s.sync,
              pendingDeltas: 0,
              lastSyncedAt: snap?.lastSyncedAt ?? updatedRecord.lastSyncedAt ?? null,
              status: s.sync.offline ? "offline" : "local",
              passphraseRequired: false,
              lastError: undefined,
            },
          }));

          if (canAutoSync(get())) {
            setTimeout(() => {
              void get().syncWithGoogleDrive("workspace-switch");
            }, 500);
          }
          return { ok: true, message: `Switched to workspace "${updatedRecord.name}"` };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Failed to switch workspace.",
          };
        }
      },

      updateWorkspaceMeta: async (workspaceId, patch) => {
        const current = get().workspaces.find((w) => w.id === workspaceId);
        if (!current) return;
        const updated: WorkspaceRecord = { ...current, ...patch };

        if (isDesktopRuntime()) {
          if (updated.storageKind === "local-folder" && updated.path) {
            await saveDiskWorkspaceMeta(updated.path, updated).catch(() => {});
          }
          const reg = await upsertDesktopWorkspace(updated);
          set({ workspaces: reg });
        } else {
          await idbPutWorkspaceRecord(updated);
          const reg = await idbListWorkspaceRecords();
          set({ workspaces: reg });
        }
      },

      removeWorkspaceFromList: async (workspaceId) => {
        const all = get().workspaces;
        if (all.length <= 1) return;
        const target = all.find((w) => w.id === workspaceId);
        if (!target) return;

        if (pendingIdbSnapshot?.workspaceId === workspaceId) {
          if (idbSaveTimer) {
            clearTimeout(idbSaveTimer);
            idbSaveTimer = null;
          }
          pendingIdbSnapshot = null;
        }

        let nextList: WorkspaceRecord[];
        if (isDesktopRuntime()) {
          nextList = await removeDesktopWorkspace(workspaceId);
          if (target.storageKind === "browser-local") {
            await idbDeleteWorkspaceRecord(workspaceId).catch(() => {});
          }
        } else {
          await idbDeleteWorkspaceRecord(workspaceId);
          nextList = await idbListWorkspaceRecords();
        }
        revokeWorkspaceObjectUrls(workspaceId);
        set({ workspaces: nextList });

        if (get().activeWorkspaceId === workspaceId && nextList[0]) {
          await get().switchWorkspace(nextList[0].id);
        }
      },

      revealActiveWorkspaceInOs: async () => {
        const path = get().diskVaultPath;
        if (!path || !isDesktopRuntime()) return;
        await revealPathInOs(path).catch(() => {});
      },

      // ── Attachments & File Uploads ──
      uploadAttachmentBytes: async (fileName, bytes, mimeType) => {
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        const attachmentsDir = activeWs?.attachmentsDir || "Assets";

        let meta: VaultAttachment;
        if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
          meta = await saveDiskAttachmentBytes(state.diskVaultPath, attachmentsDir, fileName, bytes);
        } else {
          meta = await idbSaveAttachment(
            state.activeWorkspaceId,
            attachmentsDir,
            fileName,
            bytes,
            mimeType
          );
          registerCachedBlobUrl(
            state.activeWorkspaceId,
            meta.relPath,
            new Blob([bytes as BlobPart], { type: meta.mimeType })
          );
        }

        set((s) => {
          const exists = s.attachments.some((a) => a.relPath === meta.relPath);
          const next = exists ? s.attachments : [meta, ...s.attachments];
          return { attachments: next };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return meta;
      },

      uploadAttachmentFile: async (file) => {
        const buf = await file.arrayBuffer();
        return get().uploadAttachmentBytes(file.name, new Uint8Array(buf), file.type);
      },

      importDesktopAttachments: async (acceptKind = "all") => {
        const state = get();
        if (!isDesktopRuntime() || !state.diskVaultPath) return [];
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        const attachmentsDir = activeWs?.attachmentsDir || "Assets";
        const paths = await pickFilesForUpload(acceptKind);
        if (paths.length === 0) return [];

        const imported: VaultAttachment[] = [];
        for (const src of paths) {
          const meta = await importDiskAttachmentFile(state.diskVaultPath, attachmentsDir, src);
          imported.push(meta);
        }

        set((s) => {
          const byPath = new Map(s.attachments.map((a) => [a.relPath, a]));
          for (const item of imported) byPath.set(item.relPath, item);
          return {
            attachments: Array.from(byPath.values()).sort((a, b) => b.createdAt - a.createdAt),
          };
        });
        get().markDirty();
        return imported;
      },

      deleteAttachment: async (relPath) => {
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
          await deleteDiskAttachment(state.diskVaultPath, relPath);
        } else {
          await idbDeleteAttachment(state.activeWorkspaceId, relPath);
          revokeAssetUrl(state.activeWorkspaceId, relPath);
        }
        set((s) => ({
          attachments: s.attachments.filter((a) => a.relPath !== relPath),
        }));
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      openAttachmentExternal: async (relPath) => {
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
          await openDiskAttachmentExternal(state.diskVaultPath, relPath);
          return;
        }
        const blob = await idbGetAttachmentBlob(state.activeWorkspaceId, relPath);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },

      refreshAttachments: async () => {
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        const dir = activeWs?.attachmentsDir || "Assets";
        if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
          const list = await listDiskAttachments(state.diskVaultPath, dir);
          set({ attachments: list });
        } else {
          const list = await idbListAttachments(state.activeWorkspaceId);
          set({ attachments: list });
        }
      },

      // ── Core UI & Note Actions ──
      setTheme: (theme) =>
        set({
          theme: theme === "dark" || theme === "comfort-dark" ? "dark" : "light",
        }),
      setMode: (activeMode) => set({ activeMode }),
      setActiveNote: (id, switchToPage = false) =>
        set((s) => ({
          activeNoteId: id,
          activeMode: switchToPage ? "page" : s.activeMode,
        })),
      setTypography: (patch) =>
        set((s) => ({ typography: { ...s.typography, ...patch } })),
      resetTypography: () => set({ typography: DEFAULT_TYPOGRAPHY }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setTagFilter: (activeTagFilter) => set({ activeTagFilter }),

      createNote: (folder = "Projects", title = "Untitled Note", switchToNew = true, status = "backlog") => {
        const id = uid("01LW");
        const ts = Date.now();
        const cleanFolder = normalizeFolderPath(folder) || "Inbox";
        const baseTitle = title.trim() || "Untitled Note";
        const existingTitles = new Set(
          get()
            .notes.filter((n) => !n.trashedAt && n.folder.toLowerCase() === cleanFolder.toLowerCase())
            .map((n) => n.title.toLowerCase())
        );
        let finalTitle = baseTitle;
        if (existingTitles.has(finalTitle.toLowerCase())) {
          let idx = 2;
          while (existingTitles.has(`${baseTitle} ${idx}`.toLowerCase())) {
            idx += 1;
          }
          finalTitle = `${baseTitle} ${idx}`;
        }
        const note: VaultNote = {
          id,
          folder: cleanFolder,
          title: finalTitle,
          status,
          tags: ["draft"],
          body: "",
          createdAt: ts,
          updatedAt: ts,
        };
        set((s) => ({
          notes: [note, ...s.notes],
          folders: expandFolderAncestors([...s.folders, cleanFolder]),
          activeNoteId: switchToNew ? id : s.activeNoteId,
          activeMode: switchToNew ? "page" : s.activeMode,
        }));
        scheduleDiskNoteSave(get().diskVaultPath, note);
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return id;
      },

      updateNote: (id, patch) => {
        const normalizedPatch = { ...patch };
        if (normalizedPatch.folder !== undefined) {
          normalizedPatch.folder = normalizeFolderPath(normalizedPatch.folder) || "Inbox";
        }
        let updated: VaultNote | null = null;
        set((s) => ({
          notes: s.notes.map((n) => {
            if (n.id === id) {
              updated = { ...n, ...normalizedPatch, updatedAt: Date.now() };
              return updated;
            }
            return n;
          }),
          ...(normalizedPatch.folder
            ? { folders: expandFolderAncestors([...s.folders, normalizedPatch.folder]) }
            : {}),
        }));
        if (updated) {
          scheduleDiskNoteSave(get().diskVaultPath, updated);
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      renameNoteAndLinks: (id, nextTitleRaw) => {
        const current = get().notes.find((n) => n.id === id);
        if (!current) return;
        const nextTitle = nextTitleRaw.trim() || "Untitled Note";
        const oldTitle = current.title.trim();
        if (nextTitle === oldTitle) {
          if (current.title !== nextTitle) {
            get().updateNote(id, { title: nextTitle });
          }
          return;
        }
        get().updateNote(id, { title: nextTitle });
        if (!oldTitle) return;

        const escapedOld = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const wikiRe = new RegExp(`(\\[\\[)${escapedOld}((?:#[^\\]|\\n]+)?(?:\\|[^\\]\\n]+)?\\]\\])`, "gi");
        const rewriteOutsideCode = (body: string): string => {
          const parts = body.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
          let changed = false;
          const next = parts
            .map((part, idx) => {
              if (idx % 2 === 1) return part;
              const replaced = part.replace(wikiRe, (full, prefix, suffix, offset, whole) => {
                if (offset > 0 && whole[offset - 1] === "!") return full;
                changed = true;
                return `${prefix}${nextTitle}${suffix}`;
              });
              return replaced;
            })
            .join("");
          return changed ? next : body;
        };

        const modifiedNotes: VaultNote[] = [];
        set((s) => ({
          notes: s.notes.map((n) => {
            if (n.id === id) return n;
            const nextBody = rewriteOutsideCode(n.body);
            if (nextBody !== n.body) {
              const updated = { ...n, body: nextBody, updatedAt: Date.now() };
              modifiedNotes.push(updated);
              return updated;
            }
            return n;
          }),
        }));
        const vaultPath = get().diskVaultPath;
        for (const mn of modifiedNotes) {
          scheduleDiskNoteSave(vaultPath, mn);
        }
        if (modifiedNotes.length > 0) {
          persistActiveWorkspaceSnapshot(get());
          get().markDirty();
        }
      },

      duplicateNote: (id) => {
        const source = get().notes.find((n) => n.id === id);
        if (!source) return null;
        const baseTitle = `${source.title} (Copy)`;
        const existingTitles = new Set(
          get()
            .notes.filter((n) => !n.trashedAt && n.folder.toLowerCase() === source.folder.toLowerCase())
            .map((n) => n.title.toLowerCase())
        );
        let finalTitle = baseTitle;
        if (existingTitles.has(finalTitle.toLowerCase())) {
          let idx = 2;
          while (existingTitles.has(`${baseTitle} ${idx}`.toLowerCase())) {
            idx += 1;
          }
          finalTitle = `${baseTitle} ${idx}`;
        }
        const ts = Date.now();
        const copyId = uid("01LW");
        const clone: VaultNote = {
          ...source,
          id: copyId,
          title: finalTitle,
          tags: [...source.tags],
          properties: source.properties ? { ...source.properties } : undefined,
          favorite: false,
          trashedAt: null,
          createdAt: ts,
          updatedAt: ts,
        };
        set((s) => ({
          notes: [clone, ...s.notes],
          activeNoteId: copyId,
          activeMode: "page",
        }));
        scheduleDiskNoteSave(get().diskVaultPath, clone);
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return copyId;
      },

      deleteNote: (id) => {
        let trashedNote: VaultNote | null = null;
        set((s) => {
          const activeNonTrashed = s.notes.filter((n) => !n.trashedAt && n.id !== id);
          return {
            notes: s.notes.map((n) => {
              if (n.id === id) {
                trashedNote = { ...n, trashedAt: Date.now(), updatedAt: Date.now() };
                return trashedNote;
              }
              return n;
            }),
            activeNoteId:
              s.activeNoteId === id
                ? activeNonTrashed[0]?.id ?? ""
                : s.activeNoteId,
          };
        });
        if (trashedNote) {
          scheduleDiskNoteSave(get().diskVaultPath, trashedNote);
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      toggleFavoriteNote: (id) => {
        let updated: VaultNote | null = null;
        set((s) => ({
          notes: s.notes.map((n) => {
            if (n.id === id) {
              updated = { ...n, favorite: !n.favorite, updatedAt: Date.now() };
              return updated;
            }
            return n;
          }),
        }));
        if (updated) {
          scheduleDiskNoteSave(get().diskVaultPath, updated);
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      restoreTrashedNote: (id) => {
        let restored: VaultNote | null = null;
        set((s) => ({
          notes: s.notes.map((n) => {
            if (n.id === id) {
              restored = { ...n, trashedAt: null, updatedAt: Date.now() };
              return restored;
            }
            return n;
          }),
          activeNoteId: id,
          activeMode: "page",
        }));
        if (restored) {
          scheduleDiskNoteSave(get().diskVaultPath, restored);
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      permanentlyDeleteNote: (id) => {
        const target = get().notes.find((n) => n.id === id);
        if (!target) return;
        const vaultPath = get().diskVaultPath;
        cancelPendingNoteWrite(id);

        set((s) => {
          const remaining = s.notes.filter((n) => n.id !== id);
          const nextBoards = s.canvasBoards.map((b) => {
            const removedNodeIds = new Set(
              b.nodes.filter((cn) => cn.type === "note" && cn.noteId === id).map((cn) => cn.id)
            );
            if (removedNodeIds.size === 0) return b;
            return {
              ...b,
              nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
              edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
              updatedAt: Date.now(),
            };
          });
          const activeBoard =
            nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
          const firstLive = selectLiveNotes(remaining)[0];
          const nextCheckpoints = s.checkpoints.filter((cp) => cp.noteId !== id);
          const nextDeleted = { ...s.deletedNotes, [id]: Date.now() };
          scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints);
          return {
            notes: remaining,
            deletedNotes: nextDeleted,
            activeNoteId: s.activeNoteId === id ? firstLive?.id ?? "" : s.activeNoteId,
            canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
            canvasEdges: activeBoard?.edges ?? s.canvasEdges,
            canvasBoards: nextBoards,
            checkpoints: nextCheckpoints,
          };
        });
        if (vaultPath && isDesktopRuntime()) {
          const rel = noteDiskPathMap.get(id) ?? computeNoteRelPath(target.folder, target.title);
          noteDiskPathMap.delete(id);
          deleteDiskNote(vaultPath, rel).catch(() => {});
          scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId);
          const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
          if (ws) {
            void saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(() => {});
          }
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      emptyTrash: async () => {
        const state = get();
        const trashed = state.notes.filter((n) => Boolean(n.trashedAt));
        if (trashed.length === 0) return;
        const trashedIds = new Set(trashed.map((n) => n.id));
        const vaultPath = state.diskVaultPath;

        for (const t of trashed) {
          cancelPendingNoteWrite(t.id);
        }

        const deletedAt = Date.now();
        set((s) => {
          const remaining = s.notes.filter((n) => !trashedIds.has(n.id));
          const nextBoards = s.canvasBoards.map((b) => {
            const removedNodeIds = new Set(
              b.nodes
                .filter((cn) => cn.type === "note" && cn.noteId && trashedIds.has(cn.noteId))
                .map((cn) => cn.id)
            );
            if (removedNodeIds.size === 0) return b;
            return {
              ...b,
              nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
              edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
              updatedAt: Date.now(),
            };
          });
          const activeBoard =
            nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
          const firstLive = selectLiveNotes(remaining)[0];
          const nextCheckpoints = s.checkpoints.filter((cp) => !trashedIds.has(cp.noteId));
          const nextDeleted = { ...s.deletedNotes };
          for (const tid of trashedIds) nextDeleted[tid] = deletedAt;
          scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints);
          return {
            notes: remaining,
            deletedNotes: nextDeleted,
            activeNoteId: trashedIds.has(s.activeNoteId) ? firstLive?.id ?? "" : s.activeNoteId,
            canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
            canvasEdges: activeBoard?.edges ?? s.canvasEdges,
            canvasBoards: nextBoards,
            checkpoints: nextCheckpoints,
          };
        });

        if (vaultPath && isDesktopRuntime()) {
          for (const t of trashed) {
            const rel = noteDiskPathMap.get(t.id) ?? computeNoteRelPath(t.folder, t.title);
            noteDiskPathMap.delete(t.id);
            await deleteDiskNote(vaultPath, rel).catch(() => {});
          }
          scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId);
          const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
          if (ws) {
            await saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(() => {});
          }
        }
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      addSavedCollection: (col) => {
        set((s) => {
          const next = [...s.savedCollections, { ...col, id: uid("COL") }];
          scheduleDiskCollectionsSave(s.diskVaultPath, next);
          return { savedCollections: next };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      renameSavedCollection: (id, name) => {
        const clean = name.trim();
        if (!clean) return;
        set((s) => {
          const next = s.savedCollections.map((c) => (c.id === id ? { ...c, name: clean } : c));
          scheduleDiskCollectionsSave(s.diskVaultPath, next);
          return { savedCollections: next };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      deleteSavedCollection: (id) => {
        set((s) => {
          const next = s.savedCollections.filter((c) => c.id !== id);
          scheduleDiskCollectionsSave(s.diskVaultPath, next);
          return { savedCollections: next };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      openDailyNote: () => {
        const today = formatLocalDate();
        const state = get();
        const rollovers = computePendingCarryForwards(state.notes, today);
        const existing = state.notes.find(
          (n) =>
            !n.trashedAt &&
            (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
            n.title.trim() === today
        );
        if (existing) {
          if (rollovers.length > 0) {
            const mergedBody = mergeCarryForwardsIntoBody(existing.body, rollovers);
            get().updateNote(existing.id, { body: mergedBody });
          }
          set({ activeNoteId: existing.id, activeMode: "page" });
          return;
        }
        const id = get().createNote("Daily", today, true, "in-progress");
        const finalBody =
          rollovers.length > 0 ? mergeCarryForwardsIntoBody("", rollovers) : "";
        get().updateNote(id, {
          tags: ["daily"],
          body: finalBody,
        });
      },

      openTomorrowNote: () => {
        const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
        const existing = get().notes.find(
          (n) =>
            !n.trashedAt &&
            (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
            n.title.trim() === tomorrow
        );
        if (existing) {
          set({ activeNoteId: existing.id, activeMode: "page" });
          return;
        }
        const id = get().createNote("Daily", tomorrow, true, "backlog");
        get().updateNote(id, {
          tags: ["daily"],
          body: "",
        });
      },

      createFolder: async (rawPath) => {
        const rawParts = rawPath.split(/[\\/]+/).filter(Boolean);
        if (rawParts.length > MAX_FOLDER_DEPTH) {
          return { ok: false, message: `Maximum nesting depth is ${MAX_FOLDER_DEPTH} levels.` };
        }
        const clean = normalizeFolderPath(rawPath);
        if (!clean) {
          return { ok: false, message: "Please enter a valid folder name." };
        }
        const exists = get().folders.some((f) => f.toLowerCase() === clean.toLowerCase());
        if (exists) {
          return { ok: false, message: `Folder "${clean}" already exists.` };
        }
        const vaultPath = get().diskVaultPath;
        if (vaultPath && isDesktopRuntime()) {
          try {
            await createDiskFolder(vaultPath, clean);
          } catch (err) {
            return {
              ok: false,
              message: err instanceof Error ? err.message : "Failed to create folder on disk.",
            };
          }
        }
        set((s) => ({
          folders: expandFolderAncestors([...s.folders, clean]),
        }));
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return { ok: true };
      },

      renameFolder: async (oldRaw, newRaw) => {
        const oldPath = normalizeFolderPath(oldRaw);
        const newPath = normalizeFolderPath(newRaw);
        if (!oldPath || !newPath || oldPath === newPath) {
          return { ok: false, message: "Invalid folder name." };
        }
        const newParts = newPath.split("/");
        const oldParts = oldPath.split("/");
        const prefix = `${oldPath}/`;
        let maxExtraDepth = 0;
        for (const f of get().folders) {
          if (f.startsWith(prefix)) {
            maxExtraDepth = Math.max(maxExtraDepth, f.split("/").length - oldParts.length);
          }
        }
        if (newParts.length + maxExtraDepth > MAX_FOLDER_DEPTH) {
          return { ok: false, message: `Maximum nesting depth is ${MAX_FOLDER_DEPTH} levels.` };
        }
        if (newPath.toLowerCase().startsWith(`${oldPath.toLowerCase()}/`)) {
          return { ok: false, message: "Cannot move a folder inside itself." };
        }
        const collision = get().folders.some(
          (f) => f.toLowerCase() === newPath.toLowerCase() && f.toLowerCase() !== oldPath.toLowerCase()
        );
        if (collision) {
          return { ok: false, message: `Folder "${newPath}" already exists.` };
        }

        const vaultPath = get().diskVaultPath;
        if (vaultPath && isDesktopRuntime()) {
          await flushAllPendingWrites();
          try {
            await renameDiskFolder(vaultPath, oldPath, newPath);
          } catch (err) {
            return {
              ok: false,
              message: err instanceof Error ? err.message : "Failed to rename folder on disk.",
            };
          }
        }

        const remap = (p: string) =>
          p === oldPath ? newPath : p.startsWith(prefix) ? `${newPath}/${p.slice(prefix.length)}` : p;

        // Update cached disk path map so future note saves target the moved files cleanly
        for (const [noteId, rel] of noteDiskPathMap.entries()) {
          if (rel.startsWith(prefix)) {
            noteDiskPathMap.set(noteId, `${newPath}/${rel.slice(prefix.length)}`);
          }
        }

        set((s) => {
          const nextCollections = s.savedCollections.map((c) =>
            c.filterFolder ? { ...c, filterFolder: remap(c.filterFolder) } : c
          );
          scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections);
          return {
            folders: expandFolderAncestors(s.folders.map(remap)),
            notes: s.notes.map((n) => {
              const nextFolder = remap(n.folder);
              return nextFolder === n.folder ? n : { ...n, folder: nextFolder, updatedAt: Date.now() };
            }),
            savedCollections: nextCollections,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return { ok: true };
      },

      deleteFolder: async (rawPath, mode = "move-to-inbox") => {
        const target = normalizeFolderPath(rawPath);
        if (!target) return;
        if (target === "Inbox" && mode === "move-to-inbox") return;

        const prefix = `${target}/`;
        const inFolder = (f: string) => f === target || f.startsWith(prefix);
        const allAffected = get().notes.filter((n) => inFolder(n.folder));
        const liveAffected = allAffected.filter((n) => !n.trashedAt);

        // Move BOTH live and already-trashed notes in `target` out to Inbox (when not deleting Inbox itself)
        // so deleting the folder on disk never destroys trashed `.md` files!
        if (mode === "move-to-inbox") {
          for (const n of allAffected) {
            get().updateNote(n.id, { folder: "Inbox" });
          }
        } else {
          for (const n of allAffected) {
            const nextFolder = target === "Inbox" ? "Inbox" : "Inbox";
            if (n.trashedAt) {
              if (n.folder !== nextFolder) {
                get().updateNote(n.id, { folder: nextFolder });
              }
            } else {
              get().updateNote(n.id, { folder: nextFolder, trashedAt: Date.now() });
            }
          }
          // Update activeNoteId if the currently open note was trashed
          const activeId = get().activeNoteId;
          if (liveAffected.some((n) => n.id === activeId)) {
            const nextLive = selectLiveNotes(get().notes)[0];
            set({ activeNoteId: nextLive?.id ?? "" });
          }
        }

        await flushAllPendingWrites();
        const vaultPath = get().diskVaultPath;
        if (vaultPath && isDesktopRuntime()) {
          if (target !== "Inbox") {
            await deleteDiskFolder(vaultPath, target, true).catch(() => {});
          } else {
            // Only remove subfolders of Inbox if trashing Inbox
            const subRoots = get().folders.filter(
              (f) => f.startsWith("Inbox/") && f.split("/").length === 2
            );
            for (const sub of subRoots) {
              await deleteDiskFolder(vaultPath, sub, true).catch(() => {});
            }
          }
        }

        set((s) => {
          const nextCollections = s.savedCollections.map((c) =>
            c.filterFolder && inFolder(c.filterFolder) ? { ...c, filterFolder: undefined } : c
          );
          scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections);
          return {
            folders: expandFolderAncestors([
              ...s.folders.filter((f) => (target === "Inbox" ? f === "Inbox" : !inFolder(f))),
              ...(allAffected.length > 0 ? ["Inbox"] : []),
            ]),
            savedCollections: nextCollections,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      moveNoteToFolder: (noteId, rawTarget) => {
        const clean = normalizeFolderPath(rawTarget) || "Inbox";
        const note = get().notes.find((n) => n.id === noteId);
        if (!note || note.folder === clean) return;
        set((s) => ({
          folders: expandFolderAncestors([...s.folders, clean]),
        }));
        get().updateNote(noteId, { folder: clean });
      },

      saveCheckpoint: (noteId, label) => {
        const note = get().notes.find((n) => n.id === noteId);
        if (!note) return;
        const cp: NoteCheckpoint = {
          id: uid("CP"),
          noteId,
          label: label || `Snapshot #${get().checkpoints.filter((c) => c.noteId === noteId).length + 1}`,
          title: note.title,
          body: note.body,
          createdAt: Date.now(),
        };
        set((s) => {
          const next = [cp, ...s.checkpoints].slice(0, 50);
          scheduleDiskCheckpointsSave(s.diskVaultPath, next);
          return { checkpoints: next };
        });
        persistActiveWorkspaceSnapshot(get());
      },

      restoreCheckpoint: (checkpointId) => {
        const cp = get().checkpoints.find((c) => c.id === checkpointId);
        if (!cp) return;
        get().updateNote(cp.noteId, { title: cp.title, body: cp.body });
      },

      deleteCheckpoint: (checkpointId) => {
        set((s) => {
          const next = s.checkpoints.filter((c) => c.id !== checkpointId);
          scheduleDiskCheckpointsSave(s.diskVaultPath, next);
          return { checkpoints: next };
        });
        persistActiveWorkspaceSnapshot(get());
      },

      pushCanvasHistory: () => {
        set((s) => ({
          canvasHistoryPast: [
            ...s.canvasHistoryPast.slice(-59),
            { nodes: s.canvasNodes, edges: s.canvasEdges },
          ],
          canvasHistoryFuture: [],
        }));
      },

      commitCanvasSave: () => {
        const s = get();
        scheduleDiskBoardsSave(s.diskVaultPath, s.canvasBoards, s.activeCanvasBoardId);
        persistActiveWorkspaceSnapshot(s);
        get().markDirty();
      },

      undoCanvas: () => {
        const { canvasHistoryPast, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath } = get();
        if (canvasHistoryPast.length === 0) return;
        const previous = canvasHistoryPast[canvasHistoryPast.length - 1];
        set((s) => {
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === activeCanvasBoardId
              ? { ...b, nodes: previous.nodes, edges: previous.edges, updatedAt: Date.now() }
              : b
          );
          scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId);
          return {
            canvasNodes: previous.nodes,
            canvasEdges: previous.edges,
            canvasBoards: nextBoards,
            canvasHistoryPast: s.canvasHistoryPast.slice(0, -1),
            canvasHistoryFuture: [
              { nodes: canvasNodes, edges: canvasEdges },
              ...s.canvasHistoryFuture.slice(0, 59),
            ],
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      redoCanvas: () => {
        const { canvasHistoryFuture, canvasNodes, canvasEdges, activeCanvasBoardId, diskVaultPath } = get();
        if (canvasHistoryFuture.length === 0) return;
        const next = canvasHistoryFuture[0];
        set((s) => {
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === activeCanvasBoardId
              ? { ...b, nodes: next.nodes, edges: next.edges, updatedAt: Date.now() }
              : b
          );
          scheduleDiskBoardsSave(diskVaultPath, nextBoards, activeCanvasBoardId);
          return {
            canvasNodes: next.nodes,
            canvasEdges: next.edges,
            canvasBoards: nextBoards,
            canvasHistoryPast: [
              ...s.canvasHistoryPast.slice(-59),
              { nodes: canvasNodes, edges: canvasEdges },
            ],
            canvasHistoryFuture: s.canvasHistoryFuture.slice(1),
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      moveCanvasNode: (id, x, y) => {
        set((s) => {
          const nextNodes = s.canvasNodes.map((n) => (n.id === id ? { ...n, x, y } : n));
          return {
            canvasNodes: nextNodes,
            canvasBoards: s.canvasBoards.map((b) =>
              b.id === s.activeCanvasBoardId ? { ...b, nodes: nextNodes, updatedAt: Date.now() } : b
            ),
          };
        });
      },

      addCanvasNode: (nodeInput) => {
        get().pushCanvasHistory();
        const id = uid("CN");
        const maxZ = get().canvasNodes.reduce((m, n) => Math.max(m, n.zIndex ?? 0), 0);
        const created: CanvasNode = {
          ...nodeInput,
          id,
          zIndex: nodeInput.zIndex ?? (nodeInput.type === "frame" ? -1 : maxZ + 1),
        };
        set((s) => {
          const nextNodes = [...s.canvasNodes, created];
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId ? { ...b, nodes: nextNodes, updatedAt: Date.now() } : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return {
            canvasNodes: nextNodes,
            canvasBoards: nextBoards,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return id;
      },

      updateCanvasNodes: (updater, recordHistory = false, persistNow = true) => {
        if (recordHistory) get().pushCanvasHistory();
        set((s) => {
          const nextNodes = updater(s.canvasNodes);
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId ? { ...b, nodes: nextNodes, updatedAt: Date.now() } : b
          );
          if (persistNow) {
            scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          }
          return {
            canvasNodes: nextNodes,
            canvasBoards: nextBoards,
          };
        });
        if (persistNow) {
          persistActiveWorkspaceSnapshot(get());
          get().markDirty();
        }
      },

      updateCanvasEdges: (updater, recordHistory = false) => {
        if (recordHistory) get().pushCanvasHistory();
        set((s) => {
          const nextEdges = updater(s.canvasEdges);
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId ? { ...b, edges: nextEdges, updatedAt: Date.now() } : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return {
            canvasEdges: nextEdges,
            canvasBoards: nextBoards,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      addStickyNode: (pos) => {
        return get().addCanvasNode({
          type: "sticky",
          title: "New Idea",
          text: "Click to edit this canvas card...",
          x: pos?.x ?? 160 + Math.round(Math.random() * 160),
          y: pos?.y ?? 160 + Math.round(Math.random() * 120),
          w: 260,
          h: 140,
        });
      },

      addNoteCard: (noteId, pos) => {
        return get().addCanvasNode({
          type: "note",
          noteId,
          x: pos?.x ?? 120 + Math.round(Math.random() * 200),
          y: pos?.y ?? 120 + Math.round(Math.random() * 140),
          w: 340,
          h: 220,
        });
      },

      updateStickyNode: (id, text) => {
        get().updateCanvasNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, text } : n)));
      },

      updateStickyTitle: (id, title) => {
        get().updateCanvasNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, title } : n)));
      },

      deleteCanvasNode: (id) => {
        get().deleteCanvasSelection([id]);
      },

      deleteCanvasSelection: (nodeIds, edgeIds = []) => {
        if (nodeIds.length === 0 && edgeIds.length === 0) return;
        get().pushCanvasHistory();
        const nodeSet = new Set(nodeIds);
        const edgeSet = new Set(edgeIds);
        set((s) => {
          const nextNodes = s.canvasNodes.filter((n) => !nodeSet.has(n.id) || n.locked);
          const removedIds = new Set(
            s.canvasNodes.filter((n) => nodeSet.has(n.id) && !n.locked).map((n) => n.id)
          );
          const nextEdges = s.canvasEdges.filter(
            (e) => !edgeSet.has(e.id) && !removedIds.has(e.from) && !removedIds.has(e.to)
          );
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId
              ? { ...b, nodes: nextNodes, edges: nextEdges, updatedAt: Date.now() }
              : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return {
            canvasNodes: nextNodes,
            canvasEdges: nextEdges,
            canvasBoards: nextBoards,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      duplicateCanvasNodes: (nodeIds) => {
        const nodeSet = new Set(nodeIds);
        const sources = get().canvasNodes.filter((n) => nodeSet.has(n.id));
        if (sources.length === 0) return [];
        get().pushCanvasHistory();
        const idMap = new Map<string, string>();
        const copies: CanvasNode[] = sources.map((n) => {
          const newId = uid("CN");
          idMap.set(n.id, newId);
          return { ...n, id: newId, x: n.x + 28, y: n.y + 28, locked: false };
        });
        const edgeCopies: CanvasEdge[] = get()
          .canvasEdges.filter((e) => idMap.has(e.from) && idMap.has(e.to))
          .map((e) => ({
            ...e,
            id: uid("CE"),
            from: idMap.get(e.from)!,
            to: idMap.get(e.to)!,
          }));
        set((s) => {
          const nextNodes = [...s.canvasNodes, ...copies];
          const nextEdges = [...s.canvasEdges, ...edgeCopies];
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId
              ? { ...b, nodes: nextNodes, edges: nextEdges, updatedAt: Date.now() }
              : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return {
            canvasNodes: nextNodes,
            canvasEdges: nextEdges,
            canvasBoards: nextBoards,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return copies.map((c) => c.id);
      },

      promoteStickyToNote: (nodeId) => {
        const node = get().canvasNodes.find((n) => n.id === nodeId && n.type === "sticky");
        if (!node) return;
        const newNoteId = get().createNote("Inbox", node.title || "Canvas Note", false, "backlog");
        get().updateNote(newNoteId, { body: node.text || "" });
        get().updateCanvasNodes(
          (nodes) =>
            nodes.map((n) =>
              n.id === nodeId
                ? { ...n, type: "note", noteId: newNoteId, w: Math.max(n.w, 320), h: Math.max(n.h, 200) }
                : n
            ),
          true
        );
      },

      addCanvasEdge: (from, to, label = "", opts) => {
        if (from === to) return null;
        const exists = get().canvasEdges.some((e) => e.from === from && e.to === to);
        if (exists) return null;
        get().pushCanvasHistory();
        const id = uid("CE");
        const edge: CanvasEdge = {
          id,
          from,
          to,
          label,
          routing: opts?.routing ?? "curve",
          startMarker: opts?.startMarker ?? "none",
          endMarker: opts?.endMarker ?? "arrow",
        };
        set((s) => {
          const nextEdges = [...s.canvasEdges, edge];
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === s.activeCanvasBoardId ? { ...b, edges: nextEdges, updatedAt: Date.now() } : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return {
            canvasEdges: nextEdges,
            canvasBoards: nextBoards,
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return id;
      },

      createCanvasBoard: (name) => {
        const id = uid("BRD");
        const board: CanvasBoard = {
          id,
          name: name.trim() || `Canvas ${get().canvasBoards.length + 1}`,
          nodes: [],
          edges: [],
          updatedAt: Date.now(),
        };
        set((s) => {
          const nextBoards = [...s.canvasBoards, board];
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, id);
          return {
            canvasBoards: nextBoards,
            activeCanvasBoardId: id,
            canvasNodes: [],
            canvasEdges: [],
            canvasHistoryPast: [],
            canvasHistoryFuture: [],
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
        return id;
      },

      switchCanvasBoard: (boardId) => {
        const board = get().canvasBoards.find((b) => b.id === boardId);
        if (!board) return;
        set({
          activeCanvasBoardId: board.id,
          canvasNodes: board.nodes,
          canvasEdges: board.edges,
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
        });
        persistActiveWorkspaceSnapshot(get());
      },

      renameCanvasBoard: (boardId, name) => {
        set((s) => {
          const nextBoards = s.canvasBoards.map((b) =>
            b.id === boardId ? { ...b, name: name.trim() || b.name, updatedAt: Date.now() } : b
          );
          scheduleDiskBoardsSave(s.diskVaultPath, nextBoards, s.activeCanvasBoardId);
          return { canvasBoards: nextBoards };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      deleteCanvasBoard: (boardId) => {
        const boards = get().canvasBoards;
        if (boards.length <= 1) return;
        const remaining = boards.filter((b) => b.id !== boardId);
        const nextActive = remaining[0];
        set((s) => {
          scheduleDiskBoardsSave(s.diskVaultPath, remaining, nextActive.id);
          return {
            canvasBoards: remaining,
            activeCanvasBoardId: nextActive.id,
            canvasNodes: nextActive.nodes,
            canvasEdges: nextActive.edges,
            canvasHistoryPast: [],
            canvasHistoryFuture: [],
          };
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      setOffline: (offline) => {
        if (offline) {
          cancelAutoPushTimer();
          autoPushQueued = false;
        }
        set((s) => ({
          sync: {
            ...s.sync,
            offline,
            status: offline
              ? "offline"
              : s.sync.googleConnected
              ? s.sync.pendingDeltas > 0
                ? "local"
                : "synced"
              : "local",
          },
        }));
        if (!offline && canAutoSync(get())) {
          void get().syncWithGoogleDrive("online");
        }
      },

      setAutoSyncEnabled: (enabled) => {
        if (!enabled) {
          cancelAutoPushTimer();
          autoPushQueued = false;
        }
        set((s) => ({
          autoSyncEnabled: enabled,
          sync: {
            ...s.sync,
            autoSyncEnabled: enabled,
          },
        }));
        if (enabled && canAutoSync(get())) {
          if (get().sync.pendingDeltas > 0) {
            scheduleAutoPush(500);
          } else {
            void get().syncWithGoogleDrive("auto");
          }
        }
      },

      configureSyncCredentials: (token, passphrase) => {
        const cleanToken = token.trim();
        const cleanPass = passphrase.trim();
        set((s) => ({
          gdriveAccessToken: cleanToken || (isDesktopRuntime() ? s.gdriveAccessToken : ""),
          vaultPassphrase: cleanPass,
          sync: {
            ...s.sync,
            googleConnected: isDesktopRuntime()
              ? (cleanToken.length > 10 || s.sync.googleConnected)
              : cleanToken.length > 10,
            passphraseConfigured: cleanPass.length >= 6,
            passphraseRequired: false,
            lastError: undefined,
          },
        }));
        if (canAutoSync(get()) && get().sync.pendingDeltas > 0) {
          scheduleAutoPush(500);
        }
      },

      disconnectGoogleDrive: () => {
        cancelAutoPushTimer();
        autoPushQueued = false;
        lastRemoteModifiedByWs.clear();
        lastSyncCheckByWs.clear();
        set((s) => ({
          gdriveAccessToken: "",
          sync: {
            ...s.sync,
            googleConnected: false,
            passphraseRequired: false,
            remoteEncrypted: false,
            lastError: undefined,
            status: s.sync.offline ? "offline" : "local",
          },
        }));
      },

      removeSyncPassphrase: async () => {
        const start = get();
        if (start.sync.offline) {
          return { ok: false, message: "Cannot remove password while in Offline mode." };
        }
        const currentPass = start.vaultPassphrase.trim();
        if (currentPass.length < 6) {
          return {
            ok: false,
            message: "Unlock with your current vault password first before removing it.",
          };
        }
        return runSerializedSync("manual", async () => {
          const expectedWsId = get().activeWorkspaceId;
          set((s) => ({ sync: { ...s.sync, status: "syncing", lastError: undefined } }));
          try {
            const activeWs = get().workspaces.find((w) => w.id === expectedWsId);
            const remote = await runDriveOpWithRefresh((tk) =>
              pullVaultFromDrive<SyncPayload>(tk, currentPass, expectedWsId)
            );
            if (get().activeWorkspaceId !== expectedWsId) {
              set((s) => ({ sync: { ...s.sync, status: "local" } }));
              return { ok: false, message: "Workspace changed during sync; aborted." };
            }

            const latestState = get();
            let pushNotes = latestState.notes;
            let pushBoards = latestState.canvasBoards;
            const pushActiveBoardId = latestState.activeCanvasBoardId;
            let pushCollections = latestState.savedCollections;
            let pushFolders = latestState.folders;
            const pushDeleted: Record<string, number> = { ...latestState.deletedNotes };

            if (remote?.payload && Array.isArray(remote.payload.notes)) {
              if (remote.payload.deletedNotes) {
                for (const [id, ts] of Object.entries(remote.payload.deletedNotes)) {
                  pushDeleted[id] = Math.max(pushDeleted[id] ?? 0, ts);
                }
              }
              const res = mergeNotesSafely(
                latestState.notes,
                remote.payload.notes,
                latestState.sync.lastSyncedAt,
                pushDeleted
              );
              pushNotes = res.merged.filter((n) => {
                const rDel = remote.payload.deletedNotes?.[n.id];
                if (!rDel) return true;
                const localChangedAfterSync =
                  (latestState.sync.lastSyncedAt ?? 0) > 0 &&
                  n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
                return localChangedAfterSync || n.updatedAt > rDel;
              });
              pushBoards = mergeCanvasBoardsSafely(
                latestState.canvasBoards,
                remote.payload.canvasBoards
              );
              pushCollections = mergeCollectionsSafely(
                latestState.savedCollections,
                remote.payload.savedCollections
              );
              pushFolders = expandFolderAncestors([
                ...latestState.folders,
                ...(remote.payload.folders ?? []),
                ...pushNotes.map((n) => n.folder),
              ]);
            }

            const diskPath = latestState.diskVaultPath;
            for (const att of latestState.attachments) {
              let bytes: Uint8Array | null = null;
              if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
                bytes = await readDiskAttachmentBytes(diskPath, att.relPath).catch(() => null);
              } else {
                const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath).catch(() => null);
                if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
              }
              if (bytes) {
                await runDriveOpWithRefresh((tk) =>
                  pushBlobToDrive(tk, att.hash, bytes!, "", { forceOverwrite: true })
                );
              }
            }

            const activeBoard =
              pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
            const syncedAt = Date.now();
            const payload: SyncPayload = {
              workspaceId: expectedWsId,
              notes: pushNotes,
              folders: pushFolders,
              deletedNotes: pushDeleted,
              canvasBoards: pushBoards,
              activeCanvasBoardId: activeBoard?.id ?? pushActiveBoardId,
              canvasNodes: activeBoard?.nodes ?? latestState.canvasNodes,
              canvasEdges: activeBoard?.edges ?? latestState.canvasEdges,
              savedCollections: pushCollections,
              attachments: latestState.attachments,
              exportedAt: syncedAt,
            };
            const envelope = await packVaultEnvelope(payload, "");
            const pushed = await runDriveOpWithRefresh((tk) =>
              pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
            );
            if (pushed.modifiedTime) {
              lastRemoteModifiedByWs.set(expectedWsId, pushed.modifiedTime);
            }
            lastPushedPassphraseValue = "";

            const updatedWsList = activeWs
              ? latestState.workspaces.map((w) =>
                  w.id === expectedWsId
                    ? { ...w, lastSyncedAt: syncedAt, deletedNotes: pushDeleted }
                    : w
                )
              : latestState.workspaces;
            const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
            if (updatedWsRecord) {
              if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
                await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch(() => {});
                await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
              } else {
                await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
              }
            }

            set((s) => ({
              workspaces: updatedWsList,
              notes: pushNotes,
              deletedNotes: pushDeleted,
              folders: pushFolders,
              canvasBoards: pushBoards,
              activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
              canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
              canvasEdges: activeBoard?.edges ?? s.canvasEdges,
              savedCollections: pushCollections,
              vaultPassphrase: "",
              sync: {
                ...s.sync,
                status: "synced",
                pendingDeltas: 0,
                lastSyncedAt: syncedAt,
                googleConnected: true,
                passphraseConfigured: false,
                remoteEncrypted: false,
                passphraseRequired: false,
                lastError: undefined,
              },
            }));
            persistActiveWorkspaceSnapshot(get());
            return {
              ok: true,
              message: "Password removed. Automatic Google Drive sync is active.",
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to remove sync password";
            const isPassErr =
              err instanceof PassphraseRequiredError || err instanceof WrongPassphraseError;
            set((s) => ({
              sync: {
                ...s.sync,
                status: "error",
                passphraseRequired: isPassErr ? true : s.sync.passphraseRequired,
                remoteEncrypted: isPassErr ? true : s.sync.remoteEncrypted,
                lastError: msg,
              },
            }));
            return { ok: false, message: msg };
          }
        });
      },

      pushToGoogleDrive: async () => {
        return runSerializedSync("manual", () => executePushToGoogleDrive());
      },

      pullFromGoogleDrive: async () => {
        return runSerializedSync("manual", () => executePullFromGoogleDrive());
      },

      syncWithGoogleDrive: async (reason = "auto") => {
        const start = get();
        if (start.sync.offline) {
          return { ok: false, message: "Offline mode is enabled.", skipped: true };
        }
        const connected =
          start.sync.googleConnected || start.gdriveAccessToken.trim().length > 10;
        if (!connected) {
          return { ok: false, message: "Google Drive is not connected.", skipped: true };
        }
        const cleanPass = start.vaultPassphrase.trim();
        if (cleanPass.length > 0 && cleanPass.length < 6) {
          return {
            ok: false,
            message:
              "Enter at least 6 characters for your vault password, or leave it empty for automatic sync.",
            skipped: true,
          };
        }
        if (reason !== "manual") {
          if (!start.autoSyncEnabled) {
            return { ok: true, message: "Auto-sync is disabled.", skipped: true };
          }
          if (start.sync.passphraseRequired) {
            return {
              ok: false,
              message: "Vault password required to resume automatic sync.",
              skipped: true,
            };
          }
        }

        const expectedWsId = start.activeWorkspaceId;
        if ((reason === "poll" || reason === "resume") && start.sync.pendingDeltas === 0) {
          const lastCheck = lastSyncCheckByWs.get(expectedWsId) ?? 0;
          if (Date.now() - lastCheck < 15_000) {
            return { ok: true, message: "Recently checked.", skipped: true };
          }
        }

        const mode = reason === "manual" ? "manual" : "auto";
        return runSerializedSync(mode, async () => {
          const cur = get();
          if (cur.sync.offline) {
            return { ok: false, message: "Offline mode is enabled.", skipped: true };
          }
          const wsId = cur.activeWorkspaceId;
          if (cur.sync.pendingDeltas > 0) {
            return executePushToGoogleDrive();
          }

          lastSyncCheckByWs.set(wsId, Date.now());
          try {
            const meta = await runDriveOpWithRefresh((tk) =>
              getRemoteWorkspaceSyncMeta(tk, wsId)
            );
            if (get().activeWorkspaceId !== wsId) {
              return { ok: false, message: "Workspace changed during sync.", skipped: true };
            }
            if (!meta.fileId) {
              return executePushToGoogleDrive();
            }
            if (
              (reason === "poll" || reason === "resume") &&
              meta.modifiedTime &&
              meta.modifiedTime === lastRemoteModifiedByWs.get(wsId)
            ) {
              set((s) => ({
                sync: {
                  ...s.sync,
                  googleConnected: true,
                  status: s.sync.pendingDeltas > 0 ? "local" : "synced",
                  lastError: undefined,
                },
              }));
              return { ok: true, message: "Already up to date.", skipped: true };
            }
            return executePullFromGoogleDrive();
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Google Drive sync check failed";
            set((s) => ({ sync: { ...s.sync, status: "error", lastError: msg } }));
            return { ok: false, message: msg };
          }
        });
      },

      flushAutoSyncNow: () => {
        cancelAutoPushTimer();
        const st = get();
        if (st.sync.pendingDeltas > 0 && canAutoSync(st)) {
          void st.syncWithGoogleDrive("auto");
        }
      },

      exportEncryptedBackup: async (passphrase) => {
        const {
          activeWorkspaceId,
          notes,
          folders,
          deletedNotes,
          canvasBoards,
          activeCanvasBoardId,
          canvasNodes,
          canvasEdges,
          savedCollections,
          attachments,
        } = get();
        const payload: SyncPayload = {
          workspaceId: activeWorkspaceId,
          notes,
          folders,
          deletedNotes,
          canvasBoards,
          activeCanvasBoardId,
          canvasNodes,
          canvasEdges,
          savedCollections,
          attachments,
          exportedAt: Date.now(),
        };
        return encryptVaultPayload(payload, passphrase);
      },

      importEncryptedBackup: async (envelope, passphrase) => {
        const payload = await decryptVaultPayload<SyncPayload>(envelope, passphrase);
        if (!payload || !Array.isArray(payload.notes) || payload.notes.length === 0) {
          throw new Error("Decrypted backup contains no valid notes.");
        }
        await flushAllPendingWrites();
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        const nextBoards =
          payload.canvasBoards && payload.canvasBoards.length > 0
            ? payload.canvasBoards
            : state.canvasBoards;
        const activeBoard =
          nextBoards.find((b) => b.id === payload.activeCanvasBoardId) ?? nextBoards[0];
        const nextCollections = payload.savedCollections ?? state.savedCollections;
        const nextFolders = expandFolderAncestors([
          ...(payload.folders ?? []),
          ...payload.notes.map((n) => n.folder),
        ]);

        if (state.diskVaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          for (const oldNote of state.notes) {
            const rel = noteDiskPathMap.get(oldNote.id) ?? computeNoteRelPath(oldNote.folder, oldNote.title);
            noteDiskPathMap.delete(oldNote.id);
            await deleteDiskNote(state.diskVaultPath, rel).catch(() => {});
          }
          for (const importedNote of payload.notes) {
            const rel = await saveDiskNote(state.diskVaultPath, importedNote);
            noteDiskPathMap.set(importedNote.id, rel);
          }
          await saveDiskBoards(state.diskVaultPath, nextBoards).catch(() => {});
          await saveDiskCollections(state.diskVaultPath, nextCollections).catch(() => {});
        }

        set((s) => ({
          notes: payload.notes,
          deletedNotes: payload.deletedNotes ?? {},
          folders: nextFolders,
          canvasBoards: nextBoards,
          activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
          canvasNodes: activeBoard?.nodes ?? payload.canvasNodes ?? s.canvasNodes,
          canvasEdges: activeBoard?.edges ?? payload.canvasEdges ?? s.canvasEdges,
          savedCollections: nextCollections,
          activeNoteId: selectLiveNotes(payload.notes)[0]?.id ?? payload.notes[0].id,
        }));
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      deleteAllDemoData: async () => {
        await flushAllPendingWrites();
        const state = get();
        const demoNotes = state.notes.filter(isDemoNoteItem);
        const demoNoteIdSet = new Set(demoNotes.map((n) => n.id));
        const vaultPath = state.diskVaultPath;

        if (vaultPath && isDesktopRuntime()) {
          for (const dn of demoNotes) {
            const rel = noteDiskPathMap.get(dn.id) ?? computeNoteRelPath(dn.folder, dn.title);
            noteDiskPathMap.delete(dn.id);
            await deleteDiskNote(vaultPath, rel).catch(() => {});
          }
        }

        let remainingNotes = state.notes.filter((n) => !demoNoteIdSet.has(n.id));
        if (selectLiveNotes(remainingNotes).length === 0) {
          const blank = makeBlankNote();
          remainingNotes = [blank, ...remainingNotes];
          if (vaultPath && isDesktopRuntime()) {
            const rel = await saveDiskNote(vaultPath, blank).catch(() => computeNoteRelPath(blank.folder, blank.title));
            noteDiskPathMap.set(blank.id, rel);
          }
        }

        let removedCanvasItems = 0;
        const nextBoards = state.canvasBoards.map((board) => {
          const nextNodes = board.nodes.filter((cn) => {
            const isDemo =
              DEMO_CANVAS_NODE_IDS.has(cn.id) ||
              (cn.noteId ? demoNoteIdSet.has(cn.noteId) : false);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const keptIds = new Set(nextNodes.map((n) => n.id));
          const nextEdges = board.edges.filter((ce) => {
            const isDemo =
              DEMO_CANVAS_EDGE_IDS.has(ce.id) || !keptIds.has(ce.from) || !keptIds.has(ce.to);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const nextName = board.id === "board_arch" && nextNodes.length === 0 ? "Main Canvas" : board.name;
          return { ...board, name: nextName, nodes: nextNodes, edges: nextEdges, updatedAt: Date.now() };
        });

        const activeBoard =
          nextBoards.find((b) => b.id === state.activeCanvasBoardId) ?? nextBoards[0];
        const nextCheckpoints = state.checkpoints.filter((cp) => !demoNoteIdSet.has(cp.noteId));
        const liveFolders = expandFolderAncestors(selectLiveNotes(remainingNotes).map((n) => n.folder));
        const nextActiveNote =
          remainingNotes.find((n) => n.id === state.activeNoteId && !n.trashedAt) ??
          selectLiveNotes(remainingNotes)[0] ??
          remainingNotes[0];

        if (vaultPath && isDesktopRuntime()) {
          await saveDiskBoards(vaultPath, nextBoards).catch(() => {});
          if (activeBoard) {
            await saveDiskCanvas(vaultPath, activeBoard.nodes, activeBoard.edges).catch(() => {});
          }
        }

        set({
          demoDataCleared: true,
          notes: remainingNotes,
          folders: liveFolders,
          activeNoteId: nextActiveNote?.id ?? "",
          checkpoints: nextCheckpoints,
          canvasBoards: nextBoards,
          canvasNodes: activeBoard?.nodes ?? [],
          canvasEdges: activeBoard?.edges ?? [],
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
          activeTagFilter: null,
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();

        return { removedNotes: demoNotes.length, removedCanvasItems };
      },

      resetActiveWorkspaceToBlank: async () => {
        await flushAllPendingWrites();
        const state = get();
        const vaultPath = state.diskVaultPath;
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

        if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          for (const n of state.notes) {
            const rel = noteDiskPathMap.get(n.id) ?? computeNoteRelPath(n.folder, n.title);
            noteDiskPathMap.delete(n.id);
            await deleteDiskNote(vaultPath, rel).catch(() => {});
          }
          for (const att of state.attachments) {
            await deleteDiskAttachment(vaultPath, att.relPath).catch(() => {});
          }
          const topFolders = Array.from(new Set(state.folders.map((f) => f.split("/")[0]).filter(Boolean)));
          for (const top of topFolders) {
            await deleteDiskFolder(vaultPath, top, true).catch(() => {});
          }
        } else {
          for (const att of state.attachments) {
            await idbDeleteAttachment(state.activeWorkspaceId, att.relPath).catch(() => {});
            revokeAssetUrl(state.activeWorkspaceId, att.relPath);
          }
        }

        const cleanBoard = makeDefaultBoard();
        const cleanCollections = makeDefaultCollections();

        if (vaultPath && isDesktopRuntime()) {
          await saveDiskBoards(vaultPath, [cleanBoard]).catch(() => {});
          await saveDiskCanvas(vaultPath, [], []).catch(() => {});
          await saveDiskCollections(vaultPath, cleanCollections).catch(() => {});
          await saveDiskCheckpoints(vaultPath, []).catch(() => {});
        }

        set({
          demoDataCleared: true,
          notes: [],
          deletedNotes: {},
          folders: ["Inbox"],
          activeNoteId: "",
          checkpoints: [],
          attachments: [],
          canvasBoards: [cleanBoard],
          activeCanvasBoardId: cleanBoard.id,
          canvasNodes: [],
          canvasEdges: [],
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
          savedCollections: cleanCollections,
          activeTagFilter: null,
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();
      },

      factoryResetAllWorkspaces: async () => {
        cancelAutoPushTimer();
        autoPushQueued = false;
        await flushAllPendingWrites();
        const state = get();
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

        // 1. Wipe active workspace files on disk or IDB blobs across all workspaces
        if (state.diskVaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          for (const n of state.notes) {
            const rel = noteDiskPathMap.get(n.id) ?? computeNoteRelPath(n.folder, n.title);
            noteDiskPathMap.delete(n.id);
            await deleteDiskNote(state.diskVaultPath, rel).catch(() => {});
          }
          for (const att of state.attachments) {
            await deleteDiskAttachment(state.diskVaultPath, att.relPath).catch(() => {});
          }
          const topFolders = Array.from(new Set(state.folders.map((f) => f.split("/")[0]).filter(Boolean)));
          for (const top of topFolders) {
            await deleteDiskFolder(state.diskVaultPath, top, true).catch(() => {});
          }
        }

        for (const ws of state.workspaces) {
          revokeWorkspaceObjectUrls(ws.id);
          await idbDeleteWorkspaceRecord(ws.id).catch(() => {});
          if (isDesktopRuntime() && ws.id !== DEFAULT_WORKSPACE.id) {
            await removeDesktopWorkspace(ws.id).catch(() => {});
          }
        }

        const cleanBoard = makeDefaultBoard("board_main");
        const cleanCollections = makeDefaultCollections();
        let nextWorkspace: WorkspaceRecord = {
          ...DEFAULT_WORKSPACE,
          storageKind: isDesktopRuntime() ? "local-folder" : "browser-local",
          path: isDesktopRuntime() ? state.diskVaultPath ?? (await getDefaultVaultPath()) : null,
          lastOpenedAt: Date.now(),
        };

        if (isDesktopRuntime() && nextWorkspace.path) {
          await saveDiskWorkspaceMeta(nextWorkspace.path, nextWorkspace).catch(() => {});
          await saveDiskBoards(nextWorkspace.path, [cleanBoard]).catch(() => {});
          await saveDiskCanvas(nextWorkspace.path, [], []).catch(() => {});
          await saveDiskCollections(nextWorkspace.path, cleanCollections).catch(() => {});
          await saveDiskCheckpoints(nextWorkspace.path, []).catch(() => {});
          const reg = await upsertDesktopWorkspace(nextWorkspace).catch(() => [nextWorkspace]);
          if (reg.length > 0) {
            nextWorkspace = reg.find((w) => w.id === nextWorkspace.id) ?? nextWorkspace;
          }
        } else {
          await idbPutWorkspaceRecord(nextWorkspace).catch(() => {});
          await idbPutWorkspace({
            workspaceId: nextWorkspace.id,
            notes: [],
            checkpoints: [],
            activeNoteId: "",
            canvasBoards: [cleanBoard],
            activeCanvasBoardId: cleanBoard.id,
            savedCollections: cleanCollections,
            attachments: [],
            updatedAt: Date.now(),
          }).catch(() => {});
        }

        noteDiskPathMap.clear();
        noteWriteChains.clear();
        set({
          workspaces: [nextWorkspace],
          activeWorkspaceId: nextWorkspace.id,
          diskVaultPath: nextWorkspace.path ?? null,
          demoDataCleared: true,
          notes: [],
          deletedNotes: {},
          folders: ["Inbox"],
          activeNoteId: "",
          checkpoints: [],
          attachments: [],
          canvasBoards: [cleanBoard],
          activeCanvasBoardId: cleanBoard.id,
          canvasNodes: [],
          canvasEdges: [],
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
          savedCollections: cleanCollections,
          activeTagFilter: null,
          activeMode: "page",
        });
        persistActiveWorkspaceSnapshot(get());
        get().markDirty();

        // Also factory-reset Action tab atomically
        const w = window as unknown as { __atlasResetTessera?: () => void };
        w.__atlasResetTessera?.();
      },

      markDirty: () => {
        set((s) => ({
          sync: {
            ...s.sync,
            pendingDeltas: s.sync.pendingDeltas + 1,
            status: s.sync.offline ? "offline" : "local",
          },
        }));
        if (canAutoSync(get())) {
          scheduleAutoPush(3000);
        }
      },
    }),
    {
      name: "loreweft-prefs-v2",
      partialize: (s) => ({
        // Keep ONLY tiny global preferences in localStorage (all workspace data lives on disk or IndexedDB)
        activeWorkspaceId: s.activeWorkspaceId,
        demoDataCleared: s.demoDataCleared,
        theme: s.theme,
        typography: s.typography,
        diskVaultPath: s.diskVaultPath,
        autoSyncEnabled: s.autoSyncEnabled,
      }),
    }
  )
);

async function executePushToGoogleDrive(): Promise<{ ok: boolean; message: string }> {
  const startState = useVaultStore.getState();
  const expectedWsId = startState.activeWorkspaceId;
  const { workspaces, vaultPassphrase, sync } = startState;
  if (sync.offline) {
    return { ok: false, message: "Cannot push while in Offline mode." };
  }
  const cleanPass = vaultPassphrase.trim();
  if (cleanPass.length > 0 && cleanPass.length < 6) {
    return {
      ok: false,
      message:
        "Enter at least 6 characters for your vault password, or leave it empty for automatic sync.",
    };
  }
  const hasPass = cleanPass.length >= 6;

  useVaultStore.setState((s) => ({
    sync: { ...s.sync, status: "syncing", lastError: undefined },
  }));

  try {
    const activeWs = workspaces.find((w) => w.id === expectedWsId);
    // 1. Pre-push check: pull & 3-way merge remote snapshot if one exists so offline edits aren't lost.
    //    Also guards against overwriting a password-protected remote vault from an unlocked/empty-pass client.
    const remote = await runDriveOpWithRefresh((tk) =>
      pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
    );
    if (useVaultStore.getState().activeWorkspaceId !== expectedWsId) {
      useVaultStore.setState((s) => ({ sync: { ...s.sync, status: "local" } }));
      return { ok: false, message: "Workspace changed during sync; aborted push." };
    }

    const latestState = useVaultStore.getState();
    let pushNotes = latestState.notes;
    let pushBoards = latestState.canvasBoards;
    const pushActiveBoardId = latestState.activeCanvasBoardId;
    let pushCollections = latestState.savedCollections;
    let pushFolders = latestState.folders;
    const pushDeleted: Record<string, number> = { ...latestState.deletedNotes };
    let mergedConflictCount = 0;

    if (remote?.payload && Array.isArray(remote.payload.notes)) {
      if (remote.payload.deletedNotes) {
        for (const [id, ts] of Object.entries(remote.payload.deletedNotes)) {
          pushDeleted[id] = Math.max(pushDeleted[id] ?? 0, ts);
        }
      }
      const res = mergeNotesSafely(
        latestState.notes,
        remote.payload.notes,
        latestState.sync.lastSyncedAt,
        pushDeleted
      );
      pushNotes = res.merged.filter((n) => {
        const rDel = remote.payload.deletedNotes?.[n.id];
        if (!rDel) return true;
        const localChangedAfterSync =
          (latestState.sync.lastSyncedAt ?? 0) > 0 &&
          n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
        return localChangedAfterSync || n.updatedAt > rDel;
      });
      mergedConflictCount = res.conflictCount;
      pushBoards = mergeCanvasBoardsSafely(
        latestState.canvasBoards,
        remote.payload.canvasBoards
      );
      pushCollections = mergeCollectionsSafely(
        latestState.savedCollections,
        remote.payload.savedCollections
      );
      pushFolders = expandFolderAncestors([
        ...latestState.folders,
        ...(remote.payload.folders ?? []),
        ...pushNotes.map((n) => n.folder),
      ]);
    }

    // 2. Push content-addressed binary blobs (deduplicated unless password/encryption mode changed)
    const encryptionModeChanged =
      (remote !== null && remote.encrypted !== hasPass) ||
      (lastPushedPassphraseValue !== null && lastPushedPassphraseValue !== cleanPass);
    let uploadedBlobs = 0;
    let failedBlobs = 0;
    const diskPath = latestState.diskVaultPath;
    for (const att of latestState.attachments) {
      try {
        let bytes: Uint8Array | null = null;
        if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
          bytes = await readDiskAttachmentBytes(diskPath, att.relPath);
        } else {
          const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath);
          if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
        }
        if (bytes) {
          const res = await runDriveOpWithRefresh((tk) =>
            pushBlobToDrive(tk, att.hash, bytes!, cleanPass, {
              forceOverwrite: encryptionModeChanged,
            })
          );
          if (!res.skipped) uploadedBlobs++;
        }
      } catch {
        failedBlobs++;
      }
    }

    if (useVaultStore.getState().activeWorkspaceId !== expectedWsId) {
      useVaultStore.setState((s) => ({ sync: { ...s.sync, status: "local" } }));
      return { ok: false, message: "Workspace changed during sync; aborted push." };
    }

    const prePackState = useVaultStore.getState();
    const snapshotDelta = prePackState.sync.pendingDeltas;
    const snapshotNoteUpdatedAt = new Map(
      prePackState.notes.map((n) => [n.id, n.updatedAt])
    );

    const activeBoard =
      pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
    const syncedAt = Date.now();
    const payload: SyncPayload = {
      workspaceId: expectedWsId,
      notes: pushNotes,
      folders: pushFolders,
      deletedNotes: pushDeleted,
      canvasBoards: pushBoards,
      activeCanvasBoardId: activeBoard?.id ?? pushActiveBoardId,
      canvasNodes: activeBoard?.nodes ?? prePackState.canvasNodes,
      canvasEdges: activeBoard?.edges ?? prePackState.canvasEdges,
      savedCollections: pushCollections,
      attachments: prePackState.attachments,
      exportedAt: syncedAt,
    };
    const envelope = await packVaultEnvelope(payload, cleanPass);
    const pushed = await runDriveOpWithRefresh((tk) =>
      pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
    );
    if (pushed.modifiedTime) {
      lastRemoteModifiedByWs.set(expectedWsId, pushed.modifiedTime);
    }
    lastPushedPassphraseValue = cleanPass;

    if (
      remote &&
      diskPath &&
      isDesktopRuntime() &&
      activeWs?.storageKind === "local-folder"
    ) {
      for (const note of pushNotes) {
        const prevRel = noteDiskPathMap.get(note.id);
        const rel = await saveDiskNote(diskPath, note, prevRel);
        noteDiskPathMap.set(note.id, rel);
      }
      await saveDiskBoards(diskPath, pushBoards).catch(() => {});
      await saveDiskCollections(diskPath, pushCollections).catch(() => {});
    }

    const updatedWsList = activeWs
      ? prePackState.workspaces.map((w) =>
          w.id === expectedWsId
            ? { ...w, lastSyncedAt: syncedAt, deletedNotes: pushDeleted }
            : w
        )
      : prePackState.workspaces;
    const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
    if (updatedWsRecord) {
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch(() => {});
        await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
      } else {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }
    }

    useVaultStore.setState((s) => {
      const remainingDeltas = Math.max(0, s.sync.pendingDeltas - snapshotDelta);
      let finalNotes = pushNotes;
      if (remainingDeltas > 0) {
        const mergedById = new Map(pushNotes.map((n) => [n.id, n]));
        for (const cur of s.notes) {
          const snapTs = snapshotNoteUpdatedAt.get(cur.id);
          if (snapTs === undefined || cur.updatedAt > snapTs) {
            mergedById.set(cur.id, cur);
          }
        }
        finalNotes = Array.from(mergedById.values());
      }
      return {
        workspaces: updatedWsList,
        notes: remainingDeltas > 0 ? finalNotes : pushNotes,
        deletedNotes:
          remainingDeltas > 0 ? { ...pushDeleted, ...s.deletedNotes } : pushDeleted,
        folders:
          remainingDeltas > 0
            ? expandFolderAncestors([...pushFolders, ...s.folders])
            : pushFolders,
        canvasBoards:
          remainingDeltas > 0
            ? mergeCanvasBoardsSafely(pushBoards, s.canvasBoards)
            : pushBoards,
        activeCanvasBoardId:
          remainingDeltas > 0
            ? s.activeCanvasBoardId
            : activeBoard?.id ?? s.activeCanvasBoardId,
        canvasNodes:
          remainingDeltas > 0
            ? s.canvasNodes
            : activeBoard?.nodes ?? s.canvasNodes,
        canvasEdges:
          remainingDeltas > 0
            ? s.canvasEdges
            : activeBoard?.edges ?? s.canvasEdges,
        savedCollections:
          remainingDeltas > 0
            ? mergeCollectionsSafely(pushCollections, s.savedCollections)
            : pushCollections,
        sync: {
          ...s.sync,
          status: remainingDeltas > 0 ? "local" : "synced",
          pendingDeltas: remainingDeltas,
          lastSyncedAt: syncedAt,
          googleConnected: true,
          passphraseConfigured: hasPass,
          remoteEncrypted: hasPass,
          passphraseRequired: false,
          lastError: undefined,
        },
      };
    });
    persistActiveWorkspaceSnapshot(useVaultStore.getState());

    if (
      useVaultStore.getState().sync.pendingDeltas > 0 &&
      canAutoSync(useVaultStore.getState())
    ) {
      scheduleAutoPush(1500);
    }

    const extras = [
      uploadedBlobs > 0 ? `${uploadedBlobs} new media blob(s)` : "",
      mergedConflictCount > 0 ? `${mergedConflictCount} conflict copy(ies)` : "",
      failedBlobs > 0 ? `${failedBlobs} attachment upload(s) failed` : "",
    ]
      .filter(Boolean)
      .join(", ");
    const modeLabel = hasPass ? "Encrypted workspace" : "Workspace";
    return {
      ok: true,
      message: `${modeLabel} "${activeWs?.name ?? expectedWsId}" synced to Drive${
        extras ? ` (${extras})` : ""
      }.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Google Drive push failed";
    const isPassErr =
      err instanceof PassphraseRequiredError || err instanceof WrongPassphraseError;
    useVaultStore.setState((s) => ({
      sync: {
        ...s.sync,
        status: "error",
        passphraseRequired: isPassErr ? true : s.sync.passphraseRequired,
        remoteEncrypted: isPassErr ? true : s.sync.remoteEncrypted,
        lastError: msg,
      },
    }));
    return { ok: false, message: msg };
  }
}

async function executePullFromGoogleDrive(): Promise<{ ok: boolean; message: string }> {
  const startState = useVaultStore.getState();
  const expectedWsId = startState.activeWorkspaceId;
  const { vaultPassphrase, sync } = startState;
  if (sync.offline) {
    return { ok: false, message: "Cannot pull while in Offline mode." };
  }
  const cleanPass = vaultPassphrase.trim();
  if (cleanPass.length > 0 && cleanPass.length < 6) {
    return {
      ok: false,
      message:
        "Enter at least 6 characters for your vault password, or leave it empty for automatic sync.",
    };
  }
  const hasPass = cleanPass.length >= 6;

  useVaultStore.setState((s) => ({
    sync: { ...s.sync, status: "syncing", lastError: undefined },
  }));

  try {
    const remote = await runDriveOpWithRefresh((tk) =>
      pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
    );
    if (useVaultStore.getState().activeWorkspaceId !== expectedWsId) {
      useVaultStore.setState((s) => ({ sync: { ...s.sync, status: "local" } }));
      return { ok: false, message: "Workspace changed during sync; aborted pull." };
    }
    const payload = remote?.payload;
    if (!remote || !payload || !Array.isArray(payload.notes) || payload.notes.length === 0) {
      useVaultStore.setState((s) => ({
        sync: {
          ...s.sync,
          status: s.sync.pendingDeltas > 0 ? "local" : "synced",
          googleConnected: true,
          passphraseConfigured: hasPass,
          remoteEncrypted: remote?.encrypted ?? false,
          passphraseRequired: false,
          lastError: undefined,
        },
      }));
      return {
        ok: false,
        message: "No snapshot found for this workspace in Google Drive yet.",
      };
    }

    // Re-read latest store state before merging (safe against concurrent edits during network download)
    const preMergeState = useVaultStore.getState();
    const localNotes = preMergeState.notes;
    const localAttachments = preMergeState.attachments;
    const diskPath = preMergeState.diskVaultPath;
    const activeWs = preMergeState.workspaces.find((w) => w.id === expectedWsId);
    const attachmentsDir = activeWs?.attachmentsDir || "Assets";

    const mergedDeleted: Record<string, number> = { ...preMergeState.deletedNotes };
    if (payload.deletedNotes) {
      for (const [id, ts] of Object.entries(payload.deletedNotes)) {
        mergedDeleted[id] = Math.max(mergedDeleted[id] ?? 0, ts);
      }
    }

    const { merged: rawMerged, conflictCount } = mergeNotesSafely(
      localNotes,
      payload.notes,
      preMergeState.sync.lastSyncedAt,
      mergedDeleted
    );
    const merged = rawMerged.filter((n) => {
      const rDel = payload.deletedNotes?.[n.id];
      if (!rDel) return true;
      const localChangedAfterSync =
        (preMergeState.sync.lastSyncedAt ?? 0) > 0 &&
        n.updatedAt > (preMergeState.sync.lastSyncedAt ?? 0);
      return localChangedAfterSync || n.updatedAt > rDel;
    });

    // Pull any missing media blobs
    const existingHashes = new Set(localAttachments.map((a) => a.hash));
    const mergedAttachments = [...localAttachments];
    let pulledBlobs = 0;
    let failedBlobs = 0;

    for (const remoteAtt of payload.attachments ?? []) {
      if (existingHashes.has(remoteAtt.hash)) continue;
      try {
        const bytes = await runDriveOpWithRefresh((tk) =>
          pullBlobFromDrive(tk, remoteAtt.hash, cleanPass)
        );
        if (useVaultStore.getState().activeWorkspaceId !== expectedWsId) {
          useVaultStore.setState((s) => ({ sync: { ...s.sync, status: "local" } }));
          return { ok: false, message: "Workspace changed during sync; aborted pull." };
        }
        if (!bytes) continue;
        if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
          const saved = remoteAtt.relPath
            ? await saveDiskAttachmentAtRelPath(diskPath, remoteAtt.relPath, bytes)
            : await saveDiskAttachmentBytes(
                diskPath,
                attachmentsDir,
                remoteAtt.fileName,
                bytes
              );
          mergedAttachments.unshift(saved);
        } else {
          await idbSaveAttachmentAtExactPath(expectedWsId, remoteAtt, bytes);
          mergedAttachments.unshift(remoteAtt);
        }
        existingHashes.add(remoteAtt.hash);
        pulledBlobs++;
      } catch {
        failedBlobs++;
      }
    }

    if (useVaultStore.getState().activeWorkspaceId !== expectedWsId) {
      useVaultStore.setState((s) => ({ sync: { ...s.sync, status: "local" } }));
      return { ok: false, message: "Workspace changed during sync; aborted pull." };
    }

    const latestState = useVaultStore.getState();
    const nextBoards = mergeCanvasBoardsSafely(
      latestState.canvasBoards,
      payload.canvasBoards
    );
    const preferredBoardId = nextBoards.some((b) => b.id === latestState.activeCanvasBoardId)
      ? latestState.activeCanvasBoardId
      : payload.activeCanvasBoardId ?? nextBoards[0]?.id;
    const activeBoard =
      nextBoards.find((b) => b.id === preferredBoardId) ?? nextBoards[0];
    const nextCollections = mergeCollectionsSafely(
      latestState.savedCollections,
      payload.savedCollections
    );
    const nextFolders = expandFolderAncestors([
      ...latestState.folders,
      ...(payload.folders ?? []),
      ...merged.map((n) => n.folder),
    ]);

    if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
      const mergedIds = new Set(merged.map((n) => n.id));
      for (const oldNote of localNotes) {
        if (!mergedIds.has(oldNote.id)) {
          const rel =
            noteDiskPathMap.get(oldNote.id) ??
            computeNoteRelPath(oldNote.folder, oldNote.title);
          noteDiskPathMap.delete(oldNote.id);
          await deleteDiskNote(diskPath, rel).catch(() => {});
        }
      }
      for (const note of merged) {
        const prevRel = noteDiskPathMap.get(note.id);
        const rel = await saveDiskNote(diskPath, note, prevRel);
        noteDiskPathMap.set(note.id, rel);
      }
      await saveDiskBoards(diskPath, nextBoards).catch(() => {});
      await saveDiskCollections(diskPath, nextCollections).catch(() => {});
    }

    if (remote.modifiedTime) {
      lastRemoteModifiedByWs.set(expectedWsId, remote.modifiedTime);
    }

    const syncedAt = Date.now();
    const updatedWsList = latestState.workspaces.map((w) =>
      w.id === expectedWsId
        ? { ...w, lastSyncedAt: syncedAt, deletedNotes: mergedDeleted }
        : w
    );
    const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
    if (updatedWsRecord) {
      if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch(() => {});
        await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
      } else {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }
    }

    const liveMerged = selectLiveNotes(merged);
    useVaultStore.setState((s) => {
      const keepActiveNote = liveMerged.some((n) => n.id === s.activeNoteId);
      const nextActiveNoteId = keepActiveNote
        ? s.activeNoteId
        : liveMerged[0]?.id ?? merged[0]?.id ?? "";
      return {
        workspaces: updatedWsList,
        notes: merged,
        deletedNotes: mergedDeleted,
        folders: nextFolders,
        attachments: mergedAttachments,
        canvasBoards: nextBoards,
        activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
        canvasNodes: activeBoard?.nodes ?? payload.canvasNodes ?? s.canvasNodes,
        canvasEdges: activeBoard?.edges ?? payload.canvasEdges ?? s.canvasEdges,
        savedCollections: nextCollections,
        activeNoteId: nextActiveNoteId,
        sync: {
          ...s.sync,
          status: "synced",
          pendingDeltas: 0,
          lastSyncedAt: syncedAt,
          googleConnected: true,
          passphraseConfigured: hasPass,
          remoteEncrypted: remote.encrypted,
          passphraseRequired: false,
          lastError: undefined,
        },
      };
    });
    persistActiveWorkspaceSnapshot(useVaultStore.getState());

    const extras = [
      pulledBlobs > 0 ? `${pulledBlobs} media file(s)` : "",
      conflictCount > 0 ? `${conflictCount} conflict copy(ies) preserved` : "",
      failedBlobs > 0 ? `${failedBlobs} attachment(s) failed` : "",
    ]
      .filter(Boolean)
      .join(", ");
    return {
      ok: true,
      message: `Merged ${merged.length} notes from Google Drive${extras ? ` (${extras})` : ""}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Decryption or Drive pull failed";
    const isPassErr =
      err instanceof PassphraseRequiredError || err instanceof WrongPassphraseError;
    useVaultStore.setState((s) => ({
      sync: {
        ...s.sync,
        status: "error",
        passphraseRequired: isPassErr ? true : s.sync.passphraseRequired,
        remoteEncrypted: isPassErr ? true : s.sync.remoteEncrypted,
        lastError: msg,
      },
    }));
    return { ok: false, message: msg };
  }
}

export const FONT_PRESET_MAP: Record<FontPreset, { label: string; sub: string; cssVar: string; tracking: string }> = {
  humanist: { label: "Humanist", sub: "Inter · Crisp Sans", cssVar: "var(--font-humanist)", tracking: "-0.011em" },
  editorial: { label: "Editorial", sub: "Newsreader · Serif", cssVar: "var(--font-editorial)", tracking: "-0.002em" },
  geometric: { label: "Geometric", sub: "Plus Jakarta · Soft", cssVar: "var(--font-geometric)", tracking: "-0.008em" },
  mono: { label: "Writer Mono", sub: "JetBrains Mono", cssVar: "var(--font-mono)", tracking: "-0.015em" },
};

export const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; desc: string; swatchBg: string; swatchFg: string; swatchAccent: string }> = [
  { id: "light", label: "Soft Light", desc: "Clean daylight studio", swatchBg: "#f6f8fc", swatchFg: "#0f172a", swatchAccent: "#4f46e5" },
  { id: "dark", label: "Obsidian", desc: "Deep obsidian dark", swatchBg: "#0a0d14", swatchFg: "#f1f5f9", swatchAccent: "#60a5fa" },
];

export const STATUS_ORDER: NoteStatus[] = ["backlog", "in-progress", "done"];
