import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { buildMergedSuggestion } from "../lib/gdriveMerge.ts";
import { describeDeleted, describeOverwritten, planExternalChanges, type ExternalChange } from "../lib/externalVaultChanges.ts";
import { dtoToVaultNote, isDesktopRuntime, type DiskNoteDto } from "../lib/nativeVaultCore.ts";
import { useVaultStore } from "../store/useVaultStore";
import { persistActiveWorkspaceSnapshot } from "../store/vaultPersistenceSnapshot.ts";
import { diskSaveTimers, noteDiskPathMap, pendingDiskNotes } from "../store/vaultPersistenceState.ts";

const POLL_MS = 4000;

function readDiskNote(vaultPath: string, relPath: string, markSeen: boolean): Promise<DiskNoteDto> {
  return invoke<DiskNoteDto>("vault_read_note", { vaultPath, relPath, markSeen });
}

/**
 * B-03: while a desktop folder vault is open, poll for note files changed outside the app
 * (every 4 s while visible, and on focus). Clean notes are reloaded in place (the editor picks
 * up the new body); notes with unsaved edits open the conflict modal (disk vs. yours); deleted
 * files are reported once. A save never loses the disk version: the Rust side copies it to
 * `.loreweft/conflicts/` before overwriting an externally changed file.
 */
export function useExternalVaultChanges(): void {
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let busy = false;
    let disposed = false;
    const seenConflicts = new Set<string>();

    const tick = async () => {
      if (busy || disposed || document.visibilityState !== "visible") return;
      const vaultPath = useVaultStore.getState().diskVaultPath;
      if (!vaultPath) return;
      busy = true;
      try {
        const changes = await invoke<ExternalChange[]>("vault_check_external_changes", { vaultPath });
        if (disposed || !changes.length || useVaultStore.getState().diskVaultPath !== vaultPath) return;
        const pathToId = new Map(Array.from(noteDiskPathMap, ([id, rel]) => [rel, id] as [string, string]));
        const plan = planExternalChanges(
          changes,
          pathToId,
          (id) => pendingDiskNotes.has(id) || diskSaveTimers.has(id),
          seenConflicts
        );

        let reloaded = 0;
        for (const change of plan.reload) {
          const dto = await readDiskNote(vaultPath, change.relPath, true);
          if (useVaultStore.getState().diskVaultPath !== vaultPath) return;
          const note = dtoToVaultNote(dto);
          noteDiskPathMap.set(note.id, dto.relPath);
          useVaultStore.setState((s) => ({
            notes: s.notes.some((n) => n.id === note.id)
              ? s.notes.map((n) => (n.id === note.id ? note : n))
              : [...s.notes, note],
          }));
          reloaded += 1;
        }

        for (const change of plan.conflicts) {
          const local = useVaultStore.getState().notes.find((n) => n.id === change.noteId);
          if (!local) continue;
          const disk = dtoToVaultNote(await readDiskNote(vaultPath, change.relPath, false));
          useVaultStore.setState((s) => ({
            pendingNoteConflicts: [
              ...s.pendingNoteConflicts.filter((c) => c.noteId !== local.id),
              {
                noteId: local.id,
                title: local.title,
                localNote: local,
                remoteNote: { ...disk, id: local.id },
                mergedSuggestion: buildMergedSuggestion(local, { ...disk, id: local.id }),
                source: "disk",
              },
            ],
          }));
        }

        for (const message of [describeOverwritten(plan.overwritten), describeDeleted(plan.deleted)]) {
          if (message) {
            window.dispatchEvent(new CustomEvent("loreweft:save-error", { detail: { kind: "data", message } }));
          }
        }
        if (reloaded > 0) persistActiveWorkspaceSnapshot(useVaultStore.getState());
      } catch {
        // Vault closed/switched mid-check or IPC unavailable: try again on the next tick.
      } finally {
        busy = false;
      }
    };

    const timer = window.setInterval(() => void tick(), POLL_MS);
    const onFocus = () => void tick();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);
}
