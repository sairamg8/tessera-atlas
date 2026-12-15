import { atlasBus, atlasSyncCoordinator } from "@atlas/shared";
import { idbListWorkspaceRecords, idbPutWorkspace, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { getDefaultVaultPath, getDesktopGoogleOAuthStatus, isDesktopRuntime, listDesktopWorkspaces, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import type { NoteCheckpoint, VaultNote, WorkspaceRecord } from "../../types/vault.ts";
import { DEFAULT_WORKSPACE, makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { dedupeCanvasBoards } from "../vaultHelpers.ts";
import { getWorkspaceGen } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync } from "./syncHelpers.ts";

export function createWorkspaceInitActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "initWorkspaces" | "initDesktopVault"> {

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
        const initialOfflineDesktop = !atlasSyncCoordinator.getTelemetry().reachability.online;
        set((s) => ({
          workspacesReady: true,
          sync: {
            ...s.sync,
            offline: initialOfflineDesktop,
            status: initialOfflineDesktop
              ? "offline"
              : s.sync.googleConnected
              ? s.sync.pendingDeltas > 0
                ? "local"
                : "synced"
              : "local",
          },
        }));
        atlasBus.setOffline(initialOfflineDesktop);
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
      const initialOfflineWeb = !atlasSyncCoordinator.getTelemetry().reachability.online;
      set((s) => ({
        workspacesReady: true,
        sync: {
          ...s.sync,
          offline: initialOfflineWeb,
          status: initialOfflineWeb
            ? "offline"
            : s.sync.googleConnected
            ? s.sync.pendingDeltas > 0
              ? "local"
              : "synced"
            : "local",
        },
      }));
      atlasBus.setOffline(initialOfflineWeb);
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

  };
}
