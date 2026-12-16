import { isDesktopRuntime, saveDiskNote } from "../lib/nativeVault.ts";
import type { VaultNote } from "../types/vault.ts";
import { clearDirtyNoteIfNotNewer } from "./dirtyNoteJournal.ts";
import { ps, diskSaveTimers, pendingDiskNotes, noteDiskPathMap, noteWriteChains, isPendingSaveValid } from "./vaultPersistenceState.ts";
import type { DiskSaveContextOpts } from "./vaultPersistenceState.ts";
import { reportSaveError, trackInFlight } from "./vaultPersistenceCore.ts";

export function enqueueDiskNoteWrite(vaultPath: string, note: VaultNote, gen: number, workspaceId?: string): Promise<void> {
  const prevChain = noteWriteChains.get(note.id) ?? Promise.resolve();
  const nextChain = prevChain
    .catch((err) => {
      reportSaveError("note", err);
    })
    .then(async () => {
      if (gen !== ps.activeWorkspaceGen) return;
      const prevRel = noteDiskPathMap.get(note.id);
      // B-13: retry transient failures (EBUSY on synced folders, brief ENOSPC) like boards do.
      let nextRel = "";
      let lastErr: unknown;
      let saved = false;
      for (let attempt = 0; attempt < 3 && !saved; attempt += 1) {
        try {
          nextRel = await saveDiskNote(vaultPath, note, prevRel);
          saved = true;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
      if (!saved) throw lastErr;
      if (gen === ps.activeWorkspaceGen) {
        noteDiskPathMap.set(note.id, nextRel);
        if (workspaceId) {
          clearDirtyNoteIfNotNewer(workspaceId, note.id, note.updatedAt);
        }
      }
    })
    .catch((err) => {
      reportSaveError("note", err);
    });
  let tracked!: Promise<void>;
  tracked = trackInFlight(
    nextChain.finally(() => {
      if (noteWriteChains.get(note.id) === tracked) {
        noteWriteChains.delete(note.id);
      }
    })
  );
  noteWriteChains.set(note.id, tracked);
  return tracked;
}

export function cancelPendingNoteWrite(noteId: string): void {
  const t = diskSaveTimers.get(noteId);
  if (t) {
    clearTimeout(t);
    diskSaveTimers.delete(noteId);
  }
  pendingDiskNotes.delete(noteId);
}

export function scheduleDiskNoteSave(
  vaultPath: string | null,
  note: VaultNote,
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = ps.activeWorkspaceGen;
  const existing = diskSaveTimers.get(note.id);
  if (existing) clearTimeout(existing);
  if (opts?.immediate) {
    diskSaveTimers.delete(note.id);
    pendingDiskNotes.delete(note.id);
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void enqueueDiskNoteWrite(vaultPath, note, gen, opts.workspaceId);
    }
    return;
  }
  pendingDiskNotes.set(note.id, { vaultPath, note, gen, workspaceId: opts?.workspaceId });
  const timer = setTimeout(() => {
    diskSaveTimers.delete(note.id);
    const entry = pendingDiskNotes.get(note.id);
    pendingDiskNotes.delete(note.id);
    if (!entry || !isPendingSaveValid(entry.vaultPath, entry.gen, opts)) return;
    void enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen, entry.workspaceId);
  }, 250);
  diskSaveTimers.set(note.id, timer);
}
