import type { AtlasSyncResult } from "../types.ts";

export type SyncTabId = "action" | "knowledge";

export type SyncTriggerReason =
  | "startup"
  | "mutation"
  | "reconnect"
  | "foreground"
  | "tab-switch"
  | "poll"
  | "retry"
  | "manual"
  | "background-flush";

export type ReachabilityState = "online" | "offline" | "probing";

export interface ReachabilityStatus {
  online: boolean;
  validated: boolean;
  state: ReachabilityState;
  metered: boolean;
  transport: string | null;
  checkedAt: number;
  lastProbeOkAt: number | null;
}

export interface SmartSyncPreferences {
  autoSyncEnabled: boolean;
  manualOffline: boolean;
  pollIntervalMs: number;
  debounceMs: number;
}

export interface SyncRunContext {
  reason: SyncTriggerReason;
  silent: boolean;
  forceUpload: boolean;
  signal?: AbortSignal;
}

export interface SyncTabAdapter {
  tab: SyncTabId;
  isConnected: () => boolean;
  isDirty: () => boolean;
  runSync: (ctx: SyncRunContext) => Promise<AtlasSyncResult>;
}

export interface SyncTabRuntimeState {
  tab: SyncTabId;
  registered: boolean;
  connected: boolean;
  dirty: boolean;
  syncing: boolean;
  consecutiveFailures: number;
  authCircuitOpen: boolean;
  nextRetryAt: number | null;
  lastSyncedAt: number | null;
  lastError: string | null;
  lastStatus: AtlasSyncResult["status"] | null;
}

export type SyncPausedReason =
  | "manual-offline"
  | "offline"
  | "auto-sync-disabled"
  | "auth-expired"
  | null;

export interface SyncTelemetrySnapshot {
  prefs: SmartSyncPreferences;
  reachability: ReachabilityStatus;
  syncing: boolean;
  activeTab: SyncTabId;
  pausedReason: SyncPausedReason;
  dirtyTabs: Record<SyncTabId, boolean>;
  tabs: Record<SyncTabId, SyncTabRuntimeState>;
  nextRetryAt: number | null;
  lastUpdatedAt: number;
}

export type SyncErrorKind = "auth" | "passphrase" | "rate_limit" | "network" | "other";

export interface ClassifiedSyncError {
  kind: SyncErrorKind;
  retriable: boolean;
  status: number | null;
  retryAfterMs: number | null;
  message: string;
}
