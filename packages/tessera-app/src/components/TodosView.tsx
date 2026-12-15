import { useMemo, useState } from "react";
import type { ActiveFocusState, CardType, TaskPriority, TaskStatus, TesseraItem, Tether, VitalityState, Workspace } from "@tessera/core";
import { PRIORITY_FOLDERS, formatDueDateLabel, isItemOverdue } from "@tessera/core";
import { Bell, Check, ChevronDown, ChevronRight, Clock, GitBranch, Link2, Pause, Play, RotateCcw, Search, X } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";
import { TodosQuickAdd } from "./TodosQuickAdd";

interface TodosViewProps {
  items: TesseraItem[];
  tethers?: Tether[];
  overdueItems: TesseraItem[];
  workspaces?: Workspace[];
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  activeFocus: ActiveFocusState | null;
  autoCarryForward: boolean;
  expandedPlanning?: boolean;
  onToggleExpandedPlanning?: () => void;
  onRollOverOverdue: () => void;
  onCreateInline: (
    payload: {
      title: string;
      type: CardType;
      status: TaskStatus;
      vitality: VitalityState;
      priority: TaskPriority;
      estimatedMin: number;
      workspaceId: string;
      clusterId: string | null;
      dueDate: string;
      tags: string[];
    },
    opts?: CommitNewItemOptions
  ) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
}

type TodoScope = "today" | "upcoming" | "open" | "done";

const PRIO_META = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p]));
const PRIO_CYCLE: TaskPriority[] = ["critical", "high", "medium", "low"];

function formatHeadingDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
}

