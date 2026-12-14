import { idbPutWorkspace, idbPutWorkspaceRecord } from "../lib/indexedDbStorage.ts";
import {
  isAndroidTauriRuntime,
  isDesktopRuntime,
  mirrorAndroidAutoBackup,
  saveDiskAttachmentsMeta,
  saveDiskBoards,
  saveDiskCanvas,
  saveDiskCheckpoints,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../lib/nativeVault.ts";
import type {
  CanvasBoard,
  NoteCheckpoint,
  SavedCollection,
  VaultAttachment,
  VaultNote,
  WorkspaceRecord,
  WorkspaceSnapshotData,
} from "../types/vault.ts";
import { buildSnapshotFromState } from "./vaultHelpers.ts";
import { clearDirtyNoteIfNotNewer, clearDirtyWorkspaceJournal } from "./dirtyNoteJournal.ts";
import type { VaultStore } from "./vaultTypes.ts";

const diskSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingDiskNotes = new Map<string, { vaultPath: string; note: VaultNote; gen: number; workspaceId?: string }>();
export const noteDiskPathMap = new Map<string, string>();
export const noteWriteChains = new Map<string, Promise<void>>();
const inFlightWrites = new Set<Promise<void>>();
let activeWorkspaceGen = 0;

export interface DiskSaveContextOpts {
  workspaceId?: string;
  getContext?: () => { activeWorkspaceId: string; diskVaultPath: string | null };
}

let diskBoardsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingBoardsSave: {
  vaultPath: string;
  boards: CanvasBoard[];
  activeBoardId: string;
  gen: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskCollectionsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCollectionsSave: {
  vaultPath: string;
  collections: SavedCollection[];
  gen: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskCheckpointsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCheckpointsSave: {
  vaultPath: string;
  checkpoints: NoteCheckpoint[];
  gen: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskAttachmentsMetaTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAttachmentsMetaSave: {
  vaultPath: string;
  attachments: VaultAttachment[];
  gen: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let idbSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingIdbSnapshot: {
  snapshot: WorkspaceSnapshotData;
  gen: number;
} | null = null;
let wsMetaSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingWsMetaSave: {
  record: WorkspaceRecord;
  vaultPath: string | null;
  gen: number;
} | null = null;

function isPendingSaveValid(
  vaultPath: string,
  gen: number,
  opts?: DiskSaveContextOpts
): boolean {
  if (gen !== activeWorkspaceGen) return false;
  if (opts?.getContext) {
    const ctx = opts.getContext();
    if (ctx.diskVaultPath !== vaultPath) return false;
    if (opts.workspaceId !== undefined && ctx.activeWorkspaceId !== opts.workspaceId) {
      return false;
    }
  }
  return true;
}

export function bumpWorkspaceGen(): number {
  activeWorkspaceGen += 1;
  return activeWorkspaceGen;
}

export function getWorkspaceGen(): number {
  return activeWorkspaceGen;
}

export function clearPendingIdbSnapshotForWorkspace(workspaceId: string): void {
  if (pendingIdbSnapshot?.snapshot.workspaceId === workspaceId) {
    if (idbSaveTimer) {
      clearTimeout(idbSaveTimer);
      idbSaveTimer = null;
    }
    pendingIdbSnapshot = null;
  }
  if (pendingWsMetaSave?.record.id === workspaceId) {
    if (wsMetaSaveTimer) {
      clearTimeout(wsMetaSaveTimer);
      wsMetaSaveTimer = null;
    }
    pendingWsMetaSave = null;
  }
  clearDirtyWorkspaceJournal(workspaceId, Number.MAX_SAFE_INTEGER);
}

function trackInFlight(p: Promise<void>): Promise<void> {
  inFlightWrites.add(p);
  return p.finally(() => {
    inFlightWrites.delete(p);
  });
}

function enqueueDiskNoteWrite(vaultPath: string, note: VaultNote, gen: number, workspaceId?: string): Promise<void> {
  const prevChain = noteWriteChains.get(note.id) ?? Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      if (gen !== activeWorkspaceGen) return;
      const prevRel = noteDiskPathMap.get(note.id);
      const nextRel = await saveDiskNote(vaultPath, note, prevRel);
      if (gen === activeWorkspaceGen) {
        noteDiskPathMap.set(note.id, nextRel);
        if (workspaceId) {
          clearDirtyNoteIfNotNewer(workspaceId, note.id, note.updatedAt);
        }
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

export function scheduleDiskNoteSave(
  vaultPath: string | null,
  note: VaultNote,
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingDiskNotes.set(note.id, { vaultPath, note, gen, workspaceId: opts?.workspaceId });
  const existing = diskSaveTimers.get(note.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    diskSaveTimers.delete(note.id);
    const entry = pendingDiskNotes.get(note.id);
    pendingDiskNotes.delete(note.id);
    if (!entry || !isPendingSaveValid(entry.vaultPath, entry.gen, opts)) return;
    void enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen, entry.workspaceId);
  }, 250);
  diskSaveTimers.set(note.id, timer);
}

export function scheduleDiskBoardsSave(
  vaultPath: string | null,
  boards: CanvasBoard[],
  activeBoardId: string,
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingBoardsSave = { vaultPath, boards, activeBoardId, gen, opts };
  if (diskBoardsTimer) clearTimeout(diskBoardsTimer);
  diskBoardsTimer = setTimeout(() => {
    diskBoardsTimer = null;
    const pending = pendingBoardsSave;
    pendingBoardsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    const active = pending.boards.find((b) => b.id === pending.activeBoardId) ?? pending.boards[0];
    void trackInFlight(saveDiskBoards(pending.vaultPath, pending.boards).catch(() => {}));
    if (active) {
      void trackInFlight(saveDiskCanvas(pending.vaultPath, active.nodes, active.edges).catch(() => {}));
    }
  }, 350);
}

export function scheduleDiskCollectionsSave(
  vaultPath: string | null,
  collections: SavedCollection[],
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingCollectionsSave = { vaultPath, collections, gen, opts };
  if (diskCollectionsTimer) clearTimeout(diskCollectionsTimer);
  diskCollectionsTimer = setTimeout(() => {
    diskCollectionsTimer = null;
    const pending = pendingCollectionsSave;
    pendingCollectionsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void trackInFlight(saveDiskCollections(pending.vaultPath, pending.collections).catch(() => {}));
  }, 300);
}

export function scheduleDiskCheckpointsSave(
  vaultPath: string | null,
  checkpoints: NoteCheckpoint[],
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingCheckpointsSave = { vaultPath, checkpoints, gen, opts };
  if (diskCheckpointsTimer) clearTimeout(diskCheckpointsTimer);
  diskCheckpointsTimer = setTimeout(() => {
    diskCheckpointsTimer = null;
    const pending = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void trackInFlight(saveDiskCheckpoints(pending.vaultPath, pending.checkpoints).catch(() => {}));
  }, 300);
}

export function scheduleDiskAttachmentsMetaSave(
  vaultPath: string | null,
  attachments: VaultAttachment[],
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  pendingAttachmentsMetaSave = { vaultPath, attachments, gen, opts };
  if (diskAttachmentsMetaTimer) clearTimeout(diskAttachmentsMetaTimer);
  diskAttachmentsMetaTimer = setTimeout(() => {
    diskAttachmentsMetaTimer = null;
    const pending = pendingAttachmentsMetaSave;
    pendingAttachmentsMetaSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void trackInFlight(
      saveDiskAttachmentsMeta(pending.vaultPath, pending.attachments).catch(() => {})
    );
  }, 200);
}

async function persistIdbSnapshotNow(snapshot: WorkspaceSnapshotData, gen: number): Promise<void> {
  await idbPutWorkspace(snapshot);
  if (gen === activeWorkspaceGen) {
    const maxNoteTs = snapshot.notes.reduce((m, n) => Math.max(m, n.updatedAt), 0);
    clearDirtyWorkspaceJournal(snapshot.workspaceId, Math.max(snapshot.updatedAt, maxNoteTs));
  }
}

export function scheduleIdbWorkspaceSave(snapshot: WorkspaceSnapshotData): void {
  const gen = activeWorkspaceGen;
  pendingIdbSnapshot = { snapshot, gen };
  if (idbSaveTimer) clearTimeout(idbSaveTimer);
  idbSaveTimer = setTimeout(() => {
    idbSaveTimer = null;
    const pending = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    if (!pending || pending.gen !== activeWorkspaceGen) return;
    void trackInFlight(persistIdbSnapshotNow(pending.snapshot, pending.gen).catch(() => {}));
  }, 250);
}

let latestKnowledgeMirrorPayload: { key: string; json: string } | null = null;
let lastMirroredKnowledgeKey: string | null = null;

export function persistActiveWorkspaceSnapshot(s: VaultStore): void {
  const activeWs = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !s.diskVaultPath) {
    scheduleIdbWorkspaceSave(buildSnapshotFromState(s));
  }
  if (isAndroidTauriRuntime() && s.notes.length > 0) {
    const key = `${s.activeWorkspaceId}:${s.notes.length}:${s.notes.reduce((acc, n) => Math.max(acc, n.updatedAt), 0)}`;
    if (key !== latestKnowledgeMirrorPayload?.key) {
      latestKnowledgeMirrorPayload = {
        key,
        json: JSON.stringify({
          workspaceId: s.activeWorkspaceId,
          notes: s.notes,
          deletedNotes: s.deletedNotes,
          resetAt: s.resetAt ?? null,
          folders: s.folders,
          canvasBoards: s.canvasBoards,
          savedCollections: s.savedCollections,
          attachments: s.attachments,
          exportedAt: Date.now(),
        }),
      };
    }
  }
}

function writeWorkspaceMetaNow(record: WorkspaceRecord, vaultPath: string | null): Promise<void> {
  if (record.storageKind === "local-folder" && vaultPath && isDesktopRuntime()) {
    return Promise.all([
      saveDiskWorkspaceMeta(vaultPath, record).catch(() => {}),
      upsertDesktopWorkspace(record).catch(() => {}),
    ]).then(() => undefined);
  }
  return idbPutWorkspaceRecord(record).then(() => undefined);
}

export function scheduleWorkspaceMetaSave(
  record: WorkspaceRecord,
  vaultPath: string | null
): void {
  const gen = activeWorkspaceGen;
  pendingWsMetaSave = { record, vaultPath, gen };
  if (wsMetaSaveTimer) clearTimeout(wsMetaSaveTimer);
  wsMetaSaveTimer = setTimeout(() => {
    wsMetaSaveTimer = null;
    const pending = pendingWsMetaSave;
    pendingWsMetaSave = null;
    if (!pending || pending.gen !== activeWorkspaceGen) return;
    void trackInFlight(writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch(() => {}));
  }, 200);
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
      notePromises.push(enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen, entry.workspaceId));
    }
  }

  if (diskBoardsTimer) {
    clearTimeout(diskBoardsTimer);
    diskBoardsTimer = null;
  }
  if (pendingBoardsSave) {
    const p = pendingBoardsSave;
    pendingBoardsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      const active = p.boards.find((b) => b.id === p.activeBoardId) ?? p.boards[0];
      notePromises.push(trackInFlight(saveDiskBoards(p.vaultPath, p.boards).catch(() => {})));
      if (active) {
        notePromises.push(trackInFlight(saveDiskCanvas(p.vaultPath, active.nodes, active.edges).catch(() => {})));
      }
    }
  }

  if (diskCollectionsTimer) {
    clearTimeout(diskCollectionsTimer);
    diskCollectionsTimer = null;
  }
  if (pendingCollectionsSave) {
    const p = pendingCollectionsSave;
    pendingCollectionsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(trackInFlight(saveDiskCollections(p.vaultPath, p.collections).catch(() => {})));
    }
  }

  if (diskCheckpointsTimer) {
    clearTimeout(diskCheckpointsTimer);
    diskCheckpointsTimer = null;
  }
  if (pendingCheckpointsSave) {
    const p = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(trackInFlight(saveDiskCheckpoints(p.vaultPath, p.checkpoints).catch(() => {})));
    }
  }

  if (diskAttachmentsMetaTimer) {
    clearTimeout(diskAttachmentsMetaTimer);
    diskAttachmentsMetaTimer = null;
  }
  if (pendingAttachmentsMetaSave) {
    const p = pendingAttachmentsMetaSave;
    pendingAttachmentsMetaSave = null;
    if (isPendingSaveValid(p.vaultPath, p.gen, p.opts)) {
      notePromises.push(
        trackInFlight(saveDiskAttachmentsMeta(p.vaultPath, p.attachments).catch(() => {}))
      );
    }
  }

  if (idbSaveTimer) {
    clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  if (pendingIdbSnapshot) {
    const pending = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    if (pending.gen === activeWorkspaceGen) {
      notePromises.push(trackInFlight(persistIdbSnapshotNow(pending.snapshot, pending.gen).catch(() => {})));
    }
  }

  if (wsMetaSaveTimer) {
    clearTimeout(wsMetaSaveTimer);
    wsMetaSaveTimer = null;
  }
  if (pendingWsMetaSave) {
    const pending = pendingWsMetaSave;
    pendingWsMetaSave = null;
    if (pending.gen === activeWorkspaceGen) {
      notePromises.push(
        trackInFlight(writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch(() => {}))
      );
    }
  }

  await Promise.all([...notePromises, ...Array.from(inFlightWrites)]);
  if (
    isAndroidTauriRuntime() &&
    latestKnowledgeMirrorPayload &&
    latestKnowledgeMirrorPayload.key !== lastMirroredKnowledgeKey
  ) {
    if (mirrorAndroidAutoBackup("tessera-atlas-knowledge-autobackup.json", latestKnowledgeMirrorPayload.json)) {
      lastMirroredKnowledgeKey = latestKnowledgeMirrorPayload.key;
    }
  }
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
    window.addEventListener("blur", () => {
      void flushAllPendingWrites();
    });
    window.addEventListener("pagehide", () => {
      void flushAllPendingWrites();
    });
    window.addEventListener("beforeunload", () => {
      void flushAllPendingWrites();
    });
  }
}
