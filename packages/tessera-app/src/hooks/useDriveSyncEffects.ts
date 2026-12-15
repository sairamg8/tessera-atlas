import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { atlasBus, atlasSyncCoordinator, type AtlasSyncResult } from "@atlas/shared";
import type { ActiveFocusState, PersistedSyncState } from "@tessera/core";
import { tickActiveFocus } from "@tessera/core";

interface DriveSyncEffectDependencies {
  storageHydrated?: boolean;
  pendingSync: boolean;
  syncState: PersistedSyncState;
  driveConnected: boolean;
  hasActiveFocus?: boolean;
  hasPendingDeviceAuth: boolean;
  hasPendingConflicts: boolean;
  isOnline: boolean;
  setIsOnline: Dispatch<SetStateAction<boolean>>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  driveConnectedRef: MutableRefObject<boolean>;
  syncStateRef: MutableRefObject<PersistedSyncState>;
  backoffAttemptRef: MutableRefObject<number>;
  lastPullAtRef: MutableRefObject<number>;
  retryTimerRef: MutableRefObject<number | null>;
  runDriveSync: (options?: {
    silent?: boolean;
    uploadIfClean?: boolean;
    metadataOnlyCheck?: boolean;
  }) => Promise<AtlasSyncResult | void>;
}

