import { atlasBus } from "@atlas/shared";
import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import { idbDeleteWorkspaceRecord, idbGetWorkspace, idbPutWorkspace, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { computeNoteRelPath, deleteDiskAttachment, deleteDiskFolder, deleteDiskNote, getDefaultVaultPath, isDesktopRuntime, openDiskVault, removeDesktopWorkspace, saveDiskAttachmentsMeta, saveDiskBoards, saveDiskCanvas, saveDiskCheckpoints, saveDiskCollections, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import { DEFAULT_WORKSPACE, makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { mergeDeletedNotesMaps, mergeWorkspaceManifestRecord } from "../vaultHelpers.ts";
import { bumpWorkspaceGen, clearPendingIdbSnapshotForWorkspace, flushAllPendingWrites, getWorkspaceGen, noteDiskPathMap, noteWriteChains } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import {
  cancelAutoPushTimer,
  clearAutoPushQueued,
  lastRemoteModifiedByWs,
  lastSyncCheckByWs,
} from "./syncHelpers.ts";
import { backupBeforeFactoryReset, eraseOtherWorkspaces } from "./workspaceFactoryResetBackup.ts";

export function createWorkspaceFactoryResetActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "factoryResetAllWorkspaces"> {

  return {
    factoryResetAllWorkspaces: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      // H6: dated backup first; if it fails this throws and nothing is erased.
      await backupBeforeFactoryReset();
      const opGen = bumpWorkspaceGen();
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const defaultWs = state.workspaces.find((w) => w.id === DEFAULT_WORKSPACE.id);

      const collectedDefaultNotes: Array<{ id: string; updatedAt: number }> = [];
      let collectedDefaultDeleted: Record<string, number> = {};
      let collectedDefaultLastSyncedAt: number | null =
        activeWs?.id === DEFAULT_WORKSPACE.id
          ? state.sync.lastSyncedAt ?? defaultWs?.lastSyncedAt ?? null
          : defaultWs?.lastSyncedAt ?? null;
      let collectedDefaultResetAt =
        activeWs?.id === DEFAULT_WORKSPACE.id
          ? Math.max(state.resetAt ?? 0, defaultWs?.resetAt ?? 0)
          : defaultWs?.resetAt ?? 0;

      if (activeWs?.id === DEFAULT_WORKSPACE.id) {
        for (const n of state.notes) {
          collectedDefaultNotes.push({ id: n.id, updatedAt: n.updatedAt ?? 0 });
        }
        collectedDefaultDeleted = mergeDeletedNotesMaps(
          defaultWs?.deletedNotes,
          state.deletedNotes
        );
      } else {
        collectedDefaultDeleted = { ...(defaultWs?.deletedNotes ?? {}) };
        if (isDesktopRuntime() && defaultWs?.storageKind === "local-folder" && defaultWs.path) {
          try {
            const defaultSnap = await openDiskVault(
              defaultWs.path,
              defaultWs.attachmentsDir || "Assets"
            );
            for (const n of defaultSnap.notes) {
              collectedDefaultNotes.push({ id: n.id, updatedAt: n.updatedAt ?? 0 });
            }
            const parsedDefaultWs = mergeWorkspaceManifestRecord(defaultWs, defaultSnap.manifestJson);
            collectedDefaultDeleted = mergeDeletedNotesMaps(
              collectedDefaultDeleted,
              parsedDefaultWs.deletedNotes
            );
            collectedDefaultLastSyncedAt =
              Math.max(collectedDefaultLastSyncedAt ?? 0, parsedDefaultWs.lastSyncedAt ?? 0) || null;
            collectedDefaultResetAt = Math.max(
              collectedDefaultResetAt,
              parsedDefaultWs.resetAt ?? 0
            );
            for (const n of defaultSnap.notes) {
              await deleteDiskNote(defaultWs.path, n.relPath).catch(() => {});
            }
            for (const att of defaultSnap.attachments) {
              await deleteDiskAttachment(defaultWs.path, att.relPath).catch(() => {});
            }
            const defaultTopFolders = Array.from(
              new Set(defaultSnap.folders.map((f) => f.split("/")[0]).filter(Boolean))
            );
            for (const top of defaultTopFolders) {
              await deleteDiskFolder(defaultWs.path, top, true).catch(() => {});
            }
            await saveDiskAttachmentsMeta(defaultWs.path, []).catch(() => {});
          } catch {
            // Best-effort collection/cleanup before reset
          }
        } else {
          const defaultIdbSnap = await idbGetWorkspace(DEFAULT_WORKSPACE.id).catch(() => null);
          if (defaultIdbSnap) {
            for (const n of defaultIdbSnap.notes) {
              collectedDefaultNotes.push({ id: n.id, updatedAt: n.updatedAt ?? 0 });
            }
            collectedDefaultDeleted = mergeDeletedNotesMaps(
              collectedDefaultDeleted,
              defaultIdbSnap.deletedNotes
            );
            collectedDefaultLastSyncedAt =
              Math.max(collectedDefaultLastSyncedAt ?? 0, defaultIdbSnap.lastSyncedAt ?? 0) || null;
            collectedDefaultResetAt = Math.max(
              collectedDefaultResetAt,
              defaultIdbSnap.resetAt ?? 0
            );
          }
        }
      }

      if (state.diskVaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const n of state.notes) {
          const rel = noteDiskPathMap.get(n.id) ?? computeNoteRelPath(n.folder, n.title);
          noteDiskPathMap.delete(n.id);
          await deleteDiskNote(state.diskVaultPath, rel).catch(() => {});
        }
        for (const att of state.attachments) {
          await deleteDiskAttachment(state.diskVaultPath, att.relPath).catch(() => {});
        }
        const topFolders = Array.from(
          new Set(state.folders.map((f) => f.split("/")[0]).filter(Boolean))
        );
        for (const top of topFolders) {
          await deleteDiskFolder(state.diskVaultPath, top, true).catch(() => {});
        }
        await saveDiskAttachmentsMeta(state.diskVaultPath, []).catch(() => {});
      }

      const defaultTargetPath = isDesktopRuntime()
        ? defaultWs?.path ?? (await getDefaultVaultPath())
        : null;

      if (
        isDesktopRuntime() &&
        defaultTargetPath &&
        defaultTargetPath !== state.diskVaultPath &&
        defaultTargetPath !== defaultWs?.path
      ) {
        try {
          const targetSnap = await openDiskVault(defaultTargetPath, DEFAULT_WORKSPACE.attachmentsDir);
          const parsedTargetWs = mergeWorkspaceManifestRecord(
            {
              ...DEFAULT_WORKSPACE,
              storageKind: "local-folder",
              path: defaultTargetPath,
            },
            targetSnap.manifestJson
          );
          collectedDefaultDeleted = mergeDeletedNotesMaps(
            collectedDefaultDeleted,
            parsedTargetWs.deletedNotes
          );
          collectedDefaultLastSyncedAt =
            Math.max(collectedDefaultLastSyncedAt ?? 0, parsedTargetWs.lastSyncedAt ?? 0) || null;
          collectedDefaultResetAt = Math.max(
            collectedDefaultResetAt,
            parsedTargetWs.resetAt ?? 0
          );
          for (const n of targetSnap.notes) {
            collectedDefaultNotes.push({ id: n.id, updatedAt: n.updatedAt ?? 0 });
            await deleteDiskNote(defaultTargetPath, n.relPath).catch(() => {});
          }
          for (const att of targetSnap.attachments) {
            await deleteDiskAttachment(defaultTargetPath, att.relPath).catch(() => {});
          }
          const targetTopFolders = Array.from(
            new Set(targetSnap.folders.map((f) => f.split("/")[0]).filter(Boolean))
          );
          for (const top of targetTopFolders) {
            await deleteDiskFolder(defaultTargetPath, top, true).catch(() => {});
          }
          await saveDiskAttachmentsMeta(defaultTargetPath, []).catch(() => {});
        } catch {
          // Ignore if target dir doesn't exist yet
        }
      }

      const maxDefaultNoteUpdatedAt = collectedDefaultNotes.reduce(
        (max, n) => Math.max(max, n.updatedAt ?? 0),
        0
      );
      const resetAt = Math.max(
        Date.now(),
        maxDefaultNoteUpdatedAt + 1,
        (collectedDefaultLastSyncedAt ?? 0) + 1,
        collectedDefaultResetAt + 1
      );
      const nextDeleted: Record<string, number> = { ...collectedDefaultDeleted };
      for (const n of collectedDefaultNotes) {
        nextDeleted[n.id] = Math.max(nextDeleted[n.id] ?? 0, n.updatedAt ?? 0, resetAt);
      }

      await eraseOtherWorkspaces(state.workspaces, resetAt);
      for (const ws of state.workspaces) {
        clearPendingIdbSnapshotForWorkspace(ws.id);
        revokeWorkspaceObjectUrls(ws.id);
        await idbDeleteWorkspaceRecord(ws.id).catch(() => {});
        if (isDesktopRuntime() && ws.id !== DEFAULT_WORKSPACE.id) {
          await removeDesktopWorkspace(ws.id).catch(() => {});
        }
      }
      clearPendingIdbSnapshotForWorkspace(DEFAULT_WORKSPACE.id);
      revokeWorkspaceObjectUrls(DEFAULT_WORKSPACE.id);
      await idbDeleteWorkspaceRecord(DEFAULT_WORKSPACE.id).catch(() => {});

      lastRemoteModifiedByWs.clear();
      lastSyncCheckByWs.clear();

      const cleanBoard = makeDefaultBoard("board_main");
      cleanBoard.updatedAt = resetAt;
      const cleanCollections = makeDefaultCollections();
      let nextWorkspace: WorkspaceRecord = {
        ...DEFAULT_WORKSPACE,
        storageKind: isDesktopRuntime() ? "local-folder" : "browser-local",
        path: defaultTargetPath,
        lastOpenedAt: Date.now(),
        lastSyncedAt: collectedDefaultLastSyncedAt,
        deletedNotes: nextDeleted,
        resetAt,
      };

      if (isDesktopRuntime() && nextWorkspace.path) {
        await saveDiskWorkspaceMeta(nextWorkspace.path, nextWorkspace).catch(() => {});
        await saveDiskBoards(nextWorkspace.path, [cleanBoard]).catch(() => {});
        await saveDiskCanvas(nextWorkspace.path, [], []).catch(() => {});
        await saveDiskCollections(nextWorkspace.path, cleanCollections).catch(() => {});
        await saveDiskCheckpoints(nextWorkspace.path, []).catch(() => {});
        await saveDiskAttachmentsMeta(nextWorkspace.path, []).catch(() => {});
        const reg = await upsertDesktopWorkspace(nextWorkspace).catch(() => [nextWorkspace]);
        if (reg.length > 0) {
          nextWorkspace = reg.find((w) => w.id === nextWorkspace.id) ?? nextWorkspace;
        }
      } else {
        await idbPutWorkspaceRecord(nextWorkspace).catch(() => {});
        await idbPutWorkspace({
          workspaceId: nextWorkspace.id,
          notes: [],
          checkpoints: [],
          activeNoteId: "",
          canvasBoards: [cleanBoard],
          activeCanvasBoardId: cleanBoard.id,
          savedCollections: cleanCollections,
          attachments: [],
          lastSyncedAt: collectedDefaultLastSyncedAt,
          deletedNotes: nextDeleted,
          resetAt,
          updatedAt: Date.now(),
        }).catch(() => {});
      }

      if (getWorkspaceGen() !== opGen) {
        return;
      }
      noteDiskPathMap.clear();
      noteWriteChains.clear();
      set((s) => ({
        workspaces: [nextWorkspace],
        activeWorkspaceId: nextWorkspace.id,
        diskVaultPath: nextWorkspace.path ?? null,
        demoDataCleared: true,
        notes: [],
        deletedNotes: nextDeleted,
        resetAt,
        folders: ["Inbox"],
        activeNoteId: "",
        checkpoints: [],
        attachments: [],
        canvasBoards: [cleanBoard],
        activeCanvasBoardId: cleanBoard.id,
        canvasNodes: [],
        canvasEdges: [],
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        savedCollections: cleanCollections,
        activeTagFilter: null,
        activeMode: "page",
        sync: {
          ...s.sync,
          lastSyncedAt: collectedDefaultLastSyncedAt,
          pendingDeltas: 0,
          status: s.sync.offline ? "offline" : "local",
          lastError: undefined,
        },
      }));
      get().markDirty();

      atlasBus.resetTessera();
    },
  };
}
