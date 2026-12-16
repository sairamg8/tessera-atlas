import { useState } from "react";
import type { TaskPriority } from "@tessera/core";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import { TodosQuickAdd } from "./TodosQuickAdd";
import { TodoRow } from "./TodoRow";
import { TodosEmptyCard } from "./TodosEmptyCard";
import { TodosHeader } from "./TodosHeader";
import { useTodosData } from "../hooks/useTodosData";
import { type TodoScope, type TodosViewProps } from "./todosViewTypes";

const TODO_PAGE = 50;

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
  // Render in pages: thousands of rows at once cost seconds per scope switch (measured at 5k tasks).
  const [limits, setLimits] = useState<Record<string, number>>({});

  const { counts, scopedItems, scopeTabs, blockedByMap, nextInChainMap, nonEmptyFolders } = useTodosData({
    items,
    tethers,
    todayIso,
    scope,
    search,
    priorityFilter,
    expandedPlanning
  });

  const showSearchInput = searchOpen || search.trim().length > 0;

  return (
    <div className="scroll-view">
      <div className="view-shell todos-shell">
        <TodosHeader
          todayIso={todayIso}
          counts={counts}
          expandedPlanning={expandedPlanning}
          onToggleExpandedPlanning={onToggleExpandedPlanning}
          showSearchInput={showSearchInput}
          search={search}
          setSearch={setSearch}
          setSearchOpen={setSearchOpen}
          scope={scope}
          setScope={setScope}
          scopeTabs={scopeTabs}
          priorityFilter={priorityFilter}
          setPriorityFilter={setPriorityFilter}
          scopedItems={scopedItems}
        />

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
          <TodosEmptyCard
            search={search}
            setSearch={setSearch}
            priorityFilter={priorityFilter}
            setPriorityFilter={setPriorityFilter}
            scope={scope}
          />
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
                      {folderItems.slice(0, limits[folder.key] ?? TODO_PAGE).map((item) => (
                        <TodoRow
                          key={item.id}
                          item={item}
                          scope={scope}
                          activeFocus={activeFocus}
                          expandedPlanning={expandedPlanning}
                          blockedByMap={blockedByMap}
                          nextInChainMap={nextInChainMap}
                          onUpdateItem={onUpdateItem}
                          onSelectItem={onSelectItem}
                          onStartFocus={onStartFocus}
                          onShowToast={onShowToast}
                        />
                      ))}
                      {folderItems.length > (limits[folder.key] ?? TODO_PAGE) && (
                        <button
                          type="button"
                          className="pill-btn todos-show-more"
                          onClick={() =>
                            setLimits((l) => ({ ...l, [folder.key]: (l[folder.key] ?? TODO_PAGE) + TODO_PAGE * 2 }))
                          }
                        >
                          Show {Math.min(TODO_PAGE * 2, folderItems.length - (limits[folder.key] ?? TODO_PAGE))} more
                          ({folderItems.length - (limits[folder.key] ?? TODO_PAGE)} hidden)
                        </button>
                      )}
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
