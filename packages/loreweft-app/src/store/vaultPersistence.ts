// Barrel for the disk/IDB persistence layer; the implementation is split by concern:
//   State (shared mutable state), Core (serialised writes + error reporting), Notes, Extras
//   (boards/collections/checkpoints/attachment meta), Snapshot (IDB + workspace meta), Flush.
export { noteDiskPathMap, noteWriteChains, bumpWorkspaceGen, getWorkspaceGen } from "./vaultPersistenceState.ts";
export type { DiskSaveContextOpts } from "./vaultPersistenceState.ts";
export { reportSaveError } from "./vaultPersistenceCore.ts";
export { cancelPendingNoteWrite, scheduleDiskNoteSave } from "./vaultPersistenceNotes.ts";
export {
  scheduleDiskBoardsSave,
  scheduleDiskCollectionsSave,
  scheduleDiskCheckpointsSave,
  scheduleDiskAttachmentsMetaSave,
} from "./vaultPersistenceExtras.ts";
export {
  persistActiveWorkspaceSnapshot,
  scheduleIdbWorkspaceSave,
  scheduleWorkspaceMetaSave,
} from "./vaultPersistenceSnapshot.ts";
export { clearPendingIdbSnapshotForWorkspace, flushAllPendingWrites } from "./vaultPersistenceFlush.ts";
