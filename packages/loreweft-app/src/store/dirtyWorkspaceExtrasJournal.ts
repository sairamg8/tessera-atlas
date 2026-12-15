import type { CanvasBoard, NoteCheckpoint, SavedCollection, VaultAttachment, WorkspaceSnapshotData } from "../types/vault.ts";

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

export interface DirtyAttachmentsMetaEntry {
  pins: Record<string, { pinned: boolean; pinUpdatedAt?: number }>;
  updatedAt: number;
}

export interface DirtyWorkspaceExtras {
  boards?: DirtyBoardsEntry;
  collections?: DirtyCollectionsEntry;
  checkpoints?: DirtyCheckpointsEntry;
  attachmentsMeta?: DirtyAttachmentsMetaEntry;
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
    if (
      obj.attachmentsMeta &&
      typeof obj.attachmentsMeta === "object" &&
      (obj.attachmentsMeta as DirtyAttachmentsMetaEntry).pins &&
      typeof (obj.attachmentsMeta as DirtyAttachmentsMetaEntry).pins === "object" &&
      typeof (obj.attachmentsMeta as DirtyAttachmentsMetaEntry).updatedAt === "number"
    ) {
      out.attachmentsMeta = obj.attachmentsMeta as DirtyAttachmentsMetaEntry;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeDirtyExtrasJournal(
  workspaceId: string,
  entries: DirtyWorkspaceExtras,
  storage?: Storage | null
): void {
  const store = getSafeStorage(storage);
  if (!store || !workspaceId) return;
  const key = getJournalKey(workspaceId);
  if (!entries.boards && !entries.collections && !entries.checkpoints && !entries.attachmentsMeta) {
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

export function recordDirtyAttachmentsMeta(
  workspaceId: string,
  attachments: VaultAttachment[],
  updatedAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  if (journal.attachmentsMeta && journal.attachmentsMeta.updatedAt > updatedAt) return;
  const pins: Record<string, { pinned: boolean; pinUpdatedAt?: number }> = {};
  for (const a of attachments) {
    if (a.pinned || typeof a.pinUpdatedAt === "number") {
      pins[a.relPath] = { pinned: Boolean(a.pinned), ...(typeof a.pinUpdatedAt === "number" ? { pinUpdatedAt: a.pinUpdatedAt } : {}) };
    }
  }
  journal.attachmentsMeta = { pins, updatedAt };
  writeDirtyExtrasJournal(workspaceId, journal, storage);
}

export function clearDirtyExtrasFieldIfNotNewer(
  workspaceId: string,
  field: "boards" | "collections" | "checkpoints" | "attachmentsMeta",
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

function sameExtrasAtTimestamp(
  field: "boards" | "collections" | "checkpoints" | "attachmentsMeta",
  journal: DirtyWorkspaceExtras,
  snap: WorkspaceSnapshotData
): boolean {
  if (field === "boards" && journal.boards) {
    return JSON.stringify(journal.boards.boards) === JSON.stringify(snap.canvasBoards) &&
      journal.boards.activeBoardId === snap.activeCanvasBoardId;
  }
  if (field === "collections" && journal.collections) {
    return JSON.stringify(journal.collections.collections) === JSON.stringify(snap.savedCollections);
  }
  if (field === "checkpoints" && journal.checkpoints) {
    return JSON.stringify(journal.checkpoints.checkpoints) === JSON.stringify(snap.checkpoints);
  }
  if (field === "attachmentsMeta" && journal.attachmentsMeta) {
    const snapPins: Record<string, { pinned: boolean; pinUpdatedAt?: number }> = {};
    for (const a of snap.attachments ?? []) {
      if (a.pinned || typeof a.pinUpdatedAt === "number") {
        snapPins[a.relPath] = { pinned: Boolean(a.pinned), ...(typeof a.pinUpdatedAt === "number" ? { pinUpdatedAt: a.pinUpdatedAt } : {}) };
      }
    }
    return JSON.stringify(journal.attachmentsMeta.pins) === JSON.stringify(snapPins);
  }
  return false;
}

export function clearDirtyWorkspaceExtrasJournal(
  workspaceId: string,
  savedUpToTs: number,
  storage?: Storage | null,
  savedSnapshot?: WorkspaceSnapshotData
): void {
  if (!workspaceId) return;
  const journal = readDirtyExtrasJournal(workspaceId, storage);
  let changed = false;
  for (const field of ["boards", "collections", "checkpoints", "attachmentsMeta"] as const) {
    const entry = journal[field];
    if (!entry) continue;
    if (entry.updatedAt < savedUpToTs) {
      delete journal[field];
      changed = true;
    } else if (entry.updatedAt === savedUpToTs && (!savedSnapshot || sameExtrasAtTimestamp(field, journal, savedSnapshot))) {
      delete journal[field];
      changed = true;
    }
  }
  if (changed) {
    writeDirtyExtrasJournal(workspaceId, journal, storage);
  }
}

export {
  reconcileAttachmentPinsWithDirtyJournal,
  reconcileExtrasWithDirtyJournal,
} from "./dirtyWorkspaceExtrasReconcile.ts";
