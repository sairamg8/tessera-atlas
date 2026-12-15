import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { atlasBus } from "@atlas/shared";
import { applyAtlasTheme, ATLAS_THEME_STORAGE_KEY, normalizeAtlasTheme } from "@atlas/theme";
import type { ActiveFocusState, AppPreferences, DriveSyncMeta, PersistedSyncState, TesseraSnapshot } from "@tessera/core";
import { sanitizeSnapshot } from "@tessera/core";
import {
  DRIVE_STORAGE_KEY,
  FOCUS_STORAGE_KEY,
  FOCUS_UPDATED_AT_STORAGE_KEY,
  PREFS_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  SYNC_STATE_STORAGE_KEY,
  fetchLocalOAuthStatus,
  flushNativeSnapshotSaves,
  getAndroidOsFontScale,
  hasLocalSnapshot,
  loadActiveFocus,
  loadActiveFocusUpdatedAt,
  loadDriveMeta,
  loadPreferences,
  loadPreferencesFromIdb,
  loadPreferencesUpdatedAt,
  loadSnapshot,
  loadSnapshotFromIdb,
  loadSnapshotFromNative,
  loadSyncState,
  loadSyncStateFromIdb,
  loadSyncStateFromNative,
  refreshLocalOAuthTokenWithStatus,
  saveActiveFocus,
  saveActiveFocusUpdatedAt,
  saveDriveMeta,
  savePreferences,
  saveSnapshot,
  saveSyncState,
  syncAndroidMediaStorage,
  syncAndroidSystemBarTheme
} from "../services/storage";
import { reconcileHydratedSnapshot, reconcilePersistedSnapshots, shouldHydrateSyncState } from "./persistenceHydration";

interface AppPersistenceDependencies {
  snapshot: TesseraSnapshot;
  setRawSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  syncState: PersistedSyncState;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  prefs: AppPreferences;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  storageHydrated: boolean;
  setStorageHydrated: Dispatch<SetStateAction<boolean>>;
  setOauthStatusReady: Dispatch<SetStateAction<boolean>>;
  activeFocus: ActiveFocusState | null;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  driveMeta: DriveSyncMeta;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  syncStateRef: MutableRefObject<PersistedSyncState>;
  snapshotRef: MutableRefObject<TesseraSnapshot>;
  activeFocusUpdatedAtRef: MutableRefObject<number>;
  setLocalOAuthConfigured: Dispatch<SetStateAction<boolean>>;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  quotaWarnedRef: MutableRefObject<boolean>;
  showToast: (message: string) => void;
}

