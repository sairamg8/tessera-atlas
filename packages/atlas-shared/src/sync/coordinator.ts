import { atlasBus, type AtlasShellBus } from "../bus.ts";
import type { AtlasSyncResult } from "../types.ts";
import { attachCoordinatorBindings } from "./coordinatorLifecycle.ts";
import { executeTabSync } from "./coordinatorRunner.ts";
import { CoordinatorTimerManager } from "./coordinatorTimers.ts";
import {
  loadPersistedDirtyTabs,
  loadSmartSyncPrefs,
  savePersistedDirtyTabs,
  saveSmartSyncPrefs,
} from "./prefs.ts";
import { ReachabilityMonitor } from "./reachability.ts";
import { buildSyncTelemetry, createEmptyTabRuntimeState } from "./scheduler.ts";
import type {
  SmartSyncPreferences,
  SyncTabAdapter,
  SyncTabId,
  SyncTabRuntimeState,
  SyncTelemetrySnapshot,
  SyncTriggerReason,
} from "./types.ts";

export interface CoordinatorOptions {
  bus?: AtlasShellBus;
  reachability?: ReachabilityMonitor;
  storage?: Storage | null;
  now?: () => number;
  random?: () => number;
  bindLifecycle?: boolean;
}

export class AtlasSyncCoordinator {
  private readonly bus: AtlasShellBus;
  private readonly reachability: ReachabilityMonitor;
  private readonly storage?: Storage | null;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly timers: CoordinatorTimerManager;
  private prefs: SmartSyncPreferences;
  private dirtyTabs: Record<SyncTabId, boolean>;
  private activeTab: SyncTabId = "action";
  private adapters = new Map<SyncTabId, SyncTabAdapter>();
  private tabStates: Record<SyncTabId, SyncTabRuntimeState> = {
    action: createEmptyTabRuntimeState("action"),
    knowledge: createEmptyTabRuntimeState("knowledge"),
  };
  private listeners = new Set<(snap: SyncTelemetrySnapshot) => void>();
  private inFlightPromise: Promise<Record<SyncTabId, AtlasSyncResult | null>> | null = null;
  private queuedReasons: Array<{ target: SyncTabId | "all"; reason: SyncTriggerReason }> = [];
  private unbindFns: Array<() => void> = [];

  constructor(opts: CoordinatorOptions = {}) {
    this.bus = opts.bus ?? atlasBus;
    this.storage = opts.storage;
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.reachability = opts.reachability ?? new ReachabilityMonitor();
    this.prefs = loadSmartSyncPrefs(this.storage);
    this.dirtyTabs = loadPersistedDirtyTabs(this.storage);
    this.tabStates.action.dirty = this.dirtyTabs.action;
    this.tabStates.knowledge.dirty = this.dirtyTabs.knowledge;
    this.bus.setAutoSyncEnabled(this.prefs.autoSyncEnabled);
    this.bus.setOffline(!this.reachability.getStatus().online);

    this.timers = new CoordinatorTimerManager({
      now: this.now,
      isPollingEligible: () => this.prefs.autoSyncEnabled && !this.prefs.manualOffline,
      hasAdapters: () => this.adapters.size > 0,
      isAnyDirty: () => this.dirtyTabs.action || this.dirtyTabs.knowledge,
      getPollIntervalMs: () => this.prefs.pollIntervalMs,
      getTabState: (tab) => this.tabStates[tab],
      canAutoRun: (tab) => this.canAutoRun(tab),
      isOnline: () => this.reachability.getStatus().online,
      triggerSync: (target, reason) => void this.syncNow(target, reason),
    });

    this.unbindFns = attachCoordinatorBindings(
      {
        bus: this.bus,
        reachability: this.reachability,
        storage: this.storage,
        getPrefs: () => this.prefs,
        setPrefs: (next) => {
          this.prefs = next;
        },
        getActiveTab: () => this.activeTab,
        getTabState: (tab) => this.tabStates[tab],
        isTabDirty: (tab) => this.dirtyTabs[tab],
        canAutoRun: (tab) => this.canAutoRun(tab),
        now: this.now,
        clearAllTimers: () => this.timers.clearAll(),
        schedulePoll: () => this.timers.schedulePoll(),
        scheduleDebounce: (tab, ms) => this.timers.scheduleDebounce(tab, ms),
        flushDirtyTabs: (reason) => void this.flushDirtyTabs(reason),
        flushOnBackground: () => this.flushOnBackground(),
        resetAuthCircuit: (tab) => this.resetAuthCircuit(tab),
        syncNow: (target, reason) => this.syncNow(target, reason),
        emitTelemetry: () => this.emitTelemetry(),
      },
      opts.bindLifecycle !== false
    );
  }

