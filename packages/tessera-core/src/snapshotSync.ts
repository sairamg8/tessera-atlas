import type {
  ActiveFocusState, BoardTab, CardAccent, CardType, ClusterZone, ConflictPolicy, DeskTab,
  SyncDirectionStats, TaskPriority, TesseraItem, TesseraSnapshot, VitalityState, WhiteboardDoc
} from "./types.ts";
import { createBlankSnapshot } from "./seed.ts";
import { canonicalItemContent, mergeByLww, mergeItems3Way, type SyncConflict, type TimestampedEntity } from "./itemSync.ts";

function stableEntityListDigest<T extends { id: string }>(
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

function countDirectionalDiffs<T extends TimestampedEntity>(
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

interface ExcalidrawElementLike {
  id: string;
  version?: number;
  updated?: number;
  [key: string]: unknown;
}

interface ExcalidrawSceneLike {
  elements?: ExcalidrawElementLike[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  [key: string]: unknown;
}

function mergeWhiteboardsSafely(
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

function dedupeTaskKeys(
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

/**
 * Normalizes a potentially partial/corrupted snapshot (e.g. from backup JSON, IndexedDB, or older Drive sync)
 * so missing arrays, invalid sceneJson, non-positive estimates, or orphaned activeFocus never crash the UI.
 */
export function sanitizeSnapshot(raw: unknown, now: number = Date.now()): TesseraSnapshot {
  const src = (raw && typeof raw === "object" ? raw : {}) as Partial<TesseraSnapshot>;
  const seed = createBlankSnapshot(now);
  const finite = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const rawWorkspaces = Array.isArray(src.workspaces)
    ? src.workspaces.filter((w) => w && typeof w.id === "string")
    : [];
  const workspaces = rawWorkspaces.map((w, idx) => ({
    id: w.id,
    name: typeof w.name === "string" && w.name.trim() ? w.name : `Workspace ${idx + 1}`,
    icon: typeof w.icon === "string" ? w.icon : "📁",
    colorHex: typeof w.colorHex === "string" ? w.colorHex : "#d97736",
    isDefault: Boolean(w.isDefault),
    sortOrder: finite(w.sortOrder, idx),
    createdAt: finite(w.createdAt, now),
    updatedAt: finite(w.updatedAt, now),
    ...(typeof w.deletedAt === "number" || w.deletedAt === null ? { deletedAt: w.deletedAt } : {})
  }));
  if (workspaces.length === 0) workspaces.push(seed.workspaces[0]!);
  const fallbackWorkspaceId = workspaces.find((w) => !w.deletedAt)?.id ?? workspaces[0]!.id;
  const clusters = Array.isArray(src.clusters)
    ? src.clusters.filter((c) => c && typeof c.id === "string").map((c) => ({
        ...c,
        workspaceId: typeof c.workspaceId === "string" ? c.workspaceId : fallbackWorkspaceId,
        name: typeof c.name === "string" ? c.name : "Untitled Cluster",
        x: finite(c.x, 120),
        y: finite(c.y, 120),
        w: finite(c.w, 620),
        h: finite(c.h, 420),
        color: (c.color === "amber" || c.color === "emerald" || c.color === "violet" ? c.color : "sky") as ClusterZone["color"],
        updatedAt: finite(c.updatedAt, now)
      }))
    : [];
  const rawItems = Array.isArray(src.items) ? src.items : [];
  const items: TesseraItem[] = rawItems
    .filter((it): it is TesseraItem => Boolean(it && typeof it.id === "string"))
    .map((it) => ({
      ...it,
      key: typeof it.key === "string" && it.key.trim() ? it.key : "TES-1",
      title: typeof it.title === "string" && it.title.trim() ? it.title : "Untitled",
      body: typeof it.body === "string" ? it.body : "",
      workspaceId: typeof it.workspaceId === "string" ? it.workspaceId : fallbackWorkspaceId,
      clusterId: typeof it.clusterId === "string" ? it.clusterId : null,
      type: (["note", "checklist", "quote", "code", "sketch"] as CardType[]).includes(it.type) ? it.type : "note",
      tags: Array.isArray(it.tags) ? it.tags.filter((t): t is string => typeof t === "string") : [],
      items: Array.isArray(it.items)
        ? it.items
            .filter((step) => step && typeof step.id === "string")
            .map((step) => ({ id: step.id, text: typeof step.text === "string" ? step.text : "", done: Boolean(step.done) }))
        : undefined,
      attachments: Array.isArray(it.attachments)
        ? it.attachments
            .filter((a) => a && typeof a.id === "string")
            .map((a) => ({
              id: a.id,
              name: typeof a.name === "string" ? a.name : "Attachment",
              size: finite(a.size, 0),
              type: typeof a.type === "string" ? a.type : "application/octet-stream",
              dataUrl: typeof a.dataUrl === "string" ? a.dataUrl : null,
              ...(typeof a.blobHash === "string" && a.blobHash.trim() ? { blobHash: a.blobHash.trim() } : {}),
              localPath: typeof a.localPath === "string" && a.localPath.trim() ? a.localPath : null,
              source: (a.source === "photo" || a.source === "video" || a.source === "file" ? a.source : undefined) as "photo" | "video" | "file" | undefined,
              thumbnailDataUrl: typeof a.thumbnailDataUrl === "string" ? a.thumbnailDataUrl : null
            }))
        : [],
      vitality: (["spark", "active", "crystallized", "patina"] as VitalityState[]).includes(it.vitality)
        ? it.vitality
        : "spark",
      status: typeof it.status === "string" && it.status.trim() ? it.status : "todo",
      priority: (["high", "medium", "low"] as TaskPriority[]).includes(it.priority) ? it.priority : "medium",
      estimatedMin:
        typeof it.estimatedMin === "number" && Number.isFinite(it.estimatedMin)
          ? Math.min(480, Math.max(1, Math.round(it.estimatedMin)))
          : 25,
      loggedMin:
        typeof it.loggedMin === "number" && Number.isFinite(it.loggedMin)
          ? Math.max(0, it.loggedMin)
          : 0,
      dueDate: typeof it.dueDate === "string" ? it.dueDate : null,
      accent: (["default", "amber", "emerald", "sky", "rose", "violet"] as CardAccent[]).includes(it.accent)
        ? it.accent
        : "amber",
      x: finite(it.x, 120),
      y: finite(it.y, 120),
      createdAt: finite(it.createdAt, now),
      updatedAt: finite(it.updatedAt, now)
    }));

  const tethers = Array.isArray(src.tethers)
    ? src.tethers
        .filter((t) => t && typeof t.id === "string")
        .map((t) => ({
          ...t,
          workspaceId: typeof t.workspaceId === "string" ? t.workspaceId : fallbackWorkspaceId,
          from: typeof t.from === "string" ? t.from : "",
          to: typeof t.to === "string" ? t.to : "",
          label: typeof t.label === "string" ? t.label : "linked",
          updatedAt: finite(t.updatedAt, now),
          ...(typeof t.deletedAt === "number" || t.deletedAt === null ? { deletedAt: t.deletedAt } : {})
        }))
    : [];
  const sessions = Array.isArray(src.sessions)
    ? src.sessions
        .filter((s) => s && typeof s.id === "string")
        .map((s) => ({
          ...s,
          itemId: typeof s.itemId === "string" ? s.itemId : "",
          itemKey: typeof s.itemKey === "string" ? s.itemKey : "",
          itemTitle: typeof s.itemTitle === "string" ? s.itemTitle : "Untitled",
          workspaceId: typeof s.workspaceId === "string" ? s.workspaceId : fallbackWorkspaceId,
          startTime: finite(s.startTime, now),
          endTime: finite(s.endTime, now),
          plannedMinutes: Math.max(1, finite(s.plannedMinutes, 1)),
          actualMinutes: Math.max(0, finite(s.actualMinutes, 0)),
          interruptions: Array.isArray(s.interruptions)
            ? s.interruptions
                .filter((entry) => entry && typeof entry.pausedAt === "number")
                .map((entry) => ({
                  pausedAt: finite(entry.pausedAt, now),
                  resumedAt: typeof entry.resumedAt === "number" ? entry.resumedAt : null,
                  durationSeconds: Math.max(0, finite(entry.durationSeconds, 0))
                }))
            : [],
          fqs: Math.min(100, Math.max(0, finite(s.fqs, 0))),
          completed: Boolean(s.completed),
          updatedAt: finite(s.updatedAt, now),
          ...(typeof s.deletedAt === "number" || s.deletedAt === null ? { deletedAt: s.deletedAt } : {})
        }))
    : [];

  const whiteboards = Array.isArray(src.whiteboards)
    ? src.whiteboards
        .filter((b) => b && typeof b.id === "string")
        .map((b) => {
          let sceneJson = typeof b.sceneJson === "string" ? b.sceneJson : "";
          if (sceneJson) {
            try {
              JSON.parse(sceneJson);
            } catch {
              sceneJson = "";
            }
          }
          return {
            ...b,
            workspaceId: typeof b.workspaceId === "string" ? b.workspaceId : fallbackWorkspaceId,
            taskId: typeof b.taskId === "string" ? b.taskId : null,
            taskKey: typeof b.taskKey === "string" ? b.taskKey : null,
            name: typeof b.name === "string" && b.name.trim() ? b.name : "Untitled Board",
            sceneJson,
            updatedAt: finite(b.updatedAt, now),
            ...(typeof b.deletedAt === "number" || b.deletedAt === null ? { deletedAt: b.deletedAt } : {})
          };
        })
    : [];

  const rawBoardTabs = Array.isArray(src.boardTabs)
    ? src.boardTabs.filter((t) => t && typeof t.id === "string")
    : [];
  const boardTabs: BoardTab[] = (rawBoardTabs.length ? rawBoardTabs : seed.boardTabs ?? []).map((tab) => ({
    ...tab,
    label: typeof tab.label === "string" ? tab.label : "Board",
    field: tab.field === "vitality" ? "vitality" : "status",
    locked: Boolean(tab.locked),
    columns: Array.isArray(tab.columns)
      ? tab.columns
          .filter((col) => col && typeof col.key === "string")
          .map((col) => ({
            key: col.key,
            label: typeof col.label === "string" ? col.label : col.key,
            color: typeof col.color === "string" ? col.color : "var(--text-secondary)"
          }))
      : []
  }));
  const rawDeskTabs = Array.isArray(src.deskTabs)
    ? src.deskTabs.filter((t) => t && typeof t.id === "string")
    : [];
  const deskTabs: DeskTab[] = (rawDeskTabs.length ? rawDeskTabs : seed.deskTabs ?? []).map((tab) => ({
    ...tab,
    label: typeof tab.label === "string" ? tab.label : "Desk",
    clusterId: typeof tab.clusterId === "string" ? tab.clusterId : "all",
    locked: Boolean(tab.locked)
  }));

  const rawFocus = src.activeFocus as Partial<ActiveFocusState> | null | undefined;
  let activeFocus: ActiveFocusState | null = null;
  if (rawFocus && typeof rawFocus.itemId === "string" && items.some((i) => i.id === rawFocus.itemId && !i.deletedAt)) {
    const plannedSec = Math.max(1, finite(rawFocus.plannedSec, 1500));
    activeFocus = {
      itemId: rawFocus.itemId,
      workspaceId: typeof rawFocus.workspaceId === "string" ? rawFocus.workspaceId : fallbackWorkspaceId,
      plannedSec,
      remainingSec: Math.max(0, finite(rawFocus.remainingSec, plannedSec)),
      overtimeSec: Math.max(0, finite(rawFocus.overtimeSec, 0)),
      isOvertime: Boolean(rawFocus.isOvertime),
      completedSoundPlayed: Boolean(rawFocus.completedSoundPlayed),
      activeElapsedSec: Math.max(0, finite(rawFocus.activeElapsedSec, 0)),
      accumulatedActiveMs: Math.max(0, finite(rawFocus.accumulatedActiveMs, finite(rawFocus.activeElapsedSec, 0) * 1000)),
      lastResumedAt: typeof rawFocus.lastResumedAt === "number" && Number.isFinite(rawFocus.lastResumedAt) ? rawFocus.lastResumedAt : null,
      deviceId: typeof rawFocus.deviceId === "string" ? rawFocus.deviceId : "web",
      running: Boolean(rawFocus.running),
      startedAt: finite(rawFocus.startedAt, now),
      lastPauseAt: typeof rawFocus.lastPauseAt === "number" && Number.isFinite(rawFocus.lastPauseAt) ? rawFocus.lastPauseAt : null,
      interruptions: Array.isArray(rawFocus.interruptions)
        ? rawFocus.interruptions
            .filter((entry) => entry && typeof entry.pausedAt === "number" && Number.isFinite(entry.pausedAt))
            .map((entry) => ({
              pausedAt: entry.pausedAt,
              resumedAt: typeof entry.resumedAt === "number" && Number.isFinite(entry.resumedAt) ? entry.resumedAt : null,
              durationSeconds: Math.max(0, finite(entry.durationSeconds, 0))
            }))
        : []
    };
  }

  return {
    schemaVersion: 1,
    updatedAt: finite(src.updatedAt, now),
    workspaces,
    clusters,
    items,
    tethers,
    sessions,
    whiteboards,
    boardTabs,
    deskTabs,
    activeFocus,
    activeFocusUpdatedAt:
      typeof src.activeFocusUpdatedAt === "number" && Number.isFinite(src.activeFocusUpdatedAt)
        ? src.activeFocusUpdatedAt
        : undefined
  };
}
