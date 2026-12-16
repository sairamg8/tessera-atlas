import type { CanvasBoard, NoteCheckpoint, SavedCollection, VaultAttachment, VaultNote, WorkspaceRecord, WorkspaceSnapshotData } from "../types/vault.ts";

export const diskSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
export const pendingDiskNotes = new Map<string, { vaultPath: string; note: VaultNote; gen: number; workspaceId?: string }>();
export const noteDiskPathMap = new Map<string, string>();
export const noteWriteChains = new Map<string, Promise<void>>();
export const inFlightWrites = new Set<Promise<void>>();

export interface DiskSaveContextOpts {
  workspaceId?: string;
  getContext?: () => { activeWorkspaceId: string; diskVaultPath: string | null };
  immediate?: boolean;
}

export type PendingBoardsSave = {
  vaultPath: string;
  boards: CanvasBoard[];
  activeBoardId: string;
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
};
export type PendingCollectionsSave = {
  vaultPath: string;
  collections: SavedCollection[];
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
};
export type PendingCheckpointsSave = {
  vaultPath: string;
  checkpoints: NoteCheckpoint[];
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
};
export type PendingAttachmentsMetaSave = {
  vaultPath: string;
  attachments: VaultAttachment[];
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
};
export type PendingIdbSnapshot = {
  snapshot: WorkspaceSnapshotData;
  gen: number;
};
export type PendingWsMetaSave = {
  record: WorkspaceRecord;
  vaultPath: string | null;
  gen: number;
};

type Timer = ReturnType<typeof setTimeout> | null;

/** All mutable persistence state lives on this object so the persistence modules can share it. */
export const ps = {
  activeWorkspaceGen: 0,
  diskBoardsTimer: null as Timer,
  pendingBoardsSave: null as PendingBoardsSave | null,
  diskCollectionsTimer: null as Timer,
  pendingCollectionsSave: null as PendingCollectionsSave | null,
  diskCheckpointsTimer: null as Timer,
  pendingCheckpointsSave: null as PendingCheckpointsSave | null,
  diskAttachmentsMetaTimer: null as Timer,
  pendingAttachmentsMetaSave: null as PendingAttachmentsMetaSave | null,
  idbSaveTimer: null as Timer,
  pendingIdbSnapshot: null as PendingIdbSnapshot | null,
  wsMetaSaveTimer: null as Timer,
  pendingWsMetaSave: null as PendingWsMetaSave | null,
  latestKnowledgeMirrorPayload: null as { key: string; json: string } | null,
  lastMirroredKnowledgeKey: null as string | null,
};

export function isPendingSaveValid(
  vaultPath: string,
  gen: number,
  opts?: DiskSaveContextOpts
): boolean {
  if (gen !== ps.activeWorkspaceGen) return false;
  if (opts?.getContext) {
    const ctx = opts.getContext();
    if (ctx.diskVaultPath !== vaultPath) return false;
    if (opts.workspaceId !== undefined && ctx.activeWorkspaceId !== opts.workspaceId) {
      return false;
    }
  }
  return true;
}

export function bumpWorkspaceGen(): number {
  ps.activeWorkspaceGen += 1;
  return ps.activeWorkspaceGen;
}

export function getWorkspaceGen(): number {
  return ps.activeWorkspaceGen;
}
