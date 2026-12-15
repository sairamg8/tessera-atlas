import type {
  ActiveFocusState, BoardTab, CardAccent, CardType, ClusterZone, ConflictPolicy, DeskTab,
  SyncDirectionStats, TaskPriority, TesseraItem, TesseraSnapshot, VitalityState, WhiteboardDoc
} from "./types.ts";
import { createBlankSnapshot } from "./seed.ts";
import { isValidIsoDate } from "./time.ts";
import { canonicalItemContent, mergeByLww, mergeItems3Way, type SyncConflict, type TimestampedEntity } from "./itemSync.ts";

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
  const workspaces: TesseraSnapshot["workspaces"] = rawWorkspaces.map((w, idx) => ({
    id: w.id,
    name: typeof w.name === "string" && w.name.trim() ? w.name : `Workspace ${idx + 1}`,
    icon: typeof w.icon === "string" ? w.icon : "📁",
    colorHex: typeof w.colorHex === "string" ? w.colorHex : "#d97736",
    isDefault: Boolean(w.isDefault),
    sortOrder: finite(w.sortOrder, idx),
    createdAt: finite(w.createdAt, now),
    updatedAt: finite(w.updatedAt, now),
    ...(typeof w.deletedAt === "number" && Number.isFinite(w.deletedAt) ? { deletedAt: w.deletedAt } : {})
  }));
  if (workspaces.length === 0) workspaces.push(seed.workspaces[0]!);
  const fallbackWorkspaceId = workspaces.find((w) => !w.deletedAt)?.id ?? workspaces[0]!.id;
  const clusters = Array.isArray(src.clusters)
    ? src.clusters.filter((c) => c && typeof c.id === "string").map((rawCluster) => {
        const { deletedAt: rawDeletedAt, ...c } = rawCluster;
        return {
          ...c,
          workspaceId: typeof c.workspaceId === "string" ? c.workspaceId : fallbackWorkspaceId,
          name: typeof c.name === "string" ? c.name : "Untitled Cluster",
          x: finite(c.x, 120),
          y: finite(c.y, 120),
          w: finite(c.w, 620),
          h: finite(c.h, 420),
          color: (c.color === "amber" || c.color === "emerald" || c.color === "violet" ? c.color : "sky") as ClusterZone["color"],
          updatedAt: finite(c.updatedAt, now),
          ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
        };
      })
    : [];
  const rawItems = Array.isArray(src.items) ? src.items : [];
  const items: TesseraItem[] = rawItems
    .filter((it): it is TesseraItem => Boolean(it && typeof it.id === "string"))
    .map((rawIt) => {
      const { deletedAt: rawDeletedAt, ...it } = rawIt;
      return {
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
        priority: (["critical", "high", "medium", "low"] as TaskPriority[]).includes(it.priority) ? it.priority : "medium",
        estimatedMin:
          typeof it.estimatedMin === "number" && Number.isFinite(it.estimatedMin)
            ? Math.min(480, Math.max(1, Math.round(it.estimatedMin)))
            : 25,
        loggedMin:
          typeof it.loggedMin === "number" && Number.isFinite(it.loggedMin)
            ? Math.max(0, it.loggedMin)
            : 0,
        dueDate: isValidIsoDate(it.dueDate) ? it.dueDate : null,
        dueTime: typeof it.dueTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(it.dueTime) ? it.dueTime : null,
        alertBeforeMin:
          typeof it.alertBeforeMin === "number" && Number.isFinite(it.alertBeforeMin) && it.alertBeforeMin >= 0
            ? Math.round(it.alertBeforeMin)
            : null,
        carriedFromDate: isValidIsoDate(it.carriedFromDate) ? it.carriedFromDate : null,
        accent: (["default", "amber", "emerald", "sky", "rose", "violet"] as CardAccent[]).includes(it.accent)
          ? it.accent
          : "amber",
        x: finite(it.x, 120),
        y: finite(it.y, 120),
        createdAt: finite(it.createdAt, now),
        updatedAt: finite(it.updatedAt, now),
        ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
      };
    });

  const tethers = Array.isArray(src.tethers)
    ? src.tethers
        .filter((t) => t && typeof t.id === "string")
        .map((rawTether) => {
          const { deletedAt: rawDeletedAt, ...t } = rawTether;
          return {
            ...t,
            workspaceId: typeof t.workspaceId === "string" ? t.workspaceId : fallbackWorkspaceId,
            from: typeof t.from === "string" ? t.from : "",
            to: typeof t.to === "string" ? t.to : "",
            label: typeof t.label === "string" ? t.label : "linked",
            updatedAt: finite(t.updatedAt, now),
            ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
          };
        })
    : [];
  const sessions = Array.isArray(src.sessions)
    ? src.sessions
        .filter((s) => s && typeof s.id === "string")
        .map((rawSession) => {
          const { deletedAt: rawDeletedAt, ...s } = rawSession;
          return {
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
            ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
          };
        })
    : [];

  const whiteboards = Array.isArray(src.whiteboards)
    ? src.whiteboards
        .filter((b) => b && typeof b.id === "string")
        .map((rawBoard) => {
          const { deletedAt: rawDeletedAt, ...b } = rawBoard;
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
            ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
          };
        })
    : [];

  const rawBoardTabs = Array.isArray(src.boardTabs)
    ? src.boardTabs.filter((t) => t && typeof t.id === "string")
    : [];
  const boardTabs: BoardTab[] = (rawBoardTabs.length ? rawBoardTabs : seed.boardTabs ?? []).map((rawTab) => {
    const { deletedAt: rawDeletedAt, ...tab } = rawTab;
    return {
      ...tab,
      label: typeof tab.label === "string" ? tab.label : "Board",
      field: tab.field === "vitality" ? "vitality" : "status",
      locked: Boolean(tab.locked),
      ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {}),
      columns: Array.isArray(tab.columns)
        ? tab.columns
            .filter((col) => col && typeof col.key === "string")
            .map((col) => ({
              key: col.key,
              label: typeof col.label === "string" ? col.label : col.key,
              color: typeof col.color === "string" ? col.color : "var(--text-secondary)"
            }))
        : []
    };
  });
  const rawDeskTabs = Array.isArray(src.deskTabs)
    ? src.deskTabs.filter((t) => t && typeof t.id === "string")
    : [];
  const deskTabs: DeskTab[] = (rawDeskTabs.length ? rawDeskTabs : seed.deskTabs ?? []).map((rawTab) => {
    const { deletedAt: rawDeletedAt, ...tab } = rawTab;
    return {
      ...tab,
      label: typeof tab.label === "string" ? tab.label : "Desk",
      clusterId: typeof tab.clusterId === "string" ? tab.clusterId : "all",
      locked: Boolean(tab.locked),
      ...(typeof rawDeletedAt === "number" && Number.isFinite(rawDeletedAt) ? { deletedAt: rawDeletedAt } : {})
    };
  });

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
