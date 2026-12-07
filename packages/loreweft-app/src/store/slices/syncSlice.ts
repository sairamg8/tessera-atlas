import { revokeAssetUrl } from "../../lib/assetResolver.ts";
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
} from "../../lib/gdriveSync.ts";
import {
  idbDeleteAttachment,
  idbGetAttachmentBlob,
  idbPutWorkspaceRecord,
  idbSaveAttachmentAtExactPath,
  idbSetAttachmentPin,
} from "../../lib/indexedDbStorage.ts";
import {
  computeNoteRelPath,
  deleteDiskAttachment,
  deleteDiskNote,
  isDesktopRuntime,
  readDiskAttachmentBytes,
  saveDiskAttachmentAtRelPath,
  saveDiskAttachmentBytes,
  saveDiskAttachmentsMeta,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type {
  CanvasBoard,
  SavedCollection,
  VaultAttachment,
  VaultNote,
} from "../../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import {
  dedupeCanvasBoards,
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeCanvasBoardsSafely,
  mergeCollectionsSafely,
  mergeDeletedNotesMaps,
  resolveResetMergePolicy,
  selectLiveNotes,
} from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  scheduleDiskBoardsSave,
  scheduleDiskCollectionsSave,
  scheduleDiskNoteSave,
} from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import {
  canAutoSync,
  cancelAutoPushTimer,
  clearAutoPushQueued,
  getLastPushedPassphraseValue,
  lastRemoteModifiedByWs,
  lastSyncCheckByWs,
  runDriveOpWithRefresh,
  runSerializedSync,
  scheduleAutoPush,
  setLastPushedPassphraseValue,
} from "./syncHelpers.ts";

async function persistMergedAttachmentPins(
  workspaceId: string,
  diskPath: string | null,
  storageKind: string | undefined,
  attachments: VaultAttachment[]
): Promise<void> {
  if (isDesktopRuntime() && diskPath && storageKind === "local-folder") {
    await saveDiskAttachmentsMeta(diskPath, attachments).catch(() => {});
  } else {
    await Promise.all(
      attachments
        .filter((a) => a.pinned || typeof a.pinUpdatedAt === "number")
        .map((a) =>
          idbSetAttachmentPin(
            workspaceId,
            a.relPath,
            Boolean(a.pinned),
            a.pinUpdatedAt
          )
        )
    ).catch(() => {});
  }
}

async function prunePreResetAttachments(
  workspaceId: string,
  diskPath: string | null,
  storageKind: string | undefined,
  attachments: VaultAttachment[],
  remoteResetAt: number,
  localResetAt: number,
  isStale?: () => boolean
): Promise<VaultAttachment[]> {
  if (!(remoteResetAt > localResetAt)) {
    return attachments;
  }
  const preReset = attachments.filter((a) => a.createdAt <= remoteResetAt);
  const kept = attachments.filter((a) => a.createdAt > remoteResetAt);
  for (const oldAtt of preReset) {
    if (isStale?.()) break;
    if (isDesktopRuntime() && diskPath && storageKind === "local-folder") {
      await deleteDiskAttachment(diskPath, oldAtt.relPath).catch(() => {});
    } else {
      await idbDeleteAttachment(workspaceId, oldAtt.relPath).catch(() => {});
      revokeAssetUrl(workspaceId, oldAtt.relPath);
    }
  }
  return kept;
}

function areNotesEqual(a: VaultNote, b: VaultNote): boolean {
  return (
    a === b ||
    (a.updatedAt === b.updatedAt &&
      a.title === b.title &&
      a.body === b.body &&
      a.folder === b.folder &&
      a.status === b.status &&
      (a.icon ?? "") === (b.icon ?? "") &&
      Boolean(a.favorite) === Boolean(b.favorite) &&
      Boolean(a.pinned) === Boolean(b.pinned) &&
      (a.trashedAt ?? null) === (b.trashedAt ?? null) &&
      JSON.stringify(a.tags) === JSON.stringify(b.tags) &&
      JSON.stringify(a.properties ?? {}) === JSON.stringify(b.properties ?? {}))
  );
}

function areBoardsEqual(a: CanvasBoard, b: CanvasBoard): boolean {
  return (
    a === b ||
    ((a.updatedAt ?? 0) === (b.updatedAt ?? 0) &&
      a.name === b.name &&
      a.nodes === b.nodes &&
      a.edges === b.edges)
  );
}

function areCollectionsEqual(a: SavedCollection, b: SavedCollection): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function reconcileConcurrentBoards(
  mergedBoards: CanvasBoard[],
  preDiskBoards: CanvasBoard[],
  liveBoards: CanvasBoard[]
): { boards: CanvasBoard[]; mutated: boolean } {
  if (liveBoards === preDiskBoards) {
    return { boards: mergedBoards, mutated: false };
  }
  const preMap = new Map(preDiskBoards.map((b) => [b.id, b]));
  const liveMap = new Map(liveBoards.map((b) => [b.id, b]));
  const byId = new Map(mergedBoards.map((b) => [b.id, b]));
  let mutated = false;

  for (const preBoard of preDiskBoards) {
    if (!liveMap.has(preBoard.id) && byId.has(preBoard.id)) {
      byId.delete(preBoard.id);
      mutated = true;
    }
  }
  for (const liveBoard of liveBoards) {
    const preBoard = preMap.get(liveBoard.id);
    if (!preBoard || !areBoardsEqual(preBoard, liveBoard)) {
      byId.set(liveBoard.id, liveBoard);
      mutated = true;
    }
  }
  if (!mutated) {
    return { boards: mergedBoards, mutated: false };
  }
  const result = dedupeCanvasBoards(Array.from(byId.values()));
  return {
    boards: result.length > 0 ? result : [makeDefaultBoard("board_main")],
    mutated: true,
  };
}

