import {
  clearTimerSlot,
  computeAdaptivePollMs,
  unrefTimer,
} from "./scheduler.ts";
import type { SyncTabId, SyncTabRuntimeState } from "./types.ts";

export interface CoordinatorTimerHost {
  now: () => number;
  isPollingEligible: () => boolean;
  hasAdapters: () => boolean;
  isAnyDirty: () => boolean;
  getPollIntervalMs: () => number;
  getTabState: (tab: SyncTabId) => SyncTabRuntimeState;
  canAutoRun: (tab: SyncTabId) => boolean;
  isOnline: () => boolean;
  triggerSync: (target: SyncTabId | "all", reason: "mutation" | "retry" | "poll") => void;
}

export class CoordinatorTimerManager {
  private debounceTimers: Partial<Record<SyncTabId, ReturnType<typeof setTimeout>>> = {};
  private retryTimers: Partial<Record<SyncTabId, ReturnType<typeof setTimeout>>> = {};
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly host: CoordinatorTimerHost;

  constructor(host: CoordinatorTimerHost) {
    this.host = host;
  }

  clearDebounce(tab: SyncTabId): void {
    clearTimerSlot(this.debounceTimers, tab);
  }

  clearRetry(tab: SyncTabId): void {
    clearTimerSlot(this.retryTimers, tab);
  }

  scheduleDebounce(tab: SyncTabId, delayMs: number): void {
    this.clearDebounce(tab);
    const t = setTimeout(() => {
      delete this.debounceTimers[tab];
      if (this.host.canAutoRun(tab)) this.host.triggerSync(tab, "mutation");
    }, delayMs);
    this.debounceTimers[tab] = t;
    unrefTimer(t);
  }

  scheduleRetry(tab: SyncTabId, delayMs: number): void {
    this.clearRetry(tab);
    this.host.getTabState(tab).nextRetryAt = this.host.now() + delayMs;
    const t = setTimeout(() => {
      delete this.retryTimers[tab];
      this.host.getTabState(tab).nextRetryAt = null;
      if (this.host.canAutoRun(tab)) this.host.triggerSync(tab, "retry");
    }, delayMs);
    this.retryTimers[tab] = t;
    unrefTimer(t);
  }

  schedulePoll(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (!this.host.hasAdapters() || !this.host.isPollingEligible()) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const latestSync = Math.max(
      this.host.getTabState("action").lastSyncedAt ?? 0,
      this.host.getTabState("knowledge").lastSyncedAt ?? 0
    );
    const delay = computeAdaptivePollMs(
      this.host.getPollIntervalMs(),
      this.host.isAnyDirty(),
      latestSync > 0 ? latestSync : null,
      this.host.now()
    );
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (this.host.isOnline() && (this.host.canAutoRun("action") || this.host.canAutoRun("knowledge"))) {
        this.host.triggerSync("all", "poll");
      } else {
        this.schedulePoll();
      }
    }, delay);
    unrefTimer(this.pollTimer);
  }

  clearAll(): void {
    for (const id of ["action", "knowledge"] as SyncTabId[]) {
      this.clearDebounce(id);
      this.clearRetry(id);
      this.host.getTabState(id).nextRetryAt = null;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
