import { atlasBus } from "@atlas/shared";
import { createFactoryBackup, factoryBackupsSupported, restoreFactoryBackupFiles, type FactoryBackup } from "../../lib/factoryBackups.ts";
import { deleteDiskAttachment, deleteDiskFolder, deleteDiskNote, isDesktopRuntime, openDiskVault } from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import { DEFAULT_WORKSPACE } from "../vaultConstants.ts";
import type { VaultGet } from "../vaultTypes.ts";
import { clearDeletedWorkspace, markWorkspaceRegistryDirty, recordDeletedWorkspace } from "./syncWorkspaceRegistry.ts";

/**
 * Step 1 of a factory reset: a dated backup of every Wiki workspace and Todos. Throws when the
 * backup fails, so the reset never erases data that was not saved. Browser builds have no backup.
 */
export async function backupBeforeFactoryReset(): Promise<FactoryBackup | null> {
  if (!factoryBackupsSupported()) return null;
  const backup = await createFactoryBackup();
  atlasBus.appendSyncLog({
    source: "atlas",
    level: "info",
    message: `Factory reset backup saved (${backup.id})`,
  });
  return backup;
}

/**
 * Erases the non-default Wiki workspaces' notes, attachments and folders (the default workspace is
 * handled by the reset itself) and tombstones them, so the next sync deletes them on Google Drive
 * instead of downloading them again.
 */
export async function eraseOtherWorkspaces(workspaces: WorkspaceRecord[], deletedAt: number): Promise<void> {
  for (const ws of workspaces) {
    if (ws.id === DEFAULT_WORKSPACE.id) continue;
    if (isDesktopRuntime() && ws.storageKind === "local-folder" && ws.path) {
      try {
        const snap = await openDiskVault(ws.path, ws.attachmentsDir || "Assets");
        for (const n of snap.notes) await deleteDiskNote(ws.path, n.relPath).catch(() => {});
        for (const a of snap.attachments) await deleteDiskAttachment(ws.path, a.relPath).catch(() => {});
        const tops = Array.from(new Set(snap.folders.map((f) => f.split("/")[0]).filter(Boolean)));
        for (const top of tops) await deleteDiskFolder(ws.path, top, true).catch(() => {});
      } catch {
        // Folder already gone or unreadable: the tombstone below still removes it everywhere.
      }
    }
    recordDeletedWorkspace(ws.id, deletedAt);
  }
}

/**
 * Restores a factory-reset backup: files go back to their folders stamped "now" (Rust), restored
 * workspaces lose their tombstones, the Wiki re-opens from disk, Todos is replaced, and both are
 * marked changed so the next sync uploads the restored data over the reset.
 */
export async function restoreFactoryBackup(get: VaultGet, id: string): Promise<{ workspaces: number; todos: number | null }> {
  const res = await restoreFactoryBackupFiles(id);
  for (const wsId of res.workspaceIds) clearDeletedWorkspace(wsId);
  markWorkspaceRegistryDirty();
  await get().initWorkspaces();
  get().markDirty();
  const todos = res.tesseraSnapshot ? atlasBus.restoreTessera(res.tesseraSnapshot) : null;
  atlasBus.appendSyncLog({
    source: "atlas",
    level: "success",
    message: `Restored factory reset backup ${id}`,
    detail: `${res.workspaceIds.length} workspace(s)${todos === null ? "" : `, ${todos} todo item(s)`}`,
  });
  return { workspaces: res.workspaceIds.length, todos };
}
