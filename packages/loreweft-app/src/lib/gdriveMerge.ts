import { computeNoteContentDigest } from "./gdriveCrypto.ts";
import type { VaultNote } from "../types/vault.ts";

/**
 * Safe 3-way merge for notes: preserves offline edits on both sides, respects deletion tombstones
 * across both local and remote notes so deleted items cannot resurrect, uses base content hashes
 * when available, and creates explicit conflict copies on concurrent edits.
 */
export function mergeNotesSafely(
  localNotes: VaultNote[],
  remoteNotes: VaultNote[],
  lastSyncedAt: number | null,
  deletedTombstones: Record<string, number> = {},
  resetAt: number | null = null,
  baseNoteHashes: Record<string, string> = {}
): { merged: VaultNote[]; conflictCount: number } {
  const byId = new Map<string, VaultNote>();
  const conflicts: VaultNote[] = [];
  const syncCutoff = lastSyncedAt ?? 0;
  const resetCutoff = resetAt ?? 0;

  for (const ln of localNotes) {
    const deletedAt = deletedTombstones[ln.id];
    if ((deletedAt && ln.updatedAt <= deletedAt) || (resetCutoff > 0 && ln.updatedAt <= resetCutoff)) {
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

    const sameContent =
      ln.title === rn.title &&
      ln.body === rn.body &&
      ln.folder === rn.folder &&
      ln.status === rn.status &&
      (ln.icon ?? "") === (rn.icon ?? "") &&
      Boolean(ln.favorite) === Boolean(rn.favorite) &&
      Boolean(ln.pinned) === Boolean(rn.pinned) &&
      JSON.stringify(ln.tags) === JSON.stringify(rn.tags) &&
      JSON.stringify(ln.properties ?? {}) === JSON.stringify(rn.properties ?? {}) &&
      Boolean(ln.trashedAt) === Boolean(rn.trashedAt);

    if (sameContent) {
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
      // Unbaselined first sync with differing content on both sides: preserve both as a conflict copy.
      localChanged = true;
      remoteChanged = true;
    }

    if (localChanged && remoteChanged) {
      const winner = rn.updatedAt >= ln.updatedAt ? rn : ln;
      const loser = rn.updatedAt >= ln.updatedAt ? ln : rn;
      byId.set(rn.id, winner);
      const stamp = new Date().toISOString().slice(0, 10);
      conflicts.push({
        ...loser,
        id: `${loser.id}_CONFLICT_${Date.now().toString(36).toUpperCase()}`,
        title: `${loser.title} (Conflict ${stamp})`,
        tags: Array.from(new Set([...loser.tags, "sync-conflict"])),
        updatedAt: Math.max(Date.now(), resetCutoff > 0 ? resetCutoff + 1 : 0),
      });
    } else if (remoteChanged && !localChanged) {
      byId.set(rn.id, rn);
    } else if (!localChanged && !remoteChanged && rn.updatedAt >= ln.updatedAt) {
      byId.set(rn.id, rn);
    }
  }

  return {
    merged: [...Array.from(byId.values()), ...conflicts],
    conflictCount: conflicts.length,
  };
}
