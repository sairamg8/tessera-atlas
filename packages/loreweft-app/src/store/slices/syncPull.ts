import { atlasBus } from "@atlas/shared";
import {
  computeNoteContentDigest,
  mergeNotesSafely,
  PassphraseRequiredError,
  pullBlobFromDrive,
  pullVaultFromDrive,
  WrongPassphraseError,
} from "../../lib/gdriveSync.ts";
import {
  idbPutWorkspaceRecord,
  idbSaveAttachmentAtExactPath,
} from "../../lib/indexedDbStorage.ts";
import {
  computeNoteRelPath,
  deleteDiskNote,
  isDesktopRuntime,
  saveDiskAttachmentAtRelPath,
  saveDiskAttachmentBytes,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type { VaultAttachment } from "../../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import {
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeCanvasBoardsSafely,
  mergeCollectionsSafely,
  mergeDeletedNotesMaps,
  resolveResetMergePolicy,
  selectLiveNotes,
} from "../vaultHelpers.ts";
import {
  getWorkspaceGen,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  scheduleDiskBoardsSave,
  scheduleDiskCollectionsSave,
  reportSaveError,
  scheduleDiskNoteSave,
} from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import {
  canAutoSync,
  lastRemoteModifiedByWs,
  runDriveOpWithRefresh,
  scheduleAutoPush,
} from "./syncHelpers.ts";
import {
  abortIfStale,
  areNotesEqual,
  isStaleSyncContext,
  persistMergedAttachmentPins,
  prunePreResetAttachments,
  reconcileConcurrentBoards,
  reconcileConcurrentCollections,
} from "./syncReconcile.ts";
import { syncWorkspaceRegistryWithDrive } from "./syncWorkspaceRegistry.ts";

