import { computeNoteContentDigest } from "./gdriveCrypto.ts";
import type { VaultNote } from "../types/vault.ts";

export interface NoteSyncConflict {
  noteId: string;
  title: string;
  localNote: VaultNote;
  remoteNote: VaultNote;
  mergedSuggestion: VaultNote;
  /** B-03: `disk` = the file was changed outside the app; default/undefined = Google Drive. */
  source?: "drive" | "disk";
}

function normalizeText(value: string | undefined): string {
  return (value ?? "").replace(/\r\n/g, "\n").trim();
}

function normalizeTags(tags: string[] | undefined): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim()).filter(Boolean))).sort();
}

function stableStringify(obj: Record<string, unknown> | undefined): string {
  if (!obj) return "{}";
  const keys = Object.keys(obj).sort();
  const sorted: Record<string, unknown> = {};
  for (const k of keys) sorted[k] = obj[k];
  return JSON.stringify(sorted);
}

function mergeMetadata(winner: VaultNote, loser: VaultNote): VaultNote {
  const unionTags = Array.from(
    new Set([...(winner.tags ?? []), ...(loser.tags ?? [])].filter((t) => t !== "sync-conflict"))
  );
  return {
    ...winner,
    tags: unionTags,
    properties: { ...(loser.properties ?? {}), ...(winner.properties ?? {}) },
    updatedAt: Math.max(winner.updatedAt, loser.updatedAt),
  };
}

export function buildMergedSuggestion(localNote: VaultNote, remoteNote: VaultNote): VaultNote {
  const winner = remoteNote.updatedAt >= localNote.updatedAt ? remoteNote : localNote;
  const loser = winner === remoteNote ? localNote : remoteNote;
  const localBody = normalizeText(localNote.body);
  const remoteBody = normalizeText(remoteNote.body);
  let mergedBody = winner.body;
  if (localBody && remoteBody && localBody !== remoteBody) {
    mergedBody = `${localNote.body.trimEnd()}\n\n---\n\n${remoteNote.body.trimStart()}`;
  } else if (!localBody && remoteBody) {
    mergedBody = remoteNote.body;
  } else if (localBody && !remoteBody) {
    mergedBody = localNote.body;
  }
  return {
    ...mergeMetadata(winner, loser),
    body: mergedBody,
    updatedAt: Math.max(Date.now(), winner.updatedAt + 1),
  };
}

/**
 * Safe 3-way merge for notes without creating duplicate conflict files:
 * - Preserves deletion tombstones and workspace reset cutoffs.
 * - Normalizes line endings, tag order, and property key order to eliminate false conflicts.
 * - Auto-merges non-overlapping metadata edits and pure append/prepend body extensions.
 * - Surfaces true divergent content edits as in-place `NoteSyncConflict[]` for user resolution.
 */
export function mergeNotesSafely(
  localNotes: VaultNote[],
  remoteNotes: VaultNote[],
  lastSyncedAt: number | null,
  deletedTombstones: Record<string, number> = {},
  resetAt: number | null = null,
  baseNoteHashes: Record<string, string> = {}
): { merged: VaultNote[]; conflictCount: number; conflicts: NoteSyncConflict[] } {
  const byId = new Map<string, VaultNote>();
  const conflicts: NoteSyncConflict[] = [];
  const syncCutoff = lastSyncedAt ?? 0;
  const resetCutoff = resetAt ?? 0;

  for (const ln of localNotes) {
    const baseHash = baseNoteHashes[ln.id];
    const localEditedSinceSync = baseHash
      ? computeNoteContentDigest(ln) !== baseHash
      : syncCutoff > 0 && ln.updatedAt > syncCutoff;
    const deletedAt = deletedTombstones[ln.id];
    if (
      (deletedAt && ln.updatedAt <= deletedAt && !localEditedSinceSync) ||
      (resetCutoff > 0 && ln.updatedAt <= resetCutoff)
    ) {
      continue;
    }
    byId.set(ln.id, ln);
  }

  for (const rn of remoteNotes) {
    const deletedAt = deletedTombstones[rn.id];
    if ((deletedAt && rn.updatedAt <= deletedAt) || (resetCutoff > 0 && rn.updatedAt <= resetCutoff)) {
      continue;
    }

    const ln = byId.get(rn.id);
    if (!ln) {
      byId.set(rn.id, rn);
      continue;
    }

    const sameNormalizedContent =
      normalizeText(ln.title) === normalizeText(rn.title) &&
      normalizeText(ln.body) === normalizeText(rn.body) &&
      ln.folder === rn.folder &&
      ln.status === rn.status &&
      (ln.icon ?? "") === (rn.icon ?? "") &&
      Boolean(ln.favorite) === Boolean(rn.favorite) &&
      Boolean(ln.pinned) === Boolean(rn.pinned) &&
      JSON.stringify(normalizeTags(ln.tags)) === JSON.stringify(normalizeTags(rn.tags)) &&
      stableStringify(ln.properties) === stableStringify(rn.properties) &&
      Boolean(ln.trashedAt) === Boolean(rn.trashedAt);

    if (sameNormalizedContent) {
      byId.set(rn.id, rn.updatedAt >= ln.updatedAt ? rn : ln);
      continue;
    }

    const baseHash = baseNoteHashes[rn.id];
    let localChanged: boolean;
    let remoteChanged: boolean;
    if (baseHash) {
      localChanged = computeNoteContentDigest(ln) !== baseHash;
      remoteChanged = computeNoteContentDigest(rn) !== baseHash;
    } else if (syncCutoff > 0) {
      localChanged = ln.updatedAt > syncCutoff;
      remoteChanged = rn.updatedAt > syncCutoff;
    } else {
      // Unbaselined first sync with differing content on both sides.
      localChanged = true;
      remoteChanged = true;
    }

    if (localChanged && remoteChanged) {
      const sameTitleAndBody =
        normalizeText(ln.title) === normalizeText(rn.title) &&
        normalizeText(ln.body) === normalizeText(rn.body);

      // 1. Metadata-only difference (tags, folder, pinned, favorite, status, properties): auto-merge cleanly.
      if (sameTitleAndBody) {
        const winner = rn.updatedAt >= ln.updatedAt ? rn : ln;
        const loser = winner === rn ? ln : rn;
        byId.set(rn.id, mergeMetadata(winner, loser));
        continue;
      }

      // 2. True divergent content edit: keep existing note in-place (NO duplicate file!) and queue conflict for resolution.
      const primary = rn.updatedAt >= ln.updatedAt ? rn : ln;
      byId.set(rn.id, primary);
      conflicts.push({
        noteId: rn.id,
        title: ln.title || rn.title || "Untitled",
        localNote: ln,
        remoteNote: rn,
        mergedSuggestion: buildMergedSuggestion(ln, rn),
      });
    } else if (remoteChanged && !localChanged) {
      byId.set(rn.id, rn);
    } else if (!localChanged && !remoteChanged && rn.updatedAt >= ln.updatedAt) {
      byId.set(rn.id, rn);
    }
  }

  return {
    merged: Array.from(byId.values()),
    conflictCount: conflicts.length,
    conflicts,
  };
}