function reconcileConcurrentCollections(
  mergedCollections: SavedCollection[],
  preDiskCollections: SavedCollection[],
  liveCollections: SavedCollection[]
): { collections: SavedCollection[]; mutated: boolean } {
  if (liveCollections === preDiskCollections) {
    return { collections: mergedCollections, mutated: false };
  }
  const preMap = new Map(preDiskCollections.map((c) => [c.id, c]));
  const liveMap = new Map(liveCollections.map((c) => [c.id, c]));
  const byId = new Map(mergedCollections.map((c) => [c.id, c]));
  let mutated = false;

  for (const preCol of preDiskCollections) {
    if (!liveMap.has(preCol.id) && byId.has(preCol.id)) {
      byId.delete(preCol.id);
      mutated = true;
    }
  }
  for (const liveCol of liveCollections) {
    const preCol = preMap.get(liveCol.id);
    if (!preCol || !areCollectionsEqual(preCol, liveCol)) {
      byId.set(liveCol.id, liveCol);
      mutated = true;
    }
  }
  return {
    collections: mutated ? Array.from(byId.values()) : mergedCollections,
    mutated,
  };
}

export function createSyncSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "setOffline"
  | "setAutoSyncEnabled"
  | "configureSyncCredentials"
  | "disconnectGoogleDrive"
  | "removeSyncPassphrase"
  | "pushToGoogleDrive"
  | "pullFromGoogleDrive"
  | "syncWithGoogleDrive"
  | "flushAutoSyncNow"
  | "exportEncryptedBackup"
  | "importEncryptedBackup"
  | "markDirty"
