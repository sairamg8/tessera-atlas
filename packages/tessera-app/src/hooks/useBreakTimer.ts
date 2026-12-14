import { useCallback, useEffect, useRef, useState } from "react";
import type { ActiveBreakState, ActiveFocusState, ToneSettings } from "@tessera/core";
import { createBreakTimer, extendBreakTimer, tickBreakTimer, toggleBreakPause } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import { showWebFocusNotification } from "../services/webNotifications";
import {
  isAndroidNative,
  isDesktopNative,
  previewAndroidFocusAlarm,
  sendDesktopNotification,
  syncAndroidBreakAlarm,
  syncDesktopBreakAlarm
} from "../services/storage";

export interface BreakPromptState {
  taskKey: string;
  taskTitle: string;
  suggestedMin: number;
}

const BREAK_STORAGE_KEY = "tessera_active_break_v1";

function loadPersistedBreak(): ActiveBreakState | null {
  try {
    const raw = window.localStorage.getItem(BREAK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveBreakState>;
    if (!parsed || typeof parsed.plannedSec !== "number" || typeof parsed.remainingSec !== "number") {
      return null;
    }
    const restored: ActiveBreakState = {
      plannedSec: Math.max(60, Math.round(parsed.plannedSec)),
      remainingSec: Math.max(0, Math.round(parsed.remainingSec)),
      accumulatedMs: typeof parsed.accumulatedMs === "number" ? Math.max(0, parsed.accumulatedMs) : 0,
      lastResumedAt: typeof parsed.lastResumedAt === "number" ? parsed.lastResumedAt : null,
      running: Boolean(parsed.running),
      completed: Boolean(parsed.completed),
      label: typeof parsed.label === "string" && parsed.label ? parsed.label : "Recharge Break"
    };
    const now = Date.now();
    if (restored.running && restored.lastResumedAt) {
      const remainingMs = Math.max(0, restored.plannedSec * 1000 - restored.accumulatedMs);
      const expectedEndMs = restored.lastResumedAt + remainingMs;
      if (now - expectedEndMs > 5 * 60_000) return null;
    }
    return restored.running ? tickBreakTimer(restored, now).next : restored;
  } catch {
    return null;
  }
}

export function useBreakTimer(
  activeFocus: ActiveFocusState | null,
  toneSettings: ToneSettings,
  showToast: (message: string) => void
) {
  const [activeBreak, setActiveBreak] = useState<ActiveBreakState | null>(() => loadPersistedBreak());
  const [breakPrompt, setBreakPrompt] = useState<BreakPromptState | null>(null);
  const completedBeepedRef = useRef(Boolean(activeBreak?.completed));

  // Persist active break state
  useEffect(() => {
    try {
      if (activeBreak) window.localStorage.setItem(BREAK_STORAGE_KEY, JSON.stringify(activeBreak));
      else window.localStorage.removeItem(BREAK_STORAGE_KEY);
    } catch {
      // Ignore storage quota errors
    }
  }, [activeBreak]);

  // Schedule or cancel native Android / Desktop break alarm only on structural break transitions (not 1s ticks)
  const breakRunning = Boolean(activeBreak?.running);
  const breakCompleted = Boolean(activeBreak?.completed);
  const breakPlannedSec = activeBreak?.plannedSec ?? 0;
  const breakAccumulatedMs = activeBreak?.accumulatedMs ?? 0;
  const breakLastResumedAt = activeBreak?.lastResumedAt ?? null;
  const breakLabel = activeBreak?.label ?? "Recharge Break";
  useEffect(() => {
    const remainingMs = Math.max(0, breakPlannedSec * 1000 - breakAccumulatedMs);
    if (isAndroidNative()) {
      if (breakRunning && !breakCompleted && remainingMs > 0) {
        const endsAt = (breakLastResumedAt ?? Date.now()) + remainingMs;
        syncAndroidBreakAlarm(
          endsAt,
          breakLabel,
          toneSettings.alarmVolume ?? 85,
          toneSettings.preset ?? "chime"
        );
      } else if (!breakCompleted) {
        syncAndroidBreakAlarm(null);
      }
      return;
    }
    if (isDesktopNative()) {
      if (breakRunning && !breakCompleted && remainingMs > 0) {
        const endsAt = (breakLastResumedAt ?? Date.now()) + remainingMs;
        syncDesktopBreakAlarm(endsAt, breakLabel, toneSettings.alarmVolume ?? 85);
      } else {
        syncDesktopBreakAlarm(null);
      }
    }
  }, [
    breakRunning,
    breakCompleted,
    breakPlannedSec,
    breakAccumulatedMs,
    breakLastResumedAt,
    breakLabel,
    toneSettings.alarmVolume,
    toneSettings.preset
  ]);

  // Listen for Rust Desktop break-complete event in case WebView timers were throttled while hidden to tray
  useEffect(() => {
    if (!isDesktopNative()) return;
    type TauriEventApi = {
      listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
    };
    const tauriEvent = (window as unknown as { __TAURI__?: { event?: TauriEventApi } }).__TAURI__?.event;
    if (!tauriEvent?.listen) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void tauriEvent
      .listen("tessera-break-complete", () => {
        if (!active) return;
        setActiveBreak((cur) => {
          if (!cur || !cur.running || cur.completed) return cur;
          const remainingMs = Math.max(0, cur.plannedSec * 1000 - cur.accumulatedMs);
          const minCompleteTs = cur.lastResumedAt ? cur.lastResumedAt + remainingMs : Date.now();
          return tickBreakTimer(cur, Math.max(Date.now(), minCompleteTs)).next;
        });
      })
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Starting any task focus clears an active break or prompt automatically
  const hasActiveFocus = Boolean(activeFocus);
  useEffect(() => {
    if (hasActiveFocus) {
      setActiveBreak(null);
      setBreakPrompt(null);
    }
  }, [hasActiveFocus]);

  // Wall-clock 1s tick while break is running (plus visibility catch-up)
  useEffect(() => {
    if (!activeBreak?.running) return;
    const tickNow = () => {
      setActiveBreak((cur) => (cur && cur.running ? tickBreakTimer(cur, Date.now()).next : cur));
    };
    tickNow();
    const id = window.setInterval(tickNow, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tickNow();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeBreak?.running]);

  // Fire completion sound & notification once on 00:00
  useEffect(() => {
    if (!activeBreak) {
      completedBeepedRef.current = false;
      return;
    }
    if (activeBreak.completed && !completedBeepedRef.current) {
      completedBeepedRef.current = true;
      // On native Android, ACTION_BREAK_FIRED owns the break completion chime & notification
      if (!isAndroidNative()) {
        AudioEngine.playCompletionTone(toneSettings);
      }
      const msg = "Break complete — ready for your next focus block";
      showToast(msg);
      if (isDesktopNative()) {
        sendDesktopNotification("Tessera Atlas — Break Complete", msg);
      } else {
        showWebFocusNotification({
          title: "Tessera Atlas — Break Complete",
          body: msg,
          tag: "tessera-break-complete"
        });
      }
    } else if (!activeBreak.completed) {
      completedBeepedRef.current = false;
    }
  }, [activeBreak?.completed, toneSettings, showToast]);

  const offerBreak = useCallback((taskKey: string, taskTitle: string, elapsedMin = 25) => {
    const suggestedMin = elapsedMin >= 45 ? 10 : 5;
    setBreakPrompt({ taskKey, taskTitle, suggestedMin });
  }, []);

  const startBreak = useCallback(
    (minutes: number) => {
      setBreakPrompt(null);
      setActiveBreak(createBreakTimer(minutes, Date.now(), `${minutes}m Recharge Break`));
      AudioEngine.playPop(540, 0.06);
      showToast(`Started ${minutes}m break`);
    },
    [showToast]
  );

  const toggleBreak = useCallback(() => {
    setActiveBreak((cur) => (cur ? toggleBreakPause(cur, Date.now()) : cur));
  }, []);

  const extendBreak = useCallback(
    (extraMin = 5) => {
      setActiveBreak((cur) => (cur ? extendBreakTimer(cur, extraMin, Date.now()) : cur));
      showToast(`Extended break by +${extraMin}m`);
    },
    [showToast]
  );

  const dismissBreak = useCallback(() => {
    setActiveBreak(null);
    setBreakPrompt(null);
  }, []);

  const dismissBreakPrompt = useCallback(() => {
    setBreakPrompt(null);
  }, []);

  return {
    activeBreak,
    breakPrompt,
    offerBreak,
    startBreak,
    toggleBreak,
    extendBreak,
    dismissBreak,
    dismissBreakPrompt
  };
}
