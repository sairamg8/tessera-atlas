import { atlasBus } from "@atlas/shared";
import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import {
  idbDeleteAttachment,
  idbDeleteWorkspaceRecord,
  idbGetWorkspace,
  idbPutWorkspace,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage.ts";
import {
  computeNoteRelPath,
  deleteDiskAttachment,
  deleteDiskFolder,
  deleteDiskNote,
  getDefaultVaultPath,
  isDesktopRuntime,
  openDiskVault,
  removeDesktopWorkspace,
  saveDiskAttachmentsMeta,
  saveDiskBoards,
  saveDiskCanvas,
  saveDiskCheckpoints,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import {
  DEFAULT_WORKSPACE,
  DEMO_CANVAS_EDGE_IDS,
  DEMO_CANVAS_NODE_IDS,
  makeDefaultBoard,
  makeDefaultCollections,
} from "../vaultConstants.ts";
import {
  buildSnapshotFromState,
  dedupeCanvasBoards,
  expandFolderAncestors,
  isDemoNoteItem,
  makeBlankNote,
  mergeDeletedNotesMaps,
  mergeWorkspaceManifestRecord,
  nextPostResetTimestamp,
  selectLiveNotes,
} from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  clearPendingIdbSnapshotForWorkspace,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  noteWriteChains,
  persistActiveWorkspaceSnapshot,
} from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import {
  cancelAutoPushTimer,
  clearAutoPushQueued,
  lastRemoteModifiedByWs,
  lastSyncCheckByWs,
} from "./syncHelpers.ts";

export function createWorkspaceResetActions(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  "deleteAllDemoData" | "resetActiveWorkspaceToBlank" | "factoryResetAllWorkspaces"
> {
  return {
    deleteAllDemoData: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      const opGen = bumpWorkspaceGen();
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const demoNotes = state.notes.filter(isDemoNoteItem);
      const demoNoteIdSet = new Set(demoNotes.map((n) => n.id));
      const vaultPath = state.diskVaultPath;
      const tombstoneTs = nextPostResetTimestamp(state.resetAt);
      const nextDeleted: Record<string, number> = { ...state.deletedNotes };
      for (const dn of demoNotes) {
        nextDeleted[dn.id] = Math.max(
          nextDeleted[dn.id] ?? 0,
          dn.updatedAt ?? 0,
          tombstoneTs
        );
      }

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const dn of demoNotes) {
          const rel = noteDiskPathMap.get(dn.id) ?? computeNoteRelPath(dn.folder, dn.title);
          noteDiskPathMap.delete(dn.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
      }

      let remainingNotes = state.notes.filter((n) => !demoNoteIdSet.has(n.id));
      if (selectLiveNotes(remainingNotes).length === 0) {
        const blank = makeBlankNote(
          "Quick Note",
          "Inbox",
          nextPostResetTimestamp(state.resetAt)
        );
        remainingNotes = [blank, ...remainingNotes];
        if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
          const rel = await saveDiskNote(vaultPath, blank).catch(() =>
            computeNoteRelPath(blank.folder, blank.title)
          );
          noteDiskPathMap.set(blank.id, rel);
        }
      }

      let removedCanvasItems = 0;
      const nextBoards = dedupeCanvasBoards(
        state.canvasBoards.map((board) => {
          const nextNodes = board.nodes.filter((cn) => {
            const isDemo =
              DEMO_CANVAS_NODE_IDS.has(cn.id) ||
              (cn.noteId ? demoNoteIdSet.has(cn.noteId) : false);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const keptIds = new Set(nextNodes.map((n) => n.id));
          const nextEdges = board.edges.filter((ce) => {
            const isDemo =
              DEMO_CANVAS_EDGE_IDS.has(ce.id) || !keptIds.has(ce.from) || !keptIds.has(ce.to);
            if (isDemo) removedCanvasItems++;
            return !isDemo;
          });
          const nextName =
            board.id === "board_arch" && nextNodes.length === 0 ? "Main Canvas" : board.name;
          return {
            ...board,
            name: nextName,
            nodes: nextNodes,
            edges: nextEdges,
            updatedAt: nextPostResetTimestamp(state.resetAt, (board.updatedAt ?? 0) + 1),
          };
        })
      );

      const activeBoard =
        nextBoards.find((b) => b.id === state.activeCanvasBoardId) ?? nextBoards[0];
      const nextCheckpoints = state.checkpoints.filter((cp) => !demoNoteIdSet.has(cp.noteId));
      const liveFolders = expandFolderAncestors(
        selectLiveNotes(remainingNotes).map((n) => n.folder)
      );
      const nextActiveNote =
        remainingNotes.find((n) => n.id === state.activeNoteId && !n.trashedAt) ??
        selectLiveNotes(remainingNotes)[0] ??
        remainingNotes[0];

      let nextWorkspaces = state.workspaces.map((w) =>
        w.id === state.activeWorkspaceId ? { ...w, deletedNotes: nextDeleted } : w
      );
      const updatedWsRecord = nextWorkspaces.find((w) => w.id === state.activeWorkspaceId);

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskBoards(vaultPath, nextBoards).catch(() => {});
        if (activeBoard) {
          await saveDiskCanvas(vaultPath, activeBoard.nodes, activeBoard.edges).catch(() => {});
        }
        if (updatedWsRecord) {
          await saveDiskWorkspaceMeta(vaultPath, updatedWsRecord).catch(() => {});
          const reg = await upsertDesktopWorkspace(updatedWsRecord).catch(() => nextWorkspaces);
          if (reg.length > 0) nextWorkspaces = reg;
        }
      } else if (updatedWsRecord) {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }

      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
        return { removedNotes: demoNotes.length, removedCanvasItems };
      }
      set({
        workspaces: nextWorkspaces,
        demoDataCleared: true,
        notes: remainingNotes,
        deletedNotes: nextDeleted,
        folders: liveFolders,
        activeNoteId: nextActiveNote?.id ?? "",
        checkpoints: nextCheckpoints,
        canvasBoards: nextBoards,
        canvasNodes: activeBoard?.nodes ?? [],
        canvasEdges: activeBoard?.edges ?? [],
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        activeTagFilter: null,
      });
      if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !vaultPath) {
        clearPendingIdbSnapshotForWorkspace(state.activeWorkspaceId);
        await idbPutWorkspace(buildSnapshotFromState(get())).catch(() => {});
        if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
          return { removedNotes: demoNotes.length, removedCanvasItems };
        }
      } else {
        persistActiveWorkspaceSnapshot(get());
      }
      get().markDirty();

      return { removedNotes: demoNotes.length, removedCanvasItems };
    },

    resetActiveWorkspaceToBlank: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      const opGen = bumpWorkspaceGen();
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const vaultPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

      const maxNoteUpdatedAt = state.notes.reduce(
        (max, n) => Math.max(max, n.updatedAt ?? 0),
        0
      );
      const resetAt = Math.max(
        Date.now(),
        maxNoteUpdatedAt + 1,
        (state.sync.lastSyncedAt ?? 0) + 1,
        (state.resetAt ?? 0) + 1
      );
      const nextDeleted: Record<string, number> = { ...state.deletedNotes };
      for (const n of state.notes) {
        nextDeleted[n.id] = Math.max(nextDeleted[n.id] ?? 0, n.updatedAt ?? 0, resetAt);
      }

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        for (const n of state.notes) {
          const rel = noteDiskPathMap.get(n.id) ?? computeNoteRelPath(n.folder, n.title);
          noteDiskPathMap.delete(n.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
        for (const att of state.attachments) {
          await deleteDiskAttachment(vaultPath, att.relPath).catch(() => {});
        }
        const topFolders = Array.from(
          new Set(state.folders.map((f) => f.split("/")[0]).filter(Boolean))
        );
        for (const top of topFolders) {
          await deleteDiskFolder(vaultPath, top, true).catch(() => {});
        }
      } else {
        for (const att of state.attachments) {
          await idbDeleteAttachment(state.activeWorkspaceId, att.relPath).catch(() => {});
        }
        revokeWorkspaceObjectUrls(state.activeWorkspaceId);
      }

      const cleanBoard = makeDefaultBoard("board_main");
      cleanBoard.updatedAt = resetAt;
      const cleanCollections = makeDefaultCollections();
      const effectiveLastSyncedAt = state.sync.lastSyncedAt ?? activeWs?.lastSyncedAt ?? null;

      lastRemoteModifiedByWs.delete(state.activeWorkspaceId);
      lastSyncCheckByWs.delete(state.activeWorkspaceId);

      let nextWorkspaces = state.workspaces.map((w) =>
        w.id === state.activeWorkspaceId
          ? {
              ...w,
              deletedNotes: nextDeleted,
              resetAt,
              lastSyncedAt: effectiveLastSyncedAt,
            }
          : w
      );
      const updatedWsRecord = nextWorkspaces.find((w) => w.id === state.activeWorkspaceId);

      if (vaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
        await saveDiskBoards(vaultPath, [cleanBoard]).catch(() => {});
        await saveDiskCanvas(vaultPath, [], []).catch(() => {});
        await saveDiskCollections(vaultPath, cleanCollections).catch(() => {});
        await saveDiskCheckpoints(vaultPath, []).catch(() => {});
        await saveDiskAttachmentsMeta(vaultPath, []).catch(() => {});
        if (updatedWsRecord) {
          await saveDiskWorkspaceMeta(vaultPath, updatedWsRecord).catch(() => {});
          const reg = await upsertDesktopWorkspace(updatedWsRecord).catch(() => nextWorkspaces);
          if (reg.length > 0) nextWorkspaces = reg;
        }
      } else if (updatedWsRecord) {
        await idbPutWorkspaceRecord(updatedWsRecord).catch(() => {});
      }

      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
        return;
      }
      noteDiskPathMap.clear();
      noteWriteChains.clear();
      set((s) => ({
        workspaces: nextWorkspaces,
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
        sync: {
          ...s.sync,
          pendingDeltas: 0,
          status: s.sync.offline ? "offline" : "local",
          lastError: undefined,
        },
      }));

      if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !vaultPath) {
        clearPendingIdbSnapshotForWorkspace(state.activeWorkspaceId);
        await idbPutWorkspace(buildSnapshotFromState(get())).catch(() => {});
        if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== opGen) {
          return;
        }
      } else {
        persistActiveWorkspaceSnapshot(get());
      }
      get().markDirty();
    },

    factoryResetAllWorkspaces: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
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
