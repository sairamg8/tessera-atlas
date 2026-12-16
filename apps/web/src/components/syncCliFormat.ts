import type { SyncLogEntry, SyncSourceProgress } from "@atlas/shared";

export interface SyncCliModalProps {
  open: boolean;
  isSyncing: boolean;
  isConnected: boolean;
  isOffline: boolean;
  hasError: boolean;
  autoSyncEnabled: boolean;
  logs: SyncLogEntry[];
  progress: SyncSourceProgress[];
  actionItemCount: number;
  knowledgeNoteCount: number;
  knowledgePendingDeltas: number;
  conflictCount?: number;
  lastSyncedAt: number | null;
  onRunSync: () => void;
  onResolveConflicts?: () => void;
  onClearLogs: () => void;
  onOpenSyncOptions: () => void;
  onClose: () => void;
}

export function formatCliTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatSourceTag(source: SyncLogEntry["source"]): string {
  if (source === "action") return "ACTION";
  if (source === "knowledge") return "KNOWLEDGE";
  return "ATLAS";
}

export function formatLastSyncLabel(ts: number | null): string {
  if (!ts) return "Never";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
