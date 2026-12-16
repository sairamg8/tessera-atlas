import { isAndroidTauriRuntime, mirrorAndroidAutoBackup } from "../lib/nativeVault.ts";
import { clearDirtyWorkspaceJournal } from "./dirtyNoteJournal.ts";
import { clearDirtyWorkspaceExtrasJournal } from "./dirtyWorkspaceExtrasJournal.ts";
import { ps, diskSaveTimers, pendingDiskNotes, inFlightWrites, isPendingSaveValid } from "./vaultPersistenceState.ts";
import { reportSaveError, trackInFlight } from "./vaultPersistenceCore.ts";
import { enqueueDiskNoteWrite } from "./vaultPersistenceNotes.ts";
import { runDiskBoardsWrite, runDiskCollectionsWrite, runDiskCheckpointsWrite, runDiskAttachmentsMetaWrite } from "./vaultPersistenceExtras.ts";
import { persistIdbSnapshotNow, writeWorkspaceMetaNow } from "./vaultPersistenceSnapshot.ts";

export function clearPendingIdbSnapshotForWorkspace(workspaceId: string): void {
  if (ps.pendingIdbSnapshot?.snapshot.workspaceId === workspaceId) {
    if (ps.idbSaveTimer) {
      clearTimeout(ps.idbSaveTimer);
      ps.idbSaveTimer = null;
    }
    ps.pendingIdbSnapshot = null;
  }
  if (ps.pendingWsMetaSave?.record.id === workspaceId) {
    if (ps.wsMetaSaveTimer) {
      clearTimeout(ps.wsMetaSaveTimer);
      ps.wsMetaSaveTimer = null;
    }
    ps.pendingWsMetaSave = null;
  }
  clearDirtyWorkspaceJournal(workspaceId, Number.MAX_SAFE_INTEGER);
  clearDirtyWorkspaceExtrasJournal(workspaceId, Number.MAX_SAFE_INTEGER);
}

export async function flushAllPendingWrites(): Promise<void> {
  const notePromises: Promise<void>[] = [];
  for (const [noteId, timer] of diskSaveTimers.entries()) {
    clearTimeout(timer);
    diskSaveTimers.delete(noteId);
  }
  for (const [, entry] of pendingDiskNotes.entries()) {
    pendingDiskNotes.delete(entry.note.id);
    if (entry.gen === ps.activeWorkspaceGen) {
      notePromises.push(enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen, entry.workspaceId));
    }
  }

  if (ps.diskBoardsTimer) {
    clearTimeout(ps.diskBoardsTimer);
    ps.diskBoardsTimer = null;
  }
  if (ps.pendingBoardsSave) {
    const p = ps.pendingBoardsSave;
    ps.pendingBoardsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(runDiskBoardsWrite(p));
    }
  }

  if (ps.diskCollectionsTimer) {
    clearTimeout(ps.diskCollectionsTimer);
    ps.diskCollectionsTimer = null;
  }
  if (ps.pendingCollectionsSave) {
    const p = ps.pendingCollectionsSave;
    ps.pendingCollectionsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(runDiskCollectionsWrite(p));
    }
  }

  if (ps.diskCheckpointsTimer) {
    clearTimeout(ps.diskCheckpointsTimer);
    ps.diskCheckpointsTimer = null;
  }
  if (ps.pendingCheckpointsSave) {
    const p = ps.pendingCheckpointsSave;
    ps.pendingCheckpointsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(runDiskCheckpointsWrite(p));
    }
  }

  if (ps.diskAttachmentsMetaTimer) {
    clearTimeout(ps.diskAttachmentsMetaTimer);
    ps.diskAttachmentsMetaTimer = null;
  }
  if (ps.pendingAttachmentsMetaSave) {
    const p = ps.pendingAttachmentsMetaSave;
    ps.pendingAttachmentsMetaSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(runDiskAttachmentsMetaWrite(p));
    }
  }

  if (ps.idbSaveTimer) {
    clearTimeout(ps.idbSaveTimer);
    ps.idbSaveTimer = null;
  }
  if (ps.pendingIdbSnapshot) {
    const pending = ps.pendingIdbSnapshot;
    ps.pendingIdbSnapshot = null;
    if (pending.gen === ps.activeWorkspaceGen) {
      notePromises.push(
        trackInFlight(
          persistIdbSnapshotNow(pending.snapshot, pending.gen).catch((err) => {
            console.error("[flushAllPendingWrites] IndexedDB snapshot write failed (dirty journal preserved):", err);
          })
        )
      );
    }
  }

  if (ps.wsMetaSaveTimer) {
    clearTimeout(ps.wsMetaSaveTimer);
    ps.wsMetaSaveTimer = null;
  }
  if (ps.pendingWsMetaSave) {
    const pending = ps.pendingWsMetaSave;
    ps.pendingWsMetaSave = null;
    if (pending.gen === ps.activeWorkspaceGen) {
      notePromises.push(
        trackInFlight(
          writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch((err) => {
            reportSaveError("workspace-meta", err);
          })
        )
      );
    }
  }

  await Promise.all([...notePromises, ...Array.from(inFlightWrites)]);
  if (
    isAndroidTauriRuntime() &&
    ps.latestKnowledgeMirrorPayload &&
    ps.latestKnowledgeMirrorPayload.key !== ps.lastMirroredKnowledgeKey
  ) {
    if (mirrorAndroidAutoBackup("tessera-atlas-knowledge-autobackup.json", ps.latestKnowledgeMirrorPayload.json)) {
      ps.lastMirroredKnowledgeKey = ps.latestKnowledgeMirrorPayload.key;
    }
  }
}

if (typeof window !== "undefined") {
  const w = window as unknown as {
    __loreweftFlushPendingWrites?: () => Promise<void>;
    __loreweftCommitPendingEdits?: () => void;
    __loreweftLifecycleBound?: boolean;
  };
  const flushWithCommit = (): Promise<void> => {
    try {
      w.__loreweftCommitPendingEdits?.();
    } catch {
      // Ignore pending edit commit errors during teardown
    }
    return flushAllPendingWrites();
  };
  w.__loreweftFlushPendingWrites = flushWithCommit;
  if (!w.__loreweftLifecycleBound) {
    w.__loreweftLifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void flushWithCommit();
      }
    });
    window.addEventListener("blur", () => {
      void flushWithCommit();
    });
    window.addEventListener("pagehide", () => {
      void flushWithCommit();
    });
    window.addEventListener("beforeunload", () => {
      void flushWithCommit();
    });
  }
}
