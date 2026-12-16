import type { CanvasBoard, NoteCheckpoint, VaultAttachment, VaultNote, WorkspaceRecord } from "../../types/vault.ts";
import { dedupeCanvasBoards, expandFolderAncestors } from "../vaultHelpers.ts";
import type { VaultGet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync } from "./syncHelpers.ts";

export interface SwitchedStateInput {
  workspaces: WorkspaceRecord[];
  workspaceId: string;
  diskVaultPath: string | null;
  notes: VaultNote[];
  deletedNotes: Record<string, number>;
  resetAt: number | null;
  snapFolders: string[];
  firstLive: VaultNote | undefined;
  checkpoints: NoteCheckpoint[];
  attachments: VaultAttachment[];
  boards: CanvasBoard[];
  activeBoard: CanvasBoard;
  collections: VaultStore["savedCollections"];
  totalPendingDeltas: number;
  lastSyncedAt: number | null;
}

/** State patch applied after a workspace switch (shared by disk and IDB paths). */
export function buildSwitchedState(s: VaultStore, i: SwitchedStateInput): Partial<VaultStore> {
  return {
    workspaces: i.workspaces,
    activeWorkspaceId: i.workspaceId,
    diskVaultPath: i.diskVaultPath,
    notes: i.notes,
    deletedNotes: i.deletedNotes,
    resetAt: i.resetAt,
    folders: expandFolderAncestors([...i.snapFolders, ...i.notes.map((n) => n.folder)]),
    activeNoteId: i.firstLive?.id ?? "",
    ...(i.firstLive?.id
      ? { lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [i.workspaceId]: i.firstLive.id } }
      : {}),
    checkpoints: i.checkpoints,
    attachments: i.attachments,
    canvasBoards: i.boards,
    activeCanvasBoardId: i.activeBoard.id,
    canvasNodes: i.activeBoard.nodes,
    canvasEdges: i.activeBoard.edges,
    canvasHistoryPast: [],
    canvasHistoryFuture: [],
    savedCollections: i.collections,
    activeTagFilter: null,
    pendingNoteConflicts: [],
    sync: {
      ...s.sync,
      pendingDeltas: i.totalPendingDeltas,
      lastSyncedAt: i.lastSyncedAt,
      status: s.sync.offline ? "offline" : i.totalPendingDeltas > 0 ? "local" : s.sync.googleConnected ? "synced" : "local",
      passphraseRequired: false,
      lastError: undefined,
    },
  };
}

/** After a switch, kick a Drive sync shortly after unless superseded. */
export function scheduleSwitchSync(get: VaultGet, workspaceId: string, isSuperseded: () => boolean): void {
  if (!canAutoSync(get())) return;
  setTimeout(() => {
    if (!isSuperseded() && get().activeWorkspaceId === workspaceId && canAutoSync(get())) {
      void get().syncWithGoogleDrive("workspace-switch");
    }
  }, 500);
}

interface ExtrasRec {
  boards: CanvasBoard[];
  activeBoardId: string;
  collections: VaultStore["savedCollections"];
  checkpoints: NoteCheckpoint[];
  recoveredBoards?: boolean;
  recoveredCollections?: boolean;
  recoveredCheckpoints?: boolean;
}

/** Normalises reconciled boards/collections/checkpoints and counts how many were recovered from the dirty journal. */
export function summarizeExtras(rec: ExtrasRec) {
  const boards = dedupeCanvasBoards(rec.boards);
  return {
    boards,
    activeBoard: boards.find((b) => b.id === rec.activeBoardId) ?? boards[0],
    collections: rec.collections,
    checkpoints: rec.checkpoints,
    recoveredExtrasCount:
      (rec.recoveredBoards ? 1 : 0) + (rec.recoveredCollections ? 1 : 0) + (rec.recoveredCheckpoints ? 1 : 0),
  };
}
