import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import {
  idbGetWorkspace,
  idbListAttachments,
  idbListWorkspaceRecords,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage.ts";
import {
  dtoToVaultNote,
  isDesktopRuntime,
  openDiskVault,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type { NoteCheckpoint, VaultNote, WorkspaceRecord } from "../../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import {
  dedupeCanvasBoards,
  expandFolderAncestors,
  mergeAttachmentPins,
  mergeDeletedNotesMaps,
  mergeWorkspaceManifestRecord,
  parseBoardsFromDisk,
  parseCollectionsFromDisk,
  selectLiveNotes,
} from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  noteWriteChains,
  persistActiveWorkspaceSnapshot,
  scheduleDiskNoteSave,
} from "../vaultPersistence.ts";
import { reconcileNotesWithDirtyJournal } from "../dirtyNoteJournal.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync, cancelAutoPushTimer, clearAutoPushQueued } from "./syncHelpers.ts";

export function createSwitchWorkspaceAction(
  set: VaultSet,
  get: VaultGet
): VaultStore["switchWorkspace"] {
  let switchWorkspaceSeq = 0;

  return async (workspaceId) => {
    const target = get().workspaces.find((w) => w.id === workspaceId);
    if (!target) {
      return { ok: false, message: "Workspace not found." };
    }

    const seq = ++switchWorkspaceSeq;
    cancelAutoPushTimer();
    clearAutoPushQueued();
    await flushAllPendingWrites();
    if (seq !== switchWorkspaceSeq) {
      return { ok: false, message: "Workspace switch superseded." };
    }

    const prevWsId = get().activeWorkspaceId;
    const switchGen = bumpWorkspaceGen();
    const isSuperseded = () => seq !== switchWorkspaceSeq || getWorkspaceGen() !== switchGen;
    if (prevWsId !== workspaceId) {
      revokeWorkspaceObjectUrls(prevWsId);
    }
    noteDiskPathMap.clear();
    noteWriteChains.clear();

    const updatedRecord: WorkspaceRecord = {
      ...target,
      lastOpenedAt: Date.now(),
    };

    try {
      if (target.storageKind === "local-folder" && target.path && isDesktopRuntime()) {
        const snap = await openDiskVault(target.path, target.attachmentsDir || "Assets");
        if (isSuperseded()) {
          return { ok: false, message: "Workspace switch superseded." };
        }
        const mergedRecord = mergeWorkspaceManifestRecord(updatedRecord, snap.manifestJson);

        const rawLoadedNotes: VaultNote[] = snap.notes.map((dto) => {
          noteDiskPathMap.set(dto.id, dto.relPath);
          return dtoToVaultNote(dto);
        });
        const { notes: loadedNotes, recoveredNotes } = reconcileNotesWithDirtyJournal(
          mergedRecord.id,
          rawLoadedNotes,
          mergedRecord.resetAt ?? null
        );
        const effectivePendingDeltas = (mergedRecord.pendingDeltas ?? 0) + recoveredNotes.length;

        const boards = dedupeCanvasBoards(parseBoardsFromDisk(snap.boardsJson, snap.canvasJson));
        const activeBoard = boards[0];
        const collections = parseCollectionsFromDisk(snap.collectionsJson);
        let checkpoints: NoteCheckpoint[] = [];
        if (snap.checkpointsJson) {
          try {
            const parsedCp = JSON.parse(snap.checkpointsJson) as NoteCheckpoint[];
            if (Array.isArray(parsedCp)) checkpoints = parsedCp;
          } catch {
            // ignore malformed checkpoints
          }
        }

        await saveDiskWorkspaceMeta(target.path, mergedRecord).catch(() => {});
        if (isSuperseded()) {
          return { ok: false, message: "Workspace switch superseded." };
        }
        const updatedReg = await upsertDesktopWorkspace(mergedRecord);
        if (isSuperseded()) {
          return { ok: false, message: "Workspace switch superseded." };
        }

        const firstLive = selectLiveNotes(loadedNotes)[0];

        set((s) => ({
          workspaces: updatedReg,
          activeWorkspaceId: mergedRecord.id,
          diskVaultPath: target.path,
          notes: loadedNotes,
          deletedNotes: mergedRecord.deletedNotes ?? {},
          resetAt: mergedRecord.resetAt ?? null,
          folders: expandFolderAncestors([
            ...(snap.folders ?? []),
            ...loadedNotes.map((n) => n.folder),
          ]),
          activeNoteId: firstLive?.id ?? "",
          checkpoints,
          attachments: snap.attachments,
          canvasBoards: boards,
          activeCanvasBoardId: activeBoard.id,
          canvasNodes: activeBoard.nodes,
          canvasEdges: activeBoard.edges,
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
          savedCollections: collections,
          activeTagFilter: null,
          sync: {
            ...s.sync,
            pendingDeltas: effectivePendingDeltas,
            lastSyncedAt: mergedRecord.lastSyncedAt ?? null,
            status: s.sync.offline ? "offline" : effectivePendingDeltas > 0 ? "local" : s.sync.googleConnected ? "synced" : "local",
            passphraseRequired: false,
            lastError: undefined,
          },
        }));

        if (recoveredNotes.length > 0) {
          for (const rec of recoveredNotes) {
            scheduleDiskNoteSave(target.path, rec, { workspaceId: mergedRecord.id });
          }
          persistActiveWorkspaceSnapshot(get());
        }

        if (canAutoSync(get())) {
          setTimeout(() => {
            if (!isSuperseded() && get().activeWorkspaceId === mergedRecord.id && canAutoSync(get())) {
              void get().syncWithGoogleDrive("workspace-switch");
            }
          }, 500);
        }
        return { ok: true, message: `Switched to workspace "${mergedRecord.name}"` };
      }

      const snap = await idbGetWorkspace(target.id);
      if (isSuperseded()) {
        return { ok: false, message: "Workspace switch superseded." };
      }
      const rawAttachments = await idbListAttachments(target.id);
      if (isSuperseded()) {
        return { ok: false, message: "Workspace switch superseded." };
      }
      const attachments = mergeAttachmentPins(rawAttachments, snap?.attachments);
      const mergedDeleted = mergeDeletedNotesMaps(updatedRecord.deletedNotes, snap?.deletedNotes);
      const mergedResetAt = Math.max(updatedRecord.resetAt ?? 0, snap?.resetAt ?? 0) || null;
      const mergedLastSyncedAt =
        Math.max(updatedRecord.lastSyncedAt ?? 0, snap?.lastSyncedAt ?? 0) || null;
      const mergedPendingDeltas = Math.max(updatedRecord.pendingDeltas ?? 0, snap?.pendingDeltas ?? 0);
      const finalRecord: WorkspaceRecord = {
        ...updatedRecord,
        ...(Object.keys(mergedDeleted).length > 0 ? { deletedNotes: mergedDeleted } : {}),
        ...(mergedResetAt ? { resetAt: mergedResetAt } : {}),
        ...(mergedLastSyncedAt !== null ? { lastSyncedAt: mergedLastSyncedAt } : {}),
        ...(mergedPendingDeltas > 0 ? { pendingDeltas: mergedPendingDeltas } : {}),
      };
      await idbPutWorkspaceRecord(finalRecord);
      if (isSuperseded()) {
        return { ok: false, message: "Workspace switch superseded." };
      }
      const updatedReg = await idbListWorkspaceRecords();
      if (isSuperseded()) {
        return { ok: false, message: "Workspace switch superseded." };
      }

      const { notes: loadedNotes, recoveredNotes } = reconcileNotesWithDirtyJournal(
        finalRecord.id,
        snap?.notes ?? [],
        mergedResetAt
      );
      const effectivePendingDeltas = mergedPendingDeltas + recoveredNotes.length;
      const boards = dedupeCanvasBoards(
        snap && snap.canvasBoards.length > 0
          ? snap.canvasBoards
          : [makeDefaultBoard("board_main")]
      );
      const activeBoard =
        boards.find((b) => b.id === snap?.activeCanvasBoardId) ?? boards[0];
      const collections =
        snap && snap.savedCollections.length > 0
          ? snap.savedCollections
          : makeDefaultCollections();
      const firstLive =
        loadedNotes.find((n) => n.id === snap?.activeNoteId && !n.trashedAt) ??
        selectLiveNotes(loadedNotes)[0] ??
        loadedNotes[0];

      set((s) => ({
        workspaces: updatedReg.length > 0 ? updatedReg : s.workspaces,
        activeWorkspaceId: finalRecord.id,
        diskVaultPath: null,
        notes: loadedNotes,
        deletedNotes: mergedDeleted,
        resetAt: mergedResetAt,
        folders: expandFolderAncestors([
          ...(snap?.folders ?? []),
          ...loadedNotes.map((n) => n.folder),
        ]),
        activeNoteId: firstLive?.id ?? "",
        checkpoints: snap?.checkpoints ?? [],
        attachments,
        canvasBoards: boards,
        activeCanvasBoardId: activeBoard.id,
        canvasNodes: activeBoard.nodes,
        canvasEdges: activeBoard.edges,
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        savedCollections: collections,
        activeTagFilter: null,
        sync: {
          ...s.sync,
          pendingDeltas: effectivePendingDeltas,
          lastSyncedAt: mergedLastSyncedAt,
          status: s.sync.offline ? "offline" : effectivePendingDeltas > 0 ? "local" : s.sync.googleConnected ? "synced" : "local",
          passphraseRequired: false,
          lastError: undefined,
        },
      }));

      if (recoveredNotes.length > 0) {
        persistActiveWorkspaceSnapshot(get());
      }

      if (canAutoSync(get())) {
        setTimeout(() => {
          if (!isSuperseded() && get().activeWorkspaceId === finalRecord.id && canAutoSync(get())) {
            void get().syncWithGoogleDrive("workspace-switch");
          }
        }, 500);
      }
      return { ok: true, message: `Switched to workspace "${finalRecord.name}"` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Failed to switch workspace.",
      };
    }
  };
}
