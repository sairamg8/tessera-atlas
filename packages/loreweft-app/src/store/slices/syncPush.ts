import { atlasBus } from "@atlas/shared";
import {
  computeNoteContentDigest,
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
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeCanvasBoardsSafely,
  mergeCollectionsSafely,
  resolveResetMergePolicy,
} from "../vaultHelpers.ts";
import {
  getWorkspaceGen,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  reportSaveError,
} from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import {
  canAutoSync,
  getLastPushedPassphraseValue,
  lastRemoteModifiedByWs,
  runDriveOpWithRefresh,
  scheduleAutoPush,
  setLastPushedPassphraseValue,
} from "./syncHelpers.ts";
import {
  abortIfStale,
  isStaleSyncContext,
  persistMergedAttachmentPins,
  prunePreResetAttachments,
} from "./syncReconcile.ts";
import { syncWorkspaceRegistryWithDrive } from "./syncWorkspaceRegistry.ts";

export async function executePushToGoogleDrive(
  set: VaultSet,
  get: VaultGet,
  opts?: { skipRegistrySync?: boolean }
): Promise<{ ok: boolean; message: string }> {
  const startState = get();
  const expectedWsId = startState.activeWorkspaceId;
  const startGen = getWorkspaceGen();
  const startResetAt = startState.resetAt ?? 0;
  const { workspaces, vaultPassphrase, sync } = startState;
  if (sync.offline) {
    return { ok: false, message: "No internet connection — changes are saved locally and will sync automatically when back online." };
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
    const wsName = activeWs?.name ?? expectedWsId;
    atlasBus.setSyncProgress("knowledge", {
      phase: "Pulling remote snapshot",
      currentItem: wsName,
    });
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: "info",
      message: `Pulling remote snapshot before push for "${wsName}"`,
    });
    let remote = await runDriveOpWithRefresh(set, get, (tk) =>
      pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
    );
    const staleAfterPull = abortIfStale(
      set,
      get,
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
    const buildMergeInputs = (
      currentRemote: Awaited<ReturnType<typeof pullVaultFromDrive<SyncPayload>>>
    ) => {
      const policy = resolveResetMergePolicy(latestState.resetAt, currentRemote?.payload?.resetAt);
      let notes = policy.remoteOverridesLocalReset
        ? latestState.notes.filter((n) => n.updatedAt > policy.remoteResetAt)
        : latestState.notes;
      let boards = policy.remoteOverridesLocalReset
        ? latestState.canvasBoards.filter((lb) => (lb.updatedAt ?? 0) > policy.remoteResetAt)
        : latestState.canvasBoards;
      const activeBoardId = latestState.activeCanvasBoardId;
      let collections = latestState.savedCollections;
      let folders = latestState.folders;
      const deleted: Record<string, number> = { ...latestState.deletedNotes };
      let conflictCount = 0;
      let conflicts: import("../../lib/gdriveMerge.ts").NoteSyncConflict[] = [];

      if (currentRemote?.payload && Array.isArray(currentRemote.payload.notes)) {
        if (!policy.remoteIsPreLocalReset && currentRemote.payload.deletedNotes) {
          for (const [id, ts] of Object.entries(currentRemote.payload.deletedNotes)) {
            deleted[id] = Math.max(deleted[id] ?? 0, ts);
          }
        }
        const remoteNotesForMerge = policy.remoteIsPreLocalReset ? [] : currentRemote.payload.notes;
        const res = mergeNotesSafely(
          notes,
          remoteNotesForMerge,
          latestState.sync.lastSyncedAt,
          deleted,
          policy.effectiveResetAt > 0 ? policy.effectiveResetAt : null,
          activeWs?.baseNoteHashes ?? {}
        );
        notes = res.merged.filter((n) => {
          if (policy.remoteOverridesLocalReset && n.updatedAt <= policy.remoteResetAt) {
            return false;
          }
          const rDel = policy.remoteIsPreLocalReset
            ? undefined
            : currentRemote.payload.deletedNotes?.[n.id];
          if (!rDel) return true;
          const localChangedAfterSync =
            (latestState.sync.lastSyncedAt ?? 0) > 0 &&
            n.updatedAt > (latestState.sync.lastSyncedAt ?? 0);
          return localChangedAfterSync || n.updatedAt > rDel;
        });
        conflictCount = res.conflictCount;
        conflicts = res.conflicts;

        const eligibleRemoteBoards = policy.remoteIsPreLocalReset
          ? []
          : (currentRemote.payload.canvasBoards ?? []).filter(
              (rb) => (rb.updatedAt ?? 0) > policy.effectiveResetAt
            );
        boards = mergeCanvasBoardsSafely(boards, eligibleRemoteBoards);

        if (policy.remoteIsPreLocalReset) {
          collections = latestState.savedCollections;
          folders = expandFolderAncestors([
            ...latestState.folders,
            ...notes.map((n) => n.folder),
          ]);
        } else if (policy.remoteOverridesLocalReset) {
          collections =
            currentRemote.payload.savedCollections && currentRemote.payload.savedCollections.length > 0
              ? currentRemote.payload.savedCollections
              : makeDefaultCollections();
          folders = expandFolderAncestors([
            ...(currentRemote.payload.folders ?? ["Inbox"]),
            ...notes.map((n) => n.folder),
          ]);
        } else {
          collections = mergeCollectionsSafely(
            latestState.savedCollections,
            currentRemote.payload.savedCollections
          );
          folders = expandFolderAncestors([
            ...latestState.folders,
            ...(currentRemote.payload.folders ?? []),
            ...notes.map((n) => n.folder),
          ]);
        }
      }
      return {
        ...policy,
        pushNotes: notes,
        pushBoards: boards,
        pushActiveBoardId: activeBoardId,
        pushCollections: collections,
        pushFolders: folders,
        pushDeleted: deleted,
        mergedConflictCount: conflictCount,
        mergedConflicts: conflicts,
      };
    };

    let mergeResult = buildMergeInputs(remote);
    const {
      localResetAt,
      remoteResetAt,
      pushNotes: initialPushNotes,
      pushActiveBoardId,
    } = mergeResult;
    let pushNotes = mergeResult.pushNotes;
    let pushBoards = mergeResult.pushBoards;
    let pushCollections = mergeResult.pushCollections;
    let pushFolders = mergeResult.pushFolders;
    let pushDeleted = mergeResult.pushDeleted;
    let mergedConflictCount = mergeResult.mergedConflictCount;
    let mergedConflicts = mergeResult.mergedConflicts;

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
      () => isStaleSyncContext(get, expectedWsId, startGen, startResetAt)
    );
    const staleAfterPrune = abortIfStale(
      set,
      get,
      expectedWsId,
      startGen,
      startResetAt,
      "Workspace changed or reset during sync; aborted push."
    );
    if (staleAfterPrune) return staleAfterPrune;

    for (let i = 0; i < keptPushAttachments.length; i++) {
      const att = keptPushAttachments[i];
      if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
      const attLabel = att.fileName || att.relPath;
      atlasBus.setSyncProgress("knowledge", {
        phase: "Uploading attachments",
        currentItem: attLabel,
        processed: i + 1,
        total: keptPushAttachments.length,
      });
      try {
        let bytes: Uint8Array | null = null;
        if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
          bytes = await readDiskAttachmentBytes(diskPath, att.relPath);
        } else {
          const blob = await idbGetAttachmentBlob(expectedWsId, att.relPath);
          if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
        }
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        if (bytes) {
          const res = await runDriveOpWithRefresh(set, get, (tk) =>
            pushBlobToDrive(tk, att.hash, bytes!, cleanPass, {
              forceOverwrite: encryptionModeChanged,
            })
          );
          if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
          if (!res.skipped) {
            uploadedBlobs++;
            atlasBus.appendSyncLog({
              source: "knowledge",
              level: "item",
              message: `↑ Uploaded attachment "${attLabel}"`,
            });
          }
        }
      } catch (attErr) {
        failedBlobs++;
        atlasBus.appendSyncLog({
          source: "knowledge",
          level: "error",
          message: `Attachment upload failed: "${attLabel}"`,
          detail: attErr instanceof Error ? attErr.message : String(attErr),
        });
      }
    }

    const staleAfterBlobs = abortIfStale(
      set,
      get,
      expectedWsId,
      startGen,
      startResetAt,
      "Workspace changed or reset during sync; aborted push."
    );
    if (staleAfterBlobs) return staleAfterBlobs;

    const prePackState = get();
    let prePackPolicy = resolveResetMergePolicy(
      prePackState.resetAt,
      remote?.payload?.resetAt
    );
    let prePackResetAt = prePackPolicy.effectiveResetAt;
    let prePackRemoteIsPreLocalReset = prePackPolicy.remoteIsPreLocalReset;
    const prePackAttachments = prePackPolicy.remoteOverridesLocalReset
      ? prePackState.attachments.filter((a) => a.createdAt > prePackPolicy.remoteResetAt)
      : prePackState.attachments;
    let mergedAttachments = prePackRemoteIsPreLocalReset
      ? prePackAttachments
      : mergeAttachmentPins(prePackAttachments, remote?.payload?.attachments);

    let syncedAt = Date.now();
    let pushed: { fileId: string; modifiedTime: string | null; conflict?: boolean } | null = null;

    for (let pushAttempt = 0; pushAttempt < 3; pushAttempt++) {
      if (pushAttempt > 0) {
        remote = await runDriveOpWithRefresh(set, get, (tk) =>
          pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
        );
        const staleRetry = abortIfStale(
          set,
          get,
          expectedWsId,
          startGen,
          startResetAt,
          "Workspace changed or reset during sync; aborted push."
        );
        if (staleRetry) return staleRetry;
        mergeResult = buildMergeInputs(remote);
        pushNotes = mergeResult.pushNotes;
        pushBoards = mergeResult.pushBoards;
        pushCollections = mergeResult.pushCollections;
        pushFolders = mergeResult.pushFolders;
        pushDeleted = mergeResult.pushDeleted;
        mergedConflictCount = mergeResult.mergedConflictCount;
        mergedConflicts = mergeResult.mergedConflicts;
        prePackPolicy = resolveResetMergePolicy(prePackState.resetAt, remote?.payload?.resetAt);
        prePackResetAt = prePackPolicy.effectiveResetAt;
        prePackRemoteIsPreLocalReset = prePackPolicy.remoteIsPreLocalReset;
        mergedAttachments = prePackRemoteIsPreLocalReset
          ? prePackAttachments
          : mergeAttachmentPins(prePackAttachments, remote?.payload?.attachments);
      }

      const activeBoard =
        pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
      syncedAt = Date.now();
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
        set,
        get,
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleBeforeUpload) return staleBeforeUpload;

      atlasBus.setSyncProgress("knowledge", {
        phase: "Uploading vault snapshot",
        currentItem: `${pushNotes.length} notes · ${pushBoards.length} boards`,
      });
      atlasBus.appendSyncLog({
        source: "knowledge",
        level: "item",
        message: `↑ Uploading vault snapshot (${pushNotes.length} notes, ${pushBoards.length} canvas boards)`,
      });
      pushed = await runDriveOpWithRefresh(set, get, (tk) =>
        pushVaultSnapshotToDrive(tk, envelope, expectedWsId, {
          expectedEtag: remote?.etag ?? null,
          expectedRevId: remote?.revId ?? remote?.modifiedTime ?? null,
        })
      );
      const staleAfterUpload = abortIfStale(
        set,
        get,
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleAfterUpload) return staleAfterUpload;

      if (!pushed.conflict) {
        break;
      }
    }

    if (!pushed || pushed.conflict) {
      set((s) => ({
        sync: {
          ...s.sync,
          status: "error",
          lastError: "Google Drive snapshot updated concurrently; please retry push.",
        },
      }));
      return {
        ok: false,
        message: "Google Drive snapshot updated concurrently; please retry push.",
      };
    }
    const activeBoard =
      pushBoards.find((b) => b.id === pushActiveBoardId) ?? pushBoards[0];
    const _unusedInitial = initialPushNotes.length;
    void _unusedInitial;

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
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        const live = get().notes.find((n) => n.id === note.id);
        if (live && live.updatedAt > note.updatedAt) {
          continue;
        }
        const prevRel = noteDiskPathMap.get(note.id);
        const rel = await saveDiskNote(diskPath, note, prevRel);
        if (!isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) {
          noteDiskPathMap.set(note.id, rel);
        }
      }
      const staleInDisk = abortIfStale(
        set,
        get,
        expectedWsId,
        startGen,
        startResetAt,
        "Workspace changed or reset during sync; aborted push."
      );
      if (staleInDisk) return staleInDisk;
      await saveDiskBoards(diskPath, pushBoards).catch((err) => reportSaveError("boards", err));
      await saveDiskCollections(diskPath, pushCollections).catch((err) => reportSaveError("collections", err));
    }

    const staleBeforeMeta = abortIfStale(
      set,
      get,
      expectedWsId,
      startGen,
      startResetAt,
      "Workspace changed or reset during sync; aborted push."
    );
    if (staleBeforeMeta) return staleBeforeMeta;

    const pushedConflictIds = new Set(mergedConflicts.map((c) => c.noteId));
    const pushedBaseHashes: Record<string, string> = {};
    for (const note of pushNotes) {
      if (pushedConflictIds.has(note.id)) {
        const prevBase = activeWs?.baseNoteHashes?.[note.id];
        if (prevBase) pushedBaseHashes[note.id] = prevBase;
      } else {
        pushedBaseHashes[note.id] = computeNoteContentDigest(note);
      }
    }
    const updatedWsList = activeWs
      ? prePackState.workspaces.map((w) =>
          w.id === expectedWsId
            ? {
                ...w,
                lastSyncedAt: syncedAt,
                pendingDeltas: 0,
                deletedNotes: pushDeleted,
                baseNoteHashes: pushedBaseHashes,
                resetAt: prePackResetAt > 0 ? prePackResetAt : null,
              }
            : w
        )
      : prePackState.workspaces;
    const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
    if (updatedWsRecord) {
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch((err) => reportSaveError("workspace-meta", err));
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
      "Workspace changed or reset during sync; aborted push."
    );
    if (staleBeforeCommit) return staleBeforeCommit;

    set((s) => {
      let remainingDeltas = Math.max(0, s.sync.pendingDeltas - snapshotDelta);
      const sNoteIds = new Set(s.notes.map((n) => n.id));
      const mergedById = new Map(pushNotes.map((n) => [n.id, n]));
      let concurrentNoteEdits = false;
      for (const prevId of snapshotNoteIds) {
        if (!sNoteIds.has(prevId) && (s.deletedNotes[prevId] ?? 0) >= (snapshotDeletedKeys[prevId] ?? 0)) {
          mergedById.delete(prevId);
          concurrentNoteEdits = true;
        }
      }
      for (const cur of s.notes) {
        if (prePackPolicy.remoteOverridesLocalReset && cur.updatedAt <= prePackPolicy.remoteResetAt) {
          continue;
        }
        const snapTs = snapshotNoteUpdatedAt.get(cur.id);
        if (snapTs === undefined || cur.updatedAt > snapTs) {
          mergedById.set(cur.id, cur);
          concurrentNoteEdits = true;
        }
      }
      if (concurrentNoteEdits && remainingDeltas === 0) {
        remainingDeltas = 1;
      }
      const finalNotes = concurrentNoteEdits || remainingDeltas > 0
        ? Array.from(mergedById.values())
        : pushNotes;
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
        workspaces: updatedWsList.map((w) =>
          w.id === expectedWsId ? { ...w, pendingDeltas: remainingDeltas } : w
        ),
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
        pendingNoteConflicts:
          mergedConflicts.length > 0
            ? Array.from(
                new Map(
                  [...s.pendingNoteConflicts, ...mergedConflicts].map((c) => [c.noteId, c])
                ).values()
              )
            : s.pendingNoteConflicts,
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
    if (isStaleSyncContext(get, expectedWsId, startGen, prePackResetAt)) {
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
      mergedConflictCount > 0 ? `${mergedConflictCount} conflict(s) need resolution` : "",
      failedBlobs > 0 ? `${failedBlobs} attachment upload(s) failed` : "",
    ]
      .filter(Boolean)
      .join(", ");
    const modeLabel = hasPass ? "Encrypted workspace" : "Workspace";
    const summaryMsg = `${modeLabel} "${activeWs?.name ?? expectedWsId}" synced to Drive${
      extras ? ` (${extras})` : ""
    }.`;
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: failedBlobs > 0 || mergedConflictCount > 0 ? "warn" : "success",
      message: summaryMsg,
    });
    if (!opts?.skipRegistrySync) {
      await syncWorkspaceRegistryWithDrive(set, get, { reason: "manual" });
    }
    return {
      ok: true,
      message: summaryMsg,
    };
  } catch (err) {
    const staleOnErr = abortIfStale(
      set,
      get,
      expectedWsId,
      startGen,
      startResetAt,
      "Workspace changed or reset during sync; aborted push."
    );
    if (staleOnErr) return staleOnErr;
    const msg = err instanceof Error ? err.message : "Google Drive push failed";
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: "error",
      message: "Knowledge push failed",
      detail: msg,
    });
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
  } finally {
    atlasBus.setSyncProgress("knowledge", null);
  }
}
