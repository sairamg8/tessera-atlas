import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import type { ActiveFocusState, TesseraItem, TesseraSnapshot, ToneSettings } from "@tessera/core";
import { computeActiveElapsedMs, finalizeFocusSession, tickActiveFocus } from "@tessera/core";
import {
  dismissDesktopFocusAlarm,
  isAndroidNative,
  loadSnapshotFromIdb,
  onAndroidFocusCompleted,
  setDesktopTrayStatus,
  syncAndroidCustomAlarmAudio,
  syncAndroidFocusNotification,
  syncDesktopFocusNotification
} from "../services/storage";
import { resolveFocusAlarmDismissPlan } from "./focusPlatformSync";

export function useFocusPlatform(
  snapshot: TesseraSnapshot,
  activeFocus: ActiveFocusState | null,
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>,
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>,
  toneSettings: ToneSettings,
  showToast: (message: string) => void,
  storageHydrated = true,
  localDeviceId = "web"
): TesseraItem | null {
  const androidAlarmFailureShownRef = useRef(false);
  const lastDismissKeyRef = useRef<string>("");
  const lastSyncedCustomAudioRef = useRef<string | null | undefined>(undefined);
  const activeFocusItem = useMemo(
    () => (activeFocus ? snapshot.items.find((i) => i.id === activeFocus.itemId && !i.deletedAt) ?? null : null),
    [activeFocus, snapshot.items]
  );

  useEffect(() => {
    if (!storageHydrated || !activeFocus || activeFocusItem) return;
    const isRemoteOwned = Boolean(activeFocus.deviceId && activeFocus.deviceId !== localDeviceId);
    const removedItem = snapshot.items.find((item) => item.id === activeFocus.itemId);
    let cancelled = false;
    const clearOrphaned = () => {
      const now = Date.now();
      const elapsedSec = Math.floor(computeActiveElapsedMs(activeFocus, now) / 1000);
      const alreadyLogged = snapshot.sessions.some(
        (entry) => !entry.deletedAt && entry.itemId === activeFocus.itemId && entry.startTime === activeFocus.startedAt
      );
      if (removedItem && !isRemoteOwned && !alreadyLogged && elapsedSec >= 15) {
        const session = finalizeFocusSession(activeFocus, removedItem, false, now);
        setSnapshot((prev) => {
          const existsInPrev = prev.sessions.some(
            (entry) =>
              entry.id === session.id ||
              (!entry.deletedAt && entry.itemId === activeFocus.itemId && entry.startTime === activeFocus.startedAt)
          );
          if (existsInPrev) return prev;
          return {
            ...prev,
            updatedAt: now,
            sessions: [session, ...prev.sessions],
            items: prev.items.map((item) =>
              item.id === removedItem.id
                ? { ...item, loggedMin: item.loggedMin + session.actualMinutes, updatedAt: now }
                : item
            )
          };
        });
      }
      setActiveFocus(null);
    };
    if (!removedItem) {
      // Guard against cross-tab >5MB IDB snapshots where activeFocus synced before IDB snapshot reload
      void loadSnapshotFromIdb().then((idbSnap) => {
        if (cancelled) return;
        const aliveInIdb = idbSnap?.items.some((item) => item.id === activeFocus.itemId && !item.deletedAt);
        if (!aliveInIdb) clearOrphaned();
      });
      return () => {
        cancelled = true;
      };
    }
    clearOrphaned();
  }, [storageHydrated, activeFocus, activeFocusItem, snapshot.items, snapshot.sessions, localDeviceId, setActiveFocus, setSnapshot]);

  useEffect(() => onAndroidFocusCompleted(() => {
    setActiveFocus((cur) => {
      if (!cur || !cur.running) return cur;
      const remainingMs = Math.max(0, cur.plannedSec * 1000 - cur.accumulatedActiveMs);
      const minCompleteTs = cur.lastResumedAt ? cur.lastResumedAt + remainingMs : Date.now();
      return tickActiveFocus(cur, Math.max(Date.now(), minCompleteTs)).next;
    });
  }), [setActiveFocus]);

  useEffect(() => {
    if (!isAndroidNative()) return;
    const nextUrl = toneSettings.customDataUrl ?? null;
    if (lastSyncedCustomAudioRef.current === nextUrl) return;
    lastSyncedCustomAudioRef.current = nextUrl;
    void syncAndroidCustomAlarmAudio(nextUrl);
  }, [toneSettings.customDataUrl]);

  useEffect(() => {
    if (!storageHydrated) return;
    const alarmDurationSec = toneSettings.alarmDurationSec ?? 30;
    const alarmVolume = toneSettings.alarmVolume ?? 85;
    const alarmPreset = toneSettings.preset ?? "chime";
    const overtimeNudge15m = Boolean(toneSettings.overtimeNudge15m);
    const isRemoteOwned = Boolean(activeFocus?.deviceId && activeFocus.deviceId !== localDeviceId);
    const alarmFocus = isRemoteOwned ? null : activeFocus;

    void syncAndroidFocusNotification(
      alarmFocus,
      activeFocusItem?.title,
      alarmDurationSec,
      alarmVolume,
      alarmPreset,
      overtimeNudge15m
    ).then((ok) => {
      if (ok) androidAlarmFailureShownRef.current = false;
      else if (!androidAlarmFailureShownRef.current) {
        androidAlarmFailureShownRef.current = true;
        showToast("Android could not start the background focus alarm. Check Focus Notifications in Settings.");
      }
    }).catch(() => {});

    syncDesktopFocusNotification(alarmFocus, activeFocusItem?.title, alarmDurationSec, alarmVolume);
    const title = activeFocusItem?.title || "Deep Focus";
    if (!activeFocus) {
      setDesktopTrayStatus("Tessera Atlas — Running in background");
    } else if (isRemoteOwned) {
      setDesktopTrayStatus(`Tessera Atlas — Synced Focus: ${title}`);
    } else if (activeFocus.isOvertime && activeFocus.running) {
      setDesktopTrayStatus(`Tessera Atlas — Overtime (+OT): ${title}`);
    } else if (activeFocus.running) {
      setDesktopTrayStatus(`Tessera Atlas — Focusing: ${title}`);
    } else if (activeFocus.remainingSec === 0 && !activeFocus.isOvertime) {
      setDesktopTrayStatus(`Tessera Atlas — Target reached: ${title}`);
    } else if (activeFocus.isOvertime) {
      setDesktopTrayStatus(`Tessera Atlas — Overtime Paused: ${title}`);
    } else {
      setDesktopTrayStatus(`Tessera Atlas — Paused: ${title}`);
    }

    const dismissPlan = resolveFocusAlarmDismissPlan(alarmFocus, lastDismissKeyRef.current);
    lastDismissKeyRef.current = dismissPlan.nextDismissKey;
    if (dismissPlan.shouldDismissDesktop) {
      dismissDesktopFocusAlarm();
    }
  }, [
    storageHydrated,
    activeFocus?.itemId,
    activeFocus?.running,
    activeFocus?.isOvertime,
    activeFocus?.plannedSec,
    activeFocus?.accumulatedActiveMs,
    activeFocus?.lastResumedAt,
    activeFocus?.deviceId,
    localDeviceId,
    activeFocusItem?.title,
    toneSettings.alarmDurationSec,
    toneSettings.alarmVolume,
    toneSettings.preset,
    toneSettings.overtimeNudge15m,
    showToast
  ]);
  return activeFocusItem;
}
