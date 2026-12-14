import { useEffect, useState } from "react";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import { PRIORITY_FOLDERS, type TaskPriority, type Workspace } from "@tessera/core";
import { Plus } from "lucide-react";
import { AutoStartTogglePill } from "./AutoStartTogglePill";

interface MobileQuickAddProps {
  isAllWs: boolean;
  workspaces: Workspace[];
  newWsId: string;
  setNewWsId: (id: string) => void;
  newTitle: string;
  setNewTitle: (title: string) => void;
  newPriority: TaskPriority;
  setNewPriority: (priority: TaskPriority) => void;
  newDueDate: string;
  setNewDueDate: (iso: string) => void;
  todayIso: string;
  autoStart: boolean;
  hasActiveFocus: boolean;
  onToggleAutoStart: () => void;
  submitInline: () => void;
}

export function MobileQuickAdd({
  isAllWs,
  workspaces,
  newWsId,
  setNewWsId,
  newTitle,
  setNewTitle,
  newPriority,
  setNewPriority,
  newDueDate,
  setNewDueDate,
  todayIso,
  autoStart,
  hasActiveFocus,
  onToggleAutoStart,
  submitInline
}: MobileQuickAddProps) {
  const hasDraft = newTitle.trim().length > 0;
  const safeDue = newDueDate >= todayIso ? newDueDate : todayIso;
  const [dueDraft, setDueDraft] = useState(safeDue);
  useEffect(() => {
    setDueDraft(safeDue);
  }, [safeDue]);
  return (
    <div className="mobile-quick-add">
      <div className="mobile-quick-add-field">
        <Plus size={16} color="var(--text-muted)" className="mobile-quick-add-icon" />
        <input
          type="text"
          maxLength={240}
          enterKeyHint="done"
          className="mobile-quick-add-input"
          placeholder="Quick add task…"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submitInline();
            }
          }}
        />
      </div>
      {hasDraft && (
        <div className="mobile-quick-add-actions">
          <AtlasSelect<TaskPriority>
            ariaLabel="Quick-add Priority"
            className="select-pill mobile-quick-add-ws"
            value={newPriority}
            onChange={setNewPriority}
            options={PRIORITY_FOLDERS.map((p) => ({ value: p.key, label: `${p.code} ${p.shortLabel}` }))}
          />
          <input
            type="date"
            min={todayIso}
            aria-label="Quick-add due date"
            className="todos-date-input"
            value={dueDraft}
            onChange={(e) => {
              const val = e.target.value;
              setDueDraft(val);
              if (val >= todayIso) setNewDueDate(val);
            }}
            onBlur={() => {
              if (!dueDraft || dueDraft < todayIso) {
                setDueDraft(safeDue);
                setNewDueDate(safeDue);
              }
            }}
          />
          {isAllWs && (
            <AtlasSelect
              ariaLabel="Quick-add Workspace"
              className="select-pill mobile-quick-add-ws"
              value={newWsId}
              onChange={setNewWsId}
              options={workspaces
                .filter((w) => !w.deletedAt)
                .map((w) => ({ value: w.id, label: `${w.icon} ${w.name}` }))}
            />
          )}
          <AutoStartTogglePill
            checked={autoStart}
            hasActiveFocus={hasActiveFocus}
            onToggle={onToggleAutoStart}
            compact
            className="mobile-quick-add-start"
          />
          <button type="button" className="primary-btn mobile-quick-add-btn" onClick={submitInline}>
            Add
          </button>
        </div>
      )}
    </div>
  );
}
