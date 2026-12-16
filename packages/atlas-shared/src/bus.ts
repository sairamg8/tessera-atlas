import type {
  AtlasAttachmentLike,
  AtlasEventMap,
  AtlasSyncResult,
  AtlasTesseraSnapshotLike,
  AtlasTesseraState,
  LoreweftActions,
  LoreweftSyncStatus,
  SyncLogEntry,
  SyncLogInput,
  SyncLogSource,
  SyncSourceProgress,
  TesseraActions,
  TesseraSyncStatus,
} from "./types.ts";
import { createSyncLogStore } from "./syncLogStore.ts";

type AnyListener = (payload: unknown) => void;

export interface AtlasShellBus {
  on<K extends keyof AtlasEventMap>(event: K, listener: (payload: AtlasEventMap[K]) => void): () => void;
  emit<K extends keyof AtlasEventMap>(
    event: K,
    ...args: AtlasEventMap[K] extends void ? [] : [payload: AtlasEventMap[K]]
  ): void;
  getTesseraState<TSnap = AtlasTesseraSnapshotLike>(): AtlasTesseraState<TSnap> | null;
  setTesseraState<TSnap = AtlasTesseraSnapshotLike>(state: AtlasTesseraState<TSnap> | null): void;
  getTesseraSyncStatus(): TesseraSyncStatus | null;
  setTesseraSyncStatus(status: TesseraSyncStatus | null): void;
  getLoreweftSyncStatus(): LoreweftSyncStatus | null;
  setLoreweftSyncStatus(status: LoreweftSyncStatus | null): void;
  isOffline(): boolean;
  setOffline(offline: boolean): void;
  isAutoSyncEnabled(): boolean;
  setAutoSyncEnabled(enabled: boolean): void;
  getSyncLogs(): SyncLogEntry[];
  appendSyncLog(entry: SyncLogInput): SyncLogEntry;
  clearSyncLogs(): void;
  clearConflictSyncLogs(source?: SyncLogSource): void;
  getSyncProgress(): SyncSourceProgress[];
  setSyncProgress(source: SyncLogSource, progress: Omit<SyncSourceProgress, "source" | "updatedAt"> | null): void;
  registerTesseraActions(actions: TesseraActions): () => void;
  registerLoreweftActions(actions: LoreweftActions): () => void;
  syncTessera(opts?: { silent?: boolean }): Promise<AtlasSyncResult | null>;
  syncLoreweft(): Promise<AtlasSyncResult | null>;
  resetTessera(): void;
  /** Restores Todos from a saved snapshot JSON (stamped "now"); returns live item count, or null. */
  restoreTessera(snapshotJson: string): number | null;
  previewTesseraAttachment(att: AtlasAttachmentLike): void;
  handleTesseraBack(): boolean;
  handleLoreweftBack(): boolean;
  reset(): void;
}

