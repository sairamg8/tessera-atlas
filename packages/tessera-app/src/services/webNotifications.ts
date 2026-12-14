import type { ActiveBreakState, ActiveFocusState, TesseraItem } from "@tessera/core";
import { formatClock, formatFocusDisplay } from "@tessera/core";
import { isAndroidNative, isDesktopNative } from "./storage.ts";

const WEB_NOTIF_PROMPTED_KEY = "tessera_web_notif_prompted_v1";
const BASE_DOC_TITLE = "Tessera Atlas";

export function updateDocumentFocusTitle(
  activeFocus: ActiveFocusState | null,
  activeFocusItem: TesseraItem | null,
  activeBreak: ActiveBreakState | null = null
): void {
  if (typeof document === "undefined") return;
  if (activeFocus && activeFocusItem) {
    const isTimeUp = Boolean(
      activeFocus.completedSoundPlayed && activeFocus.remainingSec === 0 && !activeFocus.isOvertime
    );
    const prefix = activeFocus.isOvertime
      ? activeFocus.running ? "🔥" : "⏸"
      : isTimeUp
        ? "🔔"
        : activeFocus.running
          ? "⏱"
          : "⏸";
    const clock = isTimeUp ? "Time Up" : formatFocusDisplay(activeFocus);
    document.title = `${prefix} ${clock} · ${activeFocusItem.key} — ${BASE_DOC_TITLE}`;
    return;
  }
  if (activeBreak) {
    const label = activeBreak.completed ? "Break Done" : `${formatClock(activeBreak.remainingSec)} Break`;
    document.title = `☕ ${label} — ${BASE_DOC_TITLE}`;
    return;
  }
  if (document.title !== BASE_DOC_TITLE) {
    document.title = BASE_DOC_TITLE;
  }
}

export function requestWebNotificationPermissionOnce(): void {
  if (typeof window === "undefined" || isAndroidNative() || isDesktopNative()) return;
  if (!("Notification" in window)) return;
  if (Notification.permission !== "default") return;
  try {
    if (localStorage.getItem(WEB_NOTIF_PROMPTED_KEY) === "1") return;
    localStorage.setItem(WEB_NOTIF_PROMPTED_KEY, "1");
  } catch {
    // Ignore storage errors
  }
  try {
    void Notification.requestPermission().catch(() => {});
  } catch {
    // Ignore older callback-only browsers
  }
}

export function showWebFocusNotification(opts: {
  title: string;
  body: string;
  tag: string;
  requireInteraction?: boolean;
}): void {
  if (typeof window === "undefined" || isAndroidNative() || isDesktopNative()) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  const showFallback = () => {
    try {
      const n = new Notification(opts.title, {
        body: opts.body,
        tag: opts.tag,
        requireInteraction: Boolean(opts.requireInteraction),
        icon: "/icon-192.png",
        badge: "/icon-192.png"
      });
      n.onclick = () => {
        try {
          window.focus();
          n.close();
        } catch {
          // Ignore focus errors
        }
      };
    } catch {
      // Ignore environments blocking Notification constructor (e.g. Android Chrome requires SW)
    }
  };

  if ("serviceWorker" in navigator && typeof navigator.serviceWorker.getRegistration === "function") {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg?.active && typeof reg.showNotification === "function") {
          return reg.showNotification(opts.title, {
            body: opts.body,
            tag: opts.tag,
            requireInteraction: Boolean(opts.requireInteraction),
            icon: "/icon-192.png",
            badge: "/icon-192.png"
          });
        }
        showFallback();
        return undefined;
      })
      .catch(showFallback);
    return;
  }
  showFallback();
}
