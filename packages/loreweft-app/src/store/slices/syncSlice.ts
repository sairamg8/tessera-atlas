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
} from "../../lib/gdriveSync";
import {
  idbGetAttachmentBlob,
  idbPutWorkspaceRecord,
  idbSaveAttachmentAtExactPath,
} from "../../lib/indexedDbStorage";
import {
  computeNoteRelPath,
  deleteDiskNote,
  isDesktopRuntime,
  readDiskAttachmentBytes,
  saveDiskAttachmentAtRelPath,
  saveDiskAttachmentBytes,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault";
import {
  dedupeCanvasBoards,
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeCanvasBoardsSafely,
  mergeCollectionsSafely,
  selectLiveNotes,
} from "../vaultHelpers";
import {
  flushAllPendingWrites,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
} from "../vaultPersistence";
import type { SyncPayload, VaultGet, VaultSet, VaultStore } from "../vaultTypes";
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
} from "./syncHelpers";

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
  async function executePushToGoogleDrive(): Promise<{ ok: boolean; message: string }> {
    const startState = get();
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

    set((s) => ({
      sync: { ...s.sync, status: "syncing", lastError: undefined },
    }));

    try {
      const activeWs = workspaces.find((w) => w.id === expectedWsId);
      const remote = await runDriveOpWithRefresh(set, get, (tk) =>
        pullVaultFromDrive<SyncPayload>(tk, cleanPass, expectedWsId)
      );
      if (get().activeWorkspaceId !== expectedWsId) {
        set((s) => ({ sync: { ...s.sync, status: "local" } }));
        return { ok: false, message: "Workspace changed during sync; aborted push." };
      }

      const latestState = get();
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

      const lastPushed = getLastPushedPassphraseValue();
      const encryptionModeChanged =
        (remote !== null && remote.encrypted !== hasPass) ||
        (lastPushed !== null && lastPushed !== cleanPass);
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
            const res = await runDriveOpWithRefresh(set, get, (tk) =>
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

      if (get().activeWorkspaceId !== expectedWsId) {
        set((s) => ({ sync: { ...s.sync, status: "local" } }));
        return { ok: false, message: "Workspace changed during sync; aborted push." };
      }

      const prePackState = get();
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
      const pushed = await runDriveOpWithRefresh(set, get, (tk) =>
        pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
      );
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

      set((s) => {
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
      if (get().activeWorkspaceId !== expectedWsId) {
        set((s) => ({ sync: { ...s.sync, status: "local" } }));
        return { ok: false, message: "Workspace changed during sync; aborted pull." };
      }
      const payload = remote?.payload;
      if (!remote || !payload || !Array.isArray(payload.notes) || payload.notes.length === 0) {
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

      const preMergeState = get();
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

      const existingHashes = new Set(localAttachments.map((a) => a.hash));
      const mergedAttachments = mergeAttachmentPins([...localAttachments], payload.attachments);
      let pulledBlobs = 0;
      let failedBlobs = 0;

      for (const remoteAtt of payload.attachments ?? []) {
        if (existingHashes.has(remoteAtt.hash)) continue;
        try {
          const bytes = await runDriveOpWithRefresh(set, get, (tk) =>
            pullBlobFromDrive(tk, remoteAtt.hash, cleanPass)
          );
          if (get().activeWorkspaceId !== expectedWsId) {
            set((s) => ({ sync: { ...s.sync, status: "local" } }));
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
            mergedAttachments.unshift({ ...saved, pinned: remoteAtt.pinned });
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

      if (get().activeWorkspaceId !== expectedWsId) {
        set((s) => ({ sync: { ...s.sync, status: "local" } }));
        return { ok: false, message: "Workspace changed during sync; aborted pull." };
      }

      const latestState = get();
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
      set((s) => {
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
      persistActiveWorkspaceSnapshot(get());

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
      return runSerializedSync("manual", get, async () => {
        const expectedWsId = get().activeWorkspaceId;
        set((s) => ({ sync: { ...s.sync, status: "syncing", lastError: undefined } }));
        try {
          const activeWs = get().workspaces.find((w) => w.id === expectedWsId);
          const remote = await runDriveOpWithRefresh(set, get, (tk) =>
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
              await runDriveOpWithRefresh(set, get, (tk) =>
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
          const pushed = await runDriveOpWithRefresh(set, get, (tk) =>
            pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
          );
          if (pushed.modifiedTime) {
            lastRemoteModifiedByWs.set(expectedWsId, pushed.modifiedTime);
          }
          setLastPushedPassphraseValue("");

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
        if (cur.sync.pendingDeltas > 0) {
          return executePushToGoogleDrive();
        }

        lastSyncCheckByWs.set(wsId, Date.now());
        try {
          const meta = await runDriveOpWithRefresh(set, get, (tk) =>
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
