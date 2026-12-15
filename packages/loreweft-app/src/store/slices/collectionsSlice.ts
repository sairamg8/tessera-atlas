import { nextPostResetTimestamp, uid } from "../vaultHelpers";
import { persistActiveWorkspaceSnapshot, scheduleDiskCollectionsSave } from "../vaultPersistence";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes";

export function createCollectionsSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  "addSavedCollection" | "renameSavedCollection" | "deleteSavedCollection"
> {
  return {
    addSavedCollection: (col) => {
      set((s) => {
        const next = [
          ...s.savedCollections,
          { ...col, id: uid("COL"), updatedAt: nextPostResetTimestamp(s.resetAt) },
        ];
        scheduleDiskCollectionsSave(s.diskVaultPath, next, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    renameSavedCollection: (id, name) => {
      const clean = name.trim();
      if (!clean) return;
      set((s) => {
        const next = s.savedCollections.map((c) =>
          c.id === id
            ? { ...c, name: clean, updatedAt: nextPostResetTimestamp(s.resetAt, (c.updatedAt ?? 0) + 1) }
            : c
        );
        scheduleDiskCollectionsSave(s.diskVaultPath, next, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    deleteSavedCollection: (id) => {
      set((s) => {
        const next = s.savedCollections.filter((c) => c.id !== id);
        scheduleDiskCollectionsSave(s.diskVaultPath, next, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },
  };
}
