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
  scheduleDiskBoardsSave,
  scheduleDiskCheckpointsSave,
  scheduleDiskCollectionsSave,
  scheduleDiskNoteSave,
} from "../vaultPersistence.ts";
import { reconcileNotesWithDirtyJournal } from "../dirtyNoteJournal.ts";
import {
  reconcileAttachmentPinsWithDirtyJournal,
  reconcileExtrasWithDirtyJournal,
} from "../dirtyWorkspaceExtrasJournal.ts";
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

        const rawBoards = dedupeCanvasBoards(parseBoardsFromDisk(snap.boardsJson, snap.canvasJson));
        const rawCollections = parseCollectionsFromDisk(snap.collectionsJson);
        let rawCheckpoints: NoteCheckpoint[] = [];
        if (snap.checkpointsJson) {
          try {
            const parsedCp = JSON.parse(snap.checkpointsJson) as NoteCheckpoint[];
            if (Array.isArray(parsedCp)) rawCheckpoints = parsedCp;
          } catch {
            // ignore malformed checkpoints
          }
        }
        const extrasRec = reconcileExtrasWithDirtyJournal(
          mergedRecord.id,
          {
            boards: rawBoards,
            activeBoardId: rawBoards[0]?.id ?? "board_main",
            collections: rawCollections,
            checkpoints: rawCheckpoints,
          },
          mergedRecord.resetAt ?? null
        );
        const boards = dedupeCanvasBoards(extrasRec.boards);
        const activeBoard =
          boards.find((b) => b.id === extrasRec.activeBoardId) ?? boards[0];
        const collections = extrasRec.collections;
        const checkpoints = extrasRec.checkpoints;
        const recoveredExtrasCount =
          (extrasRec.recoveredBoards ? 1 : 0) +
          (extrasRec.recoveredCollections ? 1 : 0) +
          (extrasRec.recoveredCheckpoints ? 1 : 0);
        const totalPendingDeltas = effectivePendingDeltas + recoveredExtrasCount;

        await saveDiskWorkspaceMeta(target.path, mergedRecord).catch(() => {});
        if (isSuperseded()) {
          return { ok: false, message: "Workspace switch superseded." };
        }
        const updatedReg = await upsertDesktopWorkspace(mergedRecord);
        if (isSuperseded()) {
          return { ok: false, message: "Workspace switch superseded." };
        }

        const attRec = reconcileAttachmentPinsWithDirtyJournal(
          mergedRecord.id,
          snap.attachments,
          mergedRecord.resetAt ?? null
        );
        const liveLoaded = selectLiveNotes(loadedNotes);
        const rememberedId = get().lastActiveNoteByWorkspace?.[mergedRecord.id];
        const firstLive =
          (rememberedId ? liveLoaded.find((n) => n.id === rememberedId) : undefined) ??
          [...liveLoaded].sort((a, b) => b.updatedAt - a.updatedAt)[0];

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
          ...(firstLive?.id
            ? {
                lastActiveNoteByWorkspace: {
                  ...(s.lastActiveNoteByWorkspace ?? {}),
                  [mergedRecord.id]: firstLive.id,
                },
              }
            : {}),
          checkpoints,
          attachments: attRec.attachments,
          canvasBoards: boards,
          activeCanvasBoardId: activeBoard.id,
          canvasNodes: activeBoard.nodes,
          canvasEdges: activeBoard.edges,
          canvasHistoryPast: [],
          canvasHistoryFuture: [],
          savedCollections: collections,
          activeTagFilter: null,
          pendingNoteConflicts: [],
          sync: {
            ...s.sync,
            pendingDeltas: totalPendingDeltas,
            lastSyncedAt: mergedRecord.lastSyncedAt ?? null,
            status: s.sync.offline ? "offline" : totalPendingDeltas > 0 ? "local" : s.sync.googleConnected ? "synced" : "local",
            passphraseRequired: false,
            lastError: undefined,
          },
        }));

        if (recoveredNotes.length > 0) {
          for (const rec of recoveredNotes) {
            scheduleDiskNoteSave(target.path, rec, { workspaceId: mergedRecord.id, immediate: true });
          }
          persistActiveWorkspaceSnapshot(get(), true);
        }
        if (extrasRec.recoveredBoards) {
          scheduleDiskBoardsSave(target.path, boards, activeBoard.id, {
            workspaceId: mergedRecord.id,
            immediate: true,
          });
        }
        if (extrasRec.recoveredCollections) {
          scheduleDiskCollectionsSave(target.path, collections, {
            workspaceId: mergedRecord.id,
            immediate: true,
          });
        }
        if (extrasRec.recoveredCheckpoints) {
          scheduleDiskCheckpointsSave(target.path, checkpoints, {
            workspaceId: mergedRecord.id,
            immediate: true,
          });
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
      const rawBoards = dedupeCanvasBoards(
        snap && snap.canvasBoards.length > 0
          ? snap.canvasBoards
          : [makeDefaultBoard("board_main")]
      );
      const rawActiveBoardId = snap?.activeCanvasBoardId ?? rawBoards[0]?.id ?? "board_main";
      const rawCollections =
        snap && snap.savedCollections.length > 0
          ? snap.savedCollections
          : makeDefaultCollections();
      const extrasRec = reconcileExtrasWithDirtyJournal(
        finalRecord.id,
        {
          boards: rawBoards,
          activeBoardId: rawActiveBoardId,
          collections: rawCollections,
          checkpoints: snap?.checkpoints ?? [],
        },
        mergedResetAt
      );
      const boards = dedupeCanvasBoards(extrasRec.boards);
      const activeBoard =
        boards.find((b) => b.id === extrasRec.activeBoardId) ?? boards[0];
      const collections = extrasRec.collections;
      const checkpoints = extrasRec.checkpoints;
      const recoveredExtrasCount =
        (extrasRec.recoveredBoards ? 1 : 0) +
        (extrasRec.recoveredCollections ? 1 : 0) +
        (extrasRec.recoveredCheckpoints ? 1 : 0);
      const totalPendingDeltas = effectivePendingDeltas + recoveredExtrasCount;

      const attRec = reconcileAttachmentPinsWithDirtyJournal(
        finalRecord.id,
        attachments,
        mergedResetAt
      );
      const liveLoaded = selectLiveNotes(loadedNotes);
      const rememberedId = get().lastActiveNoteByWorkspace?.[finalRecord.id];
      const firstLive =
        (rememberedId ? liveLoaded.find((n) => n.id === rememberedId) : undefined) ??
        (snap?.activeNoteId ? liveLoaded.find((n) => n.id === snap.activeNoteId) : undefined) ??
        [...liveLoaded].sort((a, b) => b.updatedAt - a.updatedAt)[0] ??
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
        ...(firstLive?.id
          ? {
              lastActiveNoteByWorkspace: {
                ...(s.lastActiveNoteByWorkspace ?? {}),
                [finalRecord.id]: firstLive.id,
              },
            }
          : {}),
        checkpoints,
        attachments: attRec.attachments,
        canvasBoards: boards,
        activeCanvasBoardId: activeBoard.id,
        canvasNodes: activeBoard.nodes,
        canvasEdges: activeBoard.edges,
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        savedCollections: collections,
        activeTagFilter: null,
        pendingNoteConflicts: [],
        sync: {
          ...s.sync,
          pendingDeltas: totalPendingDeltas,
          lastSyncedAt: mergedLastSyncedAt,
          status: s.sync.offline ? "offline" : totalPendingDeltas > 0 ? "local" : s.sync.googleConnected ? "synced" : "local",
          passphraseRequired: false,
          lastError: undefined,
        },
      }));

      if (recoveredNotes.length > 0 || recoveredExtrasCount > 0) {
        persistActiveWorkspaceSnapshot(get(), true);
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