  registerTab(adapter: SyncTabAdapter): () => void {
    this.adapters.set(adapter.tab, adapter);
    const st = this.tabStates[adapter.tab];
    st.registered = true;
    st.connected = adapter.isConnected();
    if (adapter.isDirty() && !this.dirtyTabs[adapter.tab]) {
      this.dirtyTabs[adapter.tab] = true;
      savePersistedDirtyTabs(this.dirtyTabs, this.storage);
    }
    st.dirty = this.dirtyTabs[adapter.tab];
    this.timers.schedulePoll();
    this.emitTelemetry();
    if (this.dirtyTabs[adapter.tab] && this.canAutoRun(adapter.tab)) {
      this.timers.scheduleDebounce(adapter.tab, 600);
    }
    return () => {
      if (this.adapters.get(adapter.tab) === adapter) {
        this.adapters.delete(adapter.tab);
        this.tabStates[adapter.tab].registered = false;
        if (this.adapters.size === 0) this.timers.clearAll();
        this.emitTelemetry();
      }
    };
  }

  markDirty(tab: SyncTabId, opts: { scheduleDebounce?: boolean } = {}): void {
    this.dirtyTabs[tab] = true;
    this.tabStates[tab].dirty = true;
    savePersistedDirtyTabs(this.dirtyTabs, this.storage);
    this.emitTelemetry();
    if (opts.scheduleDebounce !== false && this.canAutoRun(tab)) {
      this.timers.scheduleDebounce(tab, this.prefs.debounceMs);
    }
  }

  clearDirty(tab: SyncTabId): void {
    if (!this.dirtyTabs[tab]) return;
    this.dirtyTabs[tab] = false;
    this.tabStates[tab].dirty = false;
    savePersistedDirtyTabs(this.dirtyTabs, this.storage);
    this.emitTelemetry();
  }

  setAutoSyncEnabled(enabled: boolean): void {
    this.prefs = saveSmartSyncPrefs({ ...this.prefs, autoSyncEnabled: enabled }, this.storage);
    this.bus.setAutoSyncEnabled(this.prefs.autoSyncEnabled);
    if (!enabled) this.timers.clearAll();
    else {
      this.timers.schedulePoll();
      void this.flushDirtyTabs("startup");
    }
    this.emitTelemetry();
  }

  setManualOffline(offline: boolean): void {
    this.prefs = saveSmartSyncPrefs({ ...this.prefs, manualOffline: false }, this.storage);
    const actualOffline = !this.reachability.getStatus().online;
    this.bus.setOffline(actualOffline);
    if (!offline && !actualOffline) {
      this.timers.schedulePoll();
      void this.flushDirtyTabs("reconnect");
    }
    this.emitTelemetry();
  }

  async refreshReachability(force = true): Promise<boolean> {
    const status = await this.reachability.refresh({ probe: true, force });
    this.bus.setOffline(!status.online);
    this.emitTelemetry();
    return status.online;
  }

  noteNetworkSuccess(): void {
    this.reachability.noteNetworkSuccess();
  }

  noteNetworkFailure(): void {
    this.reachability.noteNetworkFailure();
  }

  resetAuthCircuit(tab?: SyncTabId): void {
    for (const id of tab ? [tab] : (["action", "knowledge"] as SyncTabId[])) {
      const s = this.tabStates[id];
      s.authCircuitOpen = false;
      s.consecutiveFailures = 0;
      s.nextRetryAt = null;
      if (s.lastError && /unauthorized|401|invalid_grant/i.test(s.lastError)) s.lastError = null;
      this.timers.clearRetry(id);
    }
    this.emitTelemetry();
  }

  notifyTabActivated(tab: SyncTabId): void {
    this.activeTab = tab;
    this.emitTelemetry();
    if (!this.canAutoRun(tab)) return;
    const lastAt = this.tabStates[tab].lastSyncedAt;
    if (this.dirtyTabs[tab] || !lastAt || this.now() - lastAt > 45_000) {
      void this.syncNow(tab, "tab-switch");
    }
  }

