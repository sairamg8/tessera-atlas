import type { SyncConflict, TesseraItem, TesseraSnapshot } from "@tessera/core";

/**
 * Advances `baseSnapshot` to `remoteSnapshot` for non-conflicting entities while
 * holding back unresolved conflicted item IDs at their prior `base` versions until resolved.
 */
export function buildConflictBaseSnapshot(
  prevBase: TesseraSnapshot | null,
  remoteSnapshot: TesseraSnapshot | null,
  conflicts: SyncConflict[]
): TesseraSnapshot | null {
  if (!remoteSnapshot) return prevBase;
  const conflictIds = new Set(conflicts.map((c) => c.itemId));
  const prevBaseById = new Map((prevBase?.items ?? []).map((it) => [it.id, it]));
  const items: TesseraItem[] = [];

  for (const remoteItem of remoteSnapshot.items) {
    if (!conflictIds.has(remoteItem.id)) {
      items.push(remoteItem);
      continue;
    }
    const prevItem = prevBaseById.get(remoteItem.id);
    if (prevItem) items.push(prevItem);
  }

  for (const [id, prevItem] of prevBaseById) {
    if (conflictIds.has(id) && !remoteSnapshot.items.some((r) => r.id === id)) {
      items.push(prevItem);
    }
  }

  return { ...remoteSnapshot, items };
}

/**
 * Records a resolved conflict's `remoteItem` in `baseSnapshot.items` so subsequent syncs
 * treat the chosen local/merged state as cleanly derived from that remote revision.
 */
export function upsertItemInBaseSnapshot(
  base: TesseraSnapshot | null,
  itemId: string,
  remoteItem: TesseraItem
): TesseraSnapshot | null {
  if (!base) return base;
  const exists = base.items.some((it) => it.id === itemId);
  return {
    ...base,
    items: exists
      ? base.items.map((it) => (it.id === itemId ? remoteItem : it))
      : [...base.items, remoteItem]
  };
}
