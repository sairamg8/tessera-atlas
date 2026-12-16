import { useEffect, useRef } from "react";
import { atlasBus } from "@atlas/shared";
import { applyAtlasTheme, ATLAS_THEME_STORAGE_KEY, normalizeAtlasTheme } from "@atlas/theme";
import type { ActiveFocusState, AppPreferences, DriveSyncMeta, PersistedSyncState, TesseraSnapshot } from "@tessera/core";
import {
  saveActiveFocus,
  saveActiveFocusUpdatedAt,
  saveDriveMeta,
  savePreferences,
  saveSnapshot,
  saveSyncState,
  syncAndroidSystemBarTheme,
} from "../services/storage";
import type { AppPersistenceDependencies, PersistenceCtx } from "./persistenceCtx";
import { useAppExternalSignals } from "./useAppExternalSignals";
import { useAppHydration } from "./useAppHydration";
import { useCrossTabSync } from "./useCrossTabSync";
import { useNativeFlushBridge } from "./useNativeFlushBridge";
import { useOAuthStartupProbe } from "./useOAuthStartupProbe";

export function useAppPersistence(deps: AppPersistenceDependencies) {
  const {
    snapshot, syncState, setSyncState, prefs, storageHydrated, activeFocus, 
    driveMeta, activeFocusUpdatedAtRef,
    quotaWarnedRef, showToast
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
  const focusActionSig = activeFocus
    ? `${activeFocus.itemId}:${activeFocus.running}:${activeFocus.plannedSec}:${activeFocus.interruptions.length}:${Boolean(activeFocus.completedSoundPlayed)}`
    : "none";
  const lastSeenFocusSigRef = useRef(focusActionSig);
  const ctx: PersistenceCtx = {
    ...deps,
    mountPrefsRef,
    prefsRef,
    prefsDirtyBeforeHydrationRef,
    activeFocusRef,
    lastRemoteSnapshotRef,
    lastRemoteSyncStateRef,
    lastRemotePrefsRef,
    lastRemoteFocusRef,
    lastRemoteDriveMetaRef,
    lastSeenFocusSigRef
  };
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

  useAppExternalSignals(ctx);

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

  useAppHydration(ctx);

  useNativeFlushBridge(ctx);

  useCrossTabSync(ctx);

  useEffect(() => {
    if (!storageHydrated) return;
    if (driveMeta === lastRemoteDriveMetaRef.current) {
      lastRemoteDriveMetaRef.current = null;
      return;
    }
    saveDriveMeta(driveMeta);
  }, [driveMeta, storageHydrated]);

  useOAuthStartupProbe(ctx);

  return { lastSeenFocusSigRef };
}
