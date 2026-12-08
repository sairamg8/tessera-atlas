import type { AtlasShellBus } from "../bus.ts";
import type { AtlasSyncResult } from "../types.ts";
import type { ReachabilityMonitor } from "./reachability.ts";
import { classifySyncError } from "./resilientFetch.ts";
import { computeJitteredBackoffMs } from "./scheduler.ts";
import type {
  SmartSyncPreferences,
  SyncTabAdapter,
  SyncTabId,
  SyncTabRuntimeState,
  SyncTriggerReason,
} from "./types.ts";

export interface TabRunnerContext {
  bus: AtlasShellBus;
  reachability: ReachabilityMonitor;
  prefs: SmartSyncPreferences;
  adapter: SyncTabAdapter;
  tab: SyncTabId;
  st: SyncTabRuntimeState;
  dirty: boolean;
  reason: SyncTriggerReason;
  now: () => number;
  random: () => number;
  canAutoRun: (tab: SyncTabId) => boolean;
  clearDebounce: (tab: SyncTabId) => void;
  clearDirty: (tab: SyncTabId) => void;
  scheduleRetry: (tab: SyncTabId, delayMs: number) => void;
  emitTelemetry: () => void;
}

export function applyTabFailure(ctx: TabRunnerContext, message: string): void {
  const classified = classifySyncError(message);
  ctx.st.consecutiveFailures += 1;
  ctx.st.lastError = message;
  ctx.st.lastStatus = "error";
  if (classified.kind === "auth") {
    ctx.st.authCircuitOpen = true;
    ctx.st.nextRetryAt = null;
    ctx.bus.appendSyncLog({
      source: ctx.tab,
      level: "warn",
      message: "Session expired — auto-sync paused until Google account is reconnected.",
      detail: message,
    });
    return;
  }
  if (classified.kind === "network") {
    ctx.reachability.noteNetworkFailure();
  }
  if (classified.retriable && ctx.canAutoRun(ctx.tab)) {
    const delay = computeJitteredBackoffMs(
      ctx.st.consecutiveFailures - 1,
      classified.retryAfterMs,
      ctx.random
    );
    ctx.scheduleRetry(ctx.tab, delay);
  }
}

export async function executeTabSync(ctx: TabRunnerContext): Promise<AtlasSyncResult | null> {
  ctx.st.connected = ctx.adapter.isConnected();
  const isManual = ctx.reason === "manual";
  if (ctx.prefs.manualOffline) {
    return isManual ? { ok: false, status: "error", message: "Offline mode is enabled" } : null;
  }
  if (!ctx.reachability.getStatus().online && !isManual) return null;
  if (!isManual && (!ctx.st.connected || ctx.st.authCircuitOpen)) return null;

  ctx.clearDebounce(ctx.tab);
  ctx.st.syncing = true;
  ctx.emitTelemetry();
  try {
    const res = await ctx.adapter.runSync({
      reason: ctx.reason,
      silent: !isManual,
      forceUpload: Boolean(ctx.dirty || ctx.adapter.isDirty()),
    });
    ctx.st.lastStatus = res.status ?? (res.ok ? "synced" : "error");
    if (res.ok && res.status !== "retry_conflict") {
      ctx.reachability.noteNetworkSuccess();
      ctx.st.consecutiveFailures = 0;
      ctx.st.nextRetryAt = null;
      ctx.st.lastError = null;
      if (!res.skipped) ctx.st.lastSyncedAt = ctx.now();
      ctx.clearDirty(ctx.tab);
    } else if (res.status === "conflicts") {
      ctx.reachability.noteNetworkSuccess();
      ctx.st.consecutiveFailures = 0;
      ctx.st.nextRetryAt = null;
      ctx.st.lastError = res.message;
    } else {
      applyTabFailure(ctx, res.message);
    }
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    applyTabFailure(ctx, msg);
    return { ok: false, status: "error", message: msg };
  } finally {
    ctx.st.syncing = false;
    ctx.emitTelemetry();
  }
}
