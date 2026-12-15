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
import {
  clearDirtyExtrasFieldIfNotNewer,
  clearDirtyWorkspaceExtrasJournal,
  recordDirtyAttachmentsMeta,
  recordDirtyBoards,
  recordDirtyCheckpoints,
  recordDirtyCollections,
} from "./dirtyWorkspaceExtrasJournal.ts";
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
  immediate?: boolean;
}

let diskBoardsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingBoardsSave: {
  vaultPath: string;
  boards: CanvasBoard[];
  activeBoardId: string;
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskCollectionsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCollectionsSave: {
  vaultPath: string;
  collections: SavedCollection[];
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskCheckpointsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCheckpointsSave: {
  vaultPath: string;
  checkpoints: NoteCheckpoint[];
  gen: number;
  journalTs: number;
  opts?: DiskSaveContextOpts;
} | null = null;
let diskAttachmentsMetaTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAttachmentsMetaSave: {
  vaultPath: string;
  attachments: VaultAttachment[];
  gen: number;
  journalTs: number;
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
  clearDirtyWorkspaceExtrasJournal(workspaceId, Number.MAX_SAFE_INTEGER);
}


const fileWriteChains = new Map<string, Promise<void>>();

export function reportSaveError(kind: string, err: unknown): void {
  console.error(`[vaultPersistence] ${kind} save failed after retries (dirty journal preserved where available):`, err);
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("loreweft:save-error", { detail: { kind, error: String(err) } }));
    }
  } catch {
    // ignore event dispatch errors
  }
}

/**
 * Serializes writes per logical file (oldest first) and retries transient failures,
 * so an older payload can never land after a newer one and errors are never silent.
 * Resolves true on success.
 */
function serializedWrite(key: string, kind: string, write: () => Promise<unknown>): Promise<boolean> {
  const prev = fileWriteChains.get(key) ?? Promise.resolve();
  let ok = false;
  const next = prev
    .catch(() => {})
    .then(async () => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await write();
          ok = true;
          return;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
      reportSaveError(kind, lastErr);
    });
  fileWriteChains.set(key, next);
  void next.finally(() => {
    if (fileWriteChains.get(key) === next) fileWriteChains.delete(key);
  });
  return next.then(() => ok);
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
    .catch((err) => {
      reportSaveError("note", err);
    })
    .then(async () => {
      if (gen !== activeWorkspaceGen) return;
      const prevRel = noteDiskPathMap.get(note.id);
      // B-13: retry transient failures (EBUSY on synced folders, brief ENOSPC) like boards do.
      let nextRel = "";
      let lastErr: unknown;
      let saved = false;
      for (let attempt = 0; attempt < 3 && !saved; attempt += 1) {
        try {
          nextRel = await saveDiskNote(vaultPath, note, prevRel);
          saved = true;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
      if (!saved) throw lastErr;
      if (gen === activeWorkspaceGen) {
        noteDiskPathMap.set(note.id, nextRel);
        if (workspaceId) {
          clearDirtyNoteIfNotNewer(workspaceId, note.id, note.updatedAt);
        }
      }
    })
    .catch((err) => {
      reportSaveError("note", err);
    });
  let tracked!: Promise<void>;
  tracked = trackInFlight(
    nextChain.finally(() => {
      if (noteWriteChains.get(note.id) === tracked) {
        noteWriteChains.delete(note.id);
      }
    })
  );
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
  const existing = diskSaveTimers.get(note.id);
  if (existing) clearTimeout(existing);
  if (opts?.immediate) {
    diskSaveTimers.delete(note.id);
    pendingDiskNotes.delete(note.id);
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void enqueueDiskNoteWrite(vaultPath, note, gen, opts.workspaceId);
    }
    return;
  }
  pendingDiskNotes.set(note.id, { vaultPath, note, gen, workspaceId: opts?.workspaceId });
  const timer = setTimeout(() => {
    diskSaveTimers.delete(note.id);
    const entry = pendingDiskNotes.get(note.id);
    pendingDiskNotes.delete(note.id);
    if (!entry || !isPendingSaveValid(entry.vaultPath, entry.gen, opts)) return;
    void enqueueDiskNoteWrite(entry.vaultPath, entry.note, entry.gen, entry.workspaceId);
  }, 250);
  diskSaveTimers.set(note.id, timer);
}