> {
  const isStaleSyncContext = (
    expectedWsId: string,
    startGen: number,
    startResetAt: number
  ): boolean => {
    const cur = get();
    return (
      cur.activeWorkspaceId !== expectedWsId ||
      getWorkspaceGen() !== startGen ||
      (cur.resetAt ?? 0) !== startResetAt
    );
  };

  const abortIfStale = (
    expectedWsId: string,
    startGen: number,
    startResetAt: number,
    message: string
  ): { ok: false; message: string } | null => {
    if (!isStaleSyncContext(expectedWsId, startGen, startResetAt)) {
      return null;
    }
    set((s) =>
      s.activeWorkspaceId === expectedWsId && s.sync.status === "syncing"
        ? {
            sync: {
              ...s.sync,
              status: s.sync.offline ? "offline" : "local",
            },
          }
        : s
    );
    return { ok: false, message };
  };

  async function executePushToGoogleDrive(): Promise<{ ok: boolean; message: string }> {
    const startState = get();
    const expectedWsId = startState.activeWorkspaceId;
    const startGen = getWorkspaceGen();
    const startResetAt = startState.resetAt ?? 0;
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

    set((s) => ({
      sync: { ...s.sync, status: "syncing", lastError: undefined },
    }));

    try {
      const activeWs = workspaces.find((w) => w.id === expectedWsId);
      const remote = await runDriveOpWithRefresh(set, get, (tk) =>
        pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
      );
      const staleAfterPull = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleAfterPull) return staleAfterPull;

      const latestState = get();
      const snapshotDelta = latestState.sync.pendingDeltas;
      const snapshotNoteIds = new Set(latestState.notes.map((n) => n.id));
      const snapshotNoteUpdatedAt = new Map(
        latestState.notes.map((n) => [n.id, n.updatedAt])
      );
      const snapshotDeletedKeys = { ...latestState.deletedNotes };
      const prePackColIds = new Set(latestState.savedCollections.map((c) => c.id));
      const prePackFolderSet = new Set(latestState.folders);
      const {
        localResetAt,
        remoteResetAt,
        effectiveResetAt,
        remoteIsPreLocalReset,
        remoteOverridesLocalReset,
      } = resolveResetMergePolicy(latestState.resetAt, remote?.payload?.resetAt);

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
      let mergedConflictCount = 0;

      if (remote?.payload && Array.isArray(remote.payload.notes)) {
        if (!remoteIsPreLocalReset && remote.payload.deletedNotes) {
          for (const [id, ts] of Object.entries(remote.payload.deletedNotes)) {
            pushDeleted[id] = Math.max(pushDeleted[id] ?? 0, ts);
          }
        }
        const remoteNotesForMerge = remoteIsPreLocalReset ? [] : remote.payload.notes;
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
            : remote.payload.deletedNotes?.[n.id];
          if (!rDel) return true;
          const localChangedAfterSync =
            (latestState.sync.lastSyncedAt ?? 0) > 0 &&
            n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
          return localChangedAfterSync || n.updatedAt > rDel;
        });
        mergedConflictCount = res.conflictCount;

        const eligibleRemoteBoards = remoteIsPreLocalReset
          ? []
          : (remote.payload.canvasBoards ?? []).filter(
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
            remote.payload.savedCollections && remote.payload.savedCollections.length > 0
              ? remote.payload.savedCollections
              : makeDefaultCollections();
          pushFolders = expandFolderAncestors([
            ...(remote.payload.folders ?? ["Inbox"]),
            ...pushNotes.map((n) => n.folder),
          ]);
        } else {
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
      }

      const lastPushed = getLastPushedPassphraseValue();
      const encryptionModeChanged =
        (remote !== null && remote.encrypted !== hasPass) ||
        (lastPushed !== null && lastPushed !== cleanPass);
      let uploadedBlobs = 0;
      let failedBlobs = 0;
      const diskPath = latestState.diskVaultPath;
      const keptPushAttachments = await prunePreResetAttachments(
        expectedWsId,
        diskPath,
        activeWs?.storageKind,
        latestState.attachments,
        remoteResetAt,
        localResetAt,
        () => isStaleSyncContext(expectedWsId, startGen, startResetAt)
      );
      const staleAfterPrune = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleAfterPrune) return staleAfterPrune;

      for (const att of keptPushAttachments) {
        if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
        try {
          let bytes: Uint8Array | null = null;
          if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
            bytes = await readDiskAttachmentBytes(diskPath, att.relPath);
          } else {
            const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath);
            if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
          }
          if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
          if (bytes) {
            const res = await runDriveOpWithRefresh(set, get, (tk) =>
              pushBlobToDrive(tk, att.hash, bytes!, cleanPass, {
                forceOverwrite: encryptionModeChanged,
              })
            );
            if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
            if (!res.skipped) uploadedBlobs++;
          }
        } catch {
          failedBlobs++;
        }
      }

      const staleAfterBlobs = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleAfterBlobs) return staleAfterBlobs;

      const prePackState = get();
      const prePackPolicy = resolveResetMergePolicy(
        prePackState.resetAt,
        remote?.payload?.resetAt
      );
      const prePackResetAt = prePackPolicy.effectiveResetAt;
      const prePackRemoteIsPreLocalReset = prePackPolicy.remoteIsPreLocalReset;
      const prePackAttachments = prePackPolicy.remoteOverridesLocalReset
        ? prePackState.attachments.filter((a) => a.createdAt > prePackPolicy.remoteResetAt)
        : prePackState.attachments;
      const mergedAttachments = prePackRemoteIsPreLocalReset
        ? prePackAttachments
        : mergeAttachmentPins(prePackAttachments, remote?.payload?.attachments);

      const activeBoard =
        pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
      const syncedAt = Date.now();
      const payload: SyncPayload = {
        workspaceId: expectedWsId,
        notes: pushNotes,
        folders: pushFolders,
        deletedNotes: pushDeleted,
        resetAt: prePackResetAt > 0 ? prePackResetAt : null,
        canvasBoards: pushBoards,
        activeCanvasBoardId: activeBoard?.id ?? pushActiveBoardId,
        canvasNodes: activeBoard?.nodes ?? prePackState.canvasNodes,
        canvasEdges: activeBoard?.edges ?? prePackState.canvasEdges,
        savedCollections: pushCollections,
        attachments: mergedAttachments,
        exportedAt: syncedAt,
      };
      const envelope = await packVaultEnvelope(payload, cleanPass);
      const staleBeforeUpload = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleBeforeUpload) return staleBeforeUpload;

      const pushed = await runDriveOpWithRefresh(set, get, (tk) =>
        pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
      );
      const staleAfterUpload = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleAfterUpload) return staleAfterUpload;

      if (pushed.modifiedTime) {
        lastRemoteModifiedByWs.set(expectedWsId, pushed.modifiedTime);
      }
      setLastPushedPassphraseValue(cleanPass);

      if (
        remote &&
        diskPath &&
        isDesktopRuntime() &&
        activeWs?.storageKind === "local-folder"
      ) {
        for (const note of pushNotes) {
          if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
          const prevRel = noteDiskPathMap.get(note.id);
          const rel = await saveDiskNote(diskPath, note, prevRel);
          if (!isStaleSyncContext(expectedWsId, startGen, startResetAt)) {
            noteDiskPathMap.set(note.id, rel);
          }
        }
        const staleInDisk = abortIfStale(
          expectedWsId,
          startGen,
          startResetAt,
          "Workspace changed or reset during sync; aborted push."
        );
        if (staleInDisk) return staleInDisk;
        await saveDiskBoards(diskPath, pushBoards).catch(() => {});
        await saveDiskCollections(diskPath, pushCollections).catch(() => {});
      }

      const staleBeforeMeta = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleBeforeMeta) return staleBeforeMeta;

      const updatedWsList = activeWs
        ? prePackState.workspaces.map((w) =>
            w.id === expectedWsId
              ? {
                  ...w,
                  lastSyncedAt: syncedAt,
                  deletedNotes: pushDeleted,
                  resetAt: prePackResetAt > 0 ? prePackResetAt : null,
                }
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

      const staleBeforeCommit = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleBeforeCommit) return staleBeforeCommit;

      set((s) => {
        const remainingDeltas = Math.max(0, s.sync.pendingDeltas - snapshotDelta);
        let finalNotes = pushNotes;
        if (remainingDeltas > 0) {
          const sNoteIds = new Set(s.notes.map((n) => n.id));
          const mergedById = new Map(pushNotes.map((n) => [n.id, n]));
          for (const prevId of snapshotNoteIds) {
            if (!sNoteIds.has(prevId) && (s.deletedNotes[prevId] ?? 0) >= (snapshotDeletedKeys[prevId] ?? 0)) {
              mergedById.delete(prevId);
            }
          }
          for (const cur of s.notes) {
            if (prePackPolicy.remoteOverridesLocalReset && cur.updatedAt <= prePackPolicy.remoteResetAt) {
              continue;
            }
            const snapTs = snapshotNoteUpdatedAt.get(cur.id);
            if (snapTs === undefined || cur.updatedAt > snapTs) {
              mergedById.set(cur.id, cur);
            }
          }
          finalNotes = Array.from(mergedById.values());
        }
        const liveAttachments = prePackPolicy.remoteOverridesLocalReset
          ? s.attachments.filter((a) => a.createdAt > prePackPolicy.remoteResetAt)
          : s.attachments;
        const finalAttachments = mergeAttachmentPins(liveAttachments, mergedAttachments);
        const liveBoards = prePackPolicy.remoteOverridesLocalReset
          ? s.canvasBoards.filter((b) => (b.updatedAt ?? 0) > prePackPolicy.remoteResetAt)
          : s.canvasBoards;
        const nextFolders =
          remainingDeltas > 0
            ? prePackPolicy.remoteOverridesLocalReset
              ? expandFolderAncestors([
                  ...pushFolders,
                  ...s.folders.filter((f) => !prePackFolderSet.has(f)),
                  ...finalNotes.map((n) => n.folder),
                ])
              : expandFolderAncestors([...pushFolders, ...s.folders])
            : pushFolders;
        const nextCollections =
          remainingDeltas > 0
            ? prePackPolicy.remoteOverridesLocalReset
              ? mergeCollectionsSafely(
                  pushCollections,
                  s.savedCollections.filter((c) => !prePackColIds.has(c.id))
                )
              : mergeCollectionsSafely(pushCollections, s.savedCollections)
            : pushCollections;
        return {
          workspaces: updatedWsList,
          notes: remainingDeltas > 0 ? finalNotes : pushNotes,
          deletedNotes:
            remainingDeltas > 0 ? { ...pushDeleted, ...s.deletedNotes } : pushDeleted,
          resetAt: prePackResetAt > 0 ? prePackResetAt : null,
          attachments: finalAttachments,
          folders: nextFolders,
          canvasBoards:
            remainingDeltas > 0
              ? mergeCanvasBoardsSafely(pushBoards, liveBoards)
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
          savedCollections: nextCollections,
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
      await persistMergedAttachmentPins(
        expectedWsId,
        diskPath,
        activeWs?.storageKind,
        get().attachments
      );
      if (isStaleSyncContext(expectedWsId, startGen, prePackResetAt)) {
        return {
          ok: false,
          message: "Workspace changed or reset during sync; aborted push.",
        };
      }
      persistActiveWorkspaceSnapshot(get());

      if (get().sync.pendingDeltas > 0 && canAutoSync(get())) {
        scheduleAutoPush(get, 1500);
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
      const staleOnErr = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleOnErr) return staleOnErr;
      const msg = err instanceof Error ? err.message : "Google Drive push failed";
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
  }

  async function executePullFromGoogleDrive(): Promise<{ ok: boolean; message: string }> {
    const startState = get();
    const expectedWsId = startState.activeWorkspaceId;
    const startGen = getWorkspaceGen();
    const startResetAt = startState.resetAt ?? 0;
    const startPendingDeltas = startState.sync.pendingDeltas;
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

    set((s) => ({
      sync: { ...s.sync, status: "syncing", lastError: undefined },
    }));

    try {
      const remote = await runDriveOpWithRefresh(set, get, (tk) =>
        pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
      );
      const staleAfterPull = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleAfterPull) return staleAfterPull;

      const payload = remote?.payload;
      if (!remote || !payload || !Array.isArray(payload.notes)) {
        set((s) => ({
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

      const prePruneState = get();
      const prePruneAttachments = prePruneState.attachments;
      const prePruneAttPathSet = new Set(prePruneAttachments.map((a) => a.relPath));
      const diskPath = prePruneState.diskVaultPath;
      const activeWs = prePruneState.workspaces.find((w) => w.id === expectedWsId);
      const attachmentsDir = activeWs?.attachmentsDir || "Assets";

      const {
        localResetAt,
        remoteResetAt,
        effectiveResetAt,
        remoteIsPreLocalReset,
        remoteOverridesLocalReset,
      } = resolveResetMergePolicy(prePruneState.resetAt, payload.resetAt);

      const keptLocalAttachments = await prunePreResetAttachments(
        expectedWsId,
        diskPath,
        activeWs?.storageKind,
        prePruneAttachments,
        remoteResetAt,
        localResetAt,
        () => isStaleSyncContext(expectedWsId, startGen, startResetAt)
      );
      const staleAfterPrune = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleAfterPrune) return staleAfterPrune;

      const existingHashes = new Set([
        ...keptLocalAttachments.map((a) => a.hash),
        ...get().attachments.map((a) => a.hash),
      ]);
      const downloadedRemoteAttachments: VaultAttachment[] = [];
      let pulledBlobs = 0;
      let failedBlobs = 0;

      if (!remoteIsPreLocalReset) {
        for (const remoteAtt of payload.attachments ?? []) {
          if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
          if (effectiveResetAt > 0 && remoteAtt.createdAt <= effectiveResetAt) continue;
          if (existingHashes.has(remoteAtt.hash) || get().attachments.some((a) => a.hash === remoteAtt.hash)) {
            continue;
          }
          try {
            const bytes = await runDriveOpWithRefresh(set, get, (tk) =>
              pullBlobFromDrive(tk, remoteAtt.hash, cleanPass)
            );
            const staleInBlob = abortIfStale(
              expectedWsId,
              startGen,
              startResetAt,
              "Workspace changed or reset during sync; aborted pull."
            );
            if (staleInBlob) return staleInBlob;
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
              downloadedRemoteAttachments.unshift({
                ...saved,
                ...(remoteAtt.pinned !== undefined ? { pinned: remoteAtt.pinned } : {}),
                ...(remoteAtt.pinUpdatedAt !== undefined
                  ? { pinUpdatedAt: remoteAtt.pinUpdatedAt }
                  : {}),
              });
            } else {
              await idbSaveAttachmentAtExactPath(expectedWsId, remoteAtt, bytes);
              downloadedRemoteAttachments.unshift(remoteAtt);
            }
            const staleAfterBlobSave = abortIfStale(
              expectedWsId,
              startGen,
              startResetAt,
              "Workspace changed or reset during sync; aborted pull."
            );
            if (staleAfterBlobSave) return staleAfterBlobSave;
            existingHashes.add(remoteAtt.hash);
            pulledBlobs++;
          } catch {
            failedBlobs++;
          }
        }
      }

      const staleAfterBlobs = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleAfterBlobs) return staleAfterBlobs;

      const preDiskState = get();
      const preDiskNoteById = new Map(preDiskState.notes.map((n) => [n.id, n]));
      const preDiskDeleted = { ...preDiskState.deletedNotes };
      const preDiskBoards = preDiskState.canvasBoards;
      const preDiskCollections = preDiskState.savedCollections;
      const preDiskFolderSet = new Set(preDiskState.folders);
      const preDiskActiveBoardId = preDiskState.activeCanvasBoardId;

      const latestResetAt = Math.max(preDiskState.resetAt ?? 0, remoteResetAt);
      const mergedDeleted: Record<string, number> = { ...preDiskState.deletedNotes };
      if (!remoteIsPreLocalReset && payload.deletedNotes) {
        for (const [id, ts] of Object.entries(payload.deletedNotes)) {
          mergedDeleted[id] = Math.max(mergedDeleted[id] ?? 0, ts);
        }
      }

      const localNotesForMerge = remoteOverridesLocalReset
        ? preDiskState.notes.filter((n) => n.updatedAt > remoteResetAt)
        : preDiskState.notes;
      const remoteNotesForMerge = remoteIsPreLocalReset ? [] : payload.notes;
      const remoteNoteById = new Map(remoteNotesForMerge.map((n) => [n.id, n]));

      const { merged: rawMerged, conflictCount } = mergeNotesSafely(
        localNotesForMerge,
        remoteNotesForMerge,
        preDiskState.sync.lastSyncedAt,
        mergedDeleted,
        effectiveResetAt > 0 ? effectiveResetAt : null
      );
      const merged = rawMerged.filter((n) => {
        if (remoteOverridesLocalReset && n.updatedAt <= remoteResetAt) {
          return false;
        }
        const rDel = remoteIsPreLocalReset ? undefined : payload.deletedNotes?.[n.id];
        if (!rDel) return true;
        const localChangedAfterSync =
          (preDiskState.sync.lastSyncedAt ?? 0) > 0 &&
          n.updatedAt > (preDiskState.sync.lastSyncedAt ?? 0);
        return localChangedAfterSync || n.updatedAt > rDel;
      });

      const eligibleLocalBoards = remoteOverridesLocalReset
        ? preDiskState.canvasBoards.filter((lb) => (lb.updatedAt ?? 0) > remoteResetAt)
        : preDiskState.canvasBoards;
      const eligibleRemoteBoards = remoteIsPreLocalReset
        ? []
        : (payload.canvasBoards ?? []).filter((rb) => (rb.updatedAt ?? 0) > latestResetAt);
      const rawNextBoards = mergeCanvasBoardsSafely(eligibleLocalBoards, eligibleRemoteBoards);
      const nextBoards =
        rawNextBoards.length > 0 ? rawNextBoards : [makeDefaultBoard("board_main")];
      const preferredBoardId = nextBoards.some((b) => b.id === preDiskState.activeCanvasBoardId)
        ? preDiskState.activeCanvasBoardId
        : remoteIsPreLocalReset
        ? nextBoards[0]?.id
        : payload.activeCanvasBoardId ?? nextBoards[0]?.id;
      const activeBoard =
        nextBoards.find((b) => b.id === preferredBoardId) ?? nextBoards[0];
      const nextCollections = remoteIsPreLocalReset
        ? preDiskState.savedCollections
        : remoteOverridesLocalReset
        ? payload.savedCollections && payload.savedCollections.length > 0
          ? payload.savedCollections
          : makeDefaultCollections()
        : mergeCollectionsSafely(preDiskState.savedCollections, payload.savedCollections);
      const nextFolders = remoteIsPreLocalReset
        ? expandFolderAncestors([...preDiskState.folders, ...merged.map((n) => n.folder)])
        : remoteOverridesLocalReset
        ? expandFolderAncestors([
            ...(payload.folders ?? ["Inbox"]),
            ...merged.map((n) => n.folder),
          ])
        : expandFolderAncestors([
            ...preDiskState.folders,
            ...(payload.folders ?? []),
            ...merged.map((n) => n.folder),
          ]);

      if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        const mergedIds = new Set(merged.map((n) => n.id));
        for (const oldNote of preDiskState.notes) {
          if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
          if (!mergedIds.has(oldNote.id)) {
            const rel =
              noteDiskPathMap.get(oldNote.id) ??
              computeNoteRelPath(oldNote.folder, oldNote.title);
            noteDiskPathMap.delete(oldNote.id);
            await deleteDiskNote(diskPath, rel).catch(() => {});
          }
        }
        for (const note of merged) {
          if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
          const prevRel = noteDiskPathMap.get(note.id);
          const rel = await saveDiskNote(diskPath, note, prevRel);
          if (!isStaleSyncContext(expectedWsId, startGen, startResetAt)) {
            noteDiskPathMap.set(note.id, rel);
          }
        }
        const staleInDisk = abortIfStale(
          expectedWsId,
          startGen,
          startResetAt,
          "Workspace changed or reset during sync; aborted pull."
        );
        if (staleInDisk) return staleInDisk;
        await saveDiskBoards(diskPath, nextBoards).catch(() => {});
        await saveDiskCollections(diskPath, nextCollections).catch(() => {});
      }

      const staleBeforeMeta = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleBeforeMeta) return staleBeforeMeta;

      if (remote.modifiedTime) {
        lastRemoteModifiedByWs.set(expectedWsId, remote.modifiedTime);
      }

      const syncedAt = Date.now();
      const updatedWsList = preDiskState.workspaces.map((w) =>
        w.id === expectedWsId
          ? {
              ...w,
              lastSyncedAt: syncedAt,
              deletedNotes: mergedDeleted,
              resetAt: latestResetAt > 0 ? latestResetAt : null,
            }
          : w
      );
      const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
      if (updatedWsRecord) {
        if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch(() => {});
          const staleAfterWsMeta = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted pull."
          );
          if (staleAfterWsMeta) return staleAfterWsMeta;
          await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
        } else {
          await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
        }
      }

      const staleBeforeCommit = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleBeforeCommit) return staleBeforeCommit;

      let committedNotesCount = merged.length;
      set((s) => {
        const finalDeleted = mergeDeletedNotesMaps(mergedDeleted, s.deletedNotes);
        const sNoteById = new Map(s.notes.map((n) => [n.id, n]));
        const mergedById = new Map(merged.map((n) => [n.id, n]));
        let phaseCMutation = false;

        for (const [id] of preDiskNoteById.entries()) {
          if (!sNoteById.has(id)) {
            mergedById.delete(id);
            phaseCMutation = true;
          }
        }
        for (const [id, delTs] of Object.entries(s.deletedNotes)) {
          if (!sNoteById.has(id) && delTs > (preDiskDeleted[id] ?? 0)) {
            mergedById.delete(id);
            phaseCMutation = true;
          }
        }
        for (const cur of s.notes) {
          const snap = preDiskNoteById.get(cur.id);
          if (!snap || !areNotesEqual(snap, cur)) {
            phaseCMutation = true;
            const preCommitMerged = mergedById.get(cur.id);
            const remoteNote = remoteNoteById.get(cur.id);
            if (
              preCommitMerged &&
              snap &&
              remoteNote &&
              !areNotesEqual(preCommitMerged, snap) &&
              !areNotesEqual(preCommitMerged, cur)
            ) {
              const remerged = mergeNotesSafely(
                [cur],
                [remoteNote],
                preDiskState.sync.lastSyncedAt,
                finalDeleted,
                latestResetAt > 0 ? latestResetAt : null
              );
              for (const rn of remerged.merged) {
                mergedById.set(rn.id, rn);
              }
            } else {
              mergedById.set(cur.id, cur);
            }
            if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
              scheduleDiskNoteSave(diskPath, cur, {
                workspaceId: expectedWsId,
                getContext: get,
              });
            }
          }
        }
        const finalNotes = Array.from(mergedById.values());
        committedNotesCount = finalNotes.length;

        const boardRec = reconcileConcurrentBoards(nextBoards, preDiskBoards, s.canvasBoards);
        if (boardRec.mutated) {
          phaseCMutation = true;
          if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
            scheduleDiskBoardsSave(
              diskPath,
              boardRec.boards,
              s.activeCanvasBoardId,
              { workspaceId: expectedWsId, getContext: get }
            );
          }
        }
        const finalActiveBoardId =
          s.activeCanvasBoardId !== preDiskActiveBoardId &&
          boardRec.boards.some((b) => b.id === s.activeCanvasBoardId)
            ? s.activeCanvasBoardId
            : boardRec.boards.some((b) => b.id === activeBoard?.id)
            ? activeBoard!.id
            : boardRec.boards[0]?.id ?? s.activeCanvasBoardId;
        const finalActiveBoard =
          boardRec.boards.find((b) => b.id === finalActiveBoardId) ?? boardRec.boards[0];

        const colRec = reconcileConcurrentCollections(
          nextCollections,
          preDiskCollections,
          s.savedCollections
        );
        if (colRec.mutated) {
          phaseCMutation = true;
          if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
            scheduleDiskCollectionsSave(diskPath, colRec.collections, {
              workspaceId: expectedWsId,
              getContext: get,
            });
          }
        }

        const sFolderSet = new Set(s.folders);
        const addedPhaseCFolders = s.folders.filter((f) => !preDiskFolderSet.has(f));
        const removedPhaseCFolders = new Set(
          preDiskState.folders.filter((f) => !sFolderSet.has(f))
        );
        if (addedPhaseCFolders.length > 0 || removedPhaseCFolders.size > 0) {
          phaseCMutation = true;
        }
        const finalFolders = expandFolderAncestors([
          ...nextFolders.filter((f) => !removedPhaseCFolders.has(f)),
          ...addedPhaseCFolders,
          ...finalNotes.map((n) => n.folder),
        ]);

        const liveLocalAttachments = remoteOverridesLocalReset
          ? s.attachments.filter((a) => a.createdAt > remoteResetAt)
          : s.attachments;
        const livePaths = new Set(liveLocalAttachments.map((a) => a.relPath));
        const liveHashes = new Set(liveLocalAttachments.map((a) => a.hash));
        const combinedAttachments = [...liveLocalAttachments];
        for (const dlAtt of downloadedRemoteAttachments) {
          if (
            !livePaths.has(dlAtt.relPath) &&
            !liveHashes.has(dlAtt.hash) &&
            !prePruneAttPathSet.has(dlAtt.relPath)
          ) {
            combinedAttachments.unshift(dlAtt);
            livePaths.add(dlAtt.relPath);
            liveHashes.add(dlAtt.hash);
          }
        }
        const finalAttachments = remoteIsPreLocalReset
          ? combinedAttachments
          : mergeAttachmentPins(combinedAttachments, payload.attachments);

        const concurrentDeltas = Math.max(0, s.sync.pendingDeltas - startPendingDeltas);
        const hasConcurrentLocalEdits = concurrentDeltas > 0 || phaseCMutation;
        const remainingDeltas = hasConcurrentLocalEdits ? Math.max(1, concurrentDeltas) : 0;

        const liveFinal = selectLiveNotes(finalNotes);
        const keepActiveNote = liveFinal.some((n) => n.id === s.activeNoteId);
        const nextActiveNoteId = keepActiveNote
          ? s.activeNoteId
          : liveFinal[0]?.id ?? finalNotes[0]?.id ?? "";

        const nextWsList = updatedWsList.map((w) =>
          w.id === expectedWsId ? { ...w, deletedNotes: finalDeleted } : w
        );

        return {
          workspaces: nextWsList,
          notes: finalNotes,
          deletedNotes: finalDeleted,
          resetAt: latestResetAt > 0 ? latestResetAt : null,
          folders: finalFolders,
          attachments: finalAttachments,
          canvasBoards: boardRec.boards,
          activeCanvasBoardId: finalActiveBoardId,
          canvasNodes:
            finalActiveBoard?.nodes ??
            (remoteIsPreLocalReset ? s.canvasNodes : payload.canvasNodes ?? s.canvasNodes),
          canvasEdges:
            finalActiveBoard?.edges ??
            (remoteIsPreLocalReset ? s.canvasEdges : payload.canvasEdges ?? s.canvasEdges),
          savedCollections: colRec.collections,
          activeNoteId: nextActiveNoteId,
          sync: {
            ...s.sync,
            status: remainingDeltas > 0 ? "local" : "synced",
            pendingDeltas: remainingDeltas,
            lastSyncedAt: syncedAt,
            googleConnected: true,
            passphraseConfigured: hasPass,
            remoteEncrypted: remote.encrypted,
            passphraseRequired: false,
            lastError: undefined,
          },
        };
      });
      await persistMergedAttachmentPins(
        expectedWsId,
        diskPath,
        activeWs?.storageKind,
        get().attachments
      );
      if (isStaleSyncContext(expectedWsId, startGen, latestResetAt)) {
        return {
          ok: false,
          message: "Workspace changed or reset during sync; aborted pull.",
        };
      }
      persistActiveWorkspaceSnapshot(get());
      if (get().sync.pendingDeltas > 0 && canAutoSync(get())) {
        scheduleAutoPush(get, 1500);
      }

      const extras = [
        pulledBlobs > 0 ? `${pulledBlobs} media file(s)` : "",
        conflictCount > 0 ? `${conflictCount} conflict copy(ies) preserved` : "",
        failedBlobs > 0 ? `${failedBlobs} attachment(s) failed` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return {
        ok: true,
        message: `Merged ${committedNotesCount} notes from Google Drive${extras ? ` (${extras})` : ""}.`,
      };
    } catch (err) {
      const staleOnErr = abortIfStale(
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleOnErr) return staleOnErr;
      const msg = err instanceof Error ? err.message : "Decryption or Drive pull failed";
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
  }

  return {
    setOffline: (offline) => {
      if (offline) {
        cancelAutoPushTimer();
        clearAutoPushQueued();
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
        clearAutoPushQueued();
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
          scheduleAutoPush(get, 500);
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
            ? cleanToken.length > 10 || s.sync.googleConnected
            : cleanToken.length > 10,
          passphraseConfigured: cleanPass.length >= 6,
          passphraseRequired: false,
          lastError: undefined,
        },
      }));
      if (canAutoSync(get()) && get().sync.pendingDeltas > 0) {
        scheduleAutoPush(get, 500);
      }
    },

    disconnectGoogleDrive: () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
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
      const entryWsId = start.activeWorkspaceId;
      const entryGen = getWorkspaceGen();
      return runSerializedSync("manual", get, async () => {
        const startState = get();
        if (startState.activeWorkspaceId !== entryWsId || getWorkspaceGen() !== entryGen) {
          return { ok: false, message: "Workspace changed or reset during sync; aborted." };
        }
        const expectedWsId = startState.activeWorkspaceId;
        const startGen = getWorkspaceGen();
        const startResetAt = startState.resetAt ?? 0;
        set((s) => ({ sync: { ...s.sync, status: "syncing", lastError: undefined } }));
        try {
          const activeWs = get().workspaces.find((w) => w.id === expectedWsId);
          const remote = await runDriveOpWithRefresh(set, get, (tk) =>
            pullVaultFromDrive<SyncPayload>(tk, currentPass, expectedWsId)
          );
          const staleAfterPull = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleAfterPull) return staleAfterPull;

          const latestState = get();
          const {
            localResetAt,
            remoteResetAt,
            effectiveResetAt,
            remoteIsPreLocalReset,
            remoteOverridesLocalReset,
          } = resolveResetMergePolicy(latestState.resetAt, remote?.payload?.resetAt);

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

          if (remote?.payload && Array.isArray(remote.payload.notes)) {
            if (!remoteIsPreLocalReset && remote.payload.deletedNotes) {
              for (const [id, ts] of Object.entries(remote.payload.deletedNotes)) {
                pushDeleted[id] = Math.max(pushDeleted[id] ?? 0, ts);
              }
            }
            const remoteNotesForMerge = remoteIsPreLocalReset ? [] : remote.payload.notes;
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
                : remote.payload.deletedNotes?.[n.id];
              if (!rDel) return true;
              const localChangedAfterSync =
                (latestState.sync.lastSyncedAt ?? 0) > 0 &&
                n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
              return localChangedAfterSync || n.updatedAt > rDel;
            });
            const eligibleRemoteBoards = remoteIsPreLocalReset
              ? []
              : (remote.payload.canvasBoards ?? []).filter(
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
                remote.payload.savedCollections && remote.payload.savedCollections.length > 0
                  ? remote.payload.savedCollections
                  : makeDefaultCollections();
              pushFolders = expandFolderAncestors([
                ...(remote.payload.folders ?? ["Inbox"]),
                ...pushNotes.map((n) => n.folder),
              ]);
            } else {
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
          }

          const diskPath = latestState.diskVaultPath;
          const keptAttachments = await prunePreResetAttachments(
            expectedWsId,
            diskPath,
            activeWs?.storageKind,
            latestState.attachments,
            remoteResetAt,
            localResetAt,
            () => isStaleSyncContext(expectedWsId, startGen, startResetAt)
          );
          const staleAfterPrune = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleAfterPrune) return staleAfterPrune;

          for (const att of keptAttachments) {
            if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
            let bytes: Uint8Array | null = null;
            if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
              bytes = await readDiskAttachmentBytes(diskPath, att.relPath).catch(() => null);
            } else {
              const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath).catch(() => null);
              if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
            }
            if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
            if (bytes) {
              await runDriveOpWithRefresh(set, get, (tk) =>
                pushBlobToDrive(tk, att.hash, bytes!, "", { forceOverwrite: true })
              );
              if (isStaleSyncContext(expectedWsId, startGen, startResetAt)) break;
            }
          }

          const staleAfterBlobs = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleAfterBlobs) return staleAfterBlobs;

          const mergedAttachments = remoteIsPreLocalReset
            ? keptAttachments
            : mergeAttachmentPins(keptAttachments, remote?.payload?.attachments);

          const activeBoard =
            pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
          const syncedAt = Date.now();
          const payload: SyncPayload = {
            workspaceId: expectedWsId,
            notes: pushNotes,
            folders: pushFolders,
            deletedNotes: pushDeleted,
            resetAt: effectiveResetAt > 0 ? effectiveResetAt : null,
            canvasBoards: pushBoards,
            activeCanvasBoardId: activeBoard?.id ?? pushActiveBoardId,
            canvasNodes: activeBoard?.nodes ?? latestState.canvasNodes,
            canvasEdges: activeBoard?.edges ?? latestState.canvasEdges,
            savedCollections: pushCollections,
            attachments: mergedAttachments,
            exportedAt: syncedAt,
          };
          const envelope = await packVaultEnvelope(payload, "");
          const staleBeforeUpload = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleBeforeUpload) return staleBeforeUpload;

          const pushed = await runDriveOpWithRefresh(set, get, (tk) =>
            pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
          );
          const staleAfterUpload = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleAfterUpload) return staleAfterUpload;

          if (pushed.modifiedTime) {
            lastRemoteModifiedByWs.set(expectedWsId, pushed.modifiedTime);
          }
          setLastPushedPassphraseValue("");

          const updatedWsList = activeWs
            ? latestState.workspaces.map((w) =>
                w.id === expectedWsId
                  ? {
                      ...w,
                      lastSyncedAt: syncedAt,
                      deletedNotes: pushDeleted,
                      resetAt: effectiveResetAt > 0 ? effectiveResetAt : null,
                    }
                  : w
              )
            : latestState.workspaces;
          const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
          if (updatedWsRecord) {
            if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
              await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch(() => {});
              const staleAfterMetaSave = abortIfStale(
                expectedWsId,
                startGen,
                startResetAt,
                "Workspace changed or reset during sync; aborted."
              );
              if (staleAfterMetaSave) return staleAfterMetaSave;
              await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
            } else {
              await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
            }
          }

          const staleBeforeCommit = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleBeforeCommit) return staleBeforeCommit;

          set((s) => ({
            workspaces: updatedWsList,
            notes: pushNotes,
            deletedNotes: pushDeleted,
            resetAt: effectiveResetAt > 0 ? effectiveResetAt : null,
            attachments: mergeAttachmentPins(
              remoteOverridesLocalReset
                ? s.attachments.filter((a) => a.createdAt > remoteResetAt)
                : s.attachments,
              mergedAttachments
            ),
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
          await persistMergedAttachmentPins(
            expectedWsId,
            diskPath,
            activeWs?.storageKind,
            get().attachments
          );
          if (isStaleSyncContext(expectedWsId, startGen, effectiveResetAt)) {
            return { ok: false, message: "Workspace changed or reset during sync; aborted." };
          }
          persistActiveWorkspaceSnapshot(get());
          return {
            ok: true,
            message: "Password removed. Automatic Google Drive sync is active.",
          };
        } catch (err) {
          const staleOnErr = abortIfStale(
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted."
          );
          if (staleOnErr) return staleOnErr;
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
      return runSerializedSync("manual", get, () => executePushToGoogleDrive());
    },

    pullFromGoogleDrive: async () => {
      return runSerializedSync("manual", get, () => executePullFromGoogleDrive());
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
      return runSerializedSync(mode, get, async () => {
        const cur = get();
        if (cur.sync.offline) {
          return { ok: false, message: "Offline mode is enabled.", skipped: true };
        }
        const wsId = cur.activeWorkspaceId;
        const startGen = getWorkspaceGen();
        const startResetAt = cur.resetAt ?? 0;
        if (cur.sync.pendingDeltas > 0) {
          return executePushToGoogleDrive();
        }

        lastSyncCheckByWs.set(wsId, Date.now());
        try {
          const meta = await runDriveOpWithRefresh(set, get, (tk) =>
            getRemoteWorkspaceSyncMeta(tk, wsId)
          );
          if (isStaleSyncContext(wsId, startGen, startResetAt)) {
            return { ok: false, message: "Workspace changed or reset during sync.", skipped: true };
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
          if (isStaleSyncContext(wsId, startGen, startResetAt)) {
            return { ok: false, message: "Workspace changed or reset during sync.", skipped: true };
          }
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
        resetAt,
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
        resetAt,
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
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      bumpWorkspaceGen();
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const expectedGen = getWorkspaceGen();
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      const nextBoards = dedupeCanvasBoards(
        payload.canvasBoards && payload.canvasBoards.length > 0
          ? payload.canvasBoards
          : state.canvasBoards
      );
      const activeBoard =
        nextBoards.find((b) => b.id === payload.activeCanvasBoardId) ?? nextBoards[0];
      const nextCollections = payload.savedCollections ?? state.savedCollections;
      const nextFolders = expandFolderAncestors([
        ...(payload.folders ?? []),
        ...payload.notes.map((n) => n.folder),
      ]);

      const backupByPath = new Map((payload.attachments ?? []).map((a) => [a.relPath, a]));
      const backupByHash = new Map((payload.attachments ?? []).map((a) => [a.hash, a]));
      const restoreTs = Date.now();
      const nextAttachments = state.attachments.map((att) => {
        const b = backupByPath.get(att.relPath) ?? (att.hash ? backupByHash.get(att.hash) : undefined);
        if (!b) return att;
        return {
          ...att,
          pinned: Boolean(b.pinned),
          pinUpdatedAt:
            typeof b.pinUpdatedAt === "number" && Number.isFinite(b.pinUpdatedAt)
              ? Math.max(b.pinUpdatedAt, restoreTs)
              : restoreTs,
        };
      });

      if (state.diskVaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const oldNote of state.notes) {
          if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
          const rel = noteDiskPathMap.get(oldNote.id) ?? computeNoteRelPath(oldNote.folder, oldNote.title);
          noteDiskPathMap.delete(oldNote.id);
          await deleteDiskNote(state.diskVaultPath, rel).catch(() => {});
        }
        for (const importedNote of payload.notes) {
          if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
          const rel = await saveDiskNote(state.diskVaultPath, importedNote);
          noteDiskPathMap.set(importedNote.id, rel);
        }
        if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
        await saveDiskBoards(state.diskVaultPath, nextBoards).catch(() => {});
        await saveDiskCollections(state.diskVaultPath, nextCollections).catch(() => {});
      }

      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
      set((s) => ({
        notes: payload.notes,
        deletedNotes: payload.deletedNotes ?? {},
        resetAt: payload.resetAt ?? null,
        folders: nextFolders,
        attachments: nextAttachments,
        canvasBoards: nextBoards,
        activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
        canvasNodes: activeBoard?.nodes ?? payload.canvasNodes ?? s.canvasNodes,
        canvasEdges: activeBoard?.edges ?? payload.canvasEdges ?? s.canvasEdges,
        savedCollections: nextCollections,
        activeNoteId: selectLiveNotes(payload.notes)[0]?.id ?? payload.notes[0].id,
      }));
      await persistMergedAttachmentPins(
        expectedWsId,
        state.diskVaultPath,
        activeWs?.storageKind,
        nextAttachments
      );
      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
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
        scheduleAutoPush(get, 3000);
      }
    },
  };
}
