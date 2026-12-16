import { Fragment } from "react";
import { Check, Paperclip, Play } from "lucide-react";
import { PRIORITY_FOLDERS, formatDueDateLabel, formatFocusDisplay, getTimeBucketLabel, type ActiveFocusState, type TaskPriority, type TesseraItem, type Workspace } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import type { TableGroup } from "./DesktopTableRows";
import { useSwipeToComplete } from "../hooks/useSwipeToComplete";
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
  const {
    completionMap,
    cardRefs,
    suppressClickRef,
    triggerCompleteFlow,
    handleCardPointerDown,
    handleCardPointerMove,
    handleCardPointerEnd
  } = useSwipeToComplete({ grouped, onUpdateItem });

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
