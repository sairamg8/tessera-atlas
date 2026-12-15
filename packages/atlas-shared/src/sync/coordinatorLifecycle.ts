import type { AtlasShellBus } from "../bus.ts";
import { invalidateAtlasDriveFolderCache } from "./folderCache.ts";
import {
  saveSmartSyncPrefs,
} from "./prefs.ts";
import type { ReachabilityMonitor } from "./reachability.ts";
import type { SmartSyncPreferences, SyncTabId, SyncTabRuntimeState, SyncTriggerReason } from "./types.ts";

export interface CoordinatorLifecycleHost {
  bus: AtlasShellBus;
  reachability: ReachabilityMonitor;
  storage?: Storage | null;
  getPrefs: () => SmartSyncPreferences;
  setPrefs: (next: SmartSyncPreferences) => void;
  getActiveTab: () => SyncTabId;
  getTabState: (tab: SyncTabId) => SyncTabRuntimeState;
  isTabDirty: (tab: SyncTabId) => boolean;
  canAutoRun: (tab: SyncTabId) => boolean;
  now: () => number;
  clearAllTimers: () => void;
  schedulePoll: () => void;
  scheduleDebounce: (tab: SyncTabId, delayMs: number) => void;
  flushDirtyTabs: (reason: SyncTriggerReason) => void;
  flushOnBackground: () => void;
  resetAuthCircuit: (tab?: SyncTabId) => void;
  syncNow: (target: SyncTabId | "all", reason: SyncTriggerReason) => Promise<unknown>;
  emitTelemetry: () => void;
}

export function attachCoordinatorBindings(
  host: CoordinatorLifecycleHost,
  bindLifecycle: boolean
): Array<() => void> {
  const unbind: Array<() => void> = [
    host.reachability.subscribe((status) => {
      host.bus.setOffline(!status.online);
      if (!status.online) {
        host.clearAllTimers();
      } else {
        host.schedulePoll();
        host.flushDirtyTabs("reconnect");
      }
      host.emitTelemetry();
    }),
    host.bus.on("offline-changed", ({ offline }) => {
      if (offline) return;
      const cur = host.getPrefs();
      if (cur.manualOffline) {
        host.setPrefs(saveSmartSyncPrefs({ ...cur, manualOffline: false }, host.storage));
      }
      host.schedulePoll();
      host.flushDirtyTabs("reconnect");
      host.emitTelemetry();
    }),
    host.bus.on("auto-sync-changed", ({ enabled }) => {
      const cur = host.getPrefs();
      if (cur.autoSyncEnabled === enabled) return;
      host.setPrefs(saveSmartSyncPrefs({ ...cur, autoSyncEnabled: enabled }, host.storage));
      if (!enabled) host.clearAllTimers();
      else {
        host.schedulePoll();
        host.flushDirtyTabs("startup");
      }
      host.emitTelemetry();
    }),
    host.bus.on("oauth-changed", ({ source, connected }) => {
      const tab: SyncTabId = source === "tessera" ? "action" : "knowledge";
      host.getTabState(tab).connected = Boolean(connected);
      if (connected) {
        host.resetAuthCircuit(tab);
        if (host.isTabDirty(tab) && host.canAutoRun(tab)) {
          host.scheduleDebounce(tab, 400);
        }
      } else {
        invalidateAtlasDriveFolderCache();
      }
      host.emitTelemetry();
    }),
  ];

  if (bindLifecycle && typeof window !== "undefined") {
    const checkForeground = (staleMs: number) => {
      const tab = host.getActiveTab();
      if (!host.canAutoRun(tab)) return;
      const lastAt = host.getTabState(tab).lastSyncedAt;
      if (host.isTabDirty(tab) || !lastAt || host.now() - lastAt > staleMs) {
        void host.syncNow(tab, "foreground");
      }
    };
    const onVis = () => {
      if (typeof document !== "undefined" && document.hidden) {
        host.flushOnBackground();
        return;
      }
      void host.reachability.refresh({ probe: true }).then((st) => {
        if (st.online) checkForeground(30_000);
      });
      host.schedulePoll();
    };
    const onFocus = () => checkForeground(45_000);
    const onPageHide = () => host.flushOnBackground();

    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    unbind.push(
      () => {
        if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      },
      () => window.removeEventListener("focus", onFocus),
      () => window.removeEventListener("pagehide", onPageHide),
      () => window.removeEventListener("beforeunload", onPageHide)
    );
  }
  return unbind;
}
