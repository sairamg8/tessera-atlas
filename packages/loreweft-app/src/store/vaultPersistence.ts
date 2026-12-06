import { idbPutWorkspace } from "../lib/indexedDbStorage";
import {
  isDesktopRuntime,
  saveDiskBoards,
  saveDiskCanvas,
  saveDiskCheckpoints,
  saveDiskCollections,
  saveDiskNote,
} from "../lib/nativeVault";
import type {
  CanvasBoard,
  NoteCheckpoint,
  SavedCollection,
  VaultNote,
  WorkspaceSnapshotData,
} from "../types/vault";
import { buildSnapshotFromState } from "./vaultHelpers";
import type { VaultStore } from "./vaultTypes";

const diskSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingDiskNotes = new Map<string, { vaultPath: string; note: VaultNote; gen: number }>();
export const noteDiskPathMap = new Map<string, string>();
export const noteWriteChains = new Map<string, Promise<void>>();
const inFlightWrites = new Set<Promise<void>>();
let activeWorkspaceGen = 0;

let diskBoardsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingBoardsSave: { vaultPath: string; boards: CanvasBoard[]; activeBoardId: string } | null = null;
let diskCollectionsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCollectionsSave: { vaultPath: string; collections: SavedCollection[] } | null = null;
let diskCheckpointsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCheckpointsSave: { vaultPath: string; checkpoints: NoteCheckpoint[] } | null = null;
let idbSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingIdbSnapshot: WorkspaceSnapshotData | null = null;

export function bumpWorkspaceGen(): number {
  activeWorkspaceGen += 1;
  return activeWorkspaceGen;
}

export function clearPendingIdbSnapshotForWorkspace(workspaceId: string): void {
  if (pendingIdbSnapshot?.workspaceId === workspaceId) {
    if (idbSaveTimer) {
      clearTimeout(idbSaveTimer);
      idbSaveTimer = null;
    }
    pendingIdbSnapshot = null;
  }
}

function trackInFlight(p: Promise<void>): Promise<void> {
  inFlightWrites.add(p);
  return p.finally(() => {
    inFlightWrites.delete(p);
  });
}

function enqueueDiskNoteWrite(vaultPath: string, note: VaultNote, gen: number): Promise<void> {
  const prevChain = noteWriteChains.get(note.id) ?? Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      if (gen !== activeWorkspaceGen) return;
      const prevRel = noteDiskPathMap.get(note.id);
      const nextRel = await saveDiskNote(vaultPath, note, prevRel);
      if (gen === activeWorkspaceGen) {
        noteDiskPathMap.set(note.id, nextRel);
      }
    })
    .catch(() => {});
  const tracked = trackInFlight(nextChain);
  noteWriteChains.set(note.id, tracked);
  return tracked;
}

export function cancelPendingNoteWrite(noteId: string): void {
  const t = diskSaveTimers.get(noteId);
  if (t) {
    clearTimeout(t);
    diskSaveTimers.delete(noteId);
  }
  pendingDiskNotes.delete(noteId);
}

export function scheduleDiskNoteSave(vaultPath: string | null, note: VaultNote): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingDiskNotes.set(note.id, { vaultPath, note, gen });
  const existing = diskSaveTimers.get(note.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    diskSaveTimers.delete(note.id);
    const entry = pendingDiskNotes.get(note.id);
    pendingDiskNotes.delete(note.id);
    if (!entry || entry.gen !== activeWorkspaceGen) return;
    void enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen);
  }, 250);
  diskSaveTimers.set(note.id, timer);
}

export function scheduleDiskBoardsSave(
  vaultPath: string | null,
  boards: CanvasBoard[],
  activeBoardId: string
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingBoardsSave = { vaultPath, boards, activeBoardId };
  if (diskBoardsTimer) clearTimeout(diskBoardsTimer);
  diskBoardsTimer = setTimeout(() => {
    diskBoardsTimer = null;
    const pending = pendingBoardsSave;
    pendingBoardsSave = null;
    if (!pending) return;
    const active = pending.boards.find((b) => b.id === pending.activeBoardId) ?? pending.boards[0];
    void trackInFlight(saveDiskBoards(pending.vaultPath, pending.boards).catch(() => {}));
    if (active) {
      void trackInFlight(saveDiskCanvas(pending.vaultPath, active.nodes, active.edges).catch(() => {}));
    }
  }, 350);
}

