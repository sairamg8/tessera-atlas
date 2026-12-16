import { Bell, Check, Clock, Link2, Pause, Play } from "lucide-react";
import type { ActiveFocusState, TesseraItem } from "@tessera/core";
import { PRIORITY_FOLDERS, formatDueDateLabel, isItemOverdue } from "@tessera/core";
import { PRIO_CYCLE, PRIO_META, type TodoScope } from "./todosViewTypes";

interface TodoRowProps {
  item: TesseraItem;
  scope: TodoScope;
  activeFocus: ActiveFocusState | null;
  expandedPlanning: boolean;
  blockedByMap: Map<string, TesseraItem[]>;
  nextInChainMap: Map<string, TesseraItem[]>;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
}

export function TodoRow({
  item,
  scope,
  activeFocus,
  expandedPlanning,
  blockedByMap,
  nextInChainMap,
  onUpdateItem,
  onSelectItem,
  onStartFocus,
  onShowToast
}: TodoRowProps) {
  const cyclePriority = (it: TesseraItem) => {
    const cur = it.priority || "medium";
    const idx = PRIO_CYCLE.indexOf(cur);
    const next = PRIO_CYCLE[(idx + 1) % PRIO_CYCLE.length] ?? "medium";
    onUpdateItem(it.id, { priority: next });
  };
  const isDone = item.status === "done";
  const isFocused = activeFocus?.itemId === item.id;
  const isRunning = Boolean(isFocused && activeFocus?.running);
  const prio = PRIO_META.get(item.priority || "medium") ?? PRIORITY_FOLDERS[2]!;
  const dueMeta = formatDueDateLabel(item.dueDate, { completed: isDone });
  const overdue = isItemOverdue(item);
  const blockedBy = blockedByMap.get(item.id) ?? [];
  const nextLinked = nextInChainMap.get(item.id) ?? [];

  return (
      <div key={item.id} className={`todo-card-row ${isDone ? "is-done" : ""} ${isFocused ? "is-focusing" : ""}`}>
        <button
          type="button"
          className={`todo-check-hit ${isDone ? "checked" : ""}`}
          aria-label={isDone ? `Reopen ${item.title}` : `Complete ${item.title}`}
          aria-pressed={isDone}
          onClick={() => {
            const nextStatus = isDone ? "todo" : "done";
            onUpdateItem(item.id, { status: nextStatus });
            if (nextStatus === "done" && expandedPlanning && nextLinked.length > 0) {
              const unlockedTask = nextLinked.find(
                (nt) => (blockedByMap.get(nt.id)?.length ?? 0) <= 1
              );
              if (unlockedTask) {
                onShowToast?.(`Completed ${item.key} — Unlocked ${unlockedTask.key}: ${unlockedTask.title}`, {
                  actionLabel: "Focus Next",
                  onAction: () => onStartFocus(unlockedTask.id)
                });
              }
            }
          }}
        >
          <span className="todo-check-circle" aria-hidden="true">
            {isDone && <Check size={12} strokeWidth={3} />}
          </span>
        </button>

        <div className="todo-card-main" onClick={() => onSelectItem(item.id)}>
          <button
            type="button"
            className="todo-title-btn"
            title={item.title}
            onClick={(e) => {
              e.stopPropagation();
              onSelectItem(item.id);
            }}
          >
            <span className="todo-title-text">{item.title}</span>
          </button>
          <div className="todo-card-meta">
            <span className="key-badge">{item.key}</span>
            <button
              type="button"
              className="todo-prio-pill"
              style={{ ["--prio-color" as string]: prio.color }}
              title="Tap to cycle priority"
              aria-label={`Priority ${prio.label}, tap to change`}
              onClick={(e) => {
                e.stopPropagation();
                cyclePriority(item);
              }}
            >
              {prio.code}
            </button>
            {item.carriedFromDate && !isDone && (
              <span
                className="todo-carried-pill"
                title={`Carried forward from ${item.carriedFromDate}`}
              >
                ↻ Carried
              </span>
            )}
            {(scope !== "today" || overdue) && dueMeta.tone !== "none" && (
              <span className={`todo-due-chip ${overdue ? "is-overdue" : ""}`}>
                {dueMeta.label}
              </span>
            )}
            {item.dueTime && (
              <span className="todo-due-chip" title="Scheduled time">
                <Clock size={10} style={{ marginRight: 3, verticalAlign: "middle" }} />
                {item.dueTime}
                {item.alertBeforeMin != null && (
                  <>
                    {" · "}
                    <Bell size={10} style={{ marginRight: 2, verticalAlign: "middle" }} />
                    {item.alertBeforeMin === 0 ? "0m" : `${item.alertBeforeMin}m`}
                  </>
                )}
              </span>
            )}
            {blockedBy.length > 0 && !isDone && (
              <span
                className="todo-carried-pill"
                title={`Linked in Desk after ${blockedBy.map((b) => b.key).join(", ")}`}
              >
                <Link2 size={10} style={{ marginRight: 3, verticalAlign: "middle" }} />
                After {blockedBy[0]!.key}{blockedBy.length > 1 ? ` +${blockedBy.length - 1}` : ""}
              </span>
            )}
            {nextLinked.length > 0 && !isDone && (
              <span
                className="key-badge"
                title={`Next in Desk sequence: ${nextLinked.map((n) => `${n.key} ${n.title}`).join(", ")}`}
              >
                → {nextLinked[0]!.key}
              </span>
            )}
            {!isDone && item.status !== "todo" && (
              <span className="todo-status-chip" data-status={item.status}>
                {item.status === "inprogress" ? "In Progress" : item.status === "on_hold" ? "On Hold" : item.status}
              </span>
            )}
          </div>
        </div>

        {!isDone && (
          <button
            type="button"
            className={`todo-focus-btn ${isRunning ? "active" : ""}`}
            aria-label={isRunning ? `Pause ${item.key}` : `Start focus on ${item.key}`}
            title={isRunning ? "Pause Focus" : "Start Focus"}
            onClick={() => onStartFocus(item.id)}
          >
            {isRunning ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
          </button>
        )}
      </div>
  );
}
