import type { Dispatch, SetStateAction } from "react";
import type { TasksSubView } from "@tessera/core";
import { CheckSquare, Columns3, Table2 } from "lucide-react";
import { BoardPanel } from "./BoardPanel";
import { TablePanel } from "./TablePanel";
import { TodosView } from "./TodosView";

type TablePanelProps = Parameters<typeof TablePanel>[0];
type BoardPanelProps = Parameters<typeof BoardPanel>[0];

export interface TasksHubProps extends TablePanelProps, BoardPanelProps {
  workspaceItems: BoardPanelProps["filteredItems"];
  setPrefs: Dispatch<SetStateAction<TablePanelProps["prefs"]>>;
}

const SUB_MODES: Array<{ key: TasksSubView; label: string; icon: typeof CheckSquare }> = [
  { key: "todos", label: "Todos", icon: CheckSquare },
  { key: "table", label: "List", icon: Table2 },
  { key: "board", label: "Board", icon: Columns3 }
];

export function TasksHub(props: TasksHubProps) {
  const {
    prefs,
    setPrefs,
    snapshot,
    workspaceItems,
    overdueItems,
    activeFocus,
    showToast,
    commitNewItem,
    applyItemUpdateWithWip,
    openItemInZen,
    handleStartFocus,
    handleRollOverOverdue
  } = props;

  const mode: TasksSubView = prefs.tasksMode ?? "todos";

  return (
    <div className="tasks-hub">
      <div className="tasks-hub-bar">
        <div className="tasks-sub-tabs" role="tablist" aria-label="Tasks Display Mode">
          {SUB_MODES.map((sub) => {
            const Icon = sub.icon;
            const active = mode === sub.key;
            return (
              <button
                key={sub.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`tasks-sub-tab ${active ? "active" : ""}`}
                onClick={() => setPrefs((p) => ({ ...p, view: "tasks", tasksMode: sub.key }))}
              >
                <Icon size={14} />
                <span>{sub.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="tasks-hub-body">
        {mode === "todos" && (
          <TodosView
            items={workspaceItems}
            tethers={(snapshot.tethers ?? []).filter((t) => !t.deletedAt)}
            overdueItems={overdueItems}
            workspaces={snapshot.workspaces}
            activeWorkspaceId={prefs.activeWorkspaceId}
            defaultWorkspaceId={snapshot.workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal"}
            activeFocus={activeFocus}
            autoCarryForward={prefs.autoCarryForwardTodos !== false}
            expandedPlanning={prefs.expandedPlanning === true}
            onToggleExpandedPlanning={() =>
              setPrefs((p) => ({
                ...p,
                expandedPlanning: p.expandedPlanning !== true,
                ...(p.expandedPlanning === true && p.view === "desk" ? { view: "tasks" } : {})
              }))
            }
            onRollOverOverdue={handleRollOverOverdue}
            onCreateInline={(payload, opts) => {
              commitNewItem(payload, opts);
              showToast("Added todo");
            }}
            onUpdateItem={applyItemUpdateWithWip}
            onSelectItem={(id) => void openItemInZen(id)}
            onStartFocus={(id) => void handleStartFocus(id)}
            onShowToast={showToast}
          />
        )}
        {mode === "table" && <TablePanel {...props} />}
        {mode === "board" && <BoardPanel {...props} />}
      </div>
    </div>
  );
}
