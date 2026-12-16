import type { SyncConflict, SyncDirectionStats, TesseraSnapshot } from "@tessera/core";

export interface DriveSyncProgressEvent {
  level?: "info" | "item" | "success" | "warn" | "error";
  phase: string;
  currentItem?: string | null;
  message?: string;
  detail?: string;
  processed?: number;
  total?: number;
}

export interface DriveSyncResult {
  status: "synced" | "conflicts" | "retry_conflict" | "local_preview";
  merged: TesseraSnapshot;
  remoteSnapshot: TesseraSnapshot | null;
  remoteFileId: string | null;
  remoteRevId: string | null;
  conflicts: SyncConflict[];
  stats: SyncDirectionStats;
  uploaded: boolean;
}

/** "Retry" result used when the remote file vanished, was trashed, or was changed concurrently. */
export function retryConflict(
  merged: TesseraSnapshot,
  remoteSnapshot: TesseraSnapshot | null,
  stats: SyncDirectionStats
): DriveSyncResult {
  return {
    status: "retry_conflict",
    merged,
    remoteSnapshot,
    remoteFileId: null,
    remoteRevId: null,
    conflicts: [],
    stats,
    uploaded: false
  };
}
