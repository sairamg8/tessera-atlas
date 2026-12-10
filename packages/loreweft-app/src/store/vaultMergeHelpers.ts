import type { CanvasBoard, SavedCollection, VaultAttachment } from "../types/vault.ts";
import { makeDefaultBoard } from "./vaultConstants.ts";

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

export function mergeBoardElements<T extends { id: string }>(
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

export function pickNewerAttachmentMeta(a: VaultAttachment, b: VaultAttachment): VaultAttachment {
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
