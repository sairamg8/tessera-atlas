import type { AtlasShellBus } from "../bus.ts";
import type { ReachabilityMonitor } from "./reachability.ts";
import type { SyncTabId, SyncTabRuntimeState, SyncTriggerReason } from "./types.ts";

export interface CoordinatorOptions {
  bus?: AtlasShellBus;
  reachability?: ReachabilityMonitor;
  storage?: Storage | null;
  now?: () => number;
  random?: () => number;
  bindLifecycle?: boolean;
}

export const ALL_TABS: SyncTabId[] = ["action", "knowledge"];

/** Active tab syncs first when targeting "all". */
export function tabSyncOrder(target: SyncTabId | "all", activeTab: SyncTabId): SyncTabId[] {
  if (target !== "all") return [target];
  return activeTab === "knowledge" ? ["knowledge", "action"] : ["action", "knowledge"];
}

/** Collapses queued sync requests into one follow-up run. */
export function nextQueuedRun(
  queued: Array<{ target: SyncTabId | "all"; reason: SyncTriggerReason }>,
  fallbackReason: SyncTriggerReason
): { target: SyncTabId | "all"; reason: SyncTriggerReason } {
  const targets = new Set(queued.map((q) => q.target));
  const target =
    targets.has("all") || (targets.has("action") && targets.has("knowledge"))
      ? "all"
      : (queued[0]?.target ?? "all");
  return { target, reason: queued[queued.length - 1]?.reason ?? fallbackReason };
}

/** Closes the auth circuit and clears auth-related errors; returns the tabs that were reset. */
export function resetTabAuthState(
  states: Record<SyncTabId, SyncTabRuntimeState>,
  tab?: SyncTabId
): SyncTabId[] {
  const ids = tab ? [tab] : ALL_TABS;
  for (const id of ids) {
    const s = states[id];
    s.authCircuitOpen = false;
    s.consecutiveFailures = 0;
    s.nextRetryAt = null;
    if (s.lastError && /unauthorized|401|invalid_grant/i.test(s.lastError)) s.lastError = null;
  }
  return ids;
}