export function createAtlasBus(): AtlasShellBus {
  const listeners = new Map<keyof AtlasEventMap, Set<AnyListener>>();
  const logStore = createSyncLogStore();
  let tesseraState: AtlasTesseraState<unknown> | null = null;
  let tesseraSyncStatus: TesseraSyncStatus | null = null;
  let loreweftSyncStatus: LoreweftSyncStatus | null = null;
  let offlineMode = false;
  let autoSyncEnabled = true;
  const tesseraActions: TesseraActions = {};
  const loreweftActions: LoreweftActions = {};

  function emit<K extends keyof AtlasEventMap>(
    event: K,
    ...args: AtlasEventMap[K] extends void ? [] : [payload: AtlasEventMap[K]]
  ): void {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    const payload = args[0] as unknown;
    for (const fn of Array.from(set)) fn(payload);
  }

  return {
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      const wrapped = listener as AnyListener;
      set.add(wrapped);
      return () => {
        const current = listeners.get(event);
        if (!current) return;
        current.delete(wrapped);
        if (current.size === 0) listeners.delete(event);
      };
    },
    emit,
    getTesseraState<TSnap = AtlasTesseraSnapshotLike>() {
      return tesseraState as AtlasTesseraState<TSnap> | null;
    },
    setTesseraState(state) {
      tesseraState = state as AtlasTesseraState<unknown> | null;
      emit("tessera-state-updated");
    },
    getTesseraSyncStatus: () => tesseraSyncStatus,
    setTesseraSyncStatus(status) {
      tesseraSyncStatus = status;
      emit("sync-status-changed");
    },
    getLoreweftSyncStatus: () => loreweftSyncStatus,
    setLoreweftSyncStatus(status) {
      loreweftSyncStatus = status;
      emit("sync-status-changed");
    },
    isOffline: () => offlineMode,
    setOffline(offline) {
      const next = Boolean(offline);
      if (offlineMode === next) return;
      offlineMode = next;
      emit("offline-changed", { offline: next });
    },
    isAutoSyncEnabled: () => autoSyncEnabled,
    setAutoSyncEnabled(enabled) {
      const next = Boolean(enabled);
      if (autoSyncEnabled === next) return;
      autoSyncEnabled = next;
      emit("auto-sync-changed", { enabled: next });
    },
    getSyncLogs: () => logStore.getSyncLogs(),
    appendSyncLog(input) {
      const entry = logStore.appendSyncLog(input);
      emit("sync-log-updated");
      return entry;
    },
    clearSyncLogs() {
      if (logStore.clearSyncLogs()) emit("sync-log-updated");
    },
    clearConflictSyncLogs(source) {
      if (logStore.clearConflictSyncLogs(source)) emit("sync-log-updated");
    },
    getSyncProgress: () => logStore.getSyncProgress(),
    setSyncProgress(source, progress) {
      if (logStore.setSyncProgress(source, progress)) emit("sync-log-updated");
    },
    registerTesseraActions(actions) {
      if (actions.sync !== undefined) tesseraActions.sync = actions.sync;
      if (actions.reset !== undefined) tesseraActions.reset = actions.reset;
      if (actions.restoreSnapshot !== undefined) tesseraActions.restoreSnapshot = actions.restoreSnapshot;
      if (actions.previewAttachment !== undefined) tesseraActions.previewAttachment = actions.previewAttachment;
      if (actions.handleBack !== undefined) tesseraActions.handleBack = actions.handleBack;
      return () => {
        if (actions.sync !== undefined && tesseraActions.sync === actions.sync) delete tesseraActions.sync;
        if (actions.reset !== undefined && tesseraActions.reset === actions.reset) delete tesseraActions.reset;
        if (actions.restoreSnapshot !== undefined && tesseraActions.restoreSnapshot === actions.restoreSnapshot) {
          delete tesseraActions.restoreSnapshot;
        }
        if (actions.previewAttachment !== undefined && tesseraActions.previewAttachment === actions.previewAttachment) {
          delete tesseraActions.previewAttachment;
        }
        if (actions.handleBack !== undefined && tesseraActions.handleBack === actions.handleBack) {
          delete tesseraActions.handleBack;
        }
      };
    },
    registerLoreweftActions(actions) {
      if (actions.sync !== undefined) loreweftActions.sync = actions.sync;
      if (actions.handleBack !== undefined) loreweftActions.handleBack = actions.handleBack;
      return () => {
        if (actions.sync !== undefined && loreweftActions.sync === actions.sync) delete loreweftActions.sync;
        if (actions.handleBack !== undefined && loreweftActions.handleBack === actions.handleBack) {
          delete loreweftActions.handleBack;
        }
      };
    },
    syncTessera: async (opts) => (tesseraActions.sync ? await tesseraActions.sync(opts) : null),
    syncLoreweft: async () => (loreweftActions.sync ? await loreweftActions.sync() : null),
    resetTessera() {
      tesseraActions.reset?.();
    },
    restoreTessera: (snapshotJson) => tesseraActions.restoreSnapshot?.(snapshotJson) ?? null,
    previewTesseraAttachment(att) {
      tesseraActions.previewAttachment?.(att);
    },
    handleTesseraBack: () => Boolean(tesseraActions.handleBack?.()),
    handleLoreweftBack: () => Boolean(loreweftActions.handleBack?.()),
    reset() {
      listeners.clear();
      tesseraState = null;
      tesseraSyncStatus = null;
      loreweftSyncStatus = null;
      offlineMode = false;
      autoSyncEnabled = true;
      logStore.reset();
      delete tesseraActions.sync;
      delete tesseraActions.reset;
      delete tesseraActions.previewAttachment;
      delete tesseraActions.handleBack;
      delete loreweftActions.sync;
      delete loreweftActions.handleBack;
    },
  };
}

export const atlasBus = createAtlasBus();
