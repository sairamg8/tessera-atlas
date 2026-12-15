import type { SyncLogEntry, SyncLogInput, SyncLogSource, SyncSourceProgress } from "./types.ts";

const MAX_SYNC_LOG_ENTRIES = 250;

export interface SyncLogStore {
  getSyncLogs(): SyncLogEntry[];
  appendSyncLog(entry: SyncLogInput): SyncLogEntry;
  clearSyncLogs(): boolean;
  clearConflictSyncLogs(source?: SyncLogSource): boolean;
  getSyncProgress(): SyncSourceProgress[];
  setSyncProgress(
    source: SyncLogSource,
    progress: Omit<SyncSourceProgress, "source" | "updatedAt"> | null
  ): boolean;
  reset(): void;
}

export function createSyncLogStore(): SyncLogStore {
  let syncLogSeq = 0;
  let syncLogs: SyncLogEntry[] = [];
  const syncProgressBySource = new Map<SyncLogSource, SyncSourceProgress>();

  return {
    getSyncLogs() {
      return syncLogs;
    },

    appendSyncLog(input) {
      const entry: SyncLogEntry = {
        id: `synclog-${++syncLogSeq}`,
        timestamp: input.timestamp ?? Date.now(),
        source: input.source,
        level: input.level,
        message: input.message,
        ...(input.detail ? { detail: input.detail } : {}),
      };
      syncLogs =
        syncLogs.length >= MAX_SYNC_LOG_ENTRIES
          ? [...syncLogs.slice(-(MAX_SYNC_LOG_ENTRIES - 1)), entry]
          : [...syncLogs, entry];
      return entry;
    },

    clearSyncLogs() {
      if (syncLogs.length === 0) return false;
      syncLogs = [];
      return true;
    },

    clearConflictSyncLogs(source) {
      const next = syncLogs.filter((entry) => {
        if (source && entry.source !== source) return true;
        if (entry.level !== "warn" && entry.level !== "error") return true;
        return !/conflict/i.test(entry.message);
      });
      if (next.length === syncLogs.length) return false;
      syncLogs = next;
      return true;
    },

    getSyncProgress() {
      return Array.from(syncProgressBySource.values());
    },

    setSyncProgress(source, progress) {
      if (progress === null) {
        if (!syncProgressBySource.has(source)) return false;
        syncProgressBySource.delete(source);
        return true;
      }
      syncProgressBySource.set(source, {
        source,
        phase: progress.phase,
        currentItem: progress.currentItem ?? null,
        processed: progress.processed,
        total: progress.total,
        updatedAt: Date.now(),
      });
      return true;
    },

    reset() {
      syncLogSeq = 0;
      syncLogs = [];
      syncProgressBySource.clear();
    },
  };
}