export function useAppPersistence(deps: AppPersistenceDependencies) {
  const {
    snapshot, setRawSnapshot, syncState, setSyncState, prefs, setPrefs, storageHydrated, setStorageHydrated, setOauthStatusReady, activeFocus, setActiveFocus,
    driveMeta, setDriveMeta, syncStateRef, snapshotRef, activeFocusUpdatedAtRef,
    setLocalOAuthConfigured, oauthTokenRef, quotaWarnedRef, showToast
  } = deps;
  const mountPrefsRef = useRef(prefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const prefsDirtyBeforeHydrationRef = useRef(false);
  const activeFocusRef = useRef(activeFocus);
  activeFocusRef.current = activeFocus;
  const lastRemoteSnapshotRef = useRef<TesseraSnapshot | null>(null);
  const lastRemoteSyncStateRef = useRef<PersistedSyncState | null>(null);
  const lastRemotePrefsRef = useRef<AppPreferences | null>(null);
  const lastRemoteFocusRef = useRef<ActiveFocusState | null | undefined>(undefined);
  const lastRemoteDriveMetaRef = useRef<DriveSyncMeta | null>(null);
  useEffect(() => {
    if (!storageHydrated && prefs !== mountPrefsRef.current) {
      prefsDirtyBeforeHydrationRef.current = true;
    }
    const scopeTargets = document.querySelectorAll<HTMLElement>(".atlas-scope-tessera");
    applyAtlasTheme(normalizeAtlasTheme(prefs.theme));
    const densityScale = prefs.uiDensity === "compact" ? "0.94" : prefs.uiDensity === "large" ? "1.15" : "1";
    const docFontSize = Math.max(13, Math.min(22, Math.round(prefs.docFontSize ?? 16)));
    if (scopeTargets.length > 0) {
      scopeTargets.forEach((el) => {
        el.style.setProperty("--ui-density", densityScale);
        el.style.setProperty("--doc-font-size", `${docFontSize}px`);
      });
    } else {
      document.documentElement.style.setProperty("--ui-density", densityScale);
      document.documentElement.style.setProperty("--doc-font-size", `${docFontSize}px`);
    }
    if (storageHydrated) {
      try {
        localStorage.setItem(ATLAS_THEME_STORAGE_KEY, prefs.theme);
      } catch {
        // Ignore storage write errors
      }
      atlasBus.emit("theme-sync", {
        source: "tessera",
        dark: prefs.theme === "obsidian",
        theme: prefs.theme
      });
    }
    syncAndroidSystemBarTheme(prefs.theme);
    if (storageHydrated) {
      if (prefs === lastRemotePrefsRef.current) {
        lastRemotePrefsRef.current = null;
      } else {
        savePreferences(prefs);
      }
    }
  }, [prefs, storageHydrated]);

  // Surface native storage write failures (retries already exhausted) instead of failing silently
  useEffect(() => {
    const onSaveError = (e: Event) => {
      const kind = (e as CustomEvent<{ kind?: string }>).detail?.kind ?? "data";
      showToast(`Couldn't save your ${kind} to device storage — export a JSON backup!`);
    };
    window.addEventListener("tessera:save-error", onSaveError);
    return () => window.removeEventListener("tessera:save-error", onSaveError);
  }, [showToast]);

  // Listen for unified Atlas theme, Focus Activity, and Daily Carry-Forward changes from Global Settings
  useEffect(() => {
    const offTheme = atlasBus.on("theme-sync", (detail) => {
      if (!detail || detail.source === "tessera") return;
      const nextTheme = detail.dark ? "obsidian" : "warm";
      setPrefs((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
    });
    const offFocusAct = atlasBus.on("focus-activity-setting-changed", ({ showOnTable }) => {
      setPrefs((prev) => (prev.showTableFocusActivity === showOnTable ? prev : { ...prev, showTableFocusActivity: showOnTable }));
    });
    const offCarry = atlasBus.on("todos-carryover-setting-changed", ({ enabled }) => {
      setPrefs((prev) => (prev.autoCarryForwardTodos === enabled ? prev : { ...prev, autoCarryForwardTodos: enabled }));
    });
    return () => {
      offTheme();
      offFocusAct();
      offCarry();
    };
  }, [setPrefs]);

  useEffect(() => {
    void syncAndroidMediaStorage(prefs.mediaSettings);
  }, [
    prefs.mediaSettings?.storageFolderName,
    prefs.mediaSettings?.hideFromGallery,
    prefs.mediaSettings?.useDedicatedStorage
  ]);

  useEffect(() => {
    let active = true;
    const applyScale = (scale: number) => {
      if (!active || !Number.isFinite(scale) || scale <= 0) return;
      const scopeTargets = document.querySelectorAll<HTMLElement>(".atlas-scope-tessera");
      if (scopeTargets.length > 0) {
        scopeTargets.forEach((el) => el.style.setProperty("--os-font-scale", scale.toFixed(3)));
      } else {
        document.documentElement.style.setProperty("--os-font-scale", scale.toFixed(3));
      }
    };
    const syncOsScale = async () => {
      const scale = await getAndroidOsFontScale();
      applyScale(scale);
    };
    void syncOsScale();
    const w = window as unknown as { __tesseraOnOsFontScale?: (scale: number) => void };
    const prevHandler = w.__tesseraOnOsFontScale;
    w.__tesseraOnOsFontScale = (scale: number) => {
      prevHandler?.(scale);
      applyScale(scale);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncOsScale();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      if (w.__tesseraOnOsFontScale) {
        w.__tesseraOnOsFontScale = prevHandler;
      }
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (!storageHydrated) return;
    if (snapshot === lastRemoteSnapshotRef.current) {
      lastRemoteSnapshotRef.current = null;
      return;
    }
    const res = saveSnapshot(snapshot);
    let active = true;
    void res.idbPromise.then((idbOk) => {
      if (!active) return;
      if (!res.ok) {
        if (!idbOk) {
          showToast("Storage write failed in both localStorage and IndexedDB — export a JSON backup!");
          return;
        }
        if (res.quotaExceeded && !quotaWarnedRef.current) {
          quotaWarnedRef.current = true;
          showToast("Snapshot exceeds 5MB localStorage — safely persisted in IndexedDB.");
        }
      } else {
        quotaWarnedRef.current = false;
      }
    });
    return () => {
      active = false;
    };
  }, [snapshot, storageHydrated, showToast]);

  useEffect(() => {
    if (!storageHydrated) return;
    if (syncState === lastRemoteSyncStateRef.current) {
      lastRemoteSyncStateRef.current = null;
      return;
    }
    saveSyncState(syncState);
  }, [syncState, storageHydrated]);

  const focusActionSig = activeFocus
    ? `${activeFocus.itemId}:${activeFocus.running}:${activeFocus.plannedSec}:${activeFocus.interruptions.length}:${Boolean(activeFocus.completedSoundPlayed)}`
    : "none";
  const lastSeenFocusSigRef = useRef(focusActionSig);

  useEffect(() => {
    if (!storageHydrated) return;
    if (lastRemoteFocusRef.current !== undefined && activeFocus === lastRemoteFocusRef.current) {
      lastRemoteFocusRef.current = undefined;
      return;
    }
    saveActiveFocus(activeFocus);
  }, [activeFocus, storageHydrated]);

  useEffect(() => {
    if (focusActionSig === lastSeenFocusSigRef.current) return;
    lastSeenFocusSigRef.current = focusActionSig;
    activeFocusUpdatedAtRef.current = Date.now();
    saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
    setSyncState((s) => ({ ...s, localSeq: s.localSeq + 1 }));
  }, [focusActionSig]);

  // Hydrate larger/newer snapshot or syncState from IndexedDB & native Rust storage on initial mount
  useEffect(() => {
    let active = true;
    const mountSeq = syncStateRef.current.localSeq;
    const hadLocalSnapshotOnMount = hasLocalSnapshot();
    void (async () => {
      try {
        const [idbSnap, idbSync, idbPrefs, nativeSnap, nativeSync] = await Promise.all([
          loadSnapshotFromIdb(),
          loadSyncStateFromIdb(),
          loadPreferencesFromIdb(),
          loadSnapshotFromNative(),
          loadSyncStateFromNative()
        ]);
        if (!active) return;
        if (idbPrefs && !prefsDirtyBeforeHydrationRef.current && idbPrefs.updatedAt > loadPreferencesUpdatedAt()) setPrefs(idbPrefs.prefs);

        const bestPersistedSync =
          nativeSync && (!idbSync || nativeSync.localSeq > idbSync.localSeq || (nativeSync.localSeq === idbSync.localSeq && nativeSync.lastSyncedSeq > idbSync.lastSyncedSeq))
            ? nativeSync
            : idbSync;
        if (bestPersistedSync && shouldHydrateSyncState(syncStateRef.current, bestPersistedSync, mountSeq)) {
          setSyncState(bestPersistedSync);
        }

        const bestPersistedSnap = reconcilePersistedSnapshots(nativeSnap, idbSnap);
        const reconciledSnap = reconcileHydratedSnapshot(
          snapshotRef.current,
          bestPersistedSnap,
          hadLocalSnapshotOnMount,
          syncStateRef.current.localSeq,
          mountSeq
        );
        if (reconciledSnap) {
          const clean = sanitizeSnapshot(reconciledSnap);
          setRawSnapshot(clean);
          saveSnapshot(clean);
          const cleanFocusUpdatedAt = clean.activeFocusUpdatedAt ?? 0;
          if (cleanFocusUpdatedAt > activeFocusUpdatedAtRef.current || (!activeFocusRef.current && clean.activeFocus)) {
            activeFocusUpdatedAtRef.current = cleanFocusUpdatedAt;
            saveActiveFocusUpdatedAt(cleanFocusUpdatedAt);
            lastRemoteFocusRef.current = clean.activeFocus ?? null;
            setActiveFocus(clean.activeFocus ?? null);
            saveActiveFocus(clean.activeFocus ?? null);
          }
        }
      } catch {
        // Fallback to localStorage-hydrated state when IndexedDB/native read fails
      } finally {
        if (active) setStorageHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Expose synchronous + async flush hook for Android MainActivity.onPause() & Desktop tray quit/close
  const hydratedRef = useRef(storageHydrated);
  hydratedRef.current = storageHydrated;
  const lastAndroidMirrorAtRef = useRef(0);
  useEffect(() => {
    const flushNow = (): Promise<void> => {
      if (!hydratedRef.current) return Promise.resolve();
      const w = window as unknown as {
        __tesseraGetPendingWhiteboardScene?: () => { boardId: string; json: string } | null;
        __tesseraFlushWhiteboard?: () => void;
        __tesseraFlushPendingWrites?: () => Promise<void>;
      };
      const pendingWb = w.__tesseraGetPendingWhiteboardScene?.() ?? null;
      let snapToSave = snapshotRef.current;
      if (pendingWb) {
        const now = Date.now();
        snapToSave = {
          ...snapToSave,
          whiteboards: (snapToSave.whiteboards ?? []).map((b) =>
            b.id === pendingWb.boardId ? { ...b, sceneJson: pendingWb.json, updatedAt: now } : b
          ),
        };
        snapshotRef.current = snapToSave;
      }
      w.__tesseraFlushWhiteboard?.();
      const snapRes = saveSnapshot(snapToSave);
      saveSyncState(syncStateRef.current);
      savePreferences(prefsRef.current);
      saveActiveFocus(activeFocusRef.current);
      saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
      const nativeFlush = flushNativeSnapshotSaves(snapToSave, syncStateRef.current);
      const now = Date.now();
      if ((snapToSave.items.length > 0 || snapToSave.sessions.length > 0) && now - lastAndroidMirrorAtRef.current > 15_000) {
        const android = (window as unknown as {
          TesseraAndroid?: { mirrorAutoBackup?: (name: string, content: string) => boolean };
        }).TesseraAndroid;
        if (android?.mirrorAutoBackup) {
          lastAndroidMirrorAtRef.current = now;
          try {
            android.mirrorAutoBackup("tessera-atlas-action-autobackup.json", JSON.stringify(snapToSave));
          } catch {
            // Best-effort MediaStore backup mirror
          }
        }
      }
      return Promise.all([
        snapRes.idbPromise.catch(() => false),
        nativeFlush.catch(() => {}),
      ]).then(() => {});
    };
    const w = window as unknown as { __tesseraFlushPendingWrites?: () => Promise<void> };
    w.__tesseraFlushPendingWrites = flushNow;
    const onVis = () => {
      if (document.visibilityState === "hidden") void flushNow();
    };
    const onEventFlush = () => {
      void flushNow();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onEventFlush);
    window.addEventListener("beforeunload", onEventFlush);
    window.addEventListener("blur", onEventFlush);
    return () => {
      if (w.__tesseraFlushPendingWrites === flushNow) {
        delete w.__tesseraFlushPendingWrites;
      }
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onEventFlush);
      window.removeEventListener("beforeunload", onEventFlush);
      window.removeEventListener("blur", onEventFlush);
    };
  }, [activeFocusUpdatedAtRef, snapshotRef, syncStateRef]);

  // Sync snapshot, syncState, prefs, driveMeta, and activeFocus across open browser tabs via storage events
  useEffect(() => {
    let active = true;
    const applyRemoteSnapshot = (nextSnap: TesseraSnapshot) => {
      lastRemoteSnapshotRef.current = nextSnap;
      snapshotRef.current = nextSnap;
      setRawSnapshot(nextSnap);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SNAPSHOT_STORAGE_KEY && e.newValue && hasLocalSnapshot()) {
        const nextSnap = loadSnapshot();
        applyRemoteSnapshot(nextSnap);
        const curFocus = activeFocusRef.current;
        if (curFocus && !nextSnap.items.some((it) => it.id === curFocus.itemId && !it.deletedAt)) {
          const nextFocus = loadActiveFocus();
          activeFocusUpdatedAtRef.current = loadActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
          lastSeenFocusSigRef.current = nextFocus
            ? `${nextFocus.itemId}:${nextFocus.running}:${nextFocus.plannedSec}:${nextFocus.interruptions.length}:${Boolean(nextFocus.completedSoundPlayed)}`
            : "none";
          lastRemoteFocusRef.current = nextFocus;
          setActiveFocus(nextFocus);
        }
        return;
      }
      if (e.key === SYNC_STATE_STORAGE_KEY && e.newValue) {
        const nextSync = loadSyncState();
        lastRemoteSyncStateRef.current = nextSync;
        syncStateRef.current = nextSync;
        setSyncState(nextSync);
        return;
      }
      if (e.key === PREFS_STORAGE_KEY && e.newValue) {
        const nextPrefs = loadPreferences();
        setPrefs((prev) => {
          const merged = {
            ...nextPrefs,
            selectedDateIso: prev.timeFilter !== nextPrefs.timeFilter ? null : prev.selectedDateIso
          };
          lastRemotePrefsRef.current = merged;
          return merged;
        });
        return;
      }
      if (e.key === DRIVE_STORAGE_KEY && e.newValue) {
        const nextDrive = loadDriveMeta();
        lastRemoteDriveMetaRef.current = nextDrive;
        setDriveMeta(nextDrive);
        return;
      }
      if (e.key === FOCUS_UPDATED_AT_STORAGE_KEY) {
        activeFocusUpdatedAtRef.current = loadActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
        return;
      }
      if (e.key === FOCUS_STORAGE_KEY) {
        const nextFocus = loadActiveFocus();
        activeFocusUpdatedAtRef.current = loadActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
        const applyFocus = () => {
          lastSeenFocusSigRef.current = nextFocus
            ? `${nextFocus.itemId}:${nextFocus.running}:${nextFocus.plannedSec}:${nextFocus.interruptions.length}:${Boolean(nextFocus.completedSoundPlayed)}`
            : "none";
          lastRemoteFocusRef.current = nextFocus;
          setActiveFocus(nextFocus);
        };
        if (nextFocus && !snapshotRef.current.items.some((it) => it.id === nextFocus.itemId && !it.deletedAt)) {
          if (hasLocalSnapshot()) {
            const localSnap = loadSnapshot();
            applyRemoteSnapshot(localSnap);
            if (localSnap.items.some((it) => it.id === nextFocus.itemId && !it.deletedAt)) {
              applyFocus();
              return;
            }
          }
          void loadSnapshotFromIdb().then((idbSnap) => {
            if (!active) return;
            if (idbSnap) applyRemoteSnapshot(sanitizeSnapshot(idbSnap));
            applyFocus();
          });
          return;
        }
        applyFocus();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (!storageHydrated) return;
    if (driveMeta === lastRemoteDriveMetaRef.current) {
      lastRemoteDriveMetaRef.current = null;
      return;
    }
    saveDriveMeta(driveMeta);
  }, [driveMeta, storageHydrated]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await fetchLocalOAuthStatus();
        if (!active) return;
        setLocalOAuthConfigured(status.configured);
        if (status.clientId) setDriveMeta((m) => (m.clientId === status.clientId ? m : { ...m, clientId: status.clientId || m.clientId }));
        if (status.hasRefreshToken) {
          const { token: refreshed, revoked } = await refreshLocalOAuthTokenWithStatus();
          if (!active) return;
          if (refreshed) {
            oauthTokenRef.current = { accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt };
            setDriveMeta((m) => ({ ...m, connected: true, accountEmail: refreshed.email ?? m.accountEmail }));
          } else if (revoked) {
            oauthTokenRef.current = null;
            setDriveMeta((m) => (m.connected ? { ...m, connected: false } : m));
          }
        } else if (status.configured) {
          oauthTokenRef.current = null;
          setDriveMeta((m) => (m.connected ? { ...m, connected: false } : m));
        }
      } catch {
        // Ignore OAuth startup probe failure in offline/static mode
      } finally {
        if (active) setOauthStatusReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);


  return { lastSeenFocusSigRef };
}
