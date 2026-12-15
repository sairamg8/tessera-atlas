import { useEffect, useRef } from "react";
import type { TesseraItem, ToneSettings } from "@tessera/core";
import { AudioEngine } from "../services/audio";

const FIRED_ALERTS_KEY = "tessera_fired_task_alerts_v1";

function loadFiredAlerts(): Record<string, number> {
  try {
    const raw = localStorage.getItem(FIRED_ALERTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    const pruned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === "number" && ts >= cutoff) pruned[k] = ts;
    }
    return pruned;
  } catch {
    return {};
  }
}

function saveFiredAlerts(map: Record<string, number>) {
  try {
    localStorage.setItem(FIRED_ALERTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function parseDueTimestamp(dueDate: string, dueTime: string): number | null {
  const [y, m, d] = dueDate.split("-").map(Number);
  const [hh, mm] = dueTime.split(":").map(Number);
  if (!y || !m || !d || hh == null || mm == null || Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

export function useTaskDueAlerts(params: {
  items: TesseraItem[];
  soundEnabled: boolean;
  toneSettings?: ToneSettings;
  onShowToast: (message: string) => void;
  onSelectItem: (id: string) => void;
}) {
  const { items, soundEnabled, toneSettings, onShowToast, onSelectItem } = params;
  const onShowToastRef = useRef(onShowToast);
  const onSelectItemRef = useRef(onSelectItem);
  onShowToastRef.current = onShowToast;
  onSelectItemRef.current = onSelectItem;

  useEffect(() => {
    const checkDueAlerts = () => {
      const now = Date.now();
      const fired = loadFiredAlerts();
      let changed = false;

      for (const item of items) {
        if (item.deletedAt || item.status === "done") continue;
        if (!item.dueDate || !item.dueTime || item.alertBeforeMin == null) continue;
        const dueMs = parseDueTimestamp(item.dueDate, item.dueTime);
        if (!dueMs) continue;
        const alertMs = dueMs - item.alertBeforeMin * 60_000;
        // Fire if we are within [alertMs, dueMs + 10m] and haven't fired this exact schedule yet.
        if (now < alertMs || now > dueMs + 10 * 60_000) continue;

        const sig = `${item.id}|${item.dueDate}|${item.dueTime}|${item.alertBeforeMin}`;
        if (fired[sig]) continue;

        fired[sig] = now;
        changed = true;
        const whenLabel = item.alertBeforeMin === 0 ? "due now" : `due in ${item.alertBeforeMin}m (${item.dueTime})`;
        const msg = `Reminder: ${item.title} — ${whenLabel}`;
        onShowToastRef.current(msg);

        if (soundEnabled) {
          AudioEngine.playCompletionTone(toneSettings);
        }

        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            const n = new Notification(`Tessera: ${item.key}`, { body: `${item.title} (${whenLabel})` });
            n.onclick = () => {
              window.focus();
              onSelectItemRef.current(item.id);
            };
          } catch {
            // ignore notification errors
          }
        }
      }

      if (changed) saveFiredAlerts(fired);
    };

    checkDueAlerts();
    const timer = window.setInterval(checkDueAlerts, 15_000);
    return () => window.clearInterval(timer);
  }, [items, soundEnabled, toneSettings]);
}
