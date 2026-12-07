import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { atlasBus, type AtlasSyncResult } from "@atlas/shared";
import type { ActiveFocusState, PersistedSyncState } from "@tessera/core";
import { tickActiveFocus } from "@tessera/core";

interface DriveSyncEffectDependencies {
  pendingSync: boolean;
  syncState: PersistedSyncState;
  driveConnected: boolean;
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
  runDriveSync: (options?: { silent?: boolean; uploadIfClean?: boolean }) => Promise<AtlasSyncResult | void>;
}

export function useDriveSyncEffects({
  pendingSync, syncState, driveConnected, hasPendingDeviceAuth, hasPendingConflicts, isOnline, setIsOnline, setActiveFocus,
  driveConnectedRef, syncStateRef, backoffAttemptRef, lastPullAtRef, retryTimerRef, runDriveSync
}: DriveSyncEffectDependencies) {
  const hasPendingDeviceAuthRef = useRef(hasPendingDeviceAuth);
  hasPendingDeviceAuthRef.current = hasPendingDeviceAuth;
  const hasPendingConflictsRef = useRef(hasPendingConflicts);
  hasPendingConflictsRef.current = hasPendingConflicts;

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    };
  }, [retryTimerRef]);

  // Action-based dirty-debounced auto-sync (3s after edits; paused while offline or conflict queue is active)
  useEffect(() => {
    if (!pendingSync || !driveConnected || !isOnline || hasPendingConflicts || atlasBus.isOffline()) return;
    const timer = window.setTimeout(() => {
      if (!atlasBus.isOffline()) {
        void runDriveSync({ silent: true, uploadIfClean: true });
      }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [pendingSync, syncState.localSeq, driveConnected, isOnline, hasPendingConflicts, runDriveSync]);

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
      if (driveConnectedRef.current && navigator.onLine && !hasPendingConflictsRef.current) {
        void runDriveSync({
          silent: true,
          uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
        });
      }
    });

    const pollTimer = window.setInterval(() => {
      if (
        document.visibilityState !== "visible" ||
        atlasBus.isOffline() ||
        !navigator.onLine ||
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

  // Online flush & visibility-return pull (to catch Android/Desktop changes)
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      backoffAttemptRef.current = 0;
      if (driveConnectedRef.current && !hasPendingConflictsRef.current) {
        void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq });
      }
    };
    const onOffline = () => setIsOnline(false);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (
          !hasPendingDeviceAuthRef.current &&
          !hasPendingConflictsRef.current &&
          driveConnectedRef.current &&
          navigator.onLine &&
          syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq
        ) {
          void runDriveSync({ silent: true, uploadIfClean: true });
        }
        return;
      }
      if (document.visibilityState === "visible") {
        setActiveFocus((cur) => (cur && cur.running ? tickActiveFocus(cur, Date.now()).next : cur));
        if (
          !hasPendingConflictsRef.current &&
          driveConnectedRef.current &&
          navigator.onLine &&
          Date.now() - lastPullAtRef.current > 30_000
        ) {
          void runDriveSync({ silent: true, uploadIfClean: syncStateRef.current.localSeq > syncStateRef.current.lastSyncedSeq });
        }
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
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
            !hasPendingDeviceAuthRef.current &&
            !hasPendingConflictsRef.current &&
            driveConnectedRef.current &&
            navigator.onLine &&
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
      unlistenHidden?.();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [runDriveSync]);

}
