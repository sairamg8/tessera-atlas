import { useEffect, useRef, useState } from "react";
import type { CardType, TaskPriority, TaskStatus, VitalityState, Workspace } from "@tessera/core";
import { ALL_WORKSPACES_ID, PRIORITY_FOLDERS, shiftLocalIsoDate } from "@tessera/core";
import { Calendar, Plus } from "lucide-react";
import type { CommitNewItemOptions } from "../hooks/useItemCreation";

interface TodosQuickAddProps {
  todayIso: string;
  scope?: "today" | "upcoming" | "open" | "done";
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  workspaces: Workspace[];
  onSwitchScope?: (next: "today" | "upcoming") => void;
  onShowToast?: (message: string, opts?: { actionLabel?: string; onAction?: () => void }) => void;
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
  scope = "today",
  activeWorkspaceId,
  defaultWorkspaceId,
  workspaces,
  onSwitchScope,
  onShowToast,
  onCreateInline
}: TodosQuickAddProps) {
  const tomorrowIso = shiftLocalIsoDate(todayIso, 1);
  const defaultScopeDue = scope === "upcoming" ? tomorrowIso : todayIso;
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState<string>(defaultScopeDue);
  const [dateDraft, setDateDraft] = useState<string>(defaultScopeDue);
  const [wsId, setWsId] = useState<string>(
    activeWorkspaceId === ALL_WORKSPACES_ID ? defaultWorkspaceId : activeWorkspaceId
  );
  const [dateError, setDateError] = useState<string | null>(null);
  const [focusWithin, setFocusWithin] = useState(false);
  const lastSubmitRef = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    setDueDate(defaultScopeDue);
    setDateDraft(defaultScopeDue);
    setDateError(null);
  }, [defaultScopeDue]);

  const effectiveDueDate = dueDate >= todayIso ? dueDate : todayIso;
  const activeWorkspaces = workspaces.filter((w) => !w.deletedAt);
  const showWsPicker = activeWorkspaceId === ALL_WORKSPACES_ID && activeWorkspaces.length > 1;
  const resolvedWs =
    activeWorkspaceId !== ALL_WORKSPACES_ID
      ? activeWorkspaceId
      : activeWorkspaces.some((w) => w.id === wsId)
        ? wsId
        : defaultWorkspaceId;

  const commitDueDate = (next: string) => {
    if (!next) {
      setDateError(null);
      setDueDate(defaultScopeDue);
      setDateDraft(defaultScopeDue);
      return;
    }
    if (next < todayIso) {
      setDateError("Past dates cannot be selected for new tasks");
      setDateDraft(effectiveDueDate);
      return;
    }
    setDateError(null);
    setDueDate(next);
    setDateDraft(next);
  };

  const handleDateInputChange = (next: string) => {
    setDateDraft(next);
    if (!next) {
      setDateError(null);
      return;
    }
    if (next >= todayIso) {
      setDateError(null);
      setDueDate(next);
    }
  };

  const handleDateInputBlur = () => {
    if (!dateDraft) {
      setDueDate(defaultScopeDue);
      setDateDraft(defaultScopeDue);
      setDateError(null);
      return;
    }
    if (dateDraft < todayIso) {
      setDateError("Past dates cannot be selected for new tasks");
      setDateDraft(effectiveDueDate);
      return;
    }
    setDateError(null);
    setDueDate(dateDraft);
  };

  const submit = () => {
    const clean = title.trim();
    if (!clean) return;
    if (dateDraft && dateDraft < todayIso) {
      setDateError("Past dates cannot be selected for new tasks");
      setDateDraft(effectiveDueDate);
      return;
    }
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
    if (scope === "today" && effectiveDueDate > todayIso && onSwitchScope) {
      onShowToast?.("Added to Upcoming", { actionLabel: "View", onAction: () => onSwitchScope("upcoming") });
    } else if (scope === "upcoming" && effectiveDueDate === todayIso && onSwitchScope) {
      onShowToast?.("Added to Today", { actionLabel: "View", onAction: () => onSwitchScope("today") });
    }
    setTitle("");
    setDueDate(defaultScopeDue);
    setDateDraft(defaultScopeDue);
    setDateError(null);
  };

  return (
    <div
      className="todos-quick-bar"
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
      }}
    >
      <div className="todos-quick-row">
        <Plus size={16} className="todos-quick-plus" aria-hidden="true" />
        <input
          type="text"
          maxLength={240}
          enterKeyHint="done"
          className="todos-quick-main-input"
          placeholder={scope === "upcoming" ? "Add an upcoming todo…" : "Add a todo for today…"}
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

      {/* Priority/date chips only appear while adding: keeps the idle screen quiet. */}
      {(focusWithin || title.trim().length > 0 || dateError) && (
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
            onClick={() => commitDueDate(todayIso)}
          >
            Today
          </button>
          <button
            type="button"
            className={`todos-date-chip ${effectiveDueDate === tomorrowIso ? "is-selected" : ""}`}
            onClick={() => commitDueDate(tomorrowIso)}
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
              value={dateDraft}
              onChange={(e) => handleDateInputChange(e.target.value)}
              onBlur={handleDateInputBlur}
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
      )}

      {dateError && (
        <div className="todos-date-error" role="alert">
          {dateError}
        </div>
      )}
    </div>
  );
}
