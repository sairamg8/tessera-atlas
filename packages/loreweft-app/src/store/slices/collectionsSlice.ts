import { uid } from "../vaultHelpers";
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
        const next = [...s.savedCollections, { ...col, id: uid("COL") }];
        scheduleDiskCollectionsSave(s.diskVaultPath, next);
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    renameSavedCollection: (id, name) => {
      const clean = name.trim();
      if (!clean) return;
      set((s) => {
        const next = s.savedCollections.map((c) => (c.id === id ? { ...c, name: clean } : c));
        scheduleDiskCollectionsSave(s.diskVaultPath, next);
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    deleteSavedCollection: (id) => {
      set((s) => {
        const next = s.savedCollections.filter((c) => c.id !== id);
        scheduleDiskCollectionsSave(s.diskVaultPath, next);
        return { savedCollections: next };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },
  };
}
