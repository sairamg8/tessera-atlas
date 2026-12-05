import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

interface UseSheetSwipeDismissOptions {
  onDismiss: () => void;
  thresholdPx?: number;
  velocityThresholdPxMs?: number;
}

/**
 * Provides 1:1 pointer drag-to-dismiss tracking on slide-up bottom sheets.
 * Disables CSS transitions during active drag so motion tracks at 60/120Hz,
 * then either exits smoothly or snaps back on pointer release.
 */
export function useSheetSwipeDismiss({
  onDismiss,
  thresholdPx = 96,
  velocityThresholdPxMs = 0.35
}: UseSheetSwipeDismissOptions) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const dismissTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    prevY: number;
    prevTime: number;
    lastY: number;
    lastTime: number;
    dragging: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, []);

  const resetSheetStyle = useCallback((animate: boolean) => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 320ms var(--ease-default-spatial)" : "";
    el.style.transform = "translate3d(0, 0, 0)";
    el.style.opacity = "";
  }, []);

  const releaseCapture = (el: HTMLDivElement, pointerId: number) => {
    try {
      if (el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (dismissTimerRef.current !== null) return;
    const el = sheetRef.current;
    if (!el) return;
    // Allow dragging from anywhere when scrolled to top, or from the drag handle.
    const target = e.target as HTMLElement | null;
    const isHandle = Boolean(target?.closest(".android-sheet-handle, .android-sheet-title"));
    if (!isHandle && el.scrollTop > 2) return;
    const interactive = target?.closest("button, input, select, textarea, a");
    if (interactive) return;

    const now = performance.now();
    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      prevY: e.clientY,
      prevTime: now,
      lastY: e.clientY,
      lastTime: now,
      dragging: false
    };
  }, []);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const el = sheetRef.current;
    if (!drag || !el || drag.pointerId !== e.pointerId) return;

    const now = performance.now();
    const dy = e.clientY - drag.startY;
    if (dy <= 0) {
      if (drag.dragging) {
        if (now - drag.lastTime >= 8) {
          drag.prevY = drag.lastY;
          drag.prevTime = drag.lastTime;
        }
        drag.lastY = e.clientY;
        drag.lastTime = now;
        el.style.transform = "translate3d(0, 0, 0)";
      }
      return;
    }

    if (!drag.dragging && dy > 6) {
      if (el.scrollTop > 2) {
        dragStateRef.current = null;
        return;
      }
      drag.dragging = true;
      el.style.transition = "none";
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }

    if (drag.dragging) {
      if (now - drag.lastTime >= 8) {
        drag.prevY = drag.lastY;
        drag.prevTime = drag.lastTime;
      }
      drag.lastY = e.clientY;
      drag.lastTime = now;
      el.style.transform = `translate3d(0, ${dy}px, 0)`;
    }
  }, []);

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      const el = sheetRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragStateRef.current = null;
      if (!el || !drag.dragging) return;

      releaseCapture(el, e.pointerId);

      const now = performance.now();
      const dy = Math.max(0, e.clientY - drag.startY);
      const refTime = now - drag.lastTime <= 80 && drag.prevTime < drag.lastTime ? drag.prevTime : drag.lastTime;
      const refY = refTime === drag.prevTime ? drag.prevY : drag.lastY;
      const dt = Math.max(1, now - refTime);
      const recentVelocityY = (e.clientY - refY) / dt;

      const flickedUp = recentVelocityY < -0.25;
      if (!flickedUp && (dy >= thresholdPx || recentVelocityY >= velocityThresholdPxMs)) {
        el.style.transition = "transform 180ms var(--ease-exit), opacity 180ms var(--ease-exit)";
        el.style.transform = "translate3d(0, 100%, 0)";
        el.style.opacity = "0";
        if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = window.setTimeout(() => {
          dismissTimerRef.current = null;
          onDismissRef.current();
        }, 160);
      } else {
        resetSheetStyle(true);
      }
    },
    [resetSheetStyle, thresholdPx, velocityThresholdPxMs]
  );

  const cancelDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      const el = sheetRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragStateRef.current = null;
      if (!el || !drag.dragging) return;
      releaseCapture(el, e.pointerId);
      resetSheetStyle(true);
    },
    [resetSheetStyle]
  );

  return {
    sheetRef,
    sheetSwipeHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: cancelDrag
    }
  };
}
