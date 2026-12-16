/**
 * B-03: decide what to do with note files changed outside the app (Obsidian, git, Syncthing,
 * another machine). Pure logic, so it is unit-tested; the polling lives in
 * `hooks/useExternalVaultChanges.ts`.
 */

/** Mirrors `ExternalChangeDto` in `src-tauri/src/vault_commands/external.rs`. */
export interface ExternalChange {
  relPath: string;
  kind: "modified" | "added" | "deleted" | "overwritten";
  mtimeMs: number;
  /** For `overwritten`: where the outside version was kept (`.loreweft/conflicts/...`). */
  copyPath?: string;
}

export interface ExternalChangePlan {
  /** Re-read from disk and replace (or add) the note in the store. */
  reload: ExternalChange[];
  /** The note has unsaved edits here too: ask the user (conflict modal). */
  conflicts: Array<ExternalChange & { noteId: string }>;
  /** Files removed outside the app; the note stays open here and a save recreates it. */
  deleted: Array<ExternalChange & { noteId?: string }>;
  /** A save here replaced an outside edit; the outside version was kept as a copy. */
  overwritten: ExternalChange[];
}

/**
 * @param pathToId  vault-relative path -> note id, for notes the app knows.
 * @param hasUnsavedEdits  true while a save for that note is pending.
 * @param seenConflicts  `relPath@mtime` keys already shown, so one edit asks only once.
 */
export function planExternalChanges(
  changes: ExternalChange[],
  pathToId: Map<string, string>,
  hasUnsavedEdits: (noteId: string) => boolean,
  seenConflicts: Set<string>
): ExternalChangePlan {
  const plan: ExternalChangePlan = { reload: [], conflicts: [], deleted: [], overwritten: [] };
  for (const change of changes) {
    const noteId = pathToId.get(change.relPath);
    if (change.kind === "overwritten") {
      plan.overwritten.push(change);
      continue;
    }
    if (change.kind === "deleted") {
      plan.deleted.push({ ...change, noteId });
      continue;
    }
    if (noteId && hasUnsavedEdits(noteId)) {
      const key = `${change.relPath}@${change.mtimeMs}`;
      if (!seenConflicts.has(key)) {
        seenConflicts.add(key);
        plan.conflicts.push({ ...change, noteId });
      }
      continue;
    }
    plan.reload.push(change);
  }
  return plan;
}

export function describeDeleted(deleted: ExternalChangePlan["deleted"]): string | null {
  if (deleted.length === 0) return null;
  const names = deleted
    .slice(0, 3)
    .map((d) => d.relPath.split("/").pop()?.replace(/\.md$/i, "") ?? d.relPath)
    .join(", ");
  const more = deleted.length > 3 ? ` and ${deleted.length - 3} more` : "";
  const n = deleted.length;
  return `${n} note file${n === 1 ? " was" : "s were"} deleted outside the app (${names}${more}). ${
    n === 1 ? "It is" : "They are"
  } still open here; editing ${n === 1 ? "it" : "one"} saves it back to disk.`;
}

export function describeOverwritten(overwritten: ExternalChange[]): string | null {
  if (overwritten.length === 0) return null;
  const first = overwritten[0];
  const name = first.relPath.split("/").pop()?.replace(/\.md$/i, "") ?? first.relPath;
  const more = overwritten.length > 1 ? ` (and ${overwritten.length - 1} more)` : "";
  return `"${name}"${more} was also changed outside the app. Your version was saved; the outside version is kept at ${first.copyPath ?? ".loreweft/conflicts/"}.`;
}
