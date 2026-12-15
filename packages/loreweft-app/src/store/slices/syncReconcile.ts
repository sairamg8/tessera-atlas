import { revokeAssetUrl } from "../../lib/assetResolver.ts";
import {
  idbDeleteAttachment,
  idbSetAttachmentPin,
} from "../../lib/indexedDbStorage.ts";
import {
  deleteDiskAttachment,
  isDesktopRuntime,
  saveDiskAttachmentsMeta,
} from "../../lib/nativeVault.ts";
import type {
  CanvasBoard,
  SavedCollection,
  VaultAttachment,
  VaultNote,
} from "../../types/vault.ts";
import { makeDefaultBoard } from "../vaultConstants.ts";
import { dedupeCanvasBoards } from "../vaultHelpers.ts";
import { getWorkspaceGen, reportSaveError } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet } from "../vaultTypes.ts";

export async function persistMergedAttachmentPins(
  workspaceId: string,
  diskPath: string | null,
  storageKind: string | undefined,
  attachments: VaultAttachment[]
): Promise<void> {
  if (isDesktopRuntime() && diskPath && storageKind === "local-folder") {
    await saveDiskAttachmentsMeta(diskPath, attachments).catch((err) => reportSaveError("attachments", err));
  } else {
    await Promise.all(
      attachments
        .filter((a) => a.pinned || typeof a.pinUpdatedAt === "number")
        .map((a) =>
          idbSetAttachmentPin(
            workspaceId,
            a.relPath,
            Boolean(a.pinned),
            a.pinUpdatedAt
          )
        )
    ).catch(() => {});
  }
}

export async function prunePreResetAttachments(
  workspaceId: string,
  diskPath: string | null,
  storageKind: string | undefined,
  attachments: VaultAttachment[],
  remoteResetAt: number,
  localResetAt: number,
  isStale?: () => boolean
): Promise<VaultAttachment[]> {
  if (!(remoteResetAt > localResetAt)) {
    return attachments;
  }
  const preReset = attachments.filter((a) => a.createdAt <= remoteResetAt);
  const kept = attachments.filter((a) => a.createdAt > remoteResetAt);
  for (const oldAtt of preReset) {
    if (isStale?.()) break;
    if (isDesktopRuntime() && diskPath && storageKind === "local-folder") {
      await deleteDiskAttachment(diskPath, oldAtt.relPath).catch(() => {});
    } else {
      await idbDeleteAttachment(workspaceId, oldAtt.relPath).catch(() => {});
      revokeAssetUrl(workspaceId, oldAtt.relPath);
    }
  }
  return kept;
}

export function areNotesEqual(a: VaultNote, b: VaultNote): boolean {
  return (
    a === b ||
    (a.updatedAt === b.updatedAt &&
      a.title === b.title &&
      a.body === b.body &&
      a.folder === b.folder &&
      a.status === b.status &&
      (a.icon ?? "") === (b.icon ?? "") &&
      Boolean(a.favorite) === Boolean(b.favorite) &&
      Boolean(a.pinned) === Boolean(b.pinned) &&
      (a.trashedAt ?? null) === (b.trashedAt ?? null) &&
      JSON.stringify(a.tags) === JSON.stringify(b.tags) &&
      JSON.stringify(a.properties ?? {}) === JSON.stringify(b.properties ?? {}))
  );
}

export function areBoardsEqual(a: CanvasBoard, b: CanvasBoard): boolean {
  return (
    a === b ||
    ((a.updatedAt ?? 0) === (b.updatedAt ?? 0) &&
      a.name === b.name &&
      a.nodes === b.nodes &&
      a.edges === b.edges)
  );
}

export function areCollectionsEqual(a: SavedCollection, b: SavedCollection): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function reconcileConcurrentBoards(
  mergedBoards: CanvasBoard[],
  preDiskBoards: CanvasBoard[],
  liveBoards: CanvasBoard[]
): { boards: CanvasBoard[]; mutated: boolean } {
  if (liveBoards === preDiskBoards) {
    return { boards: mergedBoards, mutated: false };
  }
  const preMap = new Map(preDiskBoards.map((b) => [b.id, b]));
  const liveMap = new Map(liveBoards.map((b) => [b.id, b]));
  const byId = new Map(mergedBoards.map((b) => [b.id, b]));
  let mutated = false;

  for (const preBoard of preDiskBoards) {
    if (!liveMap.has(preBoard.id) && byId.has(preBoard.id)) {
      byId.delete(preBoard.id);
      mutated = true;
    }
  }
  for (const liveBoard of liveBoards) {
    const preBoard = preMap.get(liveBoard.id);
    if (!preBoard || !areBoardsEqual(preBoard, liveBoard)) {
      byId.set(liveBoard.id, liveBoard);
      mutated = true;
    }
  }
  if (!mutated) {
    return { boards: mergedBoards, mutated: false };
  }
  const result = dedupeCanvasBoards(Array.from(byId.values()));
  return {
    boards: result.length > 0 ? result : [makeDefaultBoard("board_main")],
    mutated: true,
  };
}

export function reconcileConcurrentCollections(
  mergedCollections: SavedCollection[],
  preDiskCollections: SavedCollection[],
  liveCollections: SavedCollection[]
): { collections: SavedCollection[]; mutated: boolean } {
  if (liveCollections === preDiskCollections) {
    return { collections: mergedCollections, mutated: false };
  }
  const preMap = new Map(preDiskCollections.map((c) => [c.id, c]));
  const liveMap = new Map(liveCollections.map((c) => [c.id, c]));
  const byId = new Map(mergedCollections.map((c) => [c.id, c]));
  let mutated = false;

  for (const preCol of preDiskCollections) {
    if (!liveMap.has(preCol.id) && byId.has(preCol.id)) {
      byId.delete(preCol.id);
      mutated = true;
    }
  }
  for (const liveCol of liveCollections) {
    const preCol = preMap.get(liveCol.id);
    if (!preCol || !areCollectionsEqual(preCol, liveCol)) {
      byId.set(liveCol.id, liveCol);
      mutated = true;
    }
  }
  return {
    collections: mutated ? Array.from(byId.values()) : mergedCollections,
    mutated,
  };
}

export function isStaleSyncContext(
  get: VaultGet,
  expectedWsId: string,
  startGen: number,
  startResetAt: number
): boolean {
  const cur = get();
  return (
    cur.activeWorkspaceId !== expectedWsId ||
    getWorkspaceGen() !== startGen ||
    (cur.resetAt ?? 0) !== startResetAt
  );
}

export function abortIfStale(
  set: VaultSet,
  get: VaultGet,
  expectedWsId: string,
  startGen: number,
  startResetAt: number,
  message: string
): { ok: false; message: string } | null {
  if (!isStaleSyncContext(get, expectedWsId, startGen, startResetAt)) {
    return null;
  }
  set((s) =>
    s.activeWorkspaceId === expectedWsId && s.sync.status === "syncing"
      ? {
          sync: {
            ...s.sync,
            status: s.sync.offline ? "offline" : "local",
          },
        }
      : s
  );
  return { ok: false, message };
}