  flushOnBackground(): void {
    if (!this.prefs.autoSyncEnabled || this.prefs.manualOffline || !this.reachability.getStatus().online) return;
    for (const tab of ["action", "knowledge"] as SyncTabId[]) {
      if (this.dirtyTabs[tab] && this.canAutoRun(tab)) void this.syncNow(tab, "background-flush");
    }
  }

  private flushDirtyTabs(reason: SyncTriggerReason): Promise<Record<SyncTabId, AtlasSyncResult | null>> {
    if (!this.dirtyTabs.action && !this.dirtyTabs.knowledge && reason !== "reconnect") {
      return Promise.resolve({ action: null, knowledge: null });
    }
    return this.syncNow("all", reason);
  }

  private canAutoRun(tab: SyncTabId): boolean {
    if (!this.prefs.autoSyncEnabled || this.prefs.manualOffline || !this.reachability.getStatus().online) {
      return false;
    }
    const adapter = this.adapters.get(tab);
    return Boolean(adapter && adapter.isConnected() && !this.tabStates[tab].authCircuitOpen);
  }

  async syncNow(
    target: SyncTabId | "all" = "all",
    reason: SyncTriggerReason = "manual"
  ): Promise<Record<SyncTabId, AtlasSyncResult | null>> {
    if (this.inFlightPromise) {
      if (reason !== "poll") this.queuedReasons.push({ target, reason });
      return this.inFlightPromise;
    }
    const run = async (): Promise<Record<SyncTabId, AtlasSyncResult | null>> => {
      const results: Record<SyncTabId, AtlasSyncResult | null> = { action: null, knowledge: null };
      let currentTarget = target;
      let currentReason = reason;
      while (true) {
        const order: SyncTabId[] =
          currentTarget === "all"
            ? this.activeTab === "knowledge"
              ? ["knowledge", "action"]
              : ["action", "knowledge"]
            : [currentTarget];
        for (const tab of order) {
          const adapter = this.adapters.get(tab);
          if (!adapter) continue;
          const res = await executeTabSync({
            bus: this.bus,
            reachability: this.reachability,
            prefs: this.prefs,
            adapter,
            tab,
            st: this.tabStates[tab],
            dirty: this.dirtyTabs[tab],
            reason: currentReason,
            now: this.now,
            random: this.random,
            canAutoRun: (t) => this.canAutoRun(t),
            clearDebounce: (t) => this.timers.clearDebounce(t),
            clearDirty: (t) => this.clearDirty(t),
            scheduleRetry: (t, ms) => this.timers.scheduleRetry(t, ms),
            emitTelemetry: () => this.emitTelemetry(),
          });
          if (res !== null) results[tab] = res;
        }
        this.timers.schedulePoll();
        if (this.queuedReasons.length === 0) break;
        const queued = this.queuedReasons.splice(0);
        const queuedTargets = new Set(queued.map((q) => q.target));
        currentTarget =
          queuedTargets.has("all") || (queuedTargets.has("action") && queuedTargets.has("knowledge"))
            ? "all"
            : (queued[0]?.target ?? "all");
        currentReason = queued[queued.length - 1]?.reason ?? currentReason;
      }
      return results;
    };
    this.inFlightPromise = run().finally(() => {
      this.inFlightPromise = null;
      this.emitTelemetry();
    });
    return this.inFlightPromise;
  }

  getTelemetry(): SyncTelemetrySnapshot {
    return buildSyncTelemetry({
      prefs: this.prefs,
      reachability: this.reachability.getStatus(),
      activeTab: this.activeTab,
      dirtyTabs: this.dirtyTabs,
      tabStates: this.tabStates,
      nowMs: this.now(),
    });
  }

  private emitTelemetry(): void {
    const snap = this.getTelemetry();
    for (const fn of Array.from(this.listeners)) fn(snap);
    this.bus.emit("sync-telemetry-changed");
  }

  subscribe(listener: (snap: SyncTelemetrySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.timers.clearAll();
    for (const fn of this.unbindFns) fn();
    this.unbindFns = [];
    this.listeners.clear();
  }
}

export const atlasSyncCoordinator = new AtlasSyncCoordinator({
  bindLifecycle: typeof window !== "undefined",
});
