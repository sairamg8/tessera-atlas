import type {
  ActiveFocusState, BoardTab, CardAccent, CardType, ClusterZone, ConflictPolicy, DeskTab,
  SyncDirectionStats, TaskPriority, TesseraItem, TesseraSnapshot, VitalityState, WhiteboardDoc
} from "./types.ts";
import { createBlankSnapshot } from "./seed.ts";
import { canonicalItemContent, mergeByLww, mergeItems3Way, type SyncConflict, type TimestampedEntity } from "./itemSync.ts";
import { countDirectionalDiffs } from "./snapshotDigest.ts";

export interface ExcalidrawElementLike {
  id: string;
  version?: number;
  updated?: number;
  [key: string]: unknown;
}

export interface ExcalidrawSceneLike {
  elements?: ExcalidrawElementLike[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  [key: string]: unknown;
}

export function mergeWhiteboardsSafely(
  localBoards: WhiteboardDoc[],
  remoteBoards: WhiteboardDoc[]
): WhiteboardDoc[] {
  const map = new Map<string, WhiteboardDoc>();
  for (const lb of localBoards) map.set(lb.id, lb);

  for (const rb of remoteBoards) {
    const lb = map.get(rb.id);
    if (!lb) {
      map.set(rb.id, rb);
      continue;
    }
    const remoteNewer = (rb.updatedAt ?? 0) > (lb.updatedAt ?? 0);
    if (lb.deletedAt || rb.deletedAt || lb.sceneJson === rb.sceneJson || !lb.sceneJson || !rb.sceneJson) {
      map.set(rb.id, remoteNewer ? rb : lb);
      continue;
    }

    try {
      const lScene = JSON.parse(lb.sceneJson) as ExcalidrawSceneLike;
      const rScene = JSON.parse(rb.sceneJson) as ExcalidrawSceneLike;
      if (!Array.isArray(lScene.elements) || !Array.isArray(rScene.elements)) {
        map.set(rb.id, remoteNewer ? rb : lb);
        continue;
      }
      const winner = remoteNewer ? rb : lb;
      const winnerScene = remoteNewer ? rScene : lScene;
      const loserScene = remoteNewer ? lScene : rScene;

      const elemMap = new Map<string, ExcalidrawElementLike>();
      for (const el of lScene.elements) {
        if (el && typeof el.id === "string") elemMap.set(el.id, el);
      }
      for (const rEl of rScene.elements) {
        if (!rEl || typeof rEl.id !== "string") continue;
        const lEl = elemMap.get(rEl.id);
        if (!lEl) {
          elemMap.set(rEl.id, rEl);
        } else {
          const lVer = lEl.version ?? 0;
          const rVer = rEl.version ?? 0;
          const lUpd = lEl.updated ?? lb.updatedAt ?? 0;
          const rUpd = rEl.updated ?? rb.updatedAt ?? 0;
          if (rVer > lVer || (rVer === lVer && rUpd >= lUpd)) {
            elemMap.set(rEl.id, rEl);
          }
        }
      }
      const mergedScene: ExcalidrawSceneLike = {
        ...winnerScene,
        elements: Array.from(elemMap.values()),
        files: { ...(loserScene.files ?? {}), ...(winnerScene.files ?? {}) }
      };
      map.set(rb.id, {
        ...winner,
        sceneJson: JSON.stringify(mergedScene),
        updatedAt: Math.max(lb.updatedAt ?? 0, rb.updatedAt ?? 0)
      });
    } catch {
      map.set(rb.id, remoteNewer ? rb : lb);
    }
  }
  return Array.from(map.values());
}

export function dedupeTaskKeys(
  items: TesseraItem[],
  whiteboards: WhiteboardDoc[]
): { items: TesseraItem[]; whiteboards: WhiteboardDoc[] } {
  const keyPattern = /^TES-(\d+)$/;
  let maxKeyNum = 0;
  for (const it of items) {
    const m = keyPattern.exec(it.key);
    if (m) maxKeyNum = Math.max(maxKeyNum, Number(m[1]));
  }

  // Deterministic ordering: earliest createdAt keeps the claimed TES-N key
  const ordered = [...items].sort((a, b) => {
    if (Boolean(a.deletedAt) !== Boolean(b.deletedAt)) return a.deletedAt ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });

  const claimedKeys = new Set<string>();
  const renamedKeyById = new Map<string, string>();
  const renumberedById = new Map<string, TesseraItem>();

  for (const it of ordered) {
    if (!keyPattern.test(it.key)) continue;
    if (!claimedKeys.has(it.key)) {
      claimedKeys.add(it.key);
      continue;
    }
    const nextKey = `TES-${++maxKeyNum}`;
    claimedKeys.add(nextKey);
    renamedKeyById.set(it.id, nextKey);
    renumberedById.set(it.id, { ...it, key: nextKey });
  }

  if (renamedKeyById.size === 0) {
    return { items, whiteboards };
  }

  return {
    items: items.map((it) => renumberedById.get(it.id) ?? it),
    whiteboards: whiteboards.map((wb) => {
      if (!wb.taskId) return wb;
      const newKey = renamedKeyById.get(wb.taskId);
      return newKey ? { ...wb, taskKey: newKey } : wb;
    })
  };
}

/**
 * 3-Way Snapshot Merger checking both Cloud -> Local and Local -> Cloud across all entities.
 */
export function mergeSnapshots3Way(
  base: TesseraSnapshot | null,
  local: TesseraSnapshot,
  remote: TesseraSnapshot,
  policy: ConflictPolicy = "auto"
): { merged: TesseraSnapshot; conflicts: SyncConflict[]; stats: SyncDirectionStats } {
  const sessions = mergeByLww(local.sessions, remote.sessions);
  const { items: rawItems, conflicts, stats } = mergeItems3Way(base?.items ?? [], local.items, remote.items, policy, sessions);
  const rawWhiteboards = mergeWhiteboardsSafely(local.whiteboards, remote.whiteboards);
  const { items, whiteboards } = dedupeTaskKeys(rawItems, rawWhiteboards);

  countDirectionalDiffs(local.workspaces, remote.workspaces, stats);
  countDirectionalDiffs(local.clusters, remote.clusters, stats);
  countDirectionalDiffs(local.tethers, remote.tethers, stats);
  countDirectionalDiffs(local.whiteboards, remote.whiteboards, stats);
  countDirectionalDiffs(local.sessions, remote.sessions, stats);
  countDirectionalDiffs(local.boardTabs, remote.boardTabs, stats);
  countDirectionalDiffs(local.deskTabs, remote.deskTabs, stats);

  const mergedBoardTabs: BoardTab[] | undefined =
    local.boardTabs || remote.boardTabs
      ? mergeByLww(local.boardTabs ?? [], remote.boardTabs ?? [])
      : undefined;
  const mergedDeskTabs: DeskTab[] | undefined =
    local.deskTabs || remote.deskTabs
      ? mergeByLww(local.deskTabs ?? [], remote.deskTabs ?? [])
      : undefined;

  const localFocusTs = local.activeFocusUpdatedAt ?? 0;
  const remoteFocusTs = remote.activeFocusUpdatedAt ?? 0;
  const rawMergedFocus =
    remoteFocusTs > localFocusTs
      ? (remote.activeFocus ?? null)
      : localFocusTs > remoteFocusTs
        ? (local.activeFocus ?? null)
        : (local.activeFocus ?? remote.activeFocus ?? null);
  const mergedFocus =
    rawMergedFocus && items.some((it) => it.id === rawMergedFocus.itemId && !it.deletedAt)
      ? rawMergedFocus
      : null;
  const mergedFocusTs = Math.max(localFocusTs, remoteFocusTs);

  return {
    merged: {
      schemaVersion: 1,
      workspaces: mergeByLww(local.workspaces, remote.workspaces),
      clusters: mergeByLww(local.clusters, remote.clusters),
      items,
      tethers: mergeByLww(local.tethers, remote.tethers),
      sessions,
      whiteboards,
      boardTabs: mergedBoardTabs,
      deskTabs: mergedDeskTabs,
      activeFocus: mergedFocus,
      activeFocusUpdatedAt: mergedFocusTs || undefined,
      updatedAt: Math.max(local.updatedAt, remote.updatedAt, Date.now())
    },
    conflicts,
    stats
  };
}
