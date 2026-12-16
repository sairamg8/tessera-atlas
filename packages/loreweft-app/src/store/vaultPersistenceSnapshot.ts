import { idbPutWorkspace, idbPutWorkspaceRecord } from "../lib/indexedDbStorage.ts";
import { isAndroidTauriRuntime, isDesktopRuntime, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../lib/nativeVault.ts";
import type { WorkspaceRecord, WorkspaceSnapshotData } from "../types/vault.ts";
import { buildSnapshotFromState } from "./vaultHelpers.ts";
import { clearDirtyWorkspaceJournal } from "./dirtyNoteJournal.ts";
import { clearDirtyWorkspaceExtrasJournal } from "./dirtyWorkspaceExtrasJournal.ts";
import type { VaultStore } from "./vaultTypes.ts";
import { ps } from "./vaultPersistenceState.ts";
import { reportSaveError, serializedWrite, trackInFlight } from "./vaultPersistenceCore.ts";

export async function persistIdbSnapshotNow(snapshot: WorkspaceSnapshotData, gen: number): Promise<void> {
  await idbPutWorkspace(snapshot);
  if (gen === ps.activeWorkspaceGen) {
    const maxNoteTs = snapshot.notes.reduce((m, n) => Math.max(m, n.updatedAt), 0);
    const savedUpTo = Math.max(snapshot.updatedAt, maxNoteTs);
    clearDirtyWorkspaceJournal(snapshot.workspaceId, savedUpTo, undefined, snapshot.notes);
    clearDirtyWorkspaceExtrasJournal(snapshot.workspaceId, savedUpTo, undefined, snapshot);
  }
}

export function scheduleIdbWorkspaceSave(snapshot: WorkspaceSnapshotData, immediate = false): void {
  const gen = ps.activeWorkspaceGen;
  if (ps.idbSaveTimer) clearTimeout(ps.idbSaveTimer);
  if (immediate) {
    ps.idbSaveTimer = null;
    ps.pendingIdbSnapshot = null;
    void trackInFlight(
      persistIdbSnapshotNow(snapshot, gen).catch((err) => {
        console.error("[scheduleIdbWorkspaceSave] IndexedDB snapshot write failed (dirty journal preserved):", err);
      })
    );
    return;
  }
  ps.pendingIdbSnapshot = { snapshot, gen };
  ps.idbSaveTimer = setTimeout(() => {
    ps.idbSaveTimer = null;
    const pending = ps.pendingIdbSnapshot;
    ps.pendingIdbSnapshot = null;
    if (!pending || pending.gen !== ps.activeWorkspaceGen) return;
    void trackInFlight(
      persistIdbSnapshotNow(pending.snapshot, pending.gen).catch((err) => {
        console.error("[scheduleIdbWorkspaceSave] IndexedDB snapshot write failed (dirty journal preserved):", err);
      })
    );
  }, 250);
}


export function persistActiveWorkspaceSnapshot(s: VaultStore, immediate = false): void {
  if (!s.workspacesReady) return;
  const activeWs = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !s.diskVaultPath) {
    scheduleIdbWorkspaceSave(buildSnapshotFromState(s), immediate);
  }
  if (isAndroidTauriRuntime() && s.notes.length > 0) {
    const key = `${s.activeWorkspaceId}:${s.notes.length}:${s.notes.reduce((acc, n) => Math.max(acc, n.updatedAt), 0)}`;
    if (key !== ps.latestKnowledgeMirrorPayload?.key) {
      ps.latestKnowledgeMirrorPayload = {
        key,
        json: JSON.stringify({
          workspaceId: s.activeWorkspaceId,
          notes: s.notes,
          deletedNotes: s.deletedNotes,
          resetAt: s.resetAt ?? null,
          folders: s.folders,
          canvasBoards: s.canvasBoards,
          savedCollections: s.savedCollections,
          attachments: s.attachments,
          exportedAt: Date.now(),
        }),
      };
    }
  }
}

export function writeWorkspaceMetaNow(record: WorkspaceRecord, vaultPath: string | null): Promise<void> {
  if (record.storageKind === "local-folder" && vaultPath && isDesktopRuntime()) {
    return serializedWrite(`wsmeta:${vaultPath}`, "workspace-meta", () =>
      Promise.all([saveDiskWorkspaceMeta(vaultPath, record), upsertDesktopWorkspace(record)])
    ).then(() => undefined);
  }
  return idbPutWorkspaceRecord(record).then(() => undefined);
}

export function scheduleWorkspaceMetaSave(
  record: WorkspaceRecord,
  vaultPath: string | null
): void {
  const gen = ps.activeWorkspaceGen;
  ps.pendingWsMetaSave = { record, vaultPath, gen };
  if (ps.wsMetaSaveTimer) clearTimeout(ps.wsMetaSaveTimer);
  ps.wsMetaSaveTimer = setTimeout(() => {
    ps.wsMetaSaveTimer = null;
    const pending = ps.pendingWsMetaSave;
    ps.pendingWsMetaSave = null;
    if (!pending || pending.gen !== ps.activeWorkspaceGen) return;
    void trackInFlight(
      writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch((err) => {
        reportSaveError("workspace-meta", err);
      })
    );
  }, 200);
}