export async function executePullFromGoogleDrive(
  set: VaultSet,
  get: VaultGet,
  opts?: { skipRegistrySync?: boolean }
): Promise<{ ok: boolean; message: string }> {
  const startState = get();
  const expectedWsId = startState.activeWorkspaceId;
  const startGen = getWorkspaceGen();
  const startResetAt = startState.resetAt ?? 0;
  const startPendingDeltas = startState.sync.pendingDeltas;
  const { vaultPassphrase, sync } = startState;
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
    const startWsName = startState.workspaces.find((w) => w.id === expectedWsId)?.name ?? expectedWsId;
    atlasBus.setSyncProgress("knowledge", {
      phase: "Downloading vault snapshot",
      currentItem: startWsName,
    });
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: "info",
      message: `↓ Downloading vault snapshot for "${startWsName}"`,
    });
    const remote = await runDriveOpWithRefresh(set, get, (tk) =>
      pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
    );
    const staleAfterPull = abortIfStale(
      set,
      get,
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
      () => isStaleSyncContext(get, expectedWsId, startGen, startResetAt)
    );
    const staleAfterPrune = abortIfStale(
      set,
      get,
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
      const missingRemoteAtts = (payload.attachments ?? []).filter((remoteAtt) => {
        if (effectiveResetAt > 0 && remoteAtt.createdAt <= effectiveResetAt) return false;
        if (existingHashes.has(remoteAtt.hash) || get().attachments.some((a) => a.hash === remoteAtt.hash)) {
          return false;
        }
        return true;
      });
      for (let i = 0; i < missingRemoteAtts.length; i++) {
        const remoteAtt = missingRemoteAtts[i];
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        const attLabel = remoteAtt.fileName || remoteAtt.relPath;
        atlasBus.setSyncProgress("knowledge", {
          phase: "Downloading attachments",
          currentItem: attLabel,
          processed: i + 1,
          total: missingRemoteAtts.length,
        });
        try {
          const bytes = await runDriveOpWithRefresh(set, get, (tk) =>
            pullBlobFromDrive(tk, remoteAtt.hash, cleanPass)
          );
          const staleInBlob = abortIfStale(
            set,
            get,
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted pull."
          );
          if (staleInBlob) return staleInBlob;
          if (!bytes) continue;
          if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
            const saved = isSafeAttachmentRelPath(remoteAtt.relPath, attachmentsDir)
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
            set,
            get,
            expectedWsId,
            startGen,
            startResetAt,
            "Workspace changed or reset during sync; aborted pull."
          );
          if (staleAfterBlobSave) return staleAfterBlobSave;
          existingHashes.add(remoteAtt.hash);
          pulledBlobs++;
          atlasBus.appendSyncLog({
            source: "knowledge",
            level: "item",
            message: `↓ Downloaded attachment "${attLabel}"`,
          });
        } catch (attErr) {
          failedBlobs++;
          atlasBus.appendSyncLog({
            source: "knowledge",
            level: "error",
            message: `Attachment download failed: "${attLabel}"`,
            detail: attErr instanceof Error ? attErr.message : String(attErr),
          });
        }
      }
    }

    atlasBus.setSyncProgress("knowledge", {
      phase: "Merging notes & boards",
      currentItem: `${payload.notes.length} remote note(s)`,
    });

    const staleAfterBlobs = abortIfStale(
      set,
      get,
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

    const { merged: rawMerged, conflicts } = mergeNotesSafely(
      localNotesForMerge,
      remoteNotesForMerge,
      preDiskState.sync.lastSyncedAt,
      mergedDeleted,
      effectiveResetAt > 0 ? effectiveResetAt : null,
      activeWs?.baseNoteHashes ?? {}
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
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
        if (!mergedIds.has(oldNote.id)) {
          const rel =
            noteDiskPathMap.get(oldNote.id) ??
            computeNoteRelPath(oldNote.folder, oldNote.title);
          noteDiskPathMap.delete(oldNote.id);
          await deleteDiskNote(diskPath, rel).catch(() => {});
        }
      }
      for (const note of merged) {
        if (isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) break;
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
        "Workspace changed or reset during sync; aborted pull."
      );
      if (staleInDisk) return staleInDisk;
      await saveDiskBoards(diskPath, nextBoards).catch((err) => reportSaveError("boards", err));
      await saveDiskCollections(diskPath, nextCollections).catch((err) => reportSaveError("collections", err));
    }

    const staleBeforeMeta = abortIfStale(
      set,
      get,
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
    const conflictIds = new Set(conflicts.map((c) => c.noteId));
    const syncedBaseHashes: Record<string, string> = {};
    for (const note of merged) {
      if (conflictIds.has(note.id)) {
        const prevBase = activeWs?.baseNoteHashes?.[note.id];
        if (prevBase) syncedBaseHashes[note.id] = prevBase;
      } else {
        syncedBaseHashes[note.id] = computeNoteContentDigest(note);
      }
    }
    const updatedWsList = preDiskState.workspaces.map((w) =>
      w.id === expectedWsId
        ? {
            ...w,
            lastSyncedAt: syncedAt,
            pendingDeltas: 0,
            deletedNotes: mergedDeleted,
            baseNoteHashes: syncedBaseHashes,
            resetAt: latestResetAt > 0 ? latestResetAt : null,
          }
        : w
    );
    const updatedWsRecord = updatedWsList.find((w) => w.id === expectedWsId);
    if (updatedWsRecord) {
      if (diskPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskWorkspaceMeta(diskPath, updatedWsRecord).catch((err) => reportSaveError("workspace-meta", err));
        const staleAfterWsMeta = abortIfStale(
          set,
          get,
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
      set,
      get,
      expectedWsId,
      startGen,
      startResetAt,
      "Workspace changed or reset during sync; aborted pull."
    );
    if (staleBeforeCommit) return staleBeforeCommit;

    let committedNotesCount = merged.length;
    let finalConflictCount = conflicts.length;
    set((s) => {
      const finalDeleted = mergeDeletedNotesMaps(mergedDeleted, s.deletedNotes);
      const sNoteById = new Map(s.notes.map((n) => [n.id, n]));
      const mergedById = new Map(merged.map((n) => [n.id, n]));
      const conflictMap = new Map(conflicts.map((c) => [c.noteId, c]));
      const finalBaseHashes: Record<string, string> = { ...syncedBaseHashes };
      let phaseCMutation = false;

      for (const [id] of preDiskNoteById.entries()) {
        if (!sNoteById.has(id)) {
          mergedById.delete(id);
          conflictMap.delete(id);
          delete finalBaseHashes[id];
          phaseCMutation = true;
        }
      }
      for (const [id, delTs] of Object.entries(s.deletedNotes)) {
        if (!sNoteById.has(id) && delTs > (preDiskDeleted[id] ?? 0)) {
          mergedById.delete(id);
          conflictMap.delete(id);
          delete finalBaseHashes[id];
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
              latestResetAt > 0 ? latestResetAt : null,
              activeWs?.baseNoteHashes ?? {}
            );
            for (const rn of remerged.merged) {
              mergedById.set(rn.id, rn);
            }
            if (remerged.conflicts.length > 0) {
              for (const rc of remerged.conflicts) {
                conflictMap.set(rc.noteId, rc);
              }
              const prevBase = activeWs?.baseNoteHashes?.[cur.id];
              if (prevBase) finalBaseHashes[cur.id] = prevBase;
              else delete finalBaseHashes[cur.id];
            } else {
              conflictMap.delete(cur.id);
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
      const finalConflicts = Array.from(conflictMap.values());
      committedNotesCount = finalNotes.length;
      finalConflictCount = finalConflicts.length;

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
        w.id === expectedWsId
          ? {
              ...w,
              deletedNotes: finalDeleted,
              pendingDeltas: remainingDeltas,
              baseNoteHashes: finalBaseHashes,
            }
          : w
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
        pendingNoteConflicts: finalConflicts,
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
    if (isStaleSyncContext(get, expectedWsId, startGen, latestResetAt)) {
      return {
        ok: false,
        message: "Workspace changed or reset during sync; aborted pull.",
      };
    }
    persistActiveWorkspaceSnapshot(get());
    if (get().sync.pendingDeltas > 0 && canAutoSync(get())) {
      scheduleAutoPush(get, 1500);
    }

    if (finalConflictCount === 0) {
      atlasBus.clearConflictSyncLogs("knowledge");
    }
    const extras = [
      pulledBlobs > 0 ? `${pulledBlobs} media file(s)` : "",
      finalConflictCount > 0 ? `${finalConflictCount} conflict(s) need resolution` : "",
      failedBlobs > 0 && finalConflictCount === 0 ? `${failedBlobs} attachment(s) failed` : "",
    ]
      .filter(Boolean)
      .join(", ");
    const summaryMsg = `Merged ${committedNotesCount} notes from Google Drive${extras ? ` (${extras})` : ""}.`;
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: finalConflictCount > 0 || (failedBlobs > 0 && finalConflictCount === 0) ? "warn" : "success",
      message: summaryMsg,
    });
    if (failedBlobs > 0 && finalConflictCount > 0) {
      atlasBus.appendSyncLog({
        source: "knowledge",
        level: "warn",
        message: `${failedBlobs} attachment(s) failed to download during Drive pull.`,
      });
    }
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
      "Workspace changed or reset during sync; aborted pull."
    );
    if (staleOnErr) return staleOnErr;
    const msg = err instanceof Error ? err.message : "Decryption or Drive pull failed";
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: "error",
      message: "Knowledge pull failed",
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

/** B-05: a remote-supplied relPath may only target the attachments dir and never a note/hidden path. */
export function isSafeAttachmentRelPath(relPath: string | undefined, attachmentsDir: string): boolean {
  if (!relPath || !attachmentsDir) return false;
  const norm = relPath.replace(/\\/g, "/");
  const dir = attachmentsDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!norm.startsWith(`${dir}/`)) return false;
  const parts = norm.split("/");
  if (parts.some((seg) => seg === ".." || seg === "." || seg === "" || seg.startsWith("."))) return false;
  return !/\.(md|markdown)$/i.test(norm);
}
