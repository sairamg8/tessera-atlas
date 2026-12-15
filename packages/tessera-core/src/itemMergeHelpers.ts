import type { TesseraItem, TesseraSnapshot } from "./types.ts";

/** Sums non-deleted session minutes per item and records items that have tombstoned sessions. */
export function aggregateSessions(sessions: TesseraSnapshot["sessions"]): {
  sessionMinutesByItem: Map<string, number>;
  hasTombstonedSessionByItem: Set<string>;
} {
  const sessionMinutesByItem = new Map<string, number>();
  const hasTombstonedSessionByItem = new Set<string>();
  for (const s of sessions) {
    if (s.deletedAt) {
      hasTombstonedSessionByItem.add(s.itemId);
      continue;
    }
    sessionMinutesByItem.set(s.itemId, (sessionMinutesByItem.get(s.itemId) ?? 0) + (s.actualMinutes || 0));
  }
  return { sessionMinutesByItem, hasTombstonedSessionByItem };
}

/** Builds a "(Conflict Copy)" of the losing item, or null if a copy with that id already exists. */
export function buildConflictCopy(
  loser: TesseraItem,
  baseId: string,
  localMap: Map<string, TesseraItem>,
  remoteMap: Map<string, TesseraItem>,
  out: TesseraItem[]
): TesseraItem | null {
  const copyId = `${baseId}_copy_${loser.updatedAt}`;
  if (localMap.has(copyId) || remoteMap.has(copyId)) return null;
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
  return {
    ...loser,
    id: copyId,
    key: copyKey,
    deletedAt: undefined,
    title: `${loser.title} (Conflict Copy)`,
    tags: Array.from(new Set([...(loser.tags ?? []), "conflict-copy"]))
  };
}
