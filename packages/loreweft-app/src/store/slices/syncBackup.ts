import {
  decryptVaultPayload,
  encryptVaultPayload,
  type EncryptedEnvelope,
  mergeNotesSafely,
  packVaultEnvelope,
  PassphraseRequiredError,
  pullVaultFromDrive,
  pushBlobToDrive,
  pushVaultSnapshotToDrive,
  WrongPassphraseError,
} from "../../lib/gdriveSync.ts";
import {
  idbGetAttachmentBlob,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage.ts";
import {
  computeNoteRelPath,
  deleteDiskNote,
  isDesktopRuntime,
  readDiskAttachmentBytes,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import { makeDefaultCollections } from "../vaultConstants.ts";
import {
  dedupeCanvasBoards,
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeCanvasBoardsSafely,
  mergeCollectionsSafely,
  resolveResetMergePolicy,
  selectLiveNotes,
} from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  reportSaveError,
} from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import {
  cancelAutoPushTimer,
  clearAutoPushQueued,
  lastRemoteModifiedByWs,
  runDriveOpWithRefresh,
  runSerializedSync,
  setLastPushedPassphraseValue,
} from "./syncHelpers.ts";
import {
  abortIfStale,
  isStaleSyncContext,
  persistMergedAttachmentPins,
  prunePreResetAttachments,
} from "./syncReconcile.ts";

export async function executeRemoveSyncPassphrase(
  set: VaultSet,
  get: VaultGet
): Promise<{ ok: boolean; message: string }> {
  const start = get();
  if (start.sync.offline) {
    return { ok: false, message: "No internet connection — changes are saved locally and will sync automatically when back online." };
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
        set,
        get,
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
        () => isStaleSyncContext(get, expectedWsId, startGen, startResetAt)
      );
      const staleAfterPrune = abortIfStale(
        set,
        get,
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted."
      );
      if (staleAfterPrune) return staleAfterPrune;

      for (const att of keptAttachments) {
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        let bytes: Uint8Array | null = null;
        if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
          bytes = await readDiskAttachmentBytes(diskPath, att.relPath).catch(() => null);
        } else {
          const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath).catch(() => null);
          if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
        }
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        if (bytes) {
          await runDriveOpWithRefresh(set, get, (tk) =>
            pushBlobToDrive(tk, att.hash, bytes!, "", { forceOverwrite: true })
          );
          if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        }
      }

      const staleAfterBlobs = abortIfStale(
        set,
        get,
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
        set,
        get,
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
        set,
        get,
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
          await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch((err) => reportSaveError("workspace-meta", err));
          const staleAfterMetaSave = abortIfStale(
            set,
            get,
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
        set,
        get,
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
      if (isStaleSyncContext(get, expectedWsId, startGen, effectiveResetAt)) {
        return { ok: false, message: "Workspace changed or reset during sync; aborted." };
      }
      persistActiveWorkspaceSnapshot(get());
      return {
        ok: true,
        message: "Password removed. Automatic Google Drive sync is active.",
      };
    } catch (err) {
      const staleOnErr = abortIfStale(
        set,
        get,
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
}

export async function executeExportEncryptedBackup(
  get: VaultGet,
  passphrase: string
): Promise<EncryptedEnvelope> {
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
}

export async function executeImportEncryptedBackup(
  set: VaultSet,
  get: VaultGet,
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<void> {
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
    await saveDiskBoards(state.diskVaultPath, nextBoards).catch((err) => reportSaveError("boards", err));
    await saveDiskCollections(state.diskVaultPath, nextCollections).catch((err) => reportSaveError("collections", err));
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
}
