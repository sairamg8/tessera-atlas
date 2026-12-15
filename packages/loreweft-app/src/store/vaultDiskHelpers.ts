import type { CanvasBoard, CanvasEdge, CanvasNode, SavedCollection, WorkspaceRecord, WorkspaceSnapshotData } from "../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "./vaultConstants.ts";
import type { VaultStore } from "./vaultTypes.ts";
import { dedupeCanvasBoards, mergeDeletedNotesMaps } from "./vaultMergeHelpers.ts";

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
    } catch (err) {
      console.error("[parseBoardsFromDisk] boards.json is corrupt; falling back", err);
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
      if (Array.isArray(parsed)) return parsed; // an empty list is a valid user state
    } catch (err) {
      console.error("[parseCollectionsFromDisk] collections.json is corrupt; using defaults", err);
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
