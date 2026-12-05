import { useEffect, useState } from "react";
import { toLocalIsoDate } from "@tessera/core";

/**
 * Returns the current local YYYY-MM-DD calendar key and updates right after
 * local midnight (and on tab visibility/focus resume) so analytics & overdue
 * memoizations never freeze across day boundaries.
 */
export function useLocalDayKey(): string {
  const [dayKey, setDayKey] = useState(() => toLocalIsoDate(Date.now()));

  useEffect(() => {
    let timeoutId: number | null = null;

    const refreshAndSchedule = () => {
      const now = new Date();
      const nextKey = toLocalIsoDate(now.getTime());
      setDayKey((prev) => (prev === nextKey ? prev : nextKey));

      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        150
      ).getTime();
      const delayMs = Math.max(1000, Math.min(24 * 60 * 60 * 1000, nextMidnight - now.getTime()));
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(refreshAndSchedule, delayMs);
    };

    refreshAndSchedule();

    const onWake = () => {
      if (document.visibilityState === "visible") {
        refreshAndSchedule();
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", refreshAndSchedule);
    return () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", refreshAndSchedule);
    };
  }, []);

  return dayKey;
}
