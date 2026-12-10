import { atlasBus } from "@atlas/shared";
import { isDesktopRuntime } from "../../lib/nativeVault.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync, cancelAutoPushTimer, clearAutoPushQueued, lastRemoteModifiedByWs, lastSyncCheckByWs, scheduleAutoPush } from "./syncHelpers.ts";

export function createSyncSettingsActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "setOffline" | "setAutoSyncEnabled" | "configureSyncCredentials" | "disconnectGoogleDrive"> {

  return {
    setOffline: (offline) => {
      atlasBus.setOffline(offline);
      if (offline) {
        cancelAutoPushTimer();
        clearAutoPushQueued();
      }
      set((s) => ({
        sync: {
          ...s.sync,
          offline,
          status: offline
            ? "offline"
            : s.sync.googleConnected
            ? s.sync.pendingDeltas > 0
              ? "local"
              : "synced"
            : "local",
        },
      }));
      if (!offline && canAutoSync(get())) {
        void get().syncWithGoogleDrive("online");
      }
    },

    setAutoSyncEnabled: (enabled) => {
      atlasBus.setAutoSyncEnabled(enabled);
      if (!enabled) {
        cancelAutoPushTimer();
        clearAutoPushQueued();
      }
      set((s) => ({
        autoSyncEnabled: enabled,
        sync: {
          ...s.sync,
          autoSyncEnabled: enabled,
        },
      }));
      if (enabled && canAutoSync(get())) {
        if (get().sync.pendingDeltas > 0) {
          scheduleAutoPush(get, 500);
        } else {
          void get().syncWithGoogleDrive("auto");
        }
      }
    },

    configureSyncCredentials: (token, passphrase) => {
      const cleanToken = token.trim();
      const cleanPass = passphrase.trim();
      set((s) => ({
        gdriveAccessToken: cleanToken || (isDesktopRuntime() ? s.gdriveAccessToken : ""),
        vaultPassphrase: cleanPass,
        sync: {
          ...s.sync,
          googleConnected: isDesktopRuntime()
            ? cleanToken.length > 10 || s.sync.googleConnected
            : cleanToken.length > 10,
          passphraseConfigured: cleanPass.length >= 6,
          passphraseRequired: false,
          lastError: undefined,
        },
      }));
      if (canAutoSync(get()) && get().sync.pendingDeltas > 0) {
        scheduleAutoPush(get, 500);
      }
    },

    disconnectGoogleDrive: () => {
      cancelAutoPushTimer();
      clearAutoPushQueued();
      lastRemoteModifiedByWs.clear();
      lastSyncCheckByWs.clear();
      set((s) => ({
        gdriveAccessToken: "",
        sync: {
          ...s.sync,
          googleConnected: false,
          passphraseRequired: false,
          remoteEncrypted: false,
          lastError: undefined,
          status: s.sync.offline ? "offline" : "local",
        },
      }));
    },

  };
}
