import { atlasBus } from "@atlas/shared";
import { getRemoteWorkspaceSyncMeta } from "../../lib/gdriveSync.ts";
import { getWorkspaceGen } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { executeRemoveSyncPassphrase } from "./syncBackup.ts";
import { canAutoSync, cancelAutoPushTimer, lastRemoteModifiedByWs, lastSyncCheckByWs, runDriveOpWithRefresh, runSerializedSync } from "./syncHelpers.ts";
import { executePullFromGoogleDrive } from "./syncPull.ts";
import { executePushToGoogleDrive } from "./syncPush.ts";
import { isStaleSyncContext } from "./syncReconcile.ts";

export function createSyncRunActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "removeSyncPassphrase" | "pushToGoogleDrive" | "pullFromGoogleDrive" | "syncWithGoogleDrive" | "flushAutoSyncNow"> {

  return {
    removeSyncPassphrase: () => executeRemoveSyncPassphrase(set, get),

    pushToGoogleDrive: async () => {
      return runSerializedSync("manual", get, () => executePushToGoogleDrive(set, get));
    },

    pullFromGoogleDrive: async () => {
      return runSerializedSync("manual", get, () => executePullFromGoogleDrive(set, get));
    },

    syncWithGoogleDrive: async (reason = "auto") => {
      const start = get();
      if (start.sync.offline) {
        return { ok: false, message: "No internet connection — changes are saved locally and will sync automatically when back online.", skipped: true };
      }
      const connected =
        start.sync.googleConnected || start.gdriveAccessToken.trim().length > 10;
      if (!connected) {
        return { ok: false, message: "Google Drive is not connected.", skipped: true };
      }
      const cleanPass = start.vaultPassphrase.trim();
      if (cleanPass.length > 0 && cleanPass.length < 6) {
        return {
          ok: false,
          message:
            "Enter at least 6 characters for your vault password, or leave it empty for automatic sync.",
          skipped: true,
        };
      }
      if (reason !== "manual") {
        if (!start.autoSyncEnabled) {
          return { ok: true, message: "Auto-sync is disabled.", skipped: true };
        }
        if (start.sync.passphraseRequired) {
          return {
            ok: false,
            message: "Vault password required to resume automatic sync.",
            skipped: true,
          };
        }
      }

      const expectedWsId = start.activeWorkspaceId;
      if ((reason === "poll" || reason === "resume") && start.sync.pendingDeltas === 0) {
        const lastCheck = lastSyncCheckByWs.get(expectedWsId) ?? 0;
        if (Date.now() - lastCheck < 15_000) {
          return { ok: true, message: "Recently checked.", skipped: true };
        }
      }

      const mode = reason === "manual" ? "manual" : "auto";
      return runSerializedSync(mode, get, async () => {
        const cur = get();
        if (cur.sync.offline) {
          return { ok: false, message: "No internet connection — changes are saved locally and will sync automatically when back online.", skipped: true };
        }
        const wsId = cur.activeWorkspaceId;
        const wsName = cur.workspaces.find((w) => w.id === wsId)?.name ?? wsId;
        const startGen = getWorkspaceGen();
        const startResetAt = cur.resetAt ?? 0;
        if (cur.sync.pendingDeltas > 0) {
          atlasBus.appendSyncLog({
            source: "knowledge",
            level: "info",
            message: `Pushing ${cur.sync.pendingDeltas} pending local change(s) in "${wsName}"`,
          });
          return executePushToGoogleDrive(set, get);
        }

        lastSyncCheckByWs.set(wsId, Date.now());
        atlasBus.setSyncProgress("knowledge", {
          phase: "Checking remote vault",
          currentItem: wsName,
        });
        atlasBus.appendSyncLog({
          source: "knowledge",
          level: "info",
          message: `Checking Drive metadata for workspace "${wsName}"`,
        });
        try {
          const meta = await runDriveOpWithRefresh(set, get, (tk) =>
            getRemoteWorkspaceSyncMeta(tk, wsId)
          );
          if (isStaleSyncContext(get, wsId, startGen, startResetAt)) {
            atlasBus.setSyncProgress("knowledge", null);
            atlasBus.appendSyncLog({
              source: "knowledge",
              level: "warn",
              message: "Workspace changed or reset during sync; aborted.",
            });
            return { ok: false, message: "Workspace changed or reset during sync.", skipped: true };
          }
          if (!meta.fileId) {
            atlasBus.appendSyncLog({
              source: "knowledge",
              level: "info",
              message: `No remote snapshot yet for "${wsName}" — initializing upload`,
            });
            return executePushToGoogleDrive(set, get);
          }
          if (
            (reason === "poll" || reason === "resume") &&
            meta.modifiedTime &&
            meta.modifiedTime === lastRemoteModifiedByWs.get(wsId)
          ) {
            atlasBus.setSyncProgress("knowledge", null);
            set((s) => ({
              sync: {
                ...s.sync,
                googleConnected: true,
                status: s.sync.pendingDeltas > 0 ? "local" : "synced",
                lastError: undefined,
              },
            }));
            return { ok: true, message: "Already up to date.", skipped: true };
          }
          return executePullFromGoogleDrive(set, get);
        } catch (err) {
          atlasBus.setSyncProgress("knowledge", null);
          if (isStaleSyncContext(get, wsId, startGen, startResetAt)) {
            return { ok: false, message: "Workspace changed or reset during sync.", skipped: true };
          }
          const msg = err instanceof Error ? err.message : "Google Drive sync check failed";
          atlasBus.appendSyncLog({
            source: "knowledge",
            level: "error",
            message: `Drive sync check failed for "${wsName}"`,
            detail: msg,
          });
          set((s) => ({ sync: { ...s.sync, status: "error", lastError: msg } }));
          return { ok: false, message: msg };
        }
      });
    },

    flushAutoSyncNow: () => {
      cancelAutoPushTimer();
      const st = get();
      if (st.sync.pendingDeltas > 0 && canAutoSync(st)) {
        void st.syncWithGoogleDrive("auto");
      }
    },

  };
}
