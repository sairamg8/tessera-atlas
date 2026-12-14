import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Check, Paperclip, Play } from "lucide-react";
import { PRIORITY_FOLDERS, formatDueDateLabel, formatFocusDisplay, getTimeBucketLabel, type ActiveFocusState, type TaskPriority, type TesseraItem, type Workspace } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import type { TableGroup } from "./DesktopTableRows";
import { triggerHaptic } from "../services/nativeBridge";

const PRIO_META = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p]));
const PRIO_CYCLE: TaskPriority[] = ["critical", "high", "medium", "low"];

interface MobileTableCardsProps {
  grouped: TableGroup[];
  empty: boolean;
  isAllWs: boolean;
  wsMap: Map<string, Workspace>;
  statusOptions: Array<{ key: string; label: string }>;
  activeFocus: ActiveFocusState | null;
  onSelectItem: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onStartFocus: (id: string) => void;
  onClearFilters?: () => void;
}

type CompletionPhase = "completing" | "collapsing";

export function MobileTableCards({
  grouped,
  empty,
  isAllWs,
  wsMap,
  statusOptions,
  activeFocus,
  onSelectItem,
  onUpdateItem,
  onStartFocus,
  onClearFilters
}: MobileTableCardsProps) {
  useLocalDayKey();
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

  const statusLabelMap = new Map(statusOptions.map((opt) => [opt.key, opt.label]));

  return (
    <>
      {grouped.map((g, gIdx) => (
        <Fragment key={g.label ?? `m_grp_${gIdx}`}>
          {g.label && (
            <div className="mobile-group-header">
              {g.label} ({g.rows.length})
            </div>
          )}
          {g.rows.map((item) => {
            const ws = wsMap.get(item.workspaceId);
            const isFocusing = activeFocus?.itemId === item.id;
            const isDone = item.status === "done";
            const dueMeta = formatDueDateLabel(item.dueDate, { completed: isDone });
            const isOverdue = dueMeta.tone === "overdue" && !isDone;
            const phase = completionMap[item.id];
            const isCompleting = phase === "completing" || phase === "collapsing";
            const checked = isDone || isCompleting;
            const activeStatusLabel =
              !isDone && item.status !== "todo"
                ? (statusLabelMap.get(item.status) ?? item.status)
                : null;
            const excerpt =
              item.type === "checklist"
                ? (item.items?.length
                    ? `${item.items.filter((i) => i.done).length}/${item.items.length} subtasks`
                    : "")
                : item.body.replace(/\s+/g, " ").trim().slice(0, 110);
            const attachmentCount = item.attachments?.length ?? 0;
            const dateLabel =
              dueMeta.tone !== "none"
                ? dueMeta.label
                : getTimeBucketLabel(item.updatedAt || item.createdAt);

            return (
              <div
                key={item.id}
                className={`mobile-card-collapse-wrap ${phase === "collapsing" ? "is-collapsing" : ""}`}
              >
                <div className="mobile-card-collapse-inner">
                  <div className="mobile-swipe-slot" data-swiping={isCompleting ? "true" : undefined}>
                    <div className="mobile-swipe-complete-bg" aria-hidden="true">
                      <Check size={16} />
                      <span>Complete</span>
                    </div>
                    <article
                      ref={(el) => {
                        cardRefs.current[item.id] = el;
                      }}
                      className={`mobile-note-card ${isDone ? "is-done" : ""} ${isCompleting ? "is-completing" : ""} ${isFocusing ? "is-focusing" : ""} ${isOverdue ? "is-overdue" : ""}`}
                      onPointerDown={(e) => handleCardPointerDown(e, item)}
                      onPointerMove={handleCardPointerMove}
                      onPointerUp={handleCardPointerEnd}
                      onPointerCancel={handleCardPointerEnd}
                      onClick={() => {
                        if (suppressClickRef.current === item.id || isCompleting) return;
                        onSelectItem(item.id);
                      }}
                    >
                      <button
                        type="button"
                        className={`mobile-status-check ${checked ? "is-checked" : ""}`}
                        data-status={isCompleting ? "done" : item.status}
                        aria-label={isDone ? `Mark ${item.title || item.key} as To Do` : `Complete ${item.title || item.key}`}
                        aria-pressed={checked}
                        disabled={isCompleting}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isDone) {
                            triggerHaptic("tick");
                            onUpdateItem(item.id, { status: "todo" });
                          } else {
                            triggerCompleteFlow(item.id);
                          }
                        }}
                      >
                        <span className="mobile-status-ring" aria-hidden="true">
                          {checked && (
                            <svg className="mobile-check-svg" viewBox="0 0 18 18" width="13" height="13">
                              <path
                                className="mobile-check-path"
                                d="M3.5 9.5L7.2 13.2L14.5 5.2"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          )}
                        </span>
                      </button>

                      <div className="mobile-note-main">
                        <button
                          type="button"
                          className="mobile-note-title"
                          style={{ border: "none", background: "transparent", padding: 0, textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (suppressClickRef.current === item.id || isCompleting) return;
                            onSelectItem(item.id);
                          }}
                        >
                          {item.title || "Untitled"}
                        </button>
                        {excerpt && <div className="mobile-note-excerpt">{excerpt}</div>}
                        <div className="mobile-note-meta">
                          <span className="mobile-meta-key">{item.key}</span>
                          {(() => {
                            const prio = PRIO_META.get(item.priority || "medium") ?? PRIORITY_FOLDERS[2]!;
                            return (
                              <>
                                <span className="mobile-meta-dot" aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  className="todo-prio-pill"
                                  style={{ ["--prio-color" as string]: prio.color }}
                                  aria-label={`Priority ${prio.label}, tap to change`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const idx = PRIO_CYCLE.indexOf(item.priority || "medium");
                                    const next = PRIO_CYCLE[(idx + 1) % PRIO_CYCLE.length] ?? "medium";
                                    onUpdateItem(item.id, { priority: next });
                                  }}
                                >
                                  {prio.code}
                                </button>
                              </>
                            );
                          })()}
                          {item.carriedFromDate && !isDone && (
                            <>
                              <span className="mobile-meta-dot" aria-hidden="true">·</span>
                              <span className="todo-carried-pill" title={`Carried forward from ${item.carriedFromDate}`}>
                                ↻ Carried
                              </span>
                            </>
                          )}
                          {isAllWs && (
                            <>
                              <span className="mobile-meta-dot" aria-hidden="true">·</span>
                              <span>{ws ? ws.name : "Workspace"}</span>
                            </>
                          )}
                          {activeStatusLabel && (
                            <>
                              <span className="mobile-meta-dot" aria-hidden="true">·</span>
                              <span className="mobile-meta-status" data-status={item.status}>
                                {activeStatusLabel}
                              </span>
                            </>
                          )}
                          <span className="mobile-meta-dot" aria-hidden="true">·</span>
                          <span className={isOverdue ? "mobile-meta-overdue" : dueMeta.tone === "today" ? "mobile-meta-today" : undefined}>
                            {dateLabel}
                          </span>
                          {attachmentCount > 0 && (
                            <>
                              <span className="mobile-meta-dot" aria-hidden="true">·</span>
                              <span className="mobile-meta-attach">
                                <Paperclip size={11} />
                                {attachmentCount}
                              </span>
                            </>
                          )}
                          {item.tags.slice(0, 2).map((t) => (
                            <Fragment key={t}>
                              <span className="mobile-meta-dot" aria-hidden="true">·</span>
                              <span className="mobile-meta-tag">#{t}</span>
                            </Fragment>
                          ))}
                        </div>
                      </div>

                      {(isFocusing || !isDone) && (
                        <div className="mobile-note-action">
                          <button
                            type="button"
                            disabled={isCompleting}
                            className={`mobile-focus-chip ${isFocusing && activeFocus ? (activeFocus.isOvertime ? "overtime" : activeFocus.running ? "running" : "paused") : ""}`}
                            aria-label={isFocusing ? `Manage focus for ${item.title || item.key}` : `Start ${item.estimatedMin || 25} minute focus on ${item.title || item.key}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartFocus(item.id);
                            }}
                          >
                            {isFocusing && activeFocus ? (
                              <span>{`${activeFocus.running ? "⏱" : "⏸"} ${formatFocusDisplay(activeFocus)}`}</span>
                            ) : (
                              <>
                                <Play size={11} fill="currentColor" />
                                <span>{item.estimatedMin || 25}m</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </article>
                  </div>
                </div>
              </div>
            );
          })}
        </Fragment>
      ))}

      {empty && (
        <div className="mobile-note-card mobile-empty-card" style={{ flexDirection: "column", gap: 10, alignItems: "center" }}>
          <span>No notes match the current workspace or filter.</span>
          {onClearFilters && (
            <button type="button" className="pill-btn" onClick={onClearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}
    </>
  );
}
