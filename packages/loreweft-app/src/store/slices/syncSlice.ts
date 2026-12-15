import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

import { createSyncSettingsActions } from "./syncSettingsActions.ts";
import { createSyncRunActions } from "./syncRunActions.ts";
import { createSyncBackupActions } from "./syncBackupActions.ts";

export function createSyncSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "setOffline"
  | "setAutoSyncEnabled"
  | "configureSyncCredentials"
  | "disconnectGoogleDrive"
  | "removeSyncPassphrase"
  | "pushToGoogleDrive"
  | "pullFromGoogleDrive"
  | "syncWithGoogleDrive"
  | "flushAutoSyncNow"
  | "exportEncryptedBackup"
  | "importEncryptedBackup"
  | "markDirty"
  | "resolveNoteConflict"
  | "dismissNoteConflicts"
> {
  return {
    ...createSyncSettingsActions(set, get),
    ...createSyncRunActions(set, get),
    ...createSyncBackupActions(set, get),
  };
}
