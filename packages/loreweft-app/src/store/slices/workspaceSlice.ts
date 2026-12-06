import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver";
import {
  idbDeleteAttachment,
  idbDeleteWorkspaceRecord,
  idbGetWorkspace,
  idbListAttachments,
  idbListWorkspaceRecords,
  idbPutWorkspace,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage";
import {
  computeNoteRelPath,
  createSandboxWorkspacePath,
  deleteDiskAttachment,
  deleteDiskFolder,
  deleteDiskNote,
  dtoToVaultNote,
  getDefaultVaultPath,
  getDesktopGoogleOAuthStatus,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  listDesktopWorkspaces,
  openDiskVault,
  pickVaultFolder,
  removeDesktopWorkspace,
  revealPathInOs,
  saveDiskBoards,
  saveDiskCanvas,
  saveDiskCheckpoints,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault";
import type { NoteCheckpoint, VaultNote, WorkspaceRecord } from "../../types/vault";
import {
  DEFAULT_WORKSPACE,
  DEMO_CANVAS_EDGE_IDS,
  DEMO_CANVAS_NODE_IDS,
  makeDefaultBoard,
  makeDefaultCollections,
} from "../vaultConstants";
import {
  dedupeCanvasBoards,
  expandFolderAncestors,
  isDemoNoteItem,
  makeBlankNote,
  parseBoardsFromDisk,
  parseCollectionsFromDisk,
  selectLiveNotes,
  uid,
} from "../vaultHelpers";
import {
  bumpWorkspaceGen,
  clearPendingIdbSnapshotForWorkspace,
  flushAllPendingWrites,
  noteDiskPathMap,
  noteWriteChains,
  persistActiveWorkspaceSnapshot,
} from "../vaultPersistence";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes";
import { canAutoSync, cancelAutoPushTimer, clearAutoPushQueued } from "./syncHelpers";

export function createWorkspaceSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "initWorkspaces"
  | "initDesktopVault"
  | "createWorkspace"
  | "openLocalFolderWorkspace"
  | "openLocalVault"
  | "switchWorkspace"
  | "updateWorkspaceMeta"
  | "removeWorkspaceFromList"
  | "revealActiveWorkspaceInOs"
  | "deleteAllDemoData"
  | "resetActiveWorkspaceToBlank"
  | "factoryResetAllWorkspaces"
> {
  return {
    initWorkspaces: async () => {
      set((s) => ({
        sync: { ...s.sync, autoSyncEnabled: s.autoSyncEnabled },
      }));
      if (isDesktopRuntime()) {
        try {
          const diskRegistry = await listDesktopWorkspaces();
          const defaultPath = get().diskVaultPath ?? (await getDefaultVaultPath());

          let registry = diskRegistry;
          if (registry.length === 0) {
            const rawName = defaultPath.split(/[\\/]/).filter(Boolean).pop() || "Personal Lore";
            const initial: WorkspaceRecord = {
              ...DEFAULT_WORKSPACE,
              storageKind: "local-folder",
              path: defaultPath,
              name: rawName.toLowerCase() === "default" ? "Personal Lore" : rawName,
            };
            registry = await upsertDesktopWorkspace(initial);
          }

          const preferredId = get().activeWorkspaceId;
          const target = registry.find((w) => w.id === preferredId) ?? registry[0];

          set({ workspaces: registry, activeWorkspaceId: target.id });
          await get().switchWorkspace(target.id);
        } catch {
          // Keep graceful fallback
        }

        let connected = false;
        try {
          const status = await getDesktopGoogleOAuthStatus();
          if (status.connected) {
            connected = true;
            set((s) => ({ sync: { ...s.sync, googleConnected: true } }));
          }
        } catch {
          // Ignore OAuth probe errors
        }
        set({ workspacesReady: true });
        if (connected && canAutoSync(get())) {
          setTimeout(() => {
            void get().syncWithGoogleDrive("startup");
          }, 800);
        }
        return;
      }

      try {
        let registry = await idbListWorkspaceRecords();
        if (registry.length === 0) {
          let legacyNotes: VaultNote[] = [];
          let legacyBoards = [makeDefaultBoard("board_main")];
          let legacyBoardId = legacyBoards[0].id;
          let legacyCollections = makeDefaultCollections();
          let legacyCheckpoints: NoteCheckpoint[] = [];
          let legacyActiveNoteId = "";

          try {
            const rawLegacy = localStorage.getItem("loreweft-local-vault-v1");
            if (rawLegacy) {
              const parsed = JSON.parse(rawLegacy) as { state?: Partial<VaultStore> };
              if (parsed.state?.notes && parsed.state.notes.length > 0) {
                legacyNotes = parsed.state.notes;
                legacyActiveNoteId = parsed.state.activeNoteId ?? legacyNotes[0].id;
              }
              if (parsed.state?.canvasBoards && parsed.state.canvasBoards.length > 0) {
                legacyBoards = dedupeCanvasBoards(parsed.state.canvasBoards);
                legacyBoardId = parsed.state.activeCanvasBoardId ?? legacyBoards[0].id;
              }
              if (parsed.state?.savedCollections && parsed.state.savedCollections.length > 0) {
                legacyCollections = parsed.state.savedCollections;
              }
              if (parsed.state?.checkpoints) {
                legacyCheckpoints = parsed.state.checkpoints;
              }
            }
          } catch {
            // Ignore malformed legacy storage
          }

          const webDefault: WorkspaceRecord = {
            ...DEFAULT_WORKSPACE,
            storageKind: "browser-local",
            path: null,
          };
          await idbPutWorkspaceRecord(webDefault);
          await idbPutWorkspace({
            workspaceId: webDefault.id,
            notes: legacyNotes,
            checkpoints: legacyCheckpoints,
            activeNoteId: legacyActiveNoteId,
            canvasBoards: legacyBoards,
            activeCanvasBoardId: legacyBoardId,
            savedCollections: legacyCollections,
            attachments: [],
            updatedAt: Date.now(),
          });
          registry = [webDefault];
        }

        const preferredId = get().activeWorkspaceId;
        const target = registry.find((w) => w.id === preferredId) ?? registry[0];
        set({ workspaces: registry, activeWorkspaceId: target.id });
        await get().switchWorkspace(target.id);
      } catch {
        // Fallback to in-memory seed
      }
      set({ workspacesReady: true });
    },

    initDesktopVault: async () => {
      await get().initWorkspaces();
    },

    createWorkspace: async (input) => {
      await flushAllPendingWrites();
      const prevWsId = get().activeWorkspaceId;
      const cleanName = input.name.trim() || "New Workspace";
      const wsId = uid("WS_");
      const ts = Date.now();
      const attachmentsDir = (input.attachmentsDir || "Assets").trim() || "Assets";

      let targetPath: string | null = null;
      if (input.storageKind === "local-folder") {
        if (!isDesktopRuntime()) {
          return {
            ok: false,
            message: "Local folder workspaces require the Loreweft Desktop or Android app.",
          };
        }
        if (isAndroidTauriRuntime()) {
          targetPath = input.folderPath ?? (await createSandboxWorkspacePath(wsId));
        } else {
          targetPath = input.folderPath ?? (await pickVaultFolder(`Choose folder for "${cleanName}"`));
        }
        if (!targetPath) {
          return { ok: false, message: "Folder selection cancelled." };
        }
      }

      const record: WorkspaceRecord = {
        id: wsId,
        name: cleanName,
        icon: input.icon || "📚",
        accentColor: input.accentColor || "#4aa38b",
        storageKind: input.storageKind,
        path: targetPath,
        attachmentsDir,
        pinned: false,
        createdAt: ts,
        lastOpenedAt: ts,
      };

      const starterNotes: VaultNote[] = [];
      const starterBoard = makeDefaultBoard("board_main");
      const starterCollections = makeDefaultCollections();

      try {
        if (record.storageKind === "local-folder" && record.path) {
          const snap = await openDiskVault(record.path, record.attachmentsDir);
          await saveDiskWorkspaceMeta(record.path, record);

          if (snap.notes.length === 0 && !snap.boardsJson) {
            await saveDiskBoards(record.path, [starterBoard]);
            await saveDiskCollections(record.path, starterCollections);
          }

          const updatedReg = await upsertDesktopWorkspace(record);
          set({ workspaces: updatedReg });
        } else {
          await idbPutWorkspaceRecord(record);
          await idbPutWorkspace({
            workspaceId: record.id,
            notes: starterNotes,
            checkpoints: [],
            activeNoteId: "",
            canvasBoards: [starterBoard],
            activeCanvasBoardId: starterBoard.id,
            savedCollections: starterCollections,
            attachments: [],
            updatedAt: ts,
          });
          const updatedReg = await idbListWorkspaceRecords();
          set({ workspaces: updatedReg });
        }

        revokeWorkspaceObjectUrls(prevWsId);
        await get().switchWorkspace(record.id);
        return { ok: true, message: `Created workspace "${cleanName}"`, workspaceId: record.id };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Failed to create workspace.",
        };
      }
    },

    openLocalFolderWorkspace: async (explicitPath) => {
      if (!isDesktopRuntime()) {
        return { ok: false, message: "Local folder vaults require the Loreweft Desktop app." };
      }
      try {
        const chosen =
          explicitPath ?? (await pickVaultFolder("Open Existing Markdown Folder / Obsidian Vault"));
        if (!chosen) return { ok: false, message: "Folder selection cancelled." };

        await flushAllPendingWrites();

        const existing = get().workspaces.find(
          (w) => w.storageKind === "local-folder" && w.path === chosen
        );
        if (existing) {
          return await get().switchWorkspace(existing.id);
        }

        const snap = await openDiskVault(chosen, "Assets");
        let record: WorkspaceRecord | null = null;
        if (snap.manifestJson) {
          try {
            const parsed = JSON.parse(snap.manifestJson) as Partial<WorkspaceRecord>;
            if (parsed.id && parsed.name) {
              record = {
                id: parsed.id,
                name: parsed.name,
                icon: parsed.icon || "📁",
                accentColor: parsed.accentColor || "#4aa38b",
                storageKind: "local-folder",
                path: chosen,
                attachmentsDir: parsed.attachmentsDir || "Assets",
                pinned: Boolean(parsed.pinned),
                createdAt: parsed.createdAt || Date.now(),
                lastOpenedAt: Date.now(),
              };
            }
          } catch {
            // Ignore malformed manifest
          }
        }

        if (!record) {
          const folderName = chosen.split(/[\\/]/).filter(Boolean).pop() || "Local Vault";
          record = {
            id: uid("WS_"),
            name: folderName,
            icon: "📁",
            accentColor: "#5b8def",
            storageKind: "local-folder",
            path: chosen,
            attachmentsDir: "Assets",
            pinned: false,
            createdAt: Date.now(),
            lastOpenedAt: Date.now(),
          };
          await saveDiskWorkspaceMeta(chosen, record);
        }

        const updatedReg = await upsertDesktopWorkspace(record);
        set({ workspaces: updatedReg });
        return await get().switchWorkspace(record.id);
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Failed to open local workspace.",
        };
      }
    },

    openLocalVault: async (explicitPath) => {
      return get().openLocalFolderWorkspace(explicitPath);
    },

    switchWorkspace: async (workspaceId) => {
      const target = get().workspaces.find((w) => w.id === workspaceId);
      if (!target) {
        return { ok: false, message: "Workspace not found." };
      }

      const prevWsId = get().activeWorkspaceId;
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      bumpWorkspaceGen();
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

          const loadedNotes: VaultNote[] = snap.notes.map((dto) => {
            noteDiskPathMap.set(dto.id, dto.relPath);
            return dtoToVaultNote(dto);
          });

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

          await saveDiskWorkspaceMeta(target.path, updatedRecord).catch(() => {});
          const updatedReg = await upsertDesktopWorkspace(updatedRecord);

          const firstLive = selectLiveNotes(loadedNotes)[0];

          set((s) => ({
            workspaces: updatedReg,
            activeWorkspaceId: updatedRecord.id,
            diskVaultPath: target.path,
            notes: loadedNotes,
            deletedNotes: target.deletedNotes ?? {},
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
              pendingDeltas: 0,
              lastSyncedAt: target.lastSyncedAt ?? null,
              status: s.sync.offline ? "offline" : "local",
              passphraseRequired: false,
              lastError: undefined,
            },
          }));

          if (canAutoSync(get())) {
            setTimeout(() => {
              void get().syncWithGoogleDrive("workspace-switch");
            }, 500);
          }
          return { ok: true, message: `Switched to workspace "${updatedRecord.name}"` };
        }

        const snap = await idbGetWorkspace(target.id);
        const attachments = await idbListAttachments(target.id);
        await idbPutWorkspaceRecord(updatedRecord);
        const updatedReg = await idbListWorkspaceRecords();

        const loadedNotes = snap?.notes ?? [];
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
          activeWorkspaceId: updatedRecord.id,
          diskVaultPath: null,
          notes: loadedNotes,
          deletedNotes: snap?.deletedNotes ?? updatedRecord.deletedNotes ?? {},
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
            pendingDeltas: 0,
            lastSyncedAt: snap?.lastSyncedAt ?? updatedRecord.lastSyncedAt ?? null,
            status: s.sync.offline ? "offline" : "local",
            passphraseRequired: false,
            lastError: undefined,
          },
        }));

        if (canAutoSync(get())) {
          setTimeout(() => {
            void get().syncWithGoogleDrive("workspace-switch");
          }, 500);
        }
        return { ok: true, message: `Switched to workspace "${updatedRecord.name}"` };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Failed to switch workspace.",
        };
      }
    },

    updateWorkspaceMeta: async (workspaceId, patch) => {
      const current = get().workspaces.find((w) => w.id === workspaceId);
      if (!current) return;
      const updated: WorkspaceRecord = { ...current, ...patch };

      if (isDesktopRuntime()) {
        if (updated.storageKind === "local-folder" && updated.path) {
          await saveDiskWorkspaceMeta(updated.path, updated).catch(() => {});
        }
        const reg = await upsertDesktopWorkspace(updated);
        set({ workspaces: reg });
      } else {
        await idbPutWorkspaceRecord(updated);
        const reg = await idbListWorkspaceRecords();
        set({ workspaces: reg });
      }
    },

    removeWorkspaceFromList: async (workspaceId) => {
      const all = get().workspaces;
      if (all.length <= 1) return;
      const target = all.find((w) => w.id === workspaceId);
      if (!target) return;

      clearPendingIdbSnapshotForWorkspace(workspaceId);

      let nextList: WorkspaceRecord[];
      if (isDesktopRuntime()) {
        nextList = await removeDesktopWorkspace(workspaceId);
        if (target.storageKind === "browser-local") {
          await idbDeleteWorkspaceRecord(workspaceId).catch(() => {});
        }
      } else {
        await idbDeleteWorkspaceRecord(workspaceId);
        nextList = await idbListWorkspaceRecords();
      }
      revokeWorkspaceObjectUrls(workspaceId);
      set({ workspaces: nextList });

      if (get().activeWorkspaceId === workspaceId && nextList[0]) {
        await get().switchWorkspace(nextList[0].id);
      }
    },

    revealActiveWorkspaceInOs: async () => {
      const path = get().diskVaultPath;
      if (!path || !isDesktopRuntime()) return;
      await revealPathInOs(path).catch(() => {});
    },

    deleteAllDemoData: async () => {
      await flushAllPendingWrites();
      const state = get();
      const demoNotes = state.notes.filter(isDemoNoteItem);
      const demoNoteIdSet = new Set(demoNotes.map((n) => n.id));
      const vaultPath = state.diskVaultPath;

      if (vaultPath && isDesktopRuntime()) {
        for (const dn of demoNotes) {
          const rel = noteDiskPathMap.get(dn.id) ?? computeNoteRelPath(dn.folder, dn.title);
          noteDiskPathMap.delete(dn.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
      }

      let remainingNotes = state.notes.filter((n) => !demoNoteIdSet.has(n.id));
      if (selectLiveNotes(remainingNotes).length === 0) {
        const blank = makeBlankNote();
        remainingNotes = [blank, ...remainingNotes];
        if (vaultPath && isDesktopRuntime()) {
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
          return { ...board, name: nextName, nodes: nextNodes, edges: nextEdges, updatedAt: Date.now() };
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

      if (vaultPath && isDesktopRuntime()) {
        await saveDiskBoards(vaultPath, nextBoards).catch(() => {});
        if (activeBoard) {
          await saveDiskCanvas(vaultPath, activeBoard.nodes, activeBoard.edges).catch(() => {});
        }
      }

      set({
        demoDataCleared: true,
        notes: remainingNotes,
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
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();

      return { removedNotes: demoNotes.length, removedCanvasItems };
    },

    resetActiveWorkspaceToBlank: async () => {
      await flushAllPendingWrites();
      const state = get();
      const vaultPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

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
          revokeWorkspaceObjectUrls(state.activeWorkspaceId);
        }
      }

      const cleanBoard = makeDefaultBoard("board_main");
      const cleanCollections = makeDefaultCollections();

      if (vaultPath && isDesktopRuntime()) {
        await saveDiskBoards(vaultPath, [cleanBoard]).catch(() => {});
        await saveDiskCanvas(vaultPath, [], []).catch(() => {});
        await saveDiskCollections(vaultPath, cleanCollections).catch(() => {});
        await saveDiskCheckpoints(vaultPath, []).catch(() => {});
      }

      set({
        demoDataCleared: true,
        notes: [],
        deletedNotes: {},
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
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    factoryResetAllWorkspaces: async () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      await flushAllPendingWrites();
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);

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
      }

      for (const ws of state.workspaces) {
        revokeWorkspaceObjectUrls(ws.id);
        await idbDeleteWorkspaceRecord(ws.id).catch(() => {});
        if (isDesktopRuntime() && ws.id !== DEFAULT_WORKSPACE.id) {
          await removeDesktopWorkspace(ws.id).catch(() => {});
        }
      }

      const cleanBoard = makeDefaultBoard("board_main");
      const cleanCollections = makeDefaultCollections();
      let nextWorkspace: WorkspaceRecord = {
        ...DEFAULT_WORKSPACE,
        storageKind: isDesktopRuntime() ? "local-folder" : "browser-local",
        path: isDesktopRuntime() ? state.diskVaultPath ?? (await getDefaultVaultPath()) : null,
        lastOpenedAt: Date.now(),
      };

      if (isDesktopRuntime() && nextWorkspace.path) {
        await saveDiskWorkspaceMeta(nextWorkspace.path, nextWorkspace).catch(() => {});
        await saveDiskBoards(nextWorkspace.path, [cleanBoard]).catch(() => {});
        await saveDiskCanvas(nextWorkspace.path, [], []).catch(() => {});
        await saveDiskCollections(nextWorkspace.path, cleanCollections).catch(() => {});
        await saveDiskCheckpoints(nextWorkspace.path, []).catch(() => {});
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
          updatedAt: Date.now(),
        }).catch(() => {});
      }

      noteDiskPathMap.clear();
      noteWriteChains.clear();
      set({
        workspaces: [nextWorkspace],
        activeWorkspaceId: nextWorkspace.id,
        diskVaultPath: nextWorkspace.path ?? null,
        demoDataCleared: true,
        notes: [],
        deletedNotes: {},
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
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();

      const w = window as unknown as { __atlasResetTessera?: () => void };
      w.__atlasResetTessera?.();
    },
  };
}
