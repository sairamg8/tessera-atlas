import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ActiveFocusState, ToneSettings } from "@tessera/core";
import { tickActiveFocus } from "@tessera/core";
import { AudioEngine } from "../services/audio";

interface Args {
  toneSettingsRef: MutableRefObject<ToneSettings>;
  activeFocusRef: MutableRefObject<ActiveFocusState | null>;
  lastOvertimeBeepedItemRef: MutableRefObject<string | null>;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  showToast: (message: string) => void;
  clearAlarmTimersAndState: () => void;
  startCountdownUi: (durationSec: number) => void;
}

/** Listens for Tauri desktop focus-complete and alarm-dismissed events. */
export function useTauriFocusEvents({
  toneSettingsRef,
  activeFocusRef,
  lastOvertimeBeepedItemRef,
  setActiveFocus,
  showToast,
  clearAlarmTimersAndState,
  startCountdownUi
}: Args) {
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
  }, [activeFocusRef, clearAlarmTimersAndState, setActiveFocus, showToast, startCountdownUi, toneSettingsRef, lastOvertimeBeepedItemRef]);
}
