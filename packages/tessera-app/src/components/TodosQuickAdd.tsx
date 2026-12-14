import { useRef, useState } from "react";
import type { CardType, TaskPriority, TaskStatus, VitalityState, Workspace } from "@tessera/core";
import { ALL_WORKSPACES_ID, PRIORITY_FOLDERS, shiftLocalIsoDate } from "@tessera/core";
import { Calendar, Plus } from "lucide-react";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";

interface TodosQuickAddProps {
  todayIso: string;
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  workspaces: Workspace[];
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
}

export function TodosQuickAdd({
  todayIso,
  activeWorkspaceId,
  defaultWorkspaceId,
  workspaces,
  onCreateInline
}: TodosQuickAddProps) {
  const tomorrowIso = shiftLocalIsoDate(todayIso, 1);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState<string>(todayIso);
  const [wsId, setWsId] = useState<string>(
    activeWorkspaceId === ALL_WORKSPACES_ID ? defaultWorkspaceId : activeWorkspaceId
  );
  const [dateError, setDateError] = useState<string | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number } | null>(null);

  const effectiveDueDate = dueDate >= todayIso ? dueDate : todayIso;
  const activeWorkspaces = workspaces.filter((w) => !w.deletedAt);
  const showWsPicker = activeWorkspaceId === ALL_WORKSPACES_ID && activeWorkspaces.length > 1;
  const resolvedWs =
    activeWorkspaceId !== ALL_WORKSPACES_ID
      ? activeWorkspaceId
      : activeWorkspaces.some((w) => w.id === wsId)
        ? wsId
        : defaultWorkspaceId;

  const handleDateChange = (next: string) => {
    if (!next) {
      setDateError(null);
      setDueDate(todayIso);
      return;
    }
    if (next < todayIso) {
      setDateError("Past dates cannot be selected for new tasks");
      return;
    }
    setDateError(null);
    setDueDate(next);
  };

  const submit = () => {
    const clean = title.trim();
    if (!clean) return;
    const now = Date.now();
    if (lastSubmitRef.current && lastSubmitRef.current.text === clean && now - lastSubmitRef.current.at < 450) {
      return;
    }
    lastSubmitRef.current = { text: clean, at: now };
    onCreateInline(
      {
        title: clean,
        type: "note",
        status: "todo",
        vitality: "spark",
        priority,
        estimatedMin: 25,
        workspaceId: resolvedWs,
        clusterId: null,
        dueDate: effectiveDueDate,
        tags: []
      },
      { autoStart: false }
    );
    setTitle("");
    setDateError(null);
  };

  return (
    <div className="todos-quick-bar">
      <div className="todos-quick-row">
        <Plus size={16} className="todos-quick-plus" aria-hidden="true" />
        <input
          type="text"
          maxLength={240}
          enterKeyHint="done"
          className="todos-quick-main-input"
          placeholder="Add a todo for today…"
          aria-label="New todo title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {title.trim().length > 0 && (
          <button type="button" className="primary-btn todos-quick-submit" onClick={submit}>
            Add
          </button>
        )}
      </div>

      <div className="todos-quick-meta">
        <div className="todos-prio-pills" role="group" aria-label="Task Priority">
          {PRIORITY_FOLDERS.map((p) => (
            <button
              key={p.key}
              type="button"
              className={`todos-prio-chip ${priority === p.key ? "is-selected" : ""}`}
              style={{ ["--prio-color" as string]: p.color }}
              aria-pressed={priority === p.key}
              onClick={() => setPriority(p.key)}
              title={p.label}
            >
              {p.code}
            </button>
          ))}
        </div>

        <div className="todos-date-pills">
          <button
            type="button"
            className={`todos-date-chip ${effectiveDueDate === todayIso ? "is-selected" : ""}`}
            onClick={() => handleDateChange(todayIso)}
          >
            Today
          </button>
          <button
            type="button"
            className={`todos-date-chip ${effectiveDueDate === tomorrowIso ? "is-selected" : ""}`}
            onClick={() => handleDateChange(tomorrowIso)}
          >
            Tomorrow
          </button>
          <label className="todos-date-picker-wrap" title="Pick due date">
            <Calendar size={12} aria-hidden="true" />
            <input
              type="date"
              min={todayIso}
              aria-label="Todo due date"
              className="todos-date-input"
              value={effectiveDueDate}
              onChange={(e) => handleDateChange(e.target.value)}
            />
          </label>
        </div>

        {showWsPicker && (
          <select
            aria-label="Todo workspace"
            className="todos-ws-select"
            value={resolvedWs}
            onChange={(e) => setWsId(e.target.value)}
          >
            {activeWorkspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.icon} {w.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {dateError && (
        <div className="todos-date-error" role="alert">
          {dateError}
        </div>
      )}
    </div>
  );
}
