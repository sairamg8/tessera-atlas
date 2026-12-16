import { GitBranch, Search, X } from "lucide-react";
import type { TaskPriority, TesseraItem } from "@tessera/core";
import { PRIORITY_FOLDERS } from "@tessera/core";
import { formatHeadingDate, type TodoScope } from "./todosViewTypes";

interface TodosHeaderProps {
  todayIso: string;
  counts: { openToday: number; carriedToday: number };
  expandedPlanning: boolean;
  onToggleExpandedPlanning?: () => void;
  showSearchInput: boolean;
  search: string;
  setSearch: (v: string) => void;
  setSearchOpen: (v: boolean) => void;
  scope: TodoScope;
  setScope: (s: TodoScope) => void;
  scopeTabs: Array<{ id: TodoScope; label: string; count: number }>;
  priorityFilter: TaskPriority | "all";
  setPriorityFilter: (p: TaskPriority | "all") => void;
  scopedItems: TesseraItem[];
}

export function TodosHeader({
  todayIso,
  counts,
  expandedPlanning,
  onToggleExpandedPlanning,
  showSearchInput,
  search,
  setSearch,
  setSearchOpen,
  scope,
  setScope,
  scopeTabs,
  priorityFilter,
  setPriorityFilter,
  scopedItems
}: TodosHeaderProps) {
  return (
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
            <span>{expandedPlanning ? "Linking on" : "Linking"}</span>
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

    <div className="todos-filter-row">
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
          {tab.count > 0 && <span className="todos-scope-count">{tab.count}</span>}
        </button>
      ))}
    </div>

    {(scopedItems.length > 0 || priorityFilter !== "all") && (
    <div className="todos-scope-tabs" role="tablist" aria-label="Priority Filter">
      <button
        type="button"
        role="tab"
        aria-selected={priorityFilter === "all"}
        className={`todos-scope-tab ${priorityFilter === "all" ? "active" : ""}`}
        onClick={() => setPriorityFilter("all")}
      >
        <span>All</span>
        {scopedItems.length > 0 && <span className="todos-scope-count">{scopedItems.length}</span>}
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
            {pCount > 0 && <span className="todos-scope-count">{pCount}</span>}
          </button>
        );
      })}
    </div>
    )}
    </div>
  </div>
  );
}
