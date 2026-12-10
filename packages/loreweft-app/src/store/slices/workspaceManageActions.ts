import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import { idbDeleteWorkspaceRecord, idbListWorkspaceRecords, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { isDesktopRuntime, removeDesktopWorkspace, revealPathInOs, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import { clearPendingIdbSnapshotForWorkspace } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createWorkspaceManageActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "updateWorkspaceMeta" | "removeWorkspaceFromList" | "revealActiveWorkspaceInOs"> {

  return {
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
