import { idbGetAttachmentBlob } from "../../lib/indexedDbStorage.ts";
import { mergeNotesSafely, pushBlobToDrive } from "../../lib/gdriveSync.ts";
import { isDesktopRuntime, readDiskAttachmentBytes } from "../../lib/nativeVault.ts";
import type { VaultAttachment, WorkspaceStorageKind } from "../../types/vault.ts";
import { makeDefaultCollections } from "../vaultConstants.ts";
import { expandFolderAncestors, mergeCanvasBoardsSafely, mergeCollectionsSafely } from "../vaultHelpers.ts";
import type { SyncPayload, VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { runDriveOpWithRefresh } from "./syncHelpers.ts";

interface ResetPolicy {
  remoteResetAt: number;
  effectiveResetAt: number;
  remoteIsPreLocalReset: boolean;
  remoteOverridesLocalReset: boolean;
}

/** Merges local state with the remote payload to produce what gets re-uploaded unencrypted. */
export function computePassphraseRemovalPush(
  latestState: VaultStore,
  remotePayload: SyncPayload | undefined,
  { remoteResetAt, effectiveResetAt, remoteIsPreLocalReset, remoteOverridesLocalReset }: ResetPolicy
) {
  let pushNotes = remoteOverridesLocalReset
    ? latestState.notes.filter((n) => n.updatedAt > remoteResetAt)
    : latestState.notes;
  let pushBoards = remoteOverridesLocalReset
    ? latestState.canvasBoards.filter((lb) => (lb.updatedAt ?? 0) > remoteResetAt)
    : latestState.canvasBoards;
  const pushActiveBoardId = latestState.activeCanvasBoardId;
  let pushCollections = latestState.savedCollections;
  let pushFolders = latestState.folders;
  const pushDeleted: Record<string, number> = { ...latestState.deletedNotes };

  if (remotePayload && Array.isArray(remotePayload.notes)) {
    if (!remoteIsPreLocalReset && remotePayload.deletedNotes) {
      for (const [id, ts] of Object.entries(remotePayload.deletedNotes)) {
        pushDeleted[id] = Math.max(pushDeleted[id] ?? 0, ts);
      }
    }
    const remoteNotesForMerge = remoteIsPreLocalReset ? [] : remotePayload.notes;
    const res = mergeNotesSafely(
      pushNotes,
      remoteNotesForMerge,
      latestState.sync.lastSyncedAt,
      pushDeleted,
      effectiveResetAt > 0 ? effectiveResetAt : null
    );
    pushNotes = res.merged.filter((n) => {
      if (remoteOverridesLocalReset && n.updatedAt <= remoteResetAt) {
        return false;
      }
      const rDel = remoteIsPreLocalReset
        ? undefined
        : remotePayload.deletedNotes?.[n.id];
      if (!rDel) return true;
      const localChangedAfterSync =
        (latestState.sync.lastSyncedAt ?? 0) > 0 &&
        n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
      return localChangedAfterSync || n.updatedAt > rDel;
    });
    const eligibleRemoteBoards = remoteIsPreLocalReset
      ? []
      : (remotePayload.canvasBoards ?? []).filter(
          (rb) => (rb.updatedAt ?? 0) > effectiveResetAt
        );
    pushBoards = mergeCanvasBoardsSafely(pushBoards, eligibleRemoteBoards);
    if (remoteIsPreLocalReset) {
      pushCollections = latestState.savedCollections;
      pushFolders = expandFolderAncestors([
        ...latestState.folders,
        ...pushNotes.map((n) => n.folder),
      ]);
    } else if (remoteOverridesLocalReset) {
      pushCollections =
        remotePayload.savedCollections && remotePayload.savedCollections.length > 0
          ? remotePayload.savedCollections
          : makeDefaultCollections();
      pushFolders = expandFolderAncestors([
        ...(remotePayload.folders ?? ["Inbox"]),
        ...pushNotes.map((n) => n.folder),
      ]);
    } else {
      pushCollections = mergeCollectionsSafely(
        latestState.savedCollections,
        remotePayload.savedCollections
      );
      pushFolders = expandFolderAncestors([
        ...latestState.folders,
        ...(remotePayload.folders ?? []),
        ...pushNotes.map((n) => n.folder),
      ]);
    }
  }

  return { pushNotes, pushBoards, pushActiveBoardId, pushCollections, pushFolders, pushDeleted };
}

interface BlobPushCtx {
  expectedWsId: string;
  diskPath: string | null;
  storageKind: WorkspaceStorageKind | undefined;
  isStale: () => boolean;
}

/** Re-uploads every kept attachment blob (unencrypted, forced overwrite), stopping early if the workspace changes. */
export async function pushKeptAttachmentBlobs(
  set: VaultSet,
  get: VaultGet,
  keptAttachments: VaultAttachment[],
  { expectedWsId, diskPath, storageKind, isStale }: BlobPushCtx
): Promise<void> {
  for (const att of keptAttachments) {
    if (isStale()) break;
    let bytes: Uint8Array | null = null;
    if (isDesktopRuntime() && diskPath && storageKind === "local-folder") {
      bytes = await readDiskAttachmentBytes(diskPath, att.relPath).catch(() => null);
    } else {
      const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath).catch(() => null);
      if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
    }
    if (isStale()) break;
    if (bytes) {
      await runDriveOpWithRefresh(set, get, (tk) =>
        pushBlobToDrive(tk, att.hash, bytes!, "", { forceOverwrite: true })
      );
      if (isStale()) break;
    }
  }
}
