import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ActiveFocusState, ToneSettings } from "@tessera/core";
import { tickActiveFocus } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { showWebFocusNotification } from "../services/webNotifications";
import {
  dismissAndroidFocusAlarm,
  dismissDesktopFocusAlarm,
  getAndroidFocusAlarmState,
  isAndroidNative,
  onAndroidAlarmDismissed,
  onAndroidFocusCompleted,
  sendDesktopNotification
} from "../services/storage";

export function useFocusTicker(
  activeFocus: ActiveFocusState | null,
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>,
  toneSettings: ToneSettings,
  showToast: (message: string) => void,
  activeFocusRef: MutableRefObject<ActiveFocusState | null>,
  localDeviceId = "web",
  onRemoteFocusCompleted?: (info: { itemId: string; plannedSec: number }) => void,
  onBeforeTick?: () => void
) {
  const initialCompletedKey =
    activeFocus &&
    activeFocus.completedSoundPlayed &&
    !activeFocus.running &&
    activeFocus.remainingSec === 0 &&
    !activeFocus.isOvertime
      ? `${activeFocus.itemId}:${activeFocus.plannedSec}`
      : null;
  const initialBucket = activeFocus?.isOvertime ? Math.floor(activeFocus.overtimeSec / 900) : 0;

  const lastOvertimeBeepedItemRef = useRef<string | null>(initialCompletedKey);
  const lastCheckpointBucketRef = useRef<number>(initialBucket);
  const lastTargetEndEpochMsRef = useRef<number | null>(null);
  const androidAlarmTimerRef = useRef<number | null>(null);
  const androidJitterTimeoutRef = useRef<number | null>(null);
  const toneSettingsRef = useRef<ToneSettings>(toneSettings);
  toneSettingsRef.current = toneSettings;
  const onBeforeTickRef = useRef(onBeforeTick);
  onBeforeTickRef.current = onBeforeTick;

  const [alarmState, setAlarmState] = useState<{ ringing: boolean; remainingSec: number }>({
    ringing: false,
    remainingSec: 0
  });
  const alarmRingingRef = useRef(false);
  alarmRingingRef.current = alarmState.ringing;

  const clearAlarmTimersAndState = useCallback(() => {
    if (androidAlarmTimerRef.current !== null) {
      window.clearInterval(androidAlarmTimerRef.current);
      androidAlarmTimerRef.current = null;
    }
    if (androidJitterTimeoutRef.current !== null) {
      window.clearTimeout(androidJitterTimeoutRef.current);
      androidJitterTimeoutRef.current = null;
    }
    setAlarmState({ ringing: false, remainingSec: 0 });
  }, []);

  const startCountdownUi = useCallback((durationSec: number) => {
    if (androidAlarmTimerRef.current !== null) {
      window.clearInterval(androidAlarmTimerRef.current);
      androidAlarmTimerRef.current = null;
    }
    const safeSec = Math.max(1, Math.ceil(durationSec));
    const endsAt = Date.now() + safeSec * 1000;
    setAlarmState({ ringing: true, remainingSec: safeSec });
    let ticks = 0;
    androidAlarmTimerRef.current = window.setInterval(() => {
      ticks += 1;
      const rem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (rem <= 0) {
        clearAlarmTimersAndState();
        return;
      }
      setAlarmState({ ringing: true, remainingSec: rem });
      if (isAndroidNative() && ticks % 2 === 0) {
        void getAndroidFocusAlarmState().then((nativeState) => {
          if (!nativeState.ringing) {
            clearAlarmTimersAndState();
          }
        });
      }
    }, 500);
  }, [clearAlarmTimersAndState]);

  const syncAndroidAlarmUiFromNative = useCallback(async (): Promise<boolean> => {
    if (!isAndroidNative()) return false;
    const nativeState = await getAndroidFocusAlarmState();
    if (!nativeState.ringing) {
      clearAlarmTimersAndState();
      return false;
    }
    const fallbackSec = Math.min(120, Math.max(5, toneSettingsRef.current.alarmDurationSec ?? 30));
    startCountdownUi(nativeState.remainingSec > 0 ? nativeState.remainingSec : fallbackSec);
    return true;
  }, [clearAlarmTimersAndState, startCountdownUi]);

  const stopAllAlarms = useCallback(() => {
    AudioEngine.stopCompletionAlarm();
    dismissDesktopFocusAlarm();
    dismissAndroidFocusAlarm();
    clearAlarmTimersAndState();
  }, [clearAlarmTimersAndState]);

  // Sync UI alarm banner with native Android service on mount and whenever app returns to foreground
  useEffect(() => {
    if (!isAndroidNative()) return;
    if (initialCompletedKey) {
      void syncAndroidAlarmUiFromNative();
    }
    const onForeground = () => {
      if (document.visibilityState === "hidden") return;
      const cur = activeFocusRef.current;
      if (cur?.completedSoundPlayed || alarmRingingRef.current) {
        void syncAndroidAlarmUiFromNative();
      }
    };
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("focus", onForeground);
    const unsubCompleted = onAndroidFocusCompleted(() => {
      void syncAndroidAlarmUiFromNative();
    });
    return () => {
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("focus", onForeground);
      unsubCompleted();
    };
  }, [activeFocusRef, initialCompletedKey, syncAndroidAlarmUiFromNative]);

  // Subscribe to Web Audio continuous alarm state
  useEffect(() => AudioEngine.subscribeAlarmState(setAlarmState), []);

  // Expose global silence hook for Android MainActivity notification taps and hardware buttons
  useEffect(() => {
    const clearAlarmUi = () => {
      AudioEngine.stopCompletionAlarm();
      clearAlarmTimersAndState();
    };
    const win = window as unknown as { __tesseraSilenceAlarm?: () => void };
    win.__tesseraSilenceAlarm = clearAlarmUi;
    const unsubAndroidDismiss = onAndroidAlarmDismissed(clearAlarmUi);
    return () => {
      delete win.__tesseraSilenceAlarm;
      unsubAndroidDismiss();
    };
  }, [clearAlarmTimersAndState]);

  // Pure wall-clock ticker (side effects separated into effect below for StrictMode safety)
  useEffect(() => {
    if (!activeFocus?.running) return;
    const tickNow = () => {
      const now = Date.now();
      setActiveFocus((cur) => {
        if (!cur || !cur.running) return cur;
        if (!cur.isOvertime && !cur.completedSoundPlayed && cur.lastResumedAt) {
          const remainingMs = Math.max(0, cur.plannedSec * 1000 - cur.accumulatedActiveMs);
          lastTargetEndEpochMsRef.current = cur.lastResumedAt + remainingMs;
        }
        return tickActiveFocus(cur, now).next;
      });
    };
    tickNow();
    const id = window.setInterval(tickNow, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        onBeforeTickRef.current?.();
        tickNow();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeFocus?.running, setActiveFocus]);

  // Silence alarm whenever focus is cleared or resumed
  useEffect(() => {
    if (!activeFocus || activeFocus.running) {
      AudioEngine.stopCompletionAlarm();
      clearAlarmTimersAndState();
    }
  }, [activeFocus?.itemId, activeFocus?.running, Boolean(activeFocus), clearAlarmTimersAndState]);

  useEffect(() => {
    if (!activeFocus) {
      lastOvertimeBeepedItemRef.current = null;
      lastCheckpointBucketRef.current = 0;
      lastTargetEndEpochMsRef.current = null;
      return;
    }
    const key = `${activeFocus.itemId}:${activeFocus.plannedSec}`;
    const isRemoteOwned = Boolean(activeFocus.deviceId && activeFocus.deviceId !== localDeviceId);
    if (
      activeFocus.completedSoundPlayed &&
      !activeFocus.running &&
      activeFocus.remainingSec === 0 &&
      !activeFocus.isOvertime &&
      lastOvertimeBeepedItemRef.current !== key
    ) {
      lastOvertimeBeepedItemRef.current = key;
      if (isRemoteOwned) {
        onRemoteFocusCompleted?.({ itemId: activeFocus.itemId, plannedSec: activeFocus.plannedSec });
      } else {
        const durationSec = Math.min(120, Math.max(5, toneSettings.alarmDurationSec ?? 30));
        const targetEndMs = lastTargetEndEpochMsRef.current;
        const msSinceTargetEnd = targetEndMs !== null ? Date.now() - targetEndMs : Number.POSITIVE_INFINITY;

        if (isAndroidNative()) {
          // Query native TesseraFocusService instead of blindly starting a fake 30s UI countdown
          void syncAndroidAlarmUiFromNative().then((isRinging) => {
            if (!isRinging && msSinceTargetEnd >= -1000 && msSinceTargetEnd <= 2500) {
              androidJitterTimeoutRef.current = window.setTimeout(() => {
                androidJitterTimeoutRef.current = null;
                void syncAndroidAlarmUiFromNative();
              }, 550);
            }
          });
        } else if (msSinceTargetEnd <= durationSec * 1000) {
          AudioEngine.startCompletionAlarm(toneSettings);
        } else {
          AudioEngine.playCompletionTone(toneSettings);
        }
        const completionMsg = "Target reached — choose Complete, Extend, or Continue in Overtime (OT).";
        showToast("Focus target reached — choose your next step");
        showWebFocusNotification({
          title: "Focus Target Reached — Tessera Atlas",
          body: completionMsg,
          tag: "tessera-focus-complete",
          requireInteraction: true
        });
      }
    }
    const bucket = activeFocus.isOvertime ? Math.floor(activeFocus.overtimeSec / 900) : 0;
    if (bucket === 0) {
      lastCheckpointBucketRef.current = 0;
    } else if (bucket !== lastCheckpointBucketRef.current) {
      lastCheckpointBucketRef.current = bucket;
      if (toneSettings.overtimeNudge15m && !isRemoteOwned) {
        if (!isAndroidNative()) {
          AudioEngine.playCompletionTone(toneSettings);
        }
        const msg = `Overtime checkpoint: +${bucket * 15}m extra focused (OT)`;
        showToast(msg);
        sendDesktopNotification("Tessera Atlas — Overtime", msg);
        showWebFocusNotification({
          title: "Tessera Atlas — Overtime (OT)",
          body: msg,
          tag: "tessera-focus-ot"
        });
      }
    }
  }, [
    activeFocus?.itemId,
    activeFocus?.plannedSec,
    activeFocus?.completedSoundPlayed,
    activeFocus?.running,
    activeFocus?.remainingSec,
    activeFocus?.isOvertime,
    activeFocus?.overtimeSec,
    activeFocus?.deviceId,
    localDeviceId,
    onRemoteFocusCompleted,
    toneSettings,
    showToast,
    syncAndroidAlarmUiFromNative
  ]);

  // Listen for Tauri desktop focus-complete and notification click/close alarm-dismissed events
  useEffect(() => {
    type TauriEventApi = {
      listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
    };
    const tauriEvent = (window as unknown as { __TAURI__?: { event?: TauriEventApi } }).__TAURI__?.event;
    if (!tauriEvent?.listen) return;
    let active = true;
    let unlistenComplete: (() => void) | null = null;
    let unlistenDismiss: (() => void) | null = null;

    void tauriEvent
      .listen<{ title?: string; nativeRinging?: boolean } | string>("tessera-focus-complete", (event) => {
        if (!active) return;
        const payloadObj = typeof event.payload === "object" && event.payload !== null ? event.payload : null;
        const nativeRinging = Boolean(payloadObj?.nativeRinging);
        const settings = toneSettingsRef.current;
        const durationSec = Math.min(120, Math.max(5, settings.alarmDurationSec ?? 30));
        if (nativeRinging) {
          AudioEngine.stopCompletionAlarm();
          startCountdownUi(durationSec);
        }
        const focus = activeFocusRef.current;
        const completionKey = focus ? `${focus.itemId}:${focus.plannedSec}` : null;
        if (completionKey && lastOvertimeBeepedItemRef.current === completionKey) return;
        if (completionKey) lastOvertimeBeepedItemRef.current = completionKey;

        setActiveFocus((cur) => {
          if (!cur || !cur.running) return cur;
          const remainingMs = Math.max(0, cur.plannedSec * 1000 - cur.accumulatedActiveMs);
          const minCompleteTs = cur.lastResumedAt ? cur.lastResumedAt + remainingMs : Date.now();
          return tickActiveFocus(cur, Math.max(Date.now(), minCompleteTs)).next;
        });

        if (!nativeRinging) {
          AudioEngine.startCompletionAlarm(settings);
        }
        showToast("Focus target reached — choose your next step");
      })
      .then((stop) => {
        if (active) unlistenComplete = stop;
        else stop();
      })
      .catch(() => {});

    void tauriEvent
      .listen<unknown>("tessera-alarm-dismissed", () => {
        if (!active) return;
        AudioEngine.stopCompletionAlarm();
        clearAlarmTimersAndState();
      })
      .then((stop) => {
        if (active) unlistenDismiss = stop;
        else stop();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlistenComplete?.();
      unlistenDismiss?.();
    };
  }, [activeFocusRef, clearAlarmTimersAndState, setActiveFocus, showToast, startCountdownUi]);

  // Clean up on unmount
  useEffect(
    () => () => {
      AudioEngine.stopCompletionAlarm();
      clearAlarmTimersAndState();
    },
    [clearAlarmTimersAndState]
  );

  return { alarmState, stopAllAlarms };
}
