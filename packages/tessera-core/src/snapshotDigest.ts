import type {
  ActiveFocusState, BoardTab, CardAccent, CardType, ClusterZone, ConflictPolicy, DeskTab,
  SyncDirectionStats, TaskPriority, TesseraItem, TesseraSnapshot, VitalityState, WhiteboardDoc
} from "./types.ts";
import { createBlankSnapshot } from "./seed.ts";
import { canonicalItemContent, mergeByLww, mergeItems3Way, type SyncConflict, type TimestampedEntity } from "./itemSync.ts";


export function stableEntityListDigest<T extends { id: string }>(
  list: T[] | undefined,
  pick: (entry: T) => unknown
): string {
  return JSON.stringify(
    [...(list ?? [])]
      .sort((x, y) => x.id.localeCompare(y.id))
      .map((entry) => [entry.id, pick(entry)])
  );
}

/**
 * Canonical equivalence check ignoring volatile `updatedAt` timestamps and array ordering,
 * covering all synced collections so clean pulls never trigger redundant Drive PATCHes
 * while real edits to any collection always upload.
 */
export function isSnapshotEquivalent(a: TesseraSnapshot | null, b: TesseraSnapshot | null): boolean {
  if (!a || !b) return false;
  const focusDigest = (focus: ActiveFocusState | null | undefined) => focus
    ? [focus.itemId, focus.workspaceId, focus.running, focus.plannedSec, focus.remainingSec, focus.overtimeSec,
      focus.isOvertime, focus.completedSoundPlayed, focus.activeElapsedSec, focus.accumulatedActiveMs,
      focus.lastResumedAt, focus.startedAt, focus.lastPauseAt, focus.interruptions]
    : null;
  if (JSON.stringify(focusDigest(a.activeFocus)) !== JSON.stringify(focusDigest(b.activeFocus))) return false;
  if ((a.activeFocusUpdatedAt ?? 0) !== (b.activeFocusUpdatedAt ?? 0)) return false;

  const normItems = (list: TesseraItem[]) =>
    [...list].sort((x, y) => x.id.localeCompare(y.id)).map((i) => `${i.id}:${i.loggedMin}:${canonicalItemContent(i)}`);
  if (JSON.stringify(normItems(a.items)) !== JSON.stringify(normItems(b.items))) return false;

  if (
    stableEntityListDigest(a.workspaces, (w) => [w.name, w.icon, w.colorHex, w.isDefault, w.sortOrder, w.deletedAt ?? null]) !==
    stableEntityListDigest(b.workspaces, (w) => [w.name, w.icon, w.colorHex, w.isDefault, w.sortOrder, w.deletedAt ?? null])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.clusters, (c) => [c.workspaceId, c.name, c.x, c.y, c.w, c.h, c.color, c.deletedAt ?? null]) !==
    stableEntityListDigest(b.clusters, (c) => [c.workspaceId, c.name, c.x, c.y, c.w, c.h, c.color, c.deletedAt ?? null])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.tethers, (t) => [t.workspaceId, t.from, t.to, t.label, t.deletedAt ?? null]) !==
    stableEntityListDigest(b.tethers, (t) => [t.workspaceId, t.from, t.to, t.label, t.deletedAt ?? null])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.whiteboards, (w) => [w.workspaceId, w.taskId ?? null, w.taskKey ?? null, w.name, w.deletedAt ?? null, w.sceneJson]) !==
    stableEntityListDigest(b.whiteboards, (w) => [w.workspaceId, w.taskId ?? null, w.taskKey ?? null, w.name, w.deletedAt ?? null, w.sceneJson])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.sessions, (s) => [s.itemId, s.itemKey, s.itemTitle, s.workspaceId, s.startTime,
      s.endTime, s.plannedMinutes, s.actualMinutes, s.interruptions, s.fqs, s.completed, s.deletedAt ?? null]) !==
    stableEntityListDigest(b.sessions, (s) => [s.itemId, s.itemKey, s.itemTitle, s.workspaceId, s.startTime,
      s.endTime, s.plannedMinutes, s.actualMinutes, s.interruptions, s.fqs, s.completed, s.deletedAt ?? null])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.boardTabs, (t) => [t.label, t.field, Boolean(t.locked), t.columns, t.deletedAt ?? null]) !==
    stableEntityListDigest(b.boardTabs, (t) => [t.label, t.field, Boolean(t.locked), t.columns, t.deletedAt ?? null])
  ) {
    return false;
  }
  if (
    stableEntityListDigest(a.deskTabs, (t) => [t.label, t.clusterId, Boolean(t.locked), t.deletedAt ?? null]) !==
    stableEntityListDigest(b.deskTabs, (t) => [t.label, t.clusterId, Boolean(t.locked), t.deletedAt ?? null])
  ) {
    return false;
  }

  return true;
}

export function countDirectionalDiffs<T extends TimestampedEntity>(
  local: T[] | undefined,
  remote: T[] | undefined,
  stats: SyncDirectionStats
): void {
  const lMap = new Map((local ?? []).map((x) => [x.id, x]));
  const rMap = new Map((remote ?? []).map((x) => [x.id, x]));
  const ids = new Set([...lMap.keys(), ...rMap.keys()]);
  for (const id of ids) {
    const l = lMap.get(id);
    const r = rMap.get(id);
    if (l && !r) stats.localToCloud += 1;
    else if (!l && r) stats.cloudToLocal += 1;
    else if (l && r && (l.updatedAt ?? 0) !== (r.updatedAt ?? 0)) {
      if ((r.updatedAt ?? 0) > (l.updatedAt ?? 0)) stats.cloudToLocal += 1;
      else stats.localToCloud += 1;
    }
  }
}
