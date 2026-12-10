import type {
  ActiveFocusState, BoardTab, CardAccent, CardType, ClusterZone, ConflictPolicy, DeskTab,
  SyncDirectionStats, TaskPriority, TesseraItem, TesseraSnapshot, VitalityState, WhiteboardDoc
} from "./types.ts";
import { createBlankSnapshot } from "./seed.ts";
import { canonicalItemContent, mergeByLww, mergeItems3Way, type SyncConflict, type TimestampedEntity } from "./itemSync.ts";
import { sanitizeSnapshot } from "./snapshotSanitize.ts";
import { mergeSnapshots3Way } from "./snapshotMerge.ts";

/**
 * Builds a clean demo reset snapshot stamped at `now` while soft-tombstoning any
 * non-seed entities from `current`/`base` so Cloud sync removes discarded items cleanly
 * without raising merge conflicts or resurrecting old cloud items.
 */
export function buildResetSnapshot(
  seed: TesseraSnapshot,
  current: TesseraSnapshot,
  base: TesseraSnapshot | null,
  now: number = Date.now()
): TesseraSnapshot {
  const mergeResetList = <T extends { id: string; updatedAt?: number; deletedAt?: number | null }>(
    seedList: T[] = [],
    curList: T[] = [],
    baseList: T[] = []
  ): T[] => {
    const seedIds = new Set(seedList.map((e) => e.id));
    const tombstones = new Map<string, T>();
    for (const entry of [...baseList, ...curList]) {
      if (!seedIds.has(entry.id) && !tombstones.has(entry.id)) {
        tombstones.set(entry.id, { ...entry, deletedAt: entry.deletedAt ?? now, updatedAt: now });
      }
    }
    return [...seedList, ...tombstones.values()];
  };

  return {
    ...seed,
    workspaces: mergeResetList(seed.workspaces, current.workspaces, base?.workspaces),
    clusters: mergeResetList(seed.clusters, current.clusters, base?.clusters),
    items: mergeResetList(seed.items, current.items, base?.items),
    tethers: mergeResetList(seed.tethers, current.tethers, base?.tethers),
    sessions: mergeResetList(seed.sessions, current.sessions, base?.sessions),
    whiteboards: mergeResetList(seed.whiteboards, current.whiteboards, base?.whiteboards),
    boardTabs: mergeResetList(seed.boardTabs ?? [], current.boardTabs ?? [], base?.boardTabs ?? []),
    deskTabs: mergeResetList(seed.deskTabs ?? [], current.deskTabs ?? [], base?.deskTabs ?? []),
    activeFocus: null,
    activeFocusUpdatedAt: now,
    updatedAt: now
  };
}

/**
 * Stamps all restored backup entities with `now` and tombstones any removed current/base
 * entities so importing an older JSON backup wins over older cloud items on next Drive sync.
 */
export function buildImportedSnapshot(
  rawParsed: unknown,
  current: TesseraSnapshot,
  base: TesseraSnapshot | null,
  now: number = Date.now()
): TesseraSnapshot {
  const stampList = <T extends { updatedAt?: number; deletedAt?: number | null }>(list: T[] = []): T[] =>
    list.map((entry) => ({
      ...entry,
      deletedAt: entry.deletedAt ? now : entry.deletedAt,
      updatedAt: now
    }));

  const sanitized = sanitizeSnapshot(rawParsed, now);
  const stamped: TesseraSnapshot = {
    ...sanitized,
    updatedAt: now,
    workspaces: stampList(sanitized.workspaces),
    clusters: stampList(sanitized.clusters),
    items: stampList(sanitized.items),
    tethers: stampList(sanitized.tethers),
    sessions: stampList(sanitized.sessions),
    whiteboards: stampList(sanitized.whiteboards),
    boardTabs: sanitized.boardTabs ? stampList(sanitized.boardTabs) : undefined,
    deskTabs: sanitized.deskTabs ? stampList(sanitized.deskTabs) : undefined
  };
  const reset = buildResetSnapshot(stamped, current, base, now);
  return {
    ...reset,
    activeFocus: sanitized.activeFocus ?? null,
    activeFocusUpdatedAt: now
  };
}

/** Convenience wrapper when no explicit base snapshot is passed. */
export function mergeSnapshots(
  local: TesseraSnapshot,
  remote: TesseraSnapshot,
  policy: ConflictPolicy = "lww"
): TesseraSnapshot {
  return mergeSnapshots3Way(null, local, remote, policy).merged;
}
