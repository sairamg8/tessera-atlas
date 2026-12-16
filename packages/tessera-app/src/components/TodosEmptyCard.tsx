import type { TaskPriority } from "@tessera/core";
import { PRIO_META, type TodoScope } from "./todosViewTypes";

interface TodosEmptyCardProps {
  search: string;
  setSearch: (v: string) => void;
  priorityFilter: TaskPriority | "all";
  setPriorityFilter: (p: TaskPriority | "all") => void;
  scope: TodoScope;
}

export function TodosEmptyCard({ search, setSearch, priorityFilter, setPriorityFilter, scope }: TodosEmptyCardProps) {
  return (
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
  );
}
