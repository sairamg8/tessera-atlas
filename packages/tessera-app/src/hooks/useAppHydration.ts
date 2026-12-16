import { useEffect } from "react";
import { sanitizeSnapshot } from "@tessera/core";
import {
  hasLocalSnapshot,
  loadPreferencesFromIdb,
  loadPreferencesUpdatedAt,
  loadSnapshotFromIdb,
  loadSnapshotFromNative,
  loadSyncStateFromIdb,
  loadSyncStateFromNative,
  saveActiveFocus,
  saveActiveFocusUpdatedAt,
  saveSnapshot,
} from "../services/storage";
import { reconcileHydratedSnapshot, reconcilePersistedSnapshots, shouldHydrateSyncState } from "./persistenceHydration";
import type { PersistenceCtx } from "./persistenceCtx";

export function useAppHydration(ctx: PersistenceCtx) {
  const { setRawSnapshot, setSyncState, setPrefs, setStorageHydrated, setActiveFocus, syncStateRef, snapshotRef, activeFocusUpdatedAtRef, prefsDirtyBeforeHydrationRef, activeFocusRef, lastRemoteFocusRef } = ctx;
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
}
