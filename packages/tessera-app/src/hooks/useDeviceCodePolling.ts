import { useEffect, useRef, type MutableRefObject, type Dispatch, type SetStateAction } from "react";
import { atlasBus } from "@atlas/shared";
import type { DriveSyncMeta } from "@tessera/core";
import { pollDeviceCodeToken, savePendingDeviceAuth } from "../services/storage";
import type { PendingDeviceAuth } from "../services/storage";

interface DeviceCodePollingDependencies {
  pendingDeviceAuth: PendingDeviceAuth | null;
  setPendingDeviceAuth: Dispatch<SetStateAction<PendingDeviceAuth | null>>;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  driveConnectedRef: MutableRefObject<boolean>;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  runDriveSync: (options?: { silent?: boolean; uploadIfClean?: boolean }) => Promise<unknown>;
  showToast: (message: string) => void;
}

export function useDeviceCodePolling({
  pendingDeviceAuth, setPendingDeviceAuth, setSyncOpen, oauthTokenRef,
  driveConnectedRef, setDriveMeta, runDriveSync, showToast
}: DeviceCodePollingDependencies) {
  const pollDeviceOnceRef = useRef<(() => Promise<void>) | null>(null);
  const runDriveSyncRef = useRef(runDriveSync);
  runDriveSyncRef.current = runDriveSync;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  useEffect(() => {
    savePendingDeviceAuth(pendingDeviceAuth);
  }, [pendingDeviceAuth]);

  useEffect(() => {
    if (!pendingDeviceAuth) return;
    // Ensure modal re-opens cleanly if WebView resumed/reloaded during OAuth redirect
    setSyncOpen(true);
    let cancelled = false;
    let timerId: number | null = null;
    let intervalMs = Math.max(4000, pendingDeviceAuth.intervalMs);
    let inFlight = false;

    const pollOnce = async (): Promise<boolean> => {
      if (cancelled || inFlight) return !cancelled;
      if (Date.now() >= pendingDeviceAuth.deadline) {
        setPendingDeviceAuth(null);
        showToastRef.current("Google sign-in code expired — please try again.");
        return false;
      }
      inFlight = true;
      try {
        const pollRes = await pollDeviceCodeToken(pendingDeviceAuth.deviceCode);
        if (cancelled) return false;
        if (pollRes.status === "pending") return true;
        if (pollRes.status === "slow_down") {
          intervalMs += 5000;
          return true;
        }
        if (pollRes.status === "authorized" && pollRes.accessToken) {
          oauthTokenRef.current = {
            accessToken: pollRes.accessToken,
            expiresAt: pollRes.expiresAt ?? Date.now() + 3600_000
          };
          setPendingDeviceAuth(null);
          driveConnectedRef.current = true;
          setDriveMeta((m) => ({
            ...m,
            connected: true,
            accountEmail: pollRes.email ?? "Google User"
          }));
          atlasBus.emit("oauth-changed", {
            source: "tessera",
            connected: true,
            accessToken: pollRes.accessToken,
            email: pollRes.email ?? null
          });
          if (atlasBus.isAutoSyncEnabled()) {
            showToastRef.current(`Connected as ${pollRes.email ?? "Google User"}!`);
            void runDriveSyncRef.current({ silent: true, uploadIfClean: true });
          } else {
            showToastRef.current(`Connected as ${pollRes.email ?? "Google User"}! Click Sync Now to sync.`);
          }
          return false;
        }
        setPendingDeviceAuth(null);
        showToastRef.current(pollRes.error || "Google sign-in failed");
        return false;
      } catch (err) {
        if (!(err instanceof TypeError)) {
          setPendingDeviceAuth(null);
          const msg = typeof err === "string" ? err : err instanceof Error ? err.message : "Google sign-in failed";
          showToastRef.current(msg || "Google sign-in failed");
          return false;
        }
        // Keep polling across transient WebView/background network glitches (TypeError)
        return true;
      } finally {
        inFlight = false;
      }
    };

    pollDeviceOnceRef.current = async () => {
      await pollOnce();
    };

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(async () => {
        const keepPolling = await pollOnce();
        if (keepPolling) scheduleNext();
      }, intervalMs);
    };
    scheduleNext();

    const onForeground = () => {
      if (document.visibilityState === "visible") {
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("focus", onForeground);

    return () => {
      cancelled = true;
      pollDeviceOnceRef.current = null;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("focus", onForeground);
    };
  }, [pendingDeviceAuth]);

  return pollDeviceOnceRef;
}
