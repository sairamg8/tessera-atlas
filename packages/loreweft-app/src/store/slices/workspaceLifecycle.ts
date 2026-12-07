import { atlasBus } from "@atlas/shared";
import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import {
  idbDeleteWorkspaceRecord,
  idbListWorkspaceRecords,
  idbPutWorkspace,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage.ts";
import {
  createSandboxWorkspacePath,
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
  saveDiskCollections,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type { NoteCheckpoint, VaultNote, WorkspaceRecord } from "../../types/vault.ts";
import { DEFAULT_WORKSPACE, makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { dedupeCanvasBoards, uid } from "../vaultHelpers.ts";
import {
  clearPendingIdbSnapshotForWorkspace,
  flushAllPendingWrites,
  getWorkspaceGen,
} from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync } from "./syncHelpers.ts";

export function createWorkspaceLifecycleActions(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "initWorkspaces"
  | "initDesktopVault"
  | "createWorkspace"
  | "openLocalFolderWorkspace"
  | "openLocalVault"
  | "updateWorkspaceMeta"
  | "removeWorkspaceFromList"
  | "revealActiveWorkspaceInOs"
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
        atlasBus.setOffline(get().sync.offline);
        if (connected && canAutoSync(get())) {
          const initWsId = get().activeWorkspaceId;
          const initGen = getWorkspaceGen();
          setTimeout(() => {
            if (get().activeWorkspaceId === initWsId && getWorkspaceGen() === initGen) {
              void get().syncWithGoogleDrive("startup");
            }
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
      let webConnected = Boolean(get().sync.googleConnected || get().gdriveAccessToken.trim().length > 10);
      if (!webConnected && typeof fetch === "function" && typeof window !== "undefined") {
        try {
          const statusRes = await fetch("/api/oauth/google/status");
          if (statusRes.ok) {
            const st = (await statusRes.json()) as { hasRefreshToken?: boolean };
            if (st?.hasRefreshToken) {
              const tokRes = await fetch("/api/oauth/google/token", { method: "POST" });
              if (tokRes.ok) {
                const tok = (await tokRes.json()) as { accessToken?: string };
                if (tok?.accessToken) {
                  webConnected = true;
                  set((s) => ({
                    gdriveAccessToken: tok.accessToken!,
                    sync: { ...s.sync, googleConnected: true },
                  }));
                }
              }
            }
          }
        } catch {
          // Ignore static preview / offline web OAuth probe errors
        }
      }
      set({ workspacesReady: true });
      atlasBus.setOffline(get().sync.offline);
      if (webConnected && canAutoSync(get())) {
        const initWsId = get().activeWorkspaceId;
        const initGen = getWorkspaceGen();
        setTimeout(() => {
          if (get().activeWorkspaceId === initWsId && getWorkspaceGen() === initGen) {
            void get().syncWithGoogleDrive("startup");
          }
        }, 800);
      }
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
                ...(parsed.lastSyncedAt !== undefined ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
                ...(parsed.deletedNotes ? { deletedNotes: parsed.deletedNotes } : {}),
                ...(parsed.resetAt !== undefined ? { resetAt: parsed.resetAt } : {}),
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
  };
}
