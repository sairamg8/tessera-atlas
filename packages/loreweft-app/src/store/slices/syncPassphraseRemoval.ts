import {
  packVaultEnvelope,
  PassphraseRequiredError,
  pullVaultFromDrive,
  pushVaultSnapshotToDrive,
  WrongPassphraseError,
} from "../../lib/gdriveSync.ts";
import { idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { isDesktopRuntime, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import { mergeAttachmentPins, resolveResetMergePolicy } from "../vaultHelpers.ts";
import { getWorkspaceGen, persistActiveWorkspaceSnapshot, reportSaveError } from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import {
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

import { computePassphraseRemovalPush, pushKeptAttachmentBlobs } from "./syncPassphraseRemovalHelpers.ts";
import { reportError } from "@atlas/shared";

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
    const abortIfStaleHere = () =>
      abortIfStale(set, get, expectedWsId, startGen, startResetAt, "Workspace changed or reset during sync; aborted.");
    set((s) => ({ sync: { ...s.sync, status: "syncing", lastError: undefined } }));
    try {
      const activeWs = get().workspaces.find((w) => w.id === expectedWsId);
      const remote = await runDriveOpWithRefresh(set, get, (tk) =>
        pullVaultFromDrive<SyncPayload>(tk, currentPass, expectedWsId)
      );
      const staleAfterPull = abortIfStaleHere();
      if (staleAfterPull) return staleAfterPull;

      const latestState = get();
      const {
        localResetAt,
        remoteResetAt,
        effectiveResetAt,
        remoteIsPreLocalReset,
        remoteOverridesLocalReset,
      } = resolveResetMergePolicy(latestState.resetAt, remote?.payload?.resetAt);

      const {
        pushNotes,
        pushBoards,
        pushActiveBoardId,
        pushCollections,
        pushFolders,
        pushDeleted,
      } = computePassphraseRemovalPush(latestState, remote?.payload, {
        remoteResetAt,
        effectiveResetAt,
        remoteIsPreLocalReset,
        remoteOverridesLocalReset,
      });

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
      const staleAfterPrune = abortIfStaleHere();
      if (staleAfterPrune) return staleAfterPrune;

      await pushKeptAttachmentBlobs(set, get, keptAttachments, {
        expectedWsId,
        diskPath,
        storageKind: activeWs?.storageKind,
        isStale: () => isStaleSyncContext(get, expectedWsId, startGen, startResetAt),
      });

      const staleAfterBlobs = abortIfStaleHere();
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
      const staleBeforeUpload = abortIfStaleHere();
      if (staleBeforeUpload) return staleBeforeUpload;

      const pushed = await runDriveOpWithRefresh(set, get, (tk) =>
        pushVaultSnapshotToDrive(tk, envelope, expectedWsId)
      );
      const staleAfterUpload = abortIfStaleHere();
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
          const staleAfterMetaSave = abortIfStaleHere();
          if (staleAfterMetaSave) return staleAfterMetaSave;
          await upsertDesktopWorkspace(updatedWsRecord).catch(() => {});
        } else {
          await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
        }
      }

      const staleBeforeCommit = abortIfStaleHere();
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
      const staleOnErr = abortIfStaleHere();
      if (staleOnErr) return staleOnErr;
      const msg = reportError(err, "Failed to remove sync password");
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
