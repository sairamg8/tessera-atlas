import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import { idbDeleteWorkspaceRecord, idbListWorkspaceRecords, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { isDesktopRuntime, removeDesktopWorkspace, revealPathInOs, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import { clearPendingIdbSnapshotForWorkspace } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync } from "./syncHelpers.ts";
import { markWorkspaceRegistryDirty, recordDeletedWorkspace } from "./syncWorkspaceRegistry.ts";

export function createWorkspaceManageActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "updateWorkspaceMeta" | "removeWorkspaceFromList" | "revealActiveWorkspaceInOs"> {

  return {
    updateWorkspaceMeta: async (workspaceId, patch) => {
      const current = get().workspaces.find((w) => w.id === workspaceId);
      if (!current) return;
      const metaChanged =
        (patch.name !== undefined && patch.name !== current.name) ||
        (patch.icon !== undefined && patch.icon !== current.icon) ||
        (patch.accentColor !== undefined && patch.accentColor !== current.accentColor) ||
        (patch.attachmentsDir !== undefined && patch.attachmentsDir !== current.attachmentsDir) ||
        (patch.pinned !== undefined && patch.pinned !== current.pinned);
      const updated: WorkspaceRecord = {
        ...current,
        ...patch,
        ...(metaChanged ? { updatedAt: Date.now() } : {}),
      };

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
      if (metaChanged) {
        markWorkspaceRegistryDirty();
        if (canAutoSync(get())) {
          setTimeout(() => {
            if (canAutoSync(get())) void get().syncWithGoogleDrive("auto");
          }, 800);
        }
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
      recordDeletedWorkspace(workspaceId, Date.now());

      if (get().activeWorkspaceId === workspaceId && nextList[0]) {
        await get().switchWorkspace(nextList[0].id);
      }
      if (canAutoSync(get())) {
        setTimeout(() => {
          if (canAutoSync(get())) void get().syncWithGoogleDrive("auto");
        }, 800);
      }
    },

    revealActiveWorkspaceInOs: async () => {
      const path = get().diskVaultPath;
      if (!path || !isDesktopRuntime()) return;
      await revealPathInOs(path).catch(() => {});
    },
  };
}
