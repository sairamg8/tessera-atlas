import { useEffect, useRef } from "react";
import {
  flushNativeSnapshotSaves,
  saveActiveFocus,
  saveActiveFocusUpdatedAt,
  savePreferences,
  saveSnapshot,
  saveSyncState,
} from "../services/storage";
import type { PersistenceCtx } from "./persistenceCtx";

export function useNativeFlushBridge(ctx: PersistenceCtx) {
  const { storageHydrated, syncStateRef, snapshotRef, activeFocusUpdatedAtRef, prefsRef, activeFocusRef } = ctx;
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
}
