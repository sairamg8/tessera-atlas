import type { BoardTab, ConflictPolicy, DeskTab, SyncDirectionStats, TesseraItem, TesseraSnapshot } from "./types.ts";
import { MERGEABLE_FIELDS, type SyncConflict, canonicalItemContent, fieldEqual } from "./itemBase.ts";

/**
 * 3-Way Item Merger against common ancestor `base`:
 * - Checks both Cloud -> Local and Local -> Cloud directions.
 * - Single-device sequential/rapid edits (`localChanged && !remoteChanged`) or cloud-only edits fast-forward cleanly.
 * - Non-colliding field edits auto-merge both sides.
 * - Under `"auto"` / `"lww"` (default), true collisions resolve automatically by latest `updatedAt` (with union tags).
 * - Under `"prompt"`, true collisions emit `SyncConflict[]` while preserving `local` until resolved.
 */
export function mergeItems3Way(
  base: TesseraItem[],
  local: TesseraItem[],
  remote: TesseraItem[],
  policy: ConflictPolicy = "auto",
  sessions: TesseraSnapshot["sessions"] = []
): { items: TesseraItem[]; conflicts: SyncConflict[]; stats: SyncDirectionStats } {
  const baseMap = new Map(base.map((i) => [i.id, i]));
  const localMap = new Map(local.map((i) => [i.id, i]));
  const remoteMap = new Map(remote.map((i) => [i.id, i]));
  const allIds = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()]);

  const sessionMinutesByItem = new Map<string, number>();
  const hasTombstonedSessionByItem = new Set<string>();
  for (const s of sessions) {
    if (s.deletedAt) {
      hasTombstonedSessionByItem.add(s.itemId);
      continue;
    }
    sessionMinutesByItem.set(s.itemId, (sessionMinutesByItem.get(s.itemId) ?? 0) + (s.actualMinutes || 0));
  }

  const out: TesseraItem[] = [];
  const conflicts: SyncConflict[] = [];
  const stats: SyncDirectionStats = { cloudToLocal: 0, localToCloud: 0, autoResolved: 0 };

  const appendConflictCopy = (loser: TesseraItem, baseId: string) => {
    const copyId = `${baseId}_copy_${loser.updatedAt}`;
    if (localMap.has(copyId) || remoteMap.has(copyId)) return;
    const usedKeys = new Set([
      ...Array.from(localMap.values()).map((i) => i.key),
      ...Array.from(remoteMap.values()).map((i) => i.key),
      ...out.map((i) => i.key)
    ]);
    let copyKey = `${loser.key}-COPY`;
    let suffix = 2;
    while (usedKeys.has(copyKey)) {
      copyKey = `${loser.key}-COPY-${suffix++}`;
    }
    out.push({
      ...loser,
      id: copyId,
      key: copyKey,
      deletedAt: undefined,
      title: `${loser.title} (Conflict Copy)`,
      tags: Array.from(new Set([...(loser.tags ?? []), "conflict-copy"]))
    });
  };

  for (const id of allIds) {
    const b = baseMap.get(id) ?? null;
    const l = localMap.get(id) ?? null;
    const r = remoteMap.get(id) ?? null;

    if (!l && !r) continue;
    if (l && !r) {
      stats.localToCloud += 1;
      const sessionSum = sessionMinutesByItem.get(id) ?? 0;
      const reconciledLogged = Math.max(l.loggedMin || 0, sessionSum);
      out.push(reconciledLogged !== l.loggedMin ? { ...l, loggedMin: reconciledLogged } : l);
      continue;
    }
    if (!l && r) {
      stats.cloudToLocal += 1;
      const sessionSum = sessionMinutesByItem.get(id) ?? 0;
      const reconciledLogged = Math.max(r.loggedMin || 0, sessionSum);
      out.push(reconciledLogged !== r.loggedMin ? { ...r, loggedMin: reconciledLogged } : r);
      continue;
    }

    // Both local and remote exist
    const localItem = l!;
    const remoteItem = r!;
    const sessionSum = sessionMinutesByItem.get(id) ?? 0;
    const lHash = canonicalItemContent(localItem);
    const rHash = canonicalItemContent(remoteItem);
    const bHash = canonicalItemContent(b);
    const localChanged = !b || lHash !== bHash;
    const remoteChanged = !b || rHash !== bHash;
    const remoteNewer = remoteItem.updatedAt > localItem.updatedAt;
    const winnerForLog = remoteNewer ? remoteItem : localItem;
    const reconciledLogged = hasTombstonedSessionByItem.has(id)
      ? localChanged && !remoteChanged
        ? Math.max(localItem.loggedMin || 0, sessionSum)
        : !localChanged && remoteChanged
          ? Math.max(remoteItem.loggedMin || 0, sessionSum)
          : Math.max(winnerForLog.loggedMin || 0, sessionSum)
      : Math.max(localItem.loggedMin || 0, remoteItem.loggedMin || 0, sessionSum);

    // Tombstone handling: respect 3-way directionality and prompt/copy policies on Delete vs Edit collisions
    if (localItem.deletedAt || remoteItem.deletedAt) {
      const remoteNewer = remoteItem.updatedAt > localItem.updatedAt;
      if (localItem.deletedAt && remoteItem.deletedAt) {
        const winner = remoteNewer ? remoteItem : localItem;
        out.push({ ...winner, loggedMin: reconciledLogged });
        continue;
      }
      if (localChanged && !remoteChanged) {
        stats.localToCloud += 1;
        out.push({ ...localItem, loggedMin: reconciledLogged });
        continue;
      }
      if (!localChanged && remoteChanged) {
        stats.cloudToLocal += 1;
        out.push({ ...remoteItem, loggedMin: reconciledLogged });
        continue;
      }
      if (policy === "prompt") {
        conflicts.push({
          itemId: localItem.id,
          itemKey: localItem.key,
          baseItem: b,
          localItem,
          remoteItem
        });
        out.push({ ...localItem, loggedMin: reconciledLogged });
        continue;
      }
      const winner = remoteNewer ? remoteItem : localItem;
      const loser = winner === remoteItem ? localItem : remoteItem;
      stats.autoResolved += 1;
      if (remoteNewer) stats.cloudToLocal += 1;
      else stats.localToCloud += 1;
      out.push({ ...winner, loggedMin: reconciledLogged });
      if (policy === "copy" && winner.deletedAt && !loser.deletedAt) {
        appendConflictCopy(loser, id);
      }
      continue;
    }

    // Identical content
    if (lHash === rHash) {
      const winner = remoteItem.updatedAt > localItem.updatedAt ? remoteItem : localItem;
      out.push({ ...winner, loggedMin: reconciledLogged });
      continue;
    }

    // Fast-forward: only local changed since base (Local -> Cloud)
    if (localChanged && !remoteChanged) {
      stats.localToCloud += 1;
      out.push({ ...localItem, loggedMin: reconciledLogged });
      continue;
    }

    // Fast-forward: only remote changed since base (Cloud -> Local)
    if (!localChanged && remoteChanged) {
      stats.cloudToLocal += 1;
      out.push({ ...remoteItem, loggedMin: reconciledLogged });
      continue;
    }

    // Both changed since base (or no base yet): perform field-level 3-way merge
    const normTags = (tags: string[] | undefined) => [...new Set(tags ?? [])].sort();
    const baseTags = b ? normTags(b.tags) : [];
    const localTags = normTags(localItem.tags);
    const remoteTags = normTags(remoteItem.tags);
    const unionTags = Array.from(new Set([...(localItem.tags ?? []), ...(remoteItem.tags ?? [])]));
    let mergedTags = unionTags;
    if (b) {
      const lTagsChanged = !fieldEqual(localTags, baseTags);
      const rTagsChanged = !fieldEqual(remoteTags, baseTags);
      if (lTagsChanged && !rTagsChanged) mergedTags = [...(localItem.tags ?? [])];
      else if (!lTagsChanged && rTagsChanged) mergedTags = [...(remoteItem.tags ?? [])];
    }
    const remoteWins = remoteItem.updatedAt > localItem.updatedAt;
    const winner = remoteWins ? remoteItem : localItem;
    const merged: TesseraItem = {
      ...winner,
      tags: mergedTags,
      loggedMin: reconciledLogged
    };

    let hasTrueCollision = false;
    if (b) {
      for (const field of MERGEABLE_FIELDS) {
        const lChanged = !fieldEqual(localItem[field], b[field]);
        const rChanged = !fieldEqual(remoteItem[field], b[field]);
        if (lChanged && !rChanged) {
          (merged as unknown as Record<string, unknown>)[field] = localItem[field];
        } else if (!lChanged && rChanged) {
          (merged as unknown as Record<string, unknown>)[field] = remoteItem[field];
        } else if (lChanged && rChanged && !fieldEqual(localItem[field], remoteItem[field])) {
          hasTrueCollision = true;
        }
      }
    } else {
      hasTrueCollision = lHash !== rHash;
    }

    // Prevent a stale local/remote carry-forward rollover from overwriting or date-corrupting a completed task
    const localOnlyRolledOver =
      localItem.status !== "done" &&
      remoteItem.status === "done" &&
      Boolean(localItem.carriedFromDate) &&
      (localItem.dueDate ?? "") > (remoteItem.dueDate ?? "") &&
      (!b ||
        (b.status !== "done" &&
          localItem.status === b.status &&
          (!fieldEqual(localItem.dueDate, b.dueDate) || !fieldEqual(localItem.carriedFromDate, b.carriedFromDate))));
    const remoteOnlyRolledOver =
      remoteItem.status !== "done" &&
      localItem.status === "done" &&
      Boolean(remoteItem.carriedFromDate) &&
      (remoteItem.dueDate ?? "") > (localItem.dueDate ?? "") &&
      (!b ||
        (b.status !== "done" &&
          remoteItem.status === b.status &&
          (!fieldEqual(remoteItem.dueDate, b.dueDate) || !fieldEqual(remoteItem.carriedFromDate, b.carriedFromDate))));
    if (localOnlyRolledOver || remoteOnlyRolledOver) {
      const doneSide = localOnlyRolledOver ? remoteItem : localItem;
      merged.status = "done";
      merged.dueDate = doneSide.dueDate;
      merged.carriedFromDate = doneSide.carriedFromDate ?? null;
      if (b) {
        hasTrueCollision = MERGEABLE_FIELDS.some(
          (field) =>
            field !== "status" &&
            field !== "dueDate" &&
            field !== "carriedFromDate" &&
            !fieldEqual(localItem[field], b[field]) &&
            !fieldEqual(remoteItem[field], b[field]) &&
            !fieldEqual(localItem[field], remoteItem[field])
        );
      } else {
        const lNorm = canonicalItemContent({
          ...localItem,
          status: merged.status,
          dueDate: merged.dueDate,
          carriedFromDate: merged.carriedFromDate
        });
        const rNorm = canonicalItemContent({
          ...remoteItem,
          status: merged.status,
          dueDate: merged.dueDate,
          carriedFromDate: merged.carriedFromDate
        });
        hasTrueCollision = lNorm !== rNorm;
      }
    } else if (merged.status === "done" && b) {
      const doneSide = remoteItem.status === "done" ? remoteItem : localItem.status === "done" ? localItem : null;
      const otherSide = doneSide === remoteItem ? localItem : remoteItem;
      if (doneSide && otherSide.status !== "done" && otherSide.carriedFromDate && !doneSide.carriedFromDate) {
        merged.dueDate = doneSide.dueDate;
        merged.carriedFromDate = null;
      }
    }

    if (!hasTrueCollision) {
      stats.autoResolved += 1;
      stats.cloudToLocal += 1;
      stats.localToCloud += 1;
      out.push(merged);
      continue;
    }

    if (policy === "copy") {
      stats.autoResolved += 1;
      if (remoteWins) stats.cloudToLocal += 1;
      else stats.localToCloud += 1;
      out.push(merged);
      const loser = winner === remoteItem ? localItem : remoteItem;
      appendConflictCopy(loser, id);
      continue;
    }

    if (policy === "prompt") {
      conflicts.push({
        itemId: localItem.id,
        itemKey: localItem.key,
        baseItem: b,
        localItem,
        remoteItem
      });
      // Preserve localItem safely until resolved
      out.push({ ...localItem, tags: mergedTags, loggedMin: reconciledLogged });
      continue;
    }

    // policy === "auto" | "lww": resolve bidirectional collision automatically via latest updatedAt
    stats.autoResolved += 1;
    if (remoteWins) stats.cloudToLocal += 1;
    else stats.localToCloud += 1;
    out.push(merged);
  }

  return { items: out, conflicts, stats };
}

/** Legacy 2-way helper retained for direct callers (delegates to 3-way with empty base). */
export function mergeItemsWithConflicts(
  local: TesseraItem[],
  remote: TesseraItem[],
  policy: ConflictPolicy = "lww"
): { items: TesseraItem[]; conflicts: SyncConflict[] } {
  const { items, conflicts } = mergeItems3Way([], local, remote, policy);
  return { items, conflicts };
}
