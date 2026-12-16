import { Check } from "lucide-react";
import type { ActiveFocusState, TesseraItem, Workspace } from "@tessera/core";
import { formatFocusDisplay, getTimeBucketLabel } from "@tessera/core";

interface KanbanCardProps {
  item: TesseraItem;
  workspace?: Workspace;
  activeFocus: ActiveFocusState | null;
  showComplete: boolean;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
}

export function KanbanCard({ item, workspace, activeFocus, showComplete, onSelectItem, onStartFocus, onUpdateItem }: KanbanCardProps) {
  const isFocusing = activeFocus?.itemId === item.id;
  return (
    <div
      className="kanban-card"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-tessera-item", item.id);
        e.dataTransfer.setData("text/plain", item.id);
      }}
      onClick={() => onSelectItem(item.id)}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-micro)" }}>
        <span className="key-badge">{item.key} · {workspace?.icon}</span>
        <button
          type="button"
          className={`focus-btn ${isFocusing && activeFocus ? (activeFocus.isOvertime ? "overtime" : activeFocus.running ? "running" : "paused") : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onStartFocus(item.id);
          }}
        >
          {isFocusing && activeFocus
            ? `${activeFocus.running ? "⏱" : "⏸"} ${formatFocusDisplay(activeFocus)}`
            : `▶ ${item.estimatedMin || 25}m`}
        </button>
      </div>
      <div style={{ fontWeight: 600, fontSize: "var(--fs-secondary)" }}>{item.title}</div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
        <span className={`vitality-pill ${item.vitality}`}>{item.vitality}</span>
        <span>{getTimeBucketLabel(item.updatedAt || item.createdAt)}</span>
      </div>
      {showComplete && item.status !== "done" && (
        <button
          type="button"
          className="mobile-complete-btn board-mobile-complete"
          aria-label={`Complete ${item.title || item.key}`}
          onClick={(e) => {
            e.stopPropagation();
            onUpdateItem(item.id, { status: "done" });
          }}
        >
          <Check size={15} /> Complete
        </button>
      )}
    </div>
  );
}