export function scheduleDiskCollectionsSave(
  vaultPath: string | null,
  collections: SavedCollection[]
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingCollectionsSave = { vaultPath, collections };
  if (diskCollectionsTimer) clearTimeout(diskCollectionsTimer);
  diskCollectionsTimer = setTimeout(() => {
    diskCollectionsTimer = null;
    const pending = pendingCollectionsSave;
    pendingCollectionsSave = null;
    if (!pending) return;
    void trackInFlight(saveDiskCollections(pending.vaultPath, pending.collections).catch(() => {}));
  }, 300);
}

export function scheduleDiskCheckpointsSave(
  vaultPath: string | null,
  checkpoints: NoteCheckpoint[]
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  pendingCheckpointsSave = { vaultPath, checkpoints };
  if (diskCheckpointsTimer) clearTimeout(diskCheckpointsTimer);
  diskCheckpointsTimer = setTimeout(() => {
    diskCheckpointsTimer = null;
    const pending = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    if (!pending) return;
    void trackInFlight(saveDiskCheckpoints(pending.vaultPath, pending.checkpoints).catch(() => {}));
  }, 300);
}

export function scheduleIdbWorkspaceSave(snapshot: WorkspaceSnapshotData): void {
  pendingIdbSnapshot = snapshot;
  if (idbSaveTimer) clearTimeout(idbSaveTimer);
  idbSaveTimer = setTimeout(() => {
    idbSaveTimer = null;
    const snap = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    if (!snap) return;
    void trackInFlight(idbPutWorkspace(snap).catch(() => {}));
  }, 250);
}

export function persistActiveWorkspaceSnapshot(s: VaultStore): void {
  const activeWs = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !s.diskVaultPath) {
    scheduleIdbWorkspaceSave(buildSnapshotFromState(s));
  }
}

export async function flushAllPendingWrites(): Promise<void> {
  const notePromises: Promise<void>[] = [];
  for (const [noteId, timer] of diskSaveTimers.entries()) {
    clearTimeout(timer);
    diskSaveTimers.delete(noteId);
  }
  for (const [, entry] of pendingDiskNotes.entries()) {
    pendingDiskNotes.delete(entry.note.id);
    if (entry.gen === activeWorkspaceGen) {
      notePromises.push(enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen));
    }
  }

  if (diskBoardsTimer) {
    clearTimeout(diskBoardsTimer);
    diskBoardsTimer = null;
  }
  if (pendingBoardsSave) {
    const p = pendingBoardsSave;
    pendingBoardsSave = null;
    const active = p.boards.find((b) => b.id === p.activeBoardId) ?? p.boards[0];
    notePromises.push(trackInFlight(saveDiskBoards(p.vaultPath, p.boards).catch(() => {})));
    if (active) {
      notePromises.push(trackInFlight(saveDiskCanvas(p.vaultPath, active.nodes, active.edges).catch(() => {})));
    }
  }

  if (diskCollectionsTimer) {
    clearTimeout(diskCollectionsTimer);
    diskCollectionsTimer = null;
  }
  if (pendingCollectionsSave) {
    const p = pendingCollectionsSave;
    pendingCollectionsSave = null;
    notePromises.push(trackInFlight(saveDiskCollections(p.vaultPath, p.collections).catch(() => {})));
  }

  if (diskCheckpointsTimer) {
    clearTimeout(diskCheckpointsTimer);
    diskCheckpointsTimer = null;
  }
  if (pendingCheckpointsSave) {
    const p = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    notePromises.push(trackInFlight(saveDiskCheckpoints(p.vaultPath, p.checkpoints).catch(() => {})));
  }

  if (idbSaveTimer) {
    clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  if (pendingIdbSnapshot) {
    const snap = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    notePromises.push(trackInFlight(idbPutWorkspace(snap).catch(() => {})));
  }

  await Promise.all([...notePromises, ...Array.from(inFlightWrites)]);
}

if (typeof window !== "undefined") {
  const w = window as unknown as {
    __loreweftFlushPendingWrites?: () => void;
    __loreweftLifecycleBound?: boolean;
  };
  w.__loreweftFlushPendingWrites = () => {
    void flushAllPendingWrites();
  };
  if (!w.__loreweftLifecycleBound) {
    w.__loreweftLifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void flushAllPendingWrites();
      }
    });
    window.addEventListener("pagehide", () => {
      void flushAllPendingWrites();
    });
    window.addEventListener("beforeunload", () => {
      void flushAllPendingWrites();
    });
  }
}
