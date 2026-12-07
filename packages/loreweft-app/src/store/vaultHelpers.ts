import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  SavedCollection,
  VaultAttachment,
  VaultNote,
  WorkspaceRecord,
  WorkspaceSnapshotData,
} from "../types/vault.ts";
import {
  DEMO_NOTE_IDS,
  DEMO_NOTE_KEYS,
  MAX_FOLDER_DEPTH,
  makeDefaultBoard,
  makeDefaultCollections,
} from "./vaultConstants.ts";
import type { VaultStore } from "./vaultTypes.ts";

export function uid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}${Date.now().toString(36).toUpperCase()}${rand}`;
}

export function selectLiveNotes(notes: VaultNote[]): VaultNote[] {
  return notes.filter((n) => !n.trashedAt);
}

export function normalizeFolderPath(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .map((seg) =>
      seg
        .replace(/[<>:"|?*]/g, "-")
        .trim()
        .replace(/^\.+|\.+$/g, "")
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .slice(0, MAX_FOLDER_DEPTH)
    .join("/");
}

export function expandFolderAncestors(folderList: string[]): string[] {
  const set = new Set<string>();
  for (const raw of folderList) {
    const clean = normalizeFolderPath(raw);
    if (!clean) continue;
    const parts = clean.split("/");
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function isDemoNoteItem(note: VaultNote): boolean {
  return DEMO_NOTE_IDS.has(note.id) || DEMO_NOTE_KEYS.has(`${note.folder}::${note.title}`);
}

export function nextPostResetTimestamp(
  resetAt?: number | null,
  minFloor = 0
): number {
  const resetFloor =
    typeof resetAt === "number" && Number.isFinite(resetAt) && resetAt > 0
      ? resetAt + 1
      : 0;
  const floor = Number.isFinite(minFloor) ? minFloor : 0;
  return Math.max(Date.now(), resetFloor, floor);
}

export interface ResetMergePolicy {
  localResetAt: number;
  remoteResetAt: number;
  effectiveResetAt: number;
  remoteIsPreLocalReset: boolean;
  remoteOverridesLocalReset: boolean;
}

export function resolveResetMergePolicy(
  localResetAtRaw: number | null | undefined,
  remoteResetAtRaw: number | null | undefined
): ResetMergePolicy {
  const localResetAt =
    typeof localResetAtRaw === "number" &&
    Number.isFinite(localResetAtRaw) &&
    localResetAtRaw > 0
      ? localResetAtRaw
      : 0;
  const remoteResetAt =
    typeof remoteResetAtRaw === "number" &&
    Number.isFinite(remoteResetAtRaw) &&
    remoteResetAtRaw > 0
      ? remoteResetAtRaw
      : 0;
  return {
    localResetAt,
    remoteResetAt,
    effectiveResetAt: Math.max(localResetAt, remoteResetAt),
    remoteIsPreLocalReset: localResetAt > remoteResetAt,
    remoteOverridesLocalReset: remoteResetAt > localResetAt,
  };
}

export function makeBlankNote(
  title = "Quick Note",
  folder = "Inbox",
  minTimestamp = 0
): VaultNote {
  const ts = Math.max(Date.now(), Number.isFinite(minTimestamp) ? minTimestamp : 0);
  return {
    id: uid("01LW"),
    folder,
    title,
    status: "backlog",
    tags: [],
    createdAt: ts,
    updatedAt: ts,
    body: "",
  };
}

/**
 * Collapses duplicate empty boards that share the same normalized name (e.g. two empty
 * "Main Canvas" boards created with random IDs across devices). Non-empty boards are
 * always preserved; for duplicate empty boards, `board_main` or the newest is kept.
 */
export function dedupeCanvasBoards(boards: CanvasBoard[]): CanvasBoard[] {
  if (boards.length <= 1) return boards;
  const byId = new Map<string, CanvasBoard>();
  for (const b of boards) {
    const existing = byId.get(b.id);
    if (!existing || (b.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      byId.set(b.id, b);
    }
  }

  const dedupedById = Array.from(byId.values());
  const emptyByName = new Map<string, CanvasBoard>();
  const nonEmpty: CanvasBoard[] = [];
  const hasNonEmptyWithName = new Set<string>();

  for (const b of dedupedById) {
    const hasContent = (b.nodes?.length ?? 0) > 0 || (b.edges?.length ?? 0) > 0;
    const normName = (b.name || "Main Canvas").trim().toLowerCase();
    if (hasContent) {
      hasNonEmptyWithName.add(normName);
      nonEmpty.push(b);
    }
  }

  for (const b of dedupedById) {
    const hasContent = (b.nodes?.length ?? 0) > 0 || (b.edges?.length ?? 0) > 0;
    if (hasContent) continue;
    const normName = (b.name || "Main Canvas").trim().toLowerCase();
    // If a non-empty board with the exact default name "main canvas" exists, drop redundant empty "Main Canvas"
    if (normName === "main canvas" && hasNonEmptyWithName.has(normName)) {
      continue;
    }
    const prev = emptyByName.get(normName);
    if (!prev) {
      emptyByName.set(normName, b);
    } else if (b.id === "board_main" && prev.id !== "board_main") {
      emptyByName.set(normName, b);
    } else if (prev.id !== "board_main" && (b.updatedAt ?? 0) > (prev.updatedAt ?? 0)) {
      emptyByName.set(normName, b);
    }
  }

  const result = [...nonEmpty, ...Array.from(emptyByName.values())];
  if (result.length === 0) return [makeDefaultBoard("board_main")];
  // Preserve deterministic board_main first if present
  return result.sort((a, b) => {
    if (a.id === "board_main" && b.id !== "board_main") return -1;
    if (b.id === "board_main" && a.id !== "board_main") return 1;
    return 0;
  });
}

function mergeBoardElements<T extends { id: string }>(
  localEls: T[],
  remoteEls: T[],
  preferRemoteOnTie: boolean
): T[] {
  const byId = new Map<string, T>();
  for (const el of localEls) byId.set(el.id, el);
  for (const rEl of remoteEls) {
    const lEl = byId.get(rEl.id);
    if (!lEl || preferRemoteOnTie) {
      byId.set(rEl.id, rEl);
    }
  }
  return Array.from(byId.values());
}

export function mergeCanvasBoardsSafely(
  localBoards: CanvasBoard[],
  remoteBoards?: CanvasBoard[]
): CanvasBoard[] {
  if (!remoteBoards || remoteBoards.length === 0) return dedupeCanvasBoards(localBoards);
  const byId = new Map<string, CanvasBoard>();
  for (const lb of localBoards) {
    byId.set(lb.id, lb);
  }
  for (const rb of remoteBoards) {
    const lb = byId.get(rb.id);
    if (!lb) {
      byId.set(rb.id, rb);
      continue;
    }
    const preferRemote = (rb.updatedAt ?? 0) >= (lb.updatedAt ?? 0);
    const sameNodes = JSON.stringify(lb.nodes) === JSON.stringify(rb.nodes);
    const sameEdges = JSON.stringify(lb.edges) === JSON.stringify(rb.edges);
    if (sameNodes && sameEdges) {
      byId.set(rb.id, preferRemote ? rb : lb);
      continue;
    }
    // Preserve distinct nodes/edges added concurrently on separate devices
    byId.set(rb.id, {
      ...(preferRemote ? rb : lb),
      nodes: mergeBoardElements(lb.nodes ?? [], rb.nodes ?? [], preferRemote),
      edges: mergeBoardElements(lb.edges ?? [], rb.edges ?? [], preferRemote),
      updatedAt: Math.max(lb.updatedAt ?? 0, rb.updatedAt ?? 0),
    });
  }
  return dedupeCanvasBoards(Array.from(byId.values()));
}

export function mergeCollectionsSafely(
  localCols: SavedCollection[],
  remoteCols?: SavedCollection[]
): SavedCollection[] {
  if (!remoteCols || remoteCols.length === 0) return localCols;
  const byId = new Map<string, SavedCollection>();
  for (const lc of localCols) byId.set(lc.id, lc);
  for (const rc of remoteCols) {
    const lc = byId.get(rc.id);
    if (!lc || (rc.updatedAt ?? 0) >= (lc.updatedAt ?? 0)) {
      byId.set(rc.id, rc);
    }
  }
  return Array.from(byId.values());
}

function pickNewerAttachmentMeta(a: VaultAttachment, b: VaultAttachment): VaultAttachment {
  const tsA = typeof a.pinUpdatedAt === "number" && Number.isFinite(a.pinUpdatedAt) ? a.pinUpdatedAt : null;
  const tsB = typeof b.pinUpdatedAt === "number" && Number.isFinite(b.pinUpdatedAt) ? b.pinUpdatedAt : null;
  if (tsA !== null && tsB !== null) {
    if (tsB > tsA) return b;
    if (tsA > tsB) return a;
    return Boolean(b.pinned) && !Boolean(a.pinned) ? b : a;
  }
  if (tsB !== null) return b;
  if (tsA !== null) return a;
  return Boolean(b.pinned) && !Boolean(a.pinned) ? b : a;
}

export function mergeAttachmentPins(
  localAttachments: VaultAttachment[],
  remoteAttachments?: VaultAttachment[]
): VaultAttachment[] {
  if (!remoteAttachments || remoteAttachments.length === 0) return localAttachments;
  const remoteByPath = new Map<string, VaultAttachment>();
  const remoteByHash = new Map<string, VaultAttachment>();
  for (const r of remoteAttachments) {
    const prevPath = remoteByPath.get(r.relPath);
    remoteByPath.set(r.relPath, prevPath ? pickNewerAttachmentMeta(prevPath, r) : r);
    if (r.hash) {
      const prevHash = remoteByHash.get(r.hash);
      remoteByHash.set(r.hash, prevHash ? pickNewerAttachmentMeta(prevHash, r) : r);
    }
  }
  return localAttachments.map((att) => {
    const r = remoteByPath.get(att.relPath) ?? (att.hash ? remoteByHash.get(att.hash) : undefined);
    if (!r) return att;
    const localTs =
      typeof att.pinUpdatedAt === "number" && Number.isFinite(att.pinUpdatedAt)
        ? att.pinUpdatedAt
        : null;
    const remoteTs =
      typeof r.pinUpdatedAt === "number" && Number.isFinite(r.pinUpdatedAt)
        ? r.pinUpdatedAt
        : null;

    if (localTs !== null && remoteTs !== null) {
      if (remoteTs > localTs) {
        return { ...att, pinned: Boolean(r.pinned), pinUpdatedAt: remoteTs };
      }
      if (localTs > remoteTs) {
        return { ...att, pinned: Boolean(att.pinned), pinUpdatedAt: localTs };
      }
      return {
        ...att,
        pinned: Boolean(att.pinned) || Boolean(r.pinned),
        pinUpdatedAt: localTs,
      };
    }
    if (localTs !== null) {
      return { ...att, pinned: Boolean(att.pinned), pinUpdatedAt: localTs };
    }
    if (remoteTs !== null) {
      return { ...att, pinned: Boolean(r.pinned), pinUpdatedAt: remoteTs };
    }
    const pinned = Boolean(att.pinned) || Boolean(r.pinned);
    return pinned === Boolean(att.pinned) ? att : { ...att, pinned: true };
  });
}

export function mergeDeletedNotesMaps(
  a?: Record<string, number> | null,
  b?: Record<string, number> | null
): Record<string, number> {
  const merged: Record<string, number> = { ...(a ?? {}) };
  if (b) {
    for (const [id, ts] of Object.entries(b)) {
      if (typeof ts === "number" && Number.isFinite(ts)) {
        merged[id] = Math.max(merged[id] ?? 0, ts);
      }
    }
  }
  return merged;
}

export function mergeWorkspaceManifestRecord(
  target: WorkspaceRecord,
  manifestJson: string | null | undefined
): WorkspaceRecord {
  if (!manifestJson) return target;
  try {
    const parsed = JSON.parse(manifestJson) as Partial<WorkspaceRecord>;
    const mergedDeleted = mergeDeletedNotesMaps(target.deletedNotes, parsed.deletedNotes);
    const mergedDeletedBoards = mergeDeletedNotesMaps(target.deletedBoards, parsed.deletedBoards);
    const mergedDeletedCollections = mergeDeletedNotesMaps(
      target.deletedCollections,
      parsed.deletedCollections
    );
    const mergedDeletedFolders = mergeDeletedNotesMaps(target.deletedFolders, parsed.deletedFolders);
    const mergedDeletedAttachments = mergeDeletedNotesMaps(
      target.deletedAttachments,
      parsed.deletedAttachments
    );
    const mergedBaseHashes = {
      ...(target.baseNoteHashes ?? {}),
      ...(parsed.baseNoteHashes ?? {}),
    };
    const maxResetAt = Math.max(target.resetAt ?? 0, parsed.resetAt ?? 0);
    const maxSyncedAt = Math.max(target.lastSyncedAt ?? 0, parsed.lastSyncedAt ?? 0);
    const maxPendingDeltas = Math.max(target.pendingDeltas ?? 0, parsed.pendingDeltas ?? 0);
    return {
      ...target,
      ...(Object.keys(mergedDeleted).length > 0 ? { deletedNotes: mergedDeleted } : {}),
      ...(Object.keys(mergedDeletedBoards).length > 0 ? { deletedBoards: mergedDeletedBoards } : {}),
      ...(Object.keys(mergedDeletedCollections).length > 0
        ? { deletedCollections: mergedDeletedCollections }
        : {}),
      ...(Object.keys(mergedDeletedFolders).length > 0
        ? { deletedFolders: mergedDeletedFolders }
        : {}),
      ...(Object.keys(mergedDeletedAttachments).length > 0
        ? { deletedAttachments: mergedDeletedAttachments }
        : {}),
      ...(Object.keys(mergedBaseHashes).length > 0 ? { baseNoteHashes: mergedBaseHashes } : {}),
      ...(maxResetAt > 0 ? { resetAt: maxResetAt } : {}),
      ...(maxSyncedAt > 0 ? { lastSyncedAt: maxSyncedAt } : {}),
      ...(maxPendingDeltas > 0 ? { pendingDeltas: maxPendingDeltas } : {}),
    };
  } catch {
    return target;
  }
}

export function parseBoardsFromDisk(
  boardsJson: string | null,
  legacyCanvasJson: string | null
): CanvasBoard[] {
  if (boardsJson) {
    try {
      const parsed = JSON.parse(boardsJson) as CanvasBoard[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return dedupeCanvasBoards(parsed);
      }
    } catch {
      // Fallback
    }
  }
  if (legacyCanvasJson) {
    try {
      const legacy = JSON.parse(legacyCanvasJson) as { nodes?: CanvasNode[]; edges?: CanvasEdge[] };
      if (Array.isArray(legacy.nodes) || Array.isArray(legacy.edges)) {
        return [
          {
            id: "board_main",
            name: "Main Canvas",
            nodes: legacy.nodes ?? [],
            edges: legacy.edges ?? [],
            updatedAt: Date.now(),
          },
        ];
      }
    } catch {
      // Fallback
    }
  }
  return [makeDefaultBoard("board_main")];
}

export function parseCollectionsFromDisk(collectionsJson: string | null): SavedCollection[] {
  if (collectionsJson) {
    try {
      const parsed = JSON.parse(collectionsJson) as SavedCollection[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // Fallback
    }
  }
  return makeDefaultCollections();
}

export function buildSnapshotFromState(s: VaultStore): WorkspaceSnapshotData {
  const ws = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  return {
    workspaceId: s.activeWorkspaceId,
    notes: s.notes,
    folders: s.folders,
    checkpoints: s.checkpoints,
    activeNoteId: s.activeNoteId,
    canvasBoards: s.canvasBoards,
    activeCanvasBoardId: s.activeCanvasBoardId,
    savedCollections: s.savedCollections,
    attachments: s.attachments,
    lastSyncedAt: s.sync.lastSyncedAt,
    pendingDeltas: s.sync.pendingDeltas,
    deletedNotes: s.deletedNotes,
    ...(ws?.baseNoteHashes ? { baseNoteHashes: ws.baseNoteHashes } : {}),
    resetAt: s.resetAt,
    updatedAt: Date.now(),
  };
}
