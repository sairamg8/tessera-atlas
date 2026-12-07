import type {
  AtlasAttachmentLike,
  AtlasEventMap,
  AtlasSyncResult,
  AtlasTesseraSnapshotLike,
  AtlasTesseraState,
  LoreweftActions,
  LoreweftSyncStatus,
  TesseraActions,
  TesseraSyncStatus
} from "./types.ts";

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
  registerTesseraActions(actions: TesseraActions): () => void;
  registerLoreweftActions(actions: LoreweftActions): () => void;
  syncTessera(): Promise<AtlasSyncResult | null>;
  syncLoreweft(): Promise<AtlasSyncResult | null>;
  resetTessera(): void;
  previewTesseraAttachment(att: AtlasAttachmentLike): void;
  handleTesseraBack(): boolean;
  handleLoreweftBack(): boolean;
  reset(): void;
}

export function createAtlasBus(): AtlasShellBus {
  const listeners = new Map<keyof AtlasEventMap, Set<AnyListener>>();
  let tesseraState: AtlasTesseraState<unknown> | null = null;
  let tesseraSyncStatus: TesseraSyncStatus | null = null;
  let loreweftSyncStatus: LoreweftSyncStatus | null = null;
  let offlineMode = false;
  const tesseraActions: TesseraActions = {};
  const loreweftActions: LoreweftActions = {};

  function emit<K extends keyof AtlasEventMap>(
    event: K,
    ...args: AtlasEventMap[K] extends void ? [] : [payload: AtlasEventMap[K]]
  ): void {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    const payload = args[0] as unknown;
    for (const fn of Array.from(set)) {
      fn(payload);
    }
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

    getTesseraSyncStatus() {
      return tesseraSyncStatus;
    },

    setTesseraSyncStatus(status) {
      tesseraSyncStatus = status;
      emit("sync-status-changed");
    },

    getLoreweftSyncStatus() {
      return loreweftSyncStatus;
    },

    setLoreweftSyncStatus(status) {
      loreweftSyncStatus = status;
      emit("sync-status-changed");
    },

    isOffline() {
      return offlineMode;
    },

    setOffline(offline) {
      const next = Boolean(offline);
      if (offlineMode === next) return;
      offlineMode = next;
      emit("offline-changed", { offline: next });
    },

    registerTesseraActions(actions) {
      if (actions.sync !== undefined) tesseraActions.sync = actions.sync;
      if (actions.reset !== undefined) tesseraActions.reset = actions.reset;
      if (actions.previewAttachment !== undefined) tesseraActions.previewAttachment = actions.previewAttachment;
      if (actions.handleBack !== undefined) tesseraActions.handleBack = actions.handleBack;
      return () => {
        if (actions.sync !== undefined && tesseraActions.sync === actions.sync) {
          delete tesseraActions.sync;
        }
        if (actions.reset !== undefined && tesseraActions.reset === actions.reset) {
          delete tesseraActions.reset;
        }
        if (
          actions.previewAttachment !== undefined &&
          tesseraActions.previewAttachment === actions.previewAttachment
        ) {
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
        if (actions.sync !== undefined && loreweftActions.sync === actions.sync) {
          delete loreweftActions.sync;
        }
        if (actions.handleBack !== undefined && loreweftActions.handleBack === actions.handleBack) {
          delete loreweftActions.handleBack;
        }
      };
    },

    async syncTessera() {
      if (!tesseraActions.sync) return null;
      return await tesseraActions.sync();
    },

    async syncLoreweft() {
      if (!loreweftActions.sync) return null;
      return await loreweftActions.sync();
    },

    resetTessera() {
      tesseraActions.reset?.();
    },

    previewTesseraAttachment(att) {
      tesseraActions.previewAttachment?.(att);
    },

    handleTesseraBack() {
      return Boolean(tesseraActions.handleBack?.());
    },

    handleLoreweftBack() {
      return Boolean(loreweftActions.handleBack?.());
    },

    reset() {
      listeners.clear();
      tesseraState = null;
      tesseraSyncStatus = null;
      loreweftSyncStatus = null;
      offlineMode = false;
      delete tesseraActions.sync;
      delete tesseraActions.reset;
      delete tesseraActions.previewAttachment;
      delete tesseraActions.handleBack;
      delete loreweftActions.sync;
      delete loreweftActions.handleBack;
    }
  };
}

export const atlasBus = createAtlasBus();
