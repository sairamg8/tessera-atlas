import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { TesseraItem } from "@tessera/core";
import type { TableGroup } from "../components/DesktopTableRows";
import { triggerHaptic } from "../services/nativeBridge";

export type CompletionPhase = "completing" | "collapsing";

interface Args {
  grouped: TableGroup[];
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
}

/** Swipe-right-to-complete gesture, completion animation phases and timer cleanup for mobile task cards. */
export function useSwipeToComplete({ grouped, onUpdateItem }: Args) {
  const [completionMap, setCompletionMap] = useState<Record<string, CompletionPhase>>({});
  const itemTimersRef = useRef<Map<string, number[]>>(new Map());
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const swipeRef = useRef<{
    itemId: string;
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    width: number;
    active: boolean;
    lockedVertical: boolean;
    thresholdHapticFired: boolean;
    dx: number;
  } | null>(null);
  const suppressClickRef = useRef<string | null>(null);
  const swipeResetTimersRef = useRef<Map<string, number>>(new Map());

  const clearSwipeResetTimer = useCallback((itemId: string) => {
    const t = swipeResetTimersRef.current.get(itemId);
    if (t !== undefined) {
      window.clearTimeout(t);
      swipeResetTimersRef.current.delete(itemId);
    }
  }, []);

  const scheduleSwipeClear = useCallback(
    (itemId: string, card: HTMLElement) => {
      clearSwipeResetTimer(itemId);
      const t = window.setTimeout(() => {
        swipeResetTimersRef.current.delete(itemId);
        card.closest(".mobile-swipe-slot")?.removeAttribute("data-swiping");
      }, 280);
      swipeResetTimersRef.current.set(itemId, t);
    },
    [clearSwipeResetTimer]
  );

  const clearItemTimers = useCallback((itemId: string) => {
    const timers = itemTimersRef.current.get(itemId);
    if (!timers) return;
    timers.forEach((id) => window.clearTimeout(id));
    itemTimersRef.current.delete(itemId);
  }, []);

  useEffect(() => {
    return () => {
      itemTimersRef.current.forEach((timers) => timers.forEach((id) => window.clearTimeout(id)));
      itemTimersRef.current.clear();
      swipeResetTimersRef.current.forEach((id) => window.clearTimeout(id));
      swipeResetTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const rowById = new Map(grouped.flatMap((g) => g.rows.map((r) => [r.id, r])));
    setCompletionMap((prev) => {
      let changed = false;
      const next: Record<string, CompletionPhase> = {};
      for (const [id, phase] of Object.entries(prev)) {
        const row = rowById.get(id);
        if (row && row.status !== "done") {
          next[id] = phase;
        } else if (!row) {
          // Keep in-flight timer intact if list refreshed briefly, or clean up only when marked done
          if (itemTimersRef.current.has(id)) {
            next[id] = phase;
          } else {
            changed = true;
          }
        } else {
          clearItemTimers(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [grouped, clearItemTimers]);

  const resetSwipeCard = useCallback((swipe: NonNullable<typeof swipeRef.current>) => {
    const card = cardRefs.current[swipe.itemId];
    if (!card) return;
    try {
      if (card.hasPointerCapture(swipe.pointerId)) {
        card.releasePointerCapture(swipe.pointerId);
      }
    } catch {
      // Ignore
    }
    card.removeAttribute("data-swipe-ready");
    card.style.transition = "transform 280ms var(--ease-standard-spatial)";
    card.style.transform = "translate3d(0, 0, 0)";
    scheduleSwipeClear(swipe.itemId, card);
  }, [scheduleSwipeClear]);

  const triggerCompleteFlow = useCallback(
    (itemId: string) => {
      if (itemTimersRef.current.has(itemId) || completionMap[itemId]) return;
      triggerHaptic("confirm");
      setCompletionMap((prev) => ({ ...prev, [itemId]: "completing" }));

      // 180ms checkmark draw + 140ms dim/strike before committing done (no 0fr snap-back since done stays listed)
      const commitTimer = window.setTimeout(() => {
        itemTimersRef.current.delete(itemId);
        onUpdateItem(itemId, { status: "done" });
        setCompletionMap((prev) => {
          const next = { ...prev };
          delete next[itemId];
          return next;
        });
      }, 320);

      itemTimersRef.current.set(itemId, [commitTimer]);
    },
    [completionMap, onUpdateItem]
  );

  const handleCardPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, item: TesseraItem) => {
      if (item.status === "done" || completionMap[item.id]) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, select, input, a")) return;
      const card = cardRefs.current[item.id];
      if (!card) return;
      if (swipeRef.current) {
        resetSwipeCard(swipeRef.current);
        swipeRef.current = null;
      }
      clearSwipeResetTimer(item.id);
      swipeRef.current = {
        itemId: item.id,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: performance.now(),
        width: Math.max(200, card.getBoundingClientRect().width),
        active: false,
        lockedVertical: false,
        thresholdHapticFired: false,
        dx: 0
      };
    },
    [clearSwipeResetTimer, completionMap, resetSwipeCard]
  );

  const handleCardPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== e.pointerId || swipe.lockedVertical) return;
    const card = cardRefs.current[swipe.itemId];
    if (!card) return;

    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;

    if (!swipe.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        swipe.lockedVertical = true;
        return;
      }
      if (dx > 10 && dx > Math.abs(dy) * 1.2) {
        swipe.active = true;
        card.style.transition = "none";
        card.closest(".mobile-swipe-slot")?.setAttribute("data-swiping", "true");
        try {
          card.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      } else {
        return;
      }
    }

    const clampedDx = Math.max(0, Math.min(swipe.width * 0.65, dx));
    swipe.dx = clampedDx;
    card.style.transform = `translate3d(${clampedDx}px, 0, 0)`;

    const dt = Math.max(1, performance.now() - swipe.startTime);
    const velocityX = clampedDx / dt;
    const crossedThreshold = clampedDx >= swipe.width * 0.35 || (clampedDx > 36 && velocityX > 0.35);
    if (crossedThreshold && !swipe.thresholdHapticFired) {
      swipe.thresholdHapticFired = true;
      triggerHaptic("tick");
      card.setAttribute("data-swipe-ready", "true");
    } else if (!crossedThreshold && swipe.thresholdHapticFired) {
      swipe.thresholdHapticFired = false;
      card.removeAttribute("data-swipe-ready");
    }
  }, []);

  const handleCardPointerEnd = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const swipe = swipeRef.current;
      if (!swipe || swipe.pointerId !== e.pointerId) return;
      swipeRef.current = null;
      const card = cardRefs.current[swipe.itemId];
      if (!card || !swipe.active) return;

      try {
        if (card.hasPointerCapture(e.pointerId)) {
          card.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      const dt = Math.max(1, performance.now() - swipe.startTime);
      const velocityX = swipe.dx / dt;
      const shouldComplete =
        e.type !== "pointercancel" &&
        (swipe.dx >= swipe.width * 0.35 || (swipe.dx > 36 && velocityX > 0.35));

      suppressClickRef.current = swipe.itemId;
      window.setTimeout(() => {
        if (suppressClickRef.current === swipe.itemId) suppressClickRef.current = null;
      }, 160);

      card.removeAttribute("data-swipe-ready");
      card.style.transition = "transform 280ms var(--ease-standard-spatial)";
      card.style.transform = "translate3d(0, 0, 0)";

      if (shouldComplete) {
        triggerCompleteFlow(swipe.itemId);
      } else {
        scheduleSwipeClear(swipe.itemId, card);
      }
    },
    [scheduleSwipeClear, triggerCompleteFlow]
  );

  return {
    completionMap,
    cardRefs,
    suppressClickRef,
    triggerCompleteFlow,
    handleCardPointerDown,
    handleCardPointerMove,
    handleCardPointerEnd
  };
}
