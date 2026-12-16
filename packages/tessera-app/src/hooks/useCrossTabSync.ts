import { useEffect } from "react";
import type { TesseraSnapshot } from "@tessera/core";
import { sanitizeSnapshot } from "@tessera/core";
import {
  DRIVE_STORAGE_KEY,
  FOCUS_STORAGE_KEY,
  FOCUS_UPDATED_AT_STORAGE_KEY,
  PREFS_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  SYNC_STATE_STORAGE_KEY,
  hasLocalSnapshot,
  loadActiveFocus,
  loadActiveFocusUpdatedAt,
  loadDriveMeta,
  loadPreferences,
  loadSnapshot,
  loadSnapshotFromIdb,
  loadSyncState,
} from "../services/storage";
import type { PersistenceCtx } from "./persistenceCtx";

export function useCrossTabSync(ctx: PersistenceCtx) {
  const { setRawSnapshot, setSyncState, setPrefs, setActiveFocus, setDriveMeta, syncStateRef, snapshotRef, activeFocusUpdatedAtRef, activeFocusRef, lastRemoteSnapshotRef, lastRemoteSyncStateRef, lastRemotePrefsRef, lastRemoteFocusRef, lastRemoteDriveMetaRef, lastSeenFocusSigRef } = ctx;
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
}