export function TodosView({
  items,
  tethers = [],
  overdueItems,
  workspaces = [],
  activeWorkspaceId,
  defaultWorkspaceId,
  activeFocus,
  autoCarryForward,
  expandedPlanning = false,
  onToggleExpandedPlanning,
  onRollOverOverdue,
  onCreateInline,
  onUpdateItem,
  onSelectItem,
  onStartFocus,
  onShowToast
}: TodosViewProps) {
  const todayIso = useLocalDayKey();
  const [scope, setScope] = useState<TodoScope>("today");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "all">("all");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const counts = useMemo(() => {
    const live = items.filter((it) => !it.deletedAt);
    const todayOpen = live.filter((it) => it.dueDate === todayIso && it.status !== "done");
    return {
      today: live.filter((it) => it.dueDate === todayIso).length,
      openToday: todayOpen.length,
      carriedToday: todayOpen.filter((it) => Boolean(it.carriedFromDate)).length,
      upcoming: live.filter((it) => it.status !== "done" && Boolean(it.dueDate && it.dueDate > todayIso)).length,
      open: live.filter((it) => it.status !== "done").length,
      done: live.filter((it) => it.status === "done").length
    };
  }, [items, todayIso]);

  const scopedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (item.deletedAt) return false;
      if (scope === "today") {
        if (item.dueDate !== todayIso) return false;
      } else if (scope === "upcoming") {
        if (item.status === "done" || !item.dueDate || item.dueDate <= todayIso) return false;
      } else if (scope === "open") {
        if (item.status === "done") return false;
      } else if (scope === "done") {
        if (item.status !== "done") return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [items, scope, search, todayIso]);

  const scopeTabs: Array<{ id: TodoScope; label: string; count: number }> = [
    { id: "today", label: "Today", count: counts.today },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming },
    { id: "open", label: "All Open", count: counts.open },
    { id: "done", label: "Done", count: counts.done }
  ];

  const { blockedByMap, nextInChainMap } = useMemo(() => {
    const blocked = new Map<string, TesseraItem[]>();
    const nextMap = new Map<string, TesseraItem[]>();
    if (!expandedPlanning || tethers.length === 0) {
      return { blockedByMap: blocked, nextInChainMap: nextMap };
    }
    const byId = new Map(items.filter((i) => !i.deletedAt).map((i) => [i.id, i]));
    for (const t of tethers) {
      if (t.deletedAt) continue;
      const fromItem = byId.get(t.from);
      const toItem = byId.get(t.to);
      if (!fromItem || !toItem) continue;
      if (fromItem.status !== "done") {
        const list = blocked.get(toItem.id) ?? [];
        list.push(fromItem);
        blocked.set(toItem.id, list);
      }
      if (toItem.status !== "done") {
        const nextList = nextMap.get(fromItem.id) ?? [];
        nextList.push(toItem);
        nextMap.set(fromItem.id, nextList);
      }
    }
    return { blockedByMap: blocked, nextInChainMap: nextMap };
  }, [expandedPlanning, tethers, items]);

  const nonEmptyFolders = useMemo(() => {
    return PRIORITY_FOLDERS.filter((folder) => priorityFilter === "all" || folder.key === priorityFilter)
      .map((folder) => {
        const folderItems = scopedItems
          .filter((it) => (it.priority || "medium") === folder.key)
          .sort((a, b) => {
            const aDone = a.status === "done" ? 1 : 0;
            const bDone = b.status === "done" ? 1 : 0;
            if (aDone !== bDone) return aDone - bDone;
            return b.updatedAt - a.updatedAt;
          });
        return { folder, folderItems };
      })
      .filter((entry) => entry.folderItems.length > 0);
  }, [scopedItems, priorityFilter]);

  const cyclePriority = (item: TesseraItem) => {
    const cur = item.priority || "medium";
    const idx = PRIO_CYCLE.indexOf(cur);
    const next = PRIO_CYCLE[(idx + 1) % PRIO_CYCLE.length] ?? "medium";
    onUpdateItem(item.id, { priority: next });
  };

  const showSearchInput = searchOpen || search.trim().length > 0;

  return (
    <div className="scroll-view">
      <div className="view-shell todos-shell">
        <div className="todos-header-bar">
          <div className="todos-header-top">
            <div className="todos-day-title-group">
              <h2 className="todos-day-heading">{formatHeadingDate(todayIso)}</h2>
              <span className="key-badge">{counts.openToday} open</span>
              {counts.carriedToday > 0 && (
                <span className="todo-carried-pill" title="Tasks carried forward from earlier days">
                  ↻ {counts.carriedToday} carried
                </span>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {onToggleExpandedPlanning && (
                <button
                  type="button"
                  className={`pill-btn ${expandedPlanning ? "is-on" : ""}`}
                  style={{ fontSize: "var(--text-micro)", padding: "3px 9px" }}
                  onClick={onToggleExpandedPlanning}
                  title="Enable Desk & sequence linking in Todos"
                >
                  <GitBranch size={12} />
                  <span>{expandedPlanning ? "Expanded: On" : "Expanded: Off"}</span>
                </button>
              )}
              <button
                type="button"
                className={`icon-btn todos-search-toggle ${showSearchInput ? "active" : ""}`}
              aria-label={showSearchInput ? "Close search" : "Search todos"}
              onClick={() => {
                if (showSearchInput) {
                  setSearch("");
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                }
              }}
            >
              {showSearchInput ? <X size={15} /> : <Search size={15} />}
            </button>
            </div>
          </div>

          {showSearchInput && (
            <div className="todos-search-row">
              <Search size={14} color="var(--text-muted)" />
              <input
                type="search"
                autoFocus
                className="todos-search"
                placeholder="Filter by title, TES key, or #tag…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="tab-del-x" aria-label="Clear search" onClick={() => setSearch("")}>
                  <X size={14} />
                </button>
              )}
            </div>
          )}

          <div className="todos-scope-tabs" role="tablist" aria-label="Todo Scope">
            {scopeTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={scope === tab.id}
                className={`todos-scope-tab ${scope === tab.id ? "active" : ""}`}
                onClick={() => setScope(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="todos-scope-count">{tab.count}</span>
              </button>
            ))}
          </div>

          <div className="todos-scope-tabs" role="tablist" aria-label="Priority Filter" style={{ marginTop: 6 }}>
            <button
              type="button"
              role="tab"
              aria-selected={priorityFilter === "all"}
              className={`todos-scope-tab ${priorityFilter === "all" ? "active" : ""}`}
              onClick={() => setPriorityFilter("all")}
            >
              <span>All</span>
              <span className="todos-scope-count">{scopedItems.length}</span>
            </button>
            {PRIORITY_FOLDERS.map((folder) => {
              const pCount = scopedItems.filter((it) => (it.priority || "medium") === folder.key).length;
              return (
                <button
                  key={folder.key}
                  type="button"
                  role="tab"
                  aria-selected={priorityFilter === folder.key}
                  className={`todos-scope-tab ${priorityFilter === folder.key ? "active" : ""}`}
                  onClick={() => setPriorityFilter(folder.key)}
                >
                  <span>{folder.code}</span>
                  <span className="todos-scope-count">{pCount}</span>
                </button>
              );
            })}
          </div>
        </div>

        {scope !== "done" && (
          <TodosQuickAdd
            todayIso={todayIso}
            scope={scope}
            activeWorkspaceId={activeWorkspaceId}
            defaultWorkspaceId={defaultWorkspaceId}
            workspaces={workspaces}
            onSwitchScope={(next) => setScope(next)}
            onShowToast={onShowToast}
            onCreateInline={onCreateInline}
          />
        )}

        {scope === "today" && !autoCarryForward && overdueItems.length > 0 && (
          <div className="todos-carryover-callout" role="region" aria-label="Overdue tasks">
            <div className="todos-carryover-info">
              <RotateCcw size={15} color="var(--spark)" />
              <span>
                <strong>{overdueItems.length}</strong> unfinished {overdueItems.length === 1 ? "task" : "tasks"} from earlier days
              </span>
            </div>
            <button type="button" className="pill-btn todos-carryover-btn" onClick={onRollOverOverdue}>
              Carry forward to Today
            </button>
          </div>
        )}

        {nonEmptyFolders.length === 0 ? (
          <div className="todos-empty-card">
            <div className="todos-empty-title">
              {search.trim()
                ? `No tasks matched "${search.trim()}"`
                : priorityFilter !== "all"
                  ? `No ${PRIO_META.get(priorityFilter)?.code ?? ""} tasks in this view`
                  : scope === "today"
                    ? "Nothing queued for Today yet"
                    : scope === "upcoming"
                      ? "No upcoming scheduled tasks"
                      : scope === "done"
                        ? "No completed tasks yet"
                        : "All caught up — zero open tasks"}
            </div>
            <div className="todos-empty-sub">
              {search.trim()
                ? "Try clearing your filter or switching tabs."
                : priorityFilter !== "all"
                  ? "Switch back to All or pick another priority."
                  : scope === "today"
                    ? "Add a priority task above to focus on today."
                    : "Tasks you create or schedule will appear here grouped by priority."}
            </div>
            {(search.trim() || priorityFilter !== "all") && (
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                {priorityFilter !== "all" && (
                  <button type="button" className="pill-btn" onClick={() => setPriorityFilter("all")}>
                    Show All Priorities
                  </button>
                )}
                {search.trim() && (
                  <button type="button" className="pill-btn" onClick={() => setSearch("")}>
                    Clear search
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="todos-folder-grid">
            {nonEmptyFolders.map(({ folder, folderItems }) => {
              const openCount = folderItems.filter((it) => it.status !== "done").length;
              const badgeCount =
                scope === "done"
                  ? `${folderItems.length}`
                  : openCount < folderItems.length
                    ? `${openCount}/${folderItems.length}`
                    : `${openCount}`;
              const isCollapsed = Boolean(collapsed[folder.key]);

              return (
                <section key={folder.key} className="todos-folder-card" aria-label={folder.label}>
                  <button
                    type="button"
                    className="todos-folder-head"
                    aria-expanded={!isCollapsed}
                    onClick={() => setCollapsed((c) => ({ ...c, [folder.key]: !c[folder.key] }))}
                  >
                    <span className="todos-folder-head-left">
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      <span className="todos-folder-dot" style={{ background: folder.color }} />
                      <span>{folder.label}</span>
                    </span>
                    <span className="key-badge">{badgeCount}</span>
                  </button>

                  {!isCollapsed && (
                    <div className="todos-list">
                      {folderItems.map((item) => {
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
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
