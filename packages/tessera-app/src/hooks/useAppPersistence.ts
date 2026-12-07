import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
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
  loadSyncState,
  loadSyncStateFromIdb,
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
import { shouldHydrateSnapshot, shouldHydrateSyncState } from "./persistenceHydration";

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
  const prefsDirtyBeforeHydrationRef = useRef(false);
  const lastRemoteSnapshotRef = useRef<TesseraSnapshot | null>(null);
  const lastRemoteSyncStateRef = useRef<PersistedSyncState | null>(null);
  const lastRemotePrefsRef = useRef<AppPreferences | null>(null);
  const lastRemoteFocusRef = useRef<ActiveFocusState | null | undefined>(undefined);
  const lastRemoteDriveMetaRef = useRef<DriveSyncMeta | null>(null);
  useEffect(() => {
    if (!storageHydrated && prefs !== mountPrefsRef.current) {
      prefsDirtyBeforeHydrationRef.current = true;
    }
    const scopeTarget = (document.querySelector(".atlas-scope-tessera") as HTMLElement | null) ?? document.documentElement;
    scopeTarget.setAttribute("data-tessera-theme", prefs.theme);
    if (scopeTarget === document.documentElement) {
      document.documentElement.setAttribute("data-theme", prefs.theme);
    }
    const densityScale = prefs.uiDensity === "compact" ? "0.94" : prefs.uiDensity === "large" ? "1.15" : "1";
    const docFontSize = Math.max(13, Math.min(22, Math.round(prefs.docFontSize ?? 16)));
    scopeTarget.style.setProperty("--ui-density", densityScale);
    scopeTarget.style.setProperty("--doc-font-size", `${docFontSize}px`);
    if (storageHydrated) {
      try {
        localStorage.setItem("tessera_atlas_theme_v1", prefs.theme);
      } catch {
        // Ignore storage write errors
      }
      window.dispatchEvent(
        new CustomEvent("atlas:theme-sync", {
          detail: { source: "tessera", dark: prefs.theme === "obsidian", theme: prefs.theme }
        })
      );
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", prefs.theme === "obsidian" ? "#0a0d14" : "#f6f8fc");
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

  // Listen for unified Atlas theme changes initiated from Knowledge Global Settings
  useEffect(() => {
    const onAtlasThemeSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ source?: string; dark?: boolean }>).detail;
      if (!detail || detail.source === "tessera") return;
      const nextTheme = detail.dark ? "obsidian" : "warm";
      setPrefs((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
    };
    window.addEventListener("atlas:theme-sync", onAtlasThemeSync);
    return () => window.removeEventListener("atlas:theme-sync", onAtlasThemeSync);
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
    const syncOsScale = async () => {
      const scale = await getAndroidOsFontScale();
      if (active) {
        const scopeTarget = (document.querySelector(".atlas-scope-tessera") as HTMLElement | null) ?? document.documentElement;
        scopeTarget.style.setProperty("--os-font-scale", scale.toFixed(3));
      }
    };
    void syncOsScale();
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncOsScale();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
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
    ? `${activeFocus.itemId}:${activeFocus.running}:${activeFocus.plannedSec}:${activeFocus.interruptions.length}`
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

  // Hydrate larger/newer snapshot or syncState from IndexedDB on initial mount
  useEffect(() => {
    let active = true;
    const mountSeq = syncStateRef.current.localSeq;
    const hadLocalSnapshotOnMount = hasLocalSnapshot();
    void (async () => {
      try {
        const [idbSnap, idbSync, idbPrefs] = await Promise.all([
          loadSnapshotFromIdb(), loadSyncStateFromIdb(), loadPreferencesFromIdb()
        ]);
        if (!active) return;
        if (idbPrefs && !prefsDirtyBeforeHydrationRef.current && idbPrefs.updatedAt > loadPreferencesUpdatedAt()) setPrefs(idbPrefs.prefs);
        if (idbSync && shouldHydrateSyncState(syncStateRef.current, idbSync, mountSeq)) {
          setSyncState(idbSync);
        }
        if (idbSnap && shouldHydrateSnapshot(snapshotRef.current, idbSnap, hadLocalSnapshotOnMount, syncStateRef.current.localSeq, mountSeq)) {
          setRawSnapshot(sanitizeSnapshot(idbSnap));
          if ((idbSnap.activeFocusUpdatedAt ?? 0) > activeFocusUpdatedAtRef.current) {
            activeFocusUpdatedAtRef.current = idbSnap.activeFocusUpdatedAt ?? 0;
            saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
          }
        }
      } catch {
        // Fallback to localStorage-hydrated state when IndexedDB read fails
      } finally {
        if (active) setStorageHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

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
        applyRemoteSnapshot(loadSnapshot());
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
        lastRemotePrefsRef.current = nextPrefs;
        setPrefs((prev) => ({
          ...nextPrefs,
          selectedDateIso: prev.timeFilter !== nextPrefs.timeFilter ? null : prev.selectedDateIso
        }));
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
            ? `${nextFocus.itemId}:${nextFocus.running}:${nextFocus.plannedSec}:${nextFocus.interruptions.length}`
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
