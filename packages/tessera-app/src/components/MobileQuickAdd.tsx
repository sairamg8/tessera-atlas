import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { Workspace } from "@tessera/core";
import { Plus } from "lucide-react";
import { AutoStartTogglePill } from "./AutoStartTogglePill";

interface MobileQuickAddProps {
  isAllWs: boolean;
  workspaces: Workspace[];
  newWsId: string;
  setNewWsId: (id: string) => void;
  newTitle: string;
  setNewTitle: (title: string) => void;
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
  autoStart,
  hasActiveFocus,
  onToggleAutoStart,
  submitInline
}: MobileQuickAddProps) {
  const hasDraft = newTitle.trim().length > 0;
  return (
    <div className="mobile-quick-add">
      <div className="mobile-quick-add-field">
        <Plus size={16} color="var(--text-muted)" className="mobile-quick-add-icon" />
        <input
          type="text"
          enterKeyHint="done"
          className="mobile-quick-add-input"
          placeholder="Quick add task…"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitInline()}
        />
      </div>
      {hasDraft && (
        <div className="mobile-quick-add-actions">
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
