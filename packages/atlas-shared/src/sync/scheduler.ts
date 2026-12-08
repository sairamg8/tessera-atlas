import type {
  ReachabilityStatus,
  SmartSyncPreferences,
  SyncPausedReason,
  SyncTabId,
  SyncTabRuntimeState,
  SyncTelemetrySnapshot,
} from "./types.ts";

export function createEmptyTabRuntimeState(tab: SyncTabId): SyncTabRuntimeState {
  return {
    tab,
    registered: false,
    connected: false,
    dirty: false,
    syncing: false,
    consecutiveFailures: 0,
    authCircuitOpen: false,
    nextRetryAt: null,
    lastSyncedAt: null,
    lastError: null,
    lastStatus: null,
  };
}

export function computeJitteredBackoffMs(
  attempt: number,
  retryAfterMs: number | null = null,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(0, Math.min(8, Math.trunc(attempt)));
  const exp = Math.min(300_000, 4_000 * Math.pow(2, safeAttempt));
  const jittered = Math.round(exp * (0.75 + 0.5 * randomFn()));
  if (retryAfterMs !== null && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(300_000, Math.max(retryAfterMs, jittered));
  }
  return Math.max(1_500, jittered);
}

export function computeAdaptivePollMs(
  basePollMs: number,
  anyDirty: boolean,
  lastSyncedAt: number | null,
  nowMs: number
): number {
  if (anyDirty) {
    return Math.max(20_000, Math.round(basePollMs * 0.5));
  }
  if (lastSyncedAt && nowMs - lastSyncedAt > 10 * 60_000) {
    return Math.min(300_000, basePollMs * 2);
  }
  return basePollMs;
}

export function buildSyncTelemetry(params: {
  prefs: SmartSyncPreferences;
  reachability: ReachabilityStatus;
  activeTab: SyncTabId;
  dirtyTabs: Record<SyncTabId, boolean>;
  tabStates: Record<SyncTabId, SyncTabRuntimeState>;
  nowMs: number;
}): SyncTelemetrySnapshot {
  const { prefs, reachability, activeTab, dirtyTabs, tabStates, nowMs } = params;
  const authOpen = tabStates.action.authCircuitOpen || tabStates.knowledge.authCircuitOpen;
  const pausedReason: SyncPausedReason = prefs.manualOffline
    ? "manual-offline"
    : !reachability.online
    ? "offline"
    : !prefs.autoSyncEnabled
    ? "auto-sync-disabled"
    : authOpen
    ? "auth-expired"
    : null;
  const retries = [tabStates.action.nextRetryAt, tabStates.knowledge.nextRetryAt].filter(
    (x): x is number => typeof x === "number"
  );
  return {
    prefs: { ...prefs },
    reachability,
    syncing: tabStates.action.syncing || tabStates.knowledge.syncing,
    activeTab,
    pausedReason,
    dirtyTabs: { ...dirtyTabs },
    tabs: {
      action: { ...tabStates.action },
      knowledge: { ...tabStates.knowledge },
    },
    nextRetryAt: retries.length > 0 ? Math.min(...retries) : null,
    lastUpdatedAt: nowMs,
  };
}

export function clearTimerSlot(
  timers: Partial<Record<SyncTabId, ReturnType<typeof setTimeout>>>,
  tab: SyncTabId
): void {
  const existing = timers[tab];
  if (existing) {
    clearTimeout(existing);
    delete timers[tab];
  }
}

export function unrefTimer(timer: ReturnType<typeof setTimeout> | null): void {
  const candidate = timer as unknown as { unref?: () => void } | null;
  if (candidate && typeof candidate.unref === "function") {
    candidate.unref();
  }
}
