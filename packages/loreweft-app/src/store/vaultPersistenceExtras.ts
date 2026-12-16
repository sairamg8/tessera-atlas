import { isDesktopRuntime, saveDiskAttachmentsMeta, saveDiskBoards, saveDiskCanvas, saveDiskCheckpoints, saveDiskCollections } from "../lib/nativeVault.ts";
import type { CanvasBoard, NoteCheckpoint, SavedCollection, VaultAttachment } from "../types/vault.ts";
import { clearDirtyExtrasFieldIfNotNewer, recordDirtyAttachmentsMeta, recordDirtyBoards, recordDirtyCheckpoints, recordDirtyCollections } from "./dirtyWorkspaceExtrasJournal.ts";
import { ps, isPendingSaveValid } from "./vaultPersistenceState.ts";
import type { DiskSaveContextOpts, PendingBoardsSave, PendingCollectionsSave, PendingCheckpointsSave, PendingAttachmentsMetaSave } from "./vaultPersistenceState.ts";
import { serializedWrite, trackInFlight } from "./vaultPersistenceCore.ts";

export function runDiskBoardsWrite(pending: PendingBoardsSave): Promise<void> {
  const active = pending.boards.find((b) => b.id === pending.activeBoardId) ?? pending.boards[0];
  return trackInFlight(
    serializedWrite(`boards:${pending.vaultPath}`, "boards", () =>
      Promise.all([
        saveDiskBoards(pending.vaultPath, pending.boards),
        active ? saveDiskCanvas(pending.vaultPath, active.nodes, active.edges) : Promise.resolve(),
      ])
    ).then((ok) => {
      if (ok && pending.gen === ps.activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "boards", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskBoardsSave(
  vaultPath: string | null,
  boards: CanvasBoard[],
  activeBoardId: string,
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...boards.map((b) => b.updatedAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyBoards(opts.workspaceId, boards, activeBoardId, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = ps.activeWorkspaceGen;
  if (ps.diskBoardsTimer) clearTimeout(ps.diskBoardsTimer);
  const entry = { vaultPath, boards, activeBoardId, gen, journalTs, opts };
  if (opts?.immediate) {
    ps.diskBoardsTimer = null;
    ps.pendingBoardsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskBoardsWrite(entry);
    }
    return;
  }
  ps.pendingBoardsSave = entry;
  ps.diskBoardsTimer = setTimeout(() => {
    ps.diskBoardsTimer = null;
    const pending = ps.pendingBoardsSave;
    ps.pendingBoardsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskBoardsWrite(pending);
  }, 350);
}

export function runDiskCollectionsWrite(pending: PendingCollectionsSave): Promise<void> {
  return trackInFlight(
    serializedWrite(`collections:${pending.vaultPath}`, "collections", () =>
      saveDiskCollections(pending.vaultPath, pending.collections)
    ).then((ok) => {
      if (ok && pending.gen === ps.activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "collections", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskCollectionsSave(
  vaultPath: string | null,
  collections: SavedCollection[],
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...collections.map((c) => c.updatedAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyCollections(opts.workspaceId, collections, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = ps.activeWorkspaceGen;
  if (ps.diskCollectionsTimer) clearTimeout(ps.diskCollectionsTimer);
  const entry = { vaultPath, collections, gen, journalTs, opts };
  if (opts?.immediate) {
    ps.diskCollectionsTimer = null;
    ps.pendingCollectionsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskCollectionsWrite(entry);
    }
    return;
  }
  ps.pendingCollectionsSave = entry;
  ps.diskCollectionsTimer = setTimeout(() => {
    ps.diskCollectionsTimer = null;
    const pending = ps.pendingCollectionsSave;
    ps.pendingCollectionsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskCollectionsWrite(pending);
  }, 300);
}

export function runDiskCheckpointsWrite(pending: PendingCheckpointsSave): Promise<void> {
  return trackInFlight(
    serializedWrite(`checkpoints:${pending.vaultPath}`, "checkpoints", () =>
      saveDiskCheckpoints(pending.vaultPath, pending.checkpoints)
    ).then((ok) => {
      if (ok && pending.gen === ps.activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "checkpoints", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskCheckpointsSave(
  vaultPath: string | null,
  checkpoints: NoteCheckpoint[],
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...checkpoints.map((c) => c.createdAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyCheckpoints(opts.workspaceId, checkpoints, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = ps.activeWorkspaceGen;
  if (ps.diskCheckpointsTimer) clearTimeout(ps.diskCheckpointsTimer);
  const entry = { vaultPath, checkpoints, gen, journalTs, opts };
  if (opts?.immediate) {
    ps.diskCheckpointsTimer = null;
    ps.pendingCheckpointsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskCheckpointsWrite(entry);
    }
    return;
  }
  ps.pendingCheckpointsSave = entry;
  ps.diskCheckpointsTimer = setTimeout(() => {
    ps.diskCheckpointsTimer = null;
    const pending = ps.pendingCheckpointsSave;
    ps.pendingCheckpointsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskCheckpointsWrite(pending);
  }, 300);
}

export function runDiskAttachmentsMetaWrite(pending: PendingAttachmentsMetaSave): Promise<void> {
  return trackInFlight(
    serializedWrite(`attachments:${pending.vaultPath}`, "attachments", () =>
      saveDiskAttachmentsMeta(pending.vaultPath, pending.attachments)
    ).then((ok) => {
      if (ok && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "attachmentsMeta", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskAttachmentsMetaSave(
  vaultPath: string | null,
  attachments: VaultAttachment[],
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = ps.activeWorkspaceGen;
  const journalTs = Date.now();
  if (opts?.workspaceId) {
    recordDirtyAttachmentsMeta(opts.workspaceId, attachments, journalTs);
  }
  const nextPending = { vaultPath, attachments, gen, journalTs, opts };
  if (ps.diskAttachmentsMetaTimer) clearTimeout(ps.diskAttachmentsMetaTimer);
  if (opts?.immediate) {
    ps.diskAttachmentsMetaTimer = null;
    ps.pendingAttachmentsMetaSave = null;
    void runDiskAttachmentsMetaWrite(nextPending);
    return;
  }
  ps.pendingAttachmentsMetaSave = nextPending;
  ps.diskAttachmentsMetaTimer = setTimeout(() => {
    ps.diskAttachmentsMetaTimer = null;
    const pending = ps.pendingAttachmentsMetaSave;
    ps.pendingAttachmentsMetaSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskAttachmentsMetaWrite(pending);
  }, 200);
}
