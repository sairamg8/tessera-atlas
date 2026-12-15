import type { CanvasBoard, NoteCheckpoint, SavedCollection } from "../types/vault.ts";

const DIRTY_EXTRAS_JOURNAL_PREFIX = "loreweft_dirty_extras_v1:";

export interface DirtyBoardsEntry {
  boards: CanvasBoard[];
  activeBoardId: string;
  updatedAt: number;
}

export interface DirtyCollectionsEntry {
  collections: SavedCollection[];
  updatedAt: number;
}

export interface DirtyCheckpointsEntry {
  checkpoints: NoteCheckpoint[];
  updatedAt: number;
}

export interface DirtyWorkspaceExtras {
  boards?: DirtyBoardsEntry;
  collections?: DirtyCollectionsEntry;
  checkpoints?: DirtyCheckpointsEntry;
}

function getSafeStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return null;
}

function getJournalKey(workspaceId: string): string {
  return `${DIRTY_EXTRAS_JOURNAL_PREFIX}${workspaceId}`;
}

export function readDirtyExtrasJournal(
  workspaceId: string,
  storage?: Storage | null
): DirtyWorkspaceExtras {
  const store = getSafeStorage(storage);
  if (!store || !workspaceId) return {};
  try {
    const raw = store.getItem(getJournalKey(workspaceId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const obj = parsed as Record<string, unknown>;
    const out: DirtyWorkspaceExtras = {};
    if (
      obj.boards &&
      typeof obj.boards === "object" &&
      Array.isArray((obj.boards as DirtyBoardsEntry).boards) &&
      typeof (obj.boards as DirtyBoardsEntry).updatedAt === "number"
    ) {
      out.boards = obj.boards as DirtyBoardsEntry;
    }
    if (
      obj.collections &&
      typeof obj.collections === "object" &&
      Array.isArray((obj.collections as DirtyCollectionsEntry).collections) &&
      typeof (obj.collections as DirtyCollectionsEntry).updatedAt === "number"
    ) {
      out.collections = obj.collections as DirtyCollectionsEntry;
    }
    if (
      obj.checkpoints &&
      typeof obj.checkpoints === "object" &&
      Array.isArray((obj.checkpoints as DirtyCheckpointsEntry).checkpoints) &&
      typeof (obj.checkpoints as DirtyCheckpointsEntry).updatedAt === "number"
    ) {
      out.checkpoints = obj.checkpoints as DirtyCheckpointsEntry;
    }
    return out;
  } catch {
    return {};
  }
}

function writeDirtyExtrasJournal(
  workspaceId: string,
  entries: DirtyWorkspaceExtras,
  storage?: Storage | null
): void {
  const store = getSafeStorage(storage);
  if (!store || !workspaceId) return;
  const key = getJournalKey(workspaceId);
  if (!entries.boards && !entries.collections && !entries.checkpoints) {
    try {
      store.removeItem(key);
    } catch {
      // Ignore storage removal errors
    }
    return;
  }
  try {
    store.setItem(key, JSON.stringify(entries));
  } catch {
    // Best-effort under localStorage quota pressure
  }
}

export function recordDirtyBoards(
  workspaceId: string,
  boards: CanvasBoard[],
  activeBoardId: string,
  updatedAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  if (journal.boards && journal.boards.updatedAt > updatedAt) return;
  journal.boards = { boards, activeBoardId, updatedAt };
  writeDirtyExtrasJournal(workspaceId, journal, storage);
}

export function recordDirtyCollections(
  workspaceId: string,
  collections: SavedCollection[],
  updatedAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  if (journal.collections && journal.collections.updatedAt > updatedAt) return;
  journal.collections = { collections, updatedAt };
  writeDirtyExtrasJournal(workspaceId, journal, storage);
}

export function recordDirtyCheckpoints(
  workspaceId: string,
  checkpoints: NoteCheckpoint[],
  updatedAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  if (journal.checkpoints && journal.checkpoints.updatedAt > updatedAt) return;
  journal.checkpoints = { checkpoints, updatedAt };
  writeDirtyExtrasJournal(workspaceId, journal, storage);
}

export function clearDirtyExtrasFieldIfNotNewer(
  workspaceId: string,
  field: "boards" | "collections" | "checkpoints",
  writtenAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  const existing = journal[field];
  if (!existing || existing.updatedAt > writtenAt) return;
  delete journal[field];
  writeDirtyExtrasJournal(workspaceId, journal, storage);
}

export function clearDirtyWorkspaceExtrasJournal(
  workspaceId: string,
  savedUpToTs: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  let changed = false;
  for (const field of ["boards", "collections", "checkpoints"] as const) {
    const entry = journal[field];
    if (entry && entry.updatedAt <= savedUpToTs) {
      delete journal[field];
      changed = true;
    }
  }
  if (changed) {
    writeDirtyExtrasJournal(workspaceId, journal, storage);
  }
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
