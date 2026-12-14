import { useMemo, useState } from "react";
import type { ActiveFocusState, CardType, TaskPriority, TaskStatus, TesseraItem, VitalityState } from "@tessera/core";
import { ALL_WORKSPACES_ID, PRIORITY_FOLDERS, toLocalIsoDate } from "@tessera/core";
import { Check, ChevronDown, ChevronRight, Pause, Play, Plus } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";

interface TodosViewProps {
  items: TesseraItem[];
  overdueItems: TesseraItem[];
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  activeFocus: ActiveFocusState | null;
  autoCarryForward: boolean;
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
}

type TodoScope = "today" | "open" | "done";
const SCOPE_TABS: ReadonlyArray<{ id: TodoScope; label: string }> = [
  { id: "today", label: "Today" },
  { id: "open", label: "All Open" },
  { id: "done", label: "Done" }
];

export function TodosView({
  items,
  overdueItems,
  activeWorkspaceId,
  defaultWorkspaceId,
  activeFocus,
  autoCarryForward,
  onRollOverOverdue,
  onCreateInline,
  onUpdateItem,
  onSelectItem,
  onStartFocus
}: TodosViewProps) {
  const dayKey = useLocalDayKey();
  const todayIso = toLocalIsoDate(Date.now());
  const [scope, setScope] = useState<TodoScope>("today");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<TaskPriority, string>>({
    critical: "",
    high: "",
    medium: "",
    low: ""
  });

  const scopedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (item.deletedAt) return false;
      if (scope === "today") {
        if (item.dueDate !== todayIso) return false;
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
  }, [items, scope, search, todayIso, dayKey]);

  const stats = useMemo(() => {
    const todayItems = items.filter((it) => !it.deletedAt && it.dueDate === todayIso);
    return {
      openToday: todayItems.filter((it) => it.status !== "done").length,
      carriedToday: todayItems.filter((it) => it.status !== "done" && Boolean(it.carriedFromDate)).length,
      doneToday: todayItems.filter((it) => it.status === "done").length
    };
  }, [items, todayIso, dayKey]);

  const submitDraft = (priority: TaskPriority) => {
    const title = drafts[priority].trim();
    if (!title) return;
    const targetWs = activeWorkspaceId === ALL_WORKSPACES_ID ? defaultWorkspaceId : activeWorkspaceId;
    onCreateInline(
      {
        title,
        type: "note",
        status: "todo",
        vitality: "spark",
        priority,
        estimatedMin: 25,
        workspaceId: targetWs,
        clusterId: null,
        dueDate: todayIso,
        tags: []
      },
      { autoStart: false }
    );
    setDrafts((prev) => ({ ...prev, [priority]: "" }));
  };

  return (
    <div className="scroll-view">
      <div className="view-shell todos-shell">
        <div className="todos-header-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="todos-scope-tabs" role="tablist" aria-label="Todo Scope">
              {SCOPE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={scope === tab.id}
                  className={`todos-scope-tab ${scope === tab.id ? "active" : ""}`}
                  onClick={() => setScope(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="key-badge">{stats.openToday} open today</span>
            {stats.carriedToday > 0 && (
              <span className="todo-carried-pill">{stats.carriedToday} carried forward</span>
            )}
            <span className="key-badge">{stats.doneToday} done</span>
            {!autoCarryForward && overdueItems.length > 0 && (
              <button type="button" className="pill-btn" onClick={onRollOverOverdue}>
                Carry forward {overdueItems.length} overdue
              </button>
            )}
          </div>

          <div className="todos-header-right">
            <input
              type="search"
              className="todos-search"
              placeholder="Filter todos…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="todos-folder-grid">
          {PRIORITY_FOLDERS.map((folder) => {
            const folderItems = scopedItems
              .filter((it) => (it.priority || "medium") === folder.key)
              .sort((a, b) => {
                const aDone = a.status === "done" ? 1 : 0;
                const bDone = b.status === "done" ? 1 : 0;
                if (aDone !== bDone) return aDone - bDone;
                return b.updatedAt - a.updatedAt;
              });
            const openCount = folderItems.filter((it) => it.status !== "done").length;
            const isCollapsed = Boolean(collapsed[folder.key]);

            return (
              <section key={folder.key} className="todos-folder-card" aria-label={folder.label}>
                <button
                  type="button"
                  className="todos-folder-head"
                  onClick={() => setCollapsed((c) => ({ ...c, [folder.key]: !c[folder.key] }))}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className="todos-folder-dot" style={{ background: folder.color }} />
                    <span>{folder.label}</span>
                  </span>
                  <span className="key-badge">{openCount}</span>
                </button>

                {!isCollapsed && (
                  <>
                    {scope !== "done" && (
                      <div className="todos-quick-add">
                        <Plus size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                        <input
                          type="text"
                          className="todos-quick-input"
                          placeholder={`Add ${folder.code} ${folder.shortLabel} todo…`}
                          value={drafts[folder.key]}
                          onChange={(e) => setDrafts((d) => ({ ...d, [folder.key]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              submitDraft(folder.key);
                            }
                          }}
                        />
                        {drafts[folder.key].trim().length > 0 && (
                          <button type="button" className="pill-btn" onClick={() => submitDraft(folder.key)}>
                            Add
                          </button>
                        )}
                      </div>
                    )}

                    <div className="todos-list">
                      {folderItems.length === 0 ? (
                        <div className="todos-empty">No tasks in {folder.code}</div>
                      ) : (
                        folderItems.map((item) => {
                          const isDone = item.status === "done";
                          const isFocused = activeFocus?.itemId === item.id;
                          const isRunning = Boolean(isFocused && activeFocus?.running);
                          return (
                            <div key={item.id} className={`todo-row ${isDone ? "is-done" : ""}`}>
                              <div className="todo-row-main">
                                <button
                                  type="button"
                                  className={`todo-check-btn ${isDone ? "checked" : ""}`}
                                  aria-label={isDone ? `Reopen ${item.title}` : `Complete ${item.title}`}
                                  onClick={() => onUpdateItem(item.id, { status: isDone ? "todo" : "done" })}
                                >
                                  {isDone && <Check size={13} strokeWidth={3} />}
                                </button>
                                <span className="key-badge" style={{ flexShrink: 0 }}>{item.key}</span>
                                <button
                                  type="button"
                                  className="todo-title-btn"
                                  title={item.title}
                                  onClick={() => onSelectItem(item.id)}
                                >
                                  {item.title}
                                </button>
                                {item.carriedFromDate && !isDone && (
                                  <span
                                    className="todo-carried-pill"
                                    title={`Carried forward from ${item.carriedFromDate}`}
                                  >
                                    Carried
                                  </span>
                                )}
                              </div>

                              <div className="todo-row-actions">
                                <select
                                  aria-label={`Priority for ${item.key}`}
                                  className="todo-prio-select"
                                  value={item.priority || "medium"}
                                  onChange={(e) =>
                                    onUpdateItem(item.id, { priority: e.target.value as TaskPriority })
                                  }
                                >
                                  {PRIORITY_FOLDERS.map((p) => (
                                    <option key={p.key} value={p.key}>
                                      {p.code}
                                    </option>
                                  ))}
                                </select>
                                {!isDone && (
                                  <button
                                    type="button"
                                    className={`icon-btn ${isRunning ? "active" : ""}`}
                                    aria-label={isRunning ? `Pause ${item.key}` : `Start focus on ${item.key}`}
                                    title={isRunning ? "Pause Focus" : "Start Focus"}
                                    onClick={() => onStartFocus(item.id)}
                                  >
                                    {isRunning ? <Pause size={13} /> : <Play size={13} />}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
