import { scheduleWorkspaceMetaSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { executeExportEncryptedBackup, executeImportEncryptedBackup } from "./syncBackup.ts";
import { canAutoSync, scheduleAutoPush } from "./syncHelpers.ts";

export function createSyncBackupActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "exportEncryptedBackup" | "importEncryptedBackup" | "markDirty"> {

  return {
    exportEncryptedBackup: (passphrase) => executeExportEncryptedBackup(get, passphrase),

    importEncryptedBackup: (envelope, passphrase) =>
      executeImportEncryptedBackup(set, get, envelope, passphrase),

    markDirty: () => {
      set((s) => {
        const nextDeltas = s.sync.pendingDeltas + 1;
        const shouldPersistWs = s.sync.pendingDeltas === 0 || nextDeltas % 10 === 0;
        const nextWorkspaces = shouldPersistWs
          ? s.workspaces.map((w) =>
              w.id === s.activeWorkspaceId ? { ...w, pendingDeltas: nextDeltas } : w
            )
          : s.workspaces;
        if (shouldPersistWs) {
          const updatedWs = nextWorkspaces.find((w) => w.id === s.activeWorkspaceId);
          if (updatedWs) {
            scheduleWorkspaceMetaSave(updatedWs, s.diskVaultPath);
          }
        }
        return {
          ...(shouldPersistWs ? { workspaces: nextWorkspaces } : {}),
          sync: {
            ...s.sync,
            pendingDeltas: nextDeltas,
            status: s.sync.offline ? "offline" : "local",
          },
        };
      });
      if (canAutoSync(get())) {
        scheduleAutoPush(get, 3000);
      }
    },
  };
}