export function useDriveSyncEffects({
  storageHydrated = true, pendingSync, syncState, driveConnected, hasActiveFocus = false, hasPendingDeviceAuth, hasPendingConflicts, isOnline, setIsOnline, setActiveFocus,
  driveConnectedRef, syncStateRef, backoffAttemptRef, lastPullAtRef, retryTimerRef, runDriveSync
}: DriveSyncEffectDependencies) {
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(() => atlasBus.isAutoSyncEnabled());
  const storageHydratedRef = useRef(storageHydrated);
  storageHydratedRef.current = storageHydrated;
  const hasPendingDeviceAuthRef = useRef(hasPendingDeviceAuth);
  hasPendingDeviceAuthRef.current = hasPendingDeviceAuth;
  const hasPendingConflictsRef = useRef(hasPendingConflicts);
  hasPendingConflictsRef.current = hasPendingConflicts;

  useEffect(() => {
    setAutoSyncEnabled(atlasBus.isAutoSyncEnabled());
    return atlasBus.on("auto-sync-changed", ({ enabled }) => {
      setAutoSyncEnabled(enabled);
      if (!enabled && retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    });
  }, [retryTimerRef]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    };
  }, [retryTimerRef]);

  // Action-based dirty-debounced auto-sync (only when Automatic Sync is enabled; paused while offline or conflict queue is active)
  useEffect(() => {
    if (!storageHydrated || !autoSyncEnabled || !pendingSync || !driveConnected || !isOnline || hasPendingConflicts || atlasBus.isOffline()) return;
    const timer = window.setTimeout(() => {
      if (storageHydratedRef.current && atlasBus.isAutoSyncEnabled() && !atlasBus.isOffline()) {
        void runDriveSync({ silent: true, uploadIfClean: true });
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [storageHydrated, autoSyncEnabled, pendingSync, syncState.localSeq, driveConnected, isOnline, hasPendingConflicts, runDriveSync]);

  // Fast 15s metadata-only poll while a focus timer or in-progress task is active
  useEffect(() => {
    if (!hasActiveFocus || !storageHydrated || !autoSyncEnabled || !driveConnected || !isOnline || hasPendingConflicts || hasPendingDeviceAuth) {
      return;
    }
    const activeTimer = window.setInterval(() => {
      if (
        !storageHydratedRef.current ||
        !atlasBus.isAutoSyncEnabled() ||
        document.visibilityState !== "visible" ||
        atlasBus.isOffline() ||
        !atlasSyncCoordinator.getTelemetry().reachability.online ||
        !driveConnectedRef.current ||
        hasPendingConflictsRef.current ||
        hasPendingDeviceAuthRef.current
      ) {
        return;
      }
      void runDriveSync({
        silent: true,
        uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq,
        metadataOnlyCheck: true
      });
    }, 15_000);
    return () => window.clearInterval(activeTimer);
  }, [hasActiveFocus, storageHydrated, autoSyncEnabled, driveConnected, isOnline, hasPendingConflicts, hasPendingDeviceAuth, driveConnectedRef, runDriveSync, syncStateRef]);

  // Listen for unified Atlas offline toggle (Knowledge offline-changed) and foreground 60s poll
  useEffect(() => {
    const offOffline = atlasBus.on("offline-changed", ({ offline }) => {
      if (offline) {
        if (retryTimerRef.current) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        return;
      }
      if (storageHydratedRef.current && atlasBus.isAutoSyncEnabled() && driveConnectedRef.current && atlasSyncCoordinator.getTelemetry().reachability.online && !hasPendingConflictsRef.current) {
        void runDriveSync({
          silent: true,
          uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
        });
      }
    });

    const pollTimer = window.setInterval(() => {
      if (
        !storageHydratedRef.current ||
        !atlasBus.isAutoSyncEnabled() ||
        document.visibilityState !== "visible" ||
        atlasBus.isOffline() ||
        !atlasSyncCoordinator.getTelemetry().reachability.online ||
        !driveConnectedRef.current ||
        hasPendingConflictsRef.current ||
        hasPendingDeviceAuthRef.current
      ) {
        return;
      }
      void runDriveSync({
        silent: true,
        uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
      });
    }, 60_000);

    return () => {
      offOffline();
      window.clearInterval(pollTimer);
    };
  }, [driveConnectedRef, hasPendingConflictsRef, hasPendingDeviceAuthRef, retryTimerRef, runDriveSync, syncStateRef]);

  // Coordinator reachability sync & visibility-return pull (only when Automatic Sync is enabled)
  useEffect(() => {
    let prevOnline = atlasSyncCoordinator.getTelemetry().reachability.online;
    setIsOnline(prevOnline);
    const unsubReachability = atlasSyncCoordinator.subscribe((snap) => {
      const nextOnline = snap.reachability.online;
      if (nextOnline === prevOnline) return;
      prevOnline = nextOnline;
      setIsOnline(nextOnline);
      if (nextOnline) {
        backoffAttemptRef.current = 0;
        if (storageHydratedRef.current && atlasBus.isAutoSyncEnabled() && driveConnectedRef.current && !hasPendingConflictsRef.current) {
          void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq });
        }
      }
    });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (
          storageHydratedRef.current &&
          atlasBus.isAutoSyncEnabled() &&
          !hasPendingDeviceAuthRef.current &&
          !hasPendingConflictsRef.current &&
          driveConnectedRef.current &&
          atlasSyncCoordinator.getTelemetry().reachability.online &&
          syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
        ) {
          void runDriveSync({ silent: true, uploadIfClean: true });
        }
        return;
      }
      if (document.visibilityState === "visible") {
        setActiveFocus((cur) => (cur && cur.running ? tickActiveFocus(cur, Date.now()).next : cur));
        if (
          storageHydratedRef.current &&
          atlasBus.isAutoSyncEnabled() &&
          !hasPendingConflictsRef.current &&
          driveConnectedRef.current &&
          atlasSyncCoordinator.getTelemetry().reachability.online &&
          Date.now() - lastPullAtRef.current > 30_000
        ) {
          void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq });
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    type TauriEventApi = {
      listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
    };
    const tauriEvent = (window as unknown as { __TAURI__?: { event?: TauriEventApi } }).__TAURI__?.event;
    let active = true;
    let unlistenHidden: (() => void) | null = null;
    if (tauriEvent?.listen) {
      void tauriEvent
        .listen("tessera-hidden-to-tray", () => {
          if (!active) return;
          if (
            storageHydratedRef.current &&
            atlasBus.isAutoSyncEnabled() &&
            !hasPendingDeviceAuthRef.current &&
            !hasPendingConflictsRef.current &&
            driveConnectedRef.current &&
            atlasSyncCoordinator.getTelemetry().reachability.online &&
            syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
          ) {
            void runDriveSync({ silent: true, uploadIfClean: true });
          }
        })
        .then((stop) => {
          if (active) unlistenHidden = stop;
          else stop();
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      unsubReachability();
      unlistenHidden?.();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [runDriveSync, setActiveFocus, setIsOnline, backoffAttemptRef, lastPullAtRef, driveConnectedRef, syncStateRef]);

}