function runDiskBoardsWrite(pending: NonNullable<typeof pendingBoardsSave>): Promise<void> {
  const active = pending.boards.find((b) => b.id === pending.activeBoardId) ?? pending.boards[0];
  return trackInFlight(
    serializedWrite(`boards:${pending.vaultPath}`, "boards", () =>
      Promise.all([
        saveDiskBoards(pending.vaultPath, pending.boards),
        active ? saveDiskCanvas(pending.vaultPath, active.nodes, active.edges) : Promise.resolve(),
      ])
    ).then((ok) => {
      if (ok && pending.gen === activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "boards", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskBoardsSave(
  vaultPath: string | null,
  boards: CanvasBoard[],
  activeBoardId: string,
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...boards.map((b) => b.updatedAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyBoards(opts.workspaceId, boards, activeBoardId, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  if (diskBoardsTimer) clearTimeout(diskBoardsTimer);
  const entry = { vaultPath, boards, activeBoardId, gen, journalTs, opts };
  if (opts?.immediate) {
    diskBoardsTimer = null;
    pendingBoardsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskBoardsWrite(entry);
    }
    return;
  }
  pendingBoardsSave = entry;
  diskBoardsTimer = setTimeout(() => {
    diskBoardsTimer = null;
    const pending = pendingBoardsSave;
    pendingBoardsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskBoardsWrite(pending);
  }, 350);
}

function runDiskCollectionsWrite(pending: NonNullable<typeof pendingCollectionsSave>): Promise<void> {
  return trackInFlight(
    serializedWrite(`collections:${pending.vaultPath}`, "collections", () =>
      saveDiskCollections(pending.vaultPath, pending.collections)
    ).then((ok) => {
      if (ok && pending.gen === activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "collections", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskCollectionsSave(
  vaultPath: string | null,
  collections: SavedCollection[],
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...collections.map((c) => c.updatedAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyCollections(opts.workspaceId, collections, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  if (diskCollectionsTimer) clearTimeout(diskCollectionsTimer);
  const entry = { vaultPath, collections, gen, journalTs, opts };
  if (opts?.immediate) {
    diskCollectionsTimer = null;
    pendingCollectionsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskCollectionsWrite(entry);
    }
    return;
  }
  pendingCollectionsSave = entry;
  diskCollectionsTimer = setTimeout(() => {
    diskCollectionsTimer = null;
    const pending = pendingCollectionsSave;
    pendingCollectionsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskCollectionsWrite(pending);
  }, 300);
}

function runDiskCheckpointsWrite(pending: NonNullable<typeof pendingCheckpointsSave>): Promise<void> {
  return trackInFlight(
    serializedWrite(`checkpoints:${pending.vaultPath}`, "checkpoints", () =>
      saveDiskCheckpoints(pending.vaultPath, pending.checkpoints)
    ).then((ok) => {
      if (ok && pending.gen === activeWorkspaceGen && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "checkpoints", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskCheckpointsSave(
  vaultPath: string | null,
  checkpoints: NoteCheckpoint[],
  opts?: DiskSaveContextOpts
): void {
  const journalTs = Math.max(Date.now(), ...checkpoints.map((c) => c.createdAt ?? 0));
  if (opts?.workspaceId) {
    recordDirtyCheckpoints(opts.workspaceId, checkpoints, journalTs);
  }
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  if (diskCheckpointsTimer) clearTimeout(diskCheckpointsTimer);
  const entry = { vaultPath, checkpoints, gen, journalTs, opts };
  if (opts?.immediate) {
    diskCheckpointsTimer = null;
    pendingCheckpointsSave = null;
    if (isPendingSaveValid(vaultPath, gen, opts)) {
      void runDiskCheckpointsWrite(entry);
    }
    return;
  }
  pendingCheckpointsSave = entry;
  diskCheckpointsTimer = setTimeout(() => {
    diskCheckpointsTimer = null;
    const pending = pendingCheckpointsSave;
    pendingCheckpointsSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskCheckpointsWrite(pending);
  }, 300);
}

function runDiskAttachmentsMetaWrite(pending: NonNullable<typeof pendingAttachmentsMetaSave>): Promise<void> {
  return trackInFlight(
    serializedWrite(`attachments:${pending.vaultPath}`, "attachments", () =>
      saveDiskAttachmentsMeta(pending.vaultPath, pending.attachments)
    ).then((ok) => {
      if (ok && pending.opts?.workspaceId) {
        clearDirtyExtrasFieldIfNotNewer(pending.opts.workspaceId, "attachmentsMeta", pending.journalTs);
      }
    })
  );
}

export function scheduleDiskAttachmentsMetaSave(
  vaultPath: string | null,
  attachments: VaultAttachment[],
  opts?: DiskSaveContextOpts
): void {
  if (!vaultPath || !isDesktopRuntime()) return;
  const gen = activeWorkspaceGen;
  const journalTs = Date.now();
  if (opts?.workspaceId) {
    recordDirtyAttachmentsMeta(opts.workspaceId, attachments, journalTs);
  }
  const nextPending = { vaultPath, attachments, gen, journalTs, opts };
  if (diskAttachmentsMetaTimer) clearTimeout(diskAttachmentsMetaTimer);
  if (opts?.immediate) {
    diskAttachmentsMetaTimer = null;
    pendingAttachmentsMetaSave = null;
    void runDiskAttachmentsMetaWrite(nextPending);
    return;
  }
  pendingAttachmentsMetaSave = nextPending;
  diskAttachmentsMetaTimer = setTimeout(() => {
    diskAttachmentsMetaTimer = null;
    const pending = pendingAttachmentsMetaSave;
    pendingAttachmentsMetaSave = null;
    if (!pending || !isPendingSaveValid(pending.vaultPath, pending.gen, pending.opts)) return;
    void runDiskAttachmentsMetaWrite(pending);
  }, 200);
}

async function persistIdbSnapshotNow(snapshot: WorkspaceSnapshotData, gen: number): Promise<void> {
  await idbPutWorkspace(snapshot);
  if (gen === activeWorkspaceGen) {
    const maxNoteTs = snapshot.notes.reduce((m, n) => Math.max(m, n.updatedAt), 0);
    const savedUpTo = Math.max(snapshot.updatedAt, maxNoteTs);
    clearDirtyWorkspaceJournal(snapshot.workspaceId, savedUpTo, undefined, snapshot.notes);
    clearDirtyWorkspaceExtrasJournal(snapshot.workspaceId, savedUpTo, undefined, snapshot);
  }
}

export function scheduleIdbWorkspaceSave(snapshot: WorkspaceSnapshotData, immediate = false): void {
  const gen = activeWorkspaceGen;
  if (idbSaveTimer) clearTimeout(idbSaveTimer);
  if (immediate) {
    idbSaveTimer = null;
    pendingIdbSnapshot = null;
    void trackInFlight(
      persistIdbSnapshotNow(snapshot, gen).catch((err) => {
        console.error("[scheduleIdbWorkspaceSave] IndexedDB snapshot write failed (dirty journal preserved):", err);
      })
    );
    return;
  }
  pendingIdbSnapshot = { snapshot, gen };
  idbSaveTimer = setTimeout(() => {
    idbSaveTimer = null;
    const pending = pendingIdbSnapshot;
    pendingIdbSnapshot = null;
    if (!pending || pending.gen !== activeWorkspaceGen) return;
    void trackInFlight(
      persistIdbSnapshotNow(pending.snapshot, pending.gen).catch((err) => {
        console.error("[scheduleIdbWorkspaceSave] IndexedDB snapshot write failed (dirty journal preserved):", err);
      })
    );
  }, 250);
}

let latestKnowledgeMirrorPayload: { key: string; json: string } | null = null;
let lastMirroredKnowledgeKey: string | null = null;

export function persistActiveWorkspaceSnapshot(s: VaultStore, immediate = false): void {
  if (!s.workspacesReady) return;
  const activeWs = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (activeWs?.storageKind === "browser-local" || !isDesktopRuntime() || !s.diskVaultPath) {
    scheduleIdbWorkspaceSave(buildSnapshotFromState(s), immediate);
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
    return serializedWrite(`wsmeta:${vaultPath}`, "workspace-meta", () =>
      Promise.all([saveDiskWorkspaceMeta(vaultPath, record), upsertDesktopWorkspace(record)])
    ).then(() => undefined);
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
    void trackInFlight(
      writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch((err) => {
        reportSaveError("workspace-meta", err);
      })
    );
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
      notePromises.push(runDiskBoardsWrite(p));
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
      notePromises.push(runDiskCollectionsWrite(p));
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
      notePromises.push(runDiskCheckpointsWrite(p));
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
      notePromises.push(runDiskAttachmentsMetaWrite(p));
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
      notePromises.push(
        trackInFlight(
          persistIdbSnapshotNow(pending.snapshot, pending.gen).catch((err) => {
            console.error("[flushAllPendingWrites] IndexedDB snapshot write failed (dirty journal preserved):", err);
          })
        )
      );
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
        trackInFlight(
          writeWorkspaceMetaNow(pending.record, pending.vaultPath).catch((err) => {
            reportSaveError("workspace-meta", err);
          })
        )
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
    __loreweftFlushPendingWrites?: () => Promise<void>;
    __loreweftCommitPendingEdits?: () => void;
    __loreweftLifecycleBound?: boolean;
  };
  const flushWithCommit = (): Promise<void> => {
    try {
      w.__loreweftCommitPendingEdits?.();
    } catch {
      // Ignore pending edit commit errors during teardown
    }
    return flushAllPendingWrites();
  };
  w.__loreweftFlushPendingWrites = flushWithCommit;
  if (!w.__loreweftLifecycleBound) {
    w.__loreweftLifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void flushWithCommit();
      }
    });
    window.addEventListener("blur", () => {
      void flushWithCommit();
    });
    window.addEventListener("pagehide", () => {
      void flushWithCommit();
    });
    window.addEventListener("beforeunload", () => {
      void flushWithCommit();
    });
  }
}
