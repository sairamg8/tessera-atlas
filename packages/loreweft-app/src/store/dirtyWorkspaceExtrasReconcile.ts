import type { CanvasBoard, NoteCheckpoint, SavedCollection, VaultAttachment } from "../types/vault.ts";
import { readDirtyExtrasJournal, writeDirtyExtrasJournal } from "./dirtyWorkspaceExtrasJournal.ts";

export function reconcileAttachmentPinsWithDirtyJournal(
  workspaceId: string,
  attachments: VaultAttachment[],
  resetAt: number | null = null,
  storage?: Storage | null
): { attachments: VaultAttachment[]; recoveredAttachmentsMeta: boolean } {
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  const entry = journal.attachmentsMeta;
  if (!entry) return { attachments, recoveredAttachmentsMeta: false };
  if (resetAt && entry.updatedAt <= resetAt) {
    delete journal.attachmentsMeta;
    writeDirtyExtrasJournal(workspaceId, journal, storage);
    return { attachments, recoveredAttachmentsMeta: false };
  }
  const loadedMaxPinTs = attachments.reduce((m, a) => Math.max(m, a.pinUpdatedAt ?? 0), 0);
  if (entry.updatedAt <= loadedMaxPinTs) {
    delete journal.attachmentsMeta;
    writeDirtyExtrasJournal(workspaceId, journal, storage);
    return { attachments, recoveredAttachmentsMeta: false };
  }
  let changed = false;
  const next = attachments.map((a) => {
    const jPin = entry.pins[a.relPath];
    if (jPin && (jPin.pinUpdatedAt ?? entry.updatedAt) > (a.pinUpdatedAt ?? 0)) {
      changed = true;
      return { ...a, pinned: jPin.pinned, pinUpdatedAt: jPin.pinUpdatedAt ?? entry.updatedAt };
    }
    return a;
  });
  return { attachments: next, recoveredAttachmentsMeta: changed };
}

export function reconcileExtrasWithDirtyJournal(
  workspaceId: string,
  loaded: {
    boards: CanvasBoard[];
    activeBoardId: string;
    collections: SavedCollection[];
    checkpoints: NoteCheckpoint[];
  },
  resetAt: number | null = null,
  storage?: Storage | null
): {
  boards: CanvasBoard[];
  activeBoardId: string;
  collections: SavedCollection[];
  checkpoints: NoteCheckpoint[];
  recoveredBoards: boolean;
  recoveredCollections: boolean;
  recoveredCheckpoints: boolean;
} {
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  let { boards, activeBoardId, collections, checkpoints } = loaded;
  let recoveredBoards = false;
  let recoveredCollections = false;
  let recoveredCheckpoints = false;
  let changed = false;

  if (journal.boards) {
    if (resetAt && journal.boards.updatedAt <= resetAt) {
      delete journal.boards;
      changed = true;
    } else {
      const loadedMaxBoardTs = boards.reduce((m, b) => Math.max(m, b.updatedAt ?? 0), 0);
      const sameBoards =
        JSON.stringify(journal.boards.boards) === JSON.stringify(boards) &&
        journal.boards.activeBoardId === activeBoardId;
      if (!sameBoards && journal.boards.updatedAt > loadedMaxBoardTs) {
        boards = journal.boards.boards;
        activeBoardId = journal.boards.activeBoardId || boards[0]?.id || activeBoardId;
        recoveredBoards = true;
      } else {
        delete journal.boards;
        changed = true;
      }
    }
  }

  if (journal.collections) {
    if (resetAt && journal.collections.updatedAt <= resetAt) {
      delete journal.collections;
      changed = true;
    } else {
      const loadedMaxColTs = collections.reduce((m, c) => Math.max(m, c.updatedAt ?? 0), 0);
      const sameCollections = JSON.stringify(journal.collections.collections) === JSON.stringify(collections);
      if (!sameCollections && journal.collections.updatedAt > loadedMaxColTs) {
        collections = journal.collections.collections;
        recoveredCollections = true;
      } else {
        delete journal.collections;
        changed = true;
      }
    }
  }

  if (journal.checkpoints) {
    if (resetAt && journal.checkpoints.updatedAt <= resetAt) {
      delete journal.checkpoints;
      changed = true;
    } else {
      const loadedMaxCpTs = checkpoints.reduce((m, c) => Math.max(m, c.createdAt ?? 0), 0);
      const sameCheckpoints = JSON.stringify(journal.checkpoints.checkpoints) === JSON.stringify(checkpoints);
      if (!sameCheckpoints && journal.checkpoints.updatedAt > loadedMaxCpTs) {
        checkpoints = journal.checkpoints.checkpoints;
        recoveredCheckpoints = true;
      } else {
        delete journal.checkpoints;
        changed = true;
      }
    }
  }

  if (changed) {
    writeDirtyExtrasJournal(workspaceId, journal, storage);
  }

  return {
    boards,
    activeBoardId,
    collections,
    checkpoints,
    recoveredBoards,
    recoveredCollections,
    recoveredCheckpoints,
  };
}
