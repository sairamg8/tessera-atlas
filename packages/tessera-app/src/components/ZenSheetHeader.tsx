import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type { TesseraItem, Workspace } from "@tessera/core";
import { Copy, Pin, Save, Trash2, X } from "lucide-react";
import { AutoStartTogglePill } from "./AutoStartTogglePill";

interface ZenSheetHeaderProps {
  draft: TesseraItem;
  workspaces: Workspace[];
  isNewDraft: boolean;
  autoStartOnCreate: boolean;
  hasActiveFocus: boolean;
  onToggleAutoStartOnCreate: () => void;
  dirty: boolean;
  pinned: boolean;
  setPinned: (update: (value: boolean) => boolean) => void;
  patchDraft: (patch: Partial<TesseraItem>) => void;
  commitSave: (closeAfter?: boolean) => void;
  onClose: () => void;
  onDuplicate: (draft: TesseraItem) => void;
  onDelete: (id: string) => void;
}

export function ZenSheetHeader({
  draft,
  workspaces,
  isNewDraft,
  autoStartOnCreate,
  hasActiveFocus,
  onToggleAutoStartOnCreate,
  dirty,
  pinned,
  setPinned,
  patchDraft,
  commitSave,
  onClose,
  onDuplicate,
  onDelete
}: ZenSheetHeaderProps) {
  return (
    <>
      {/* Clean 2-Row Non-Overlapping Header (Right-click to Pin) */}
      <div
        className="zen-header"
        onContextMenu={(e) => {
          e.preventDefault();
          setPinned((p) => !p);
        }}
        title="Right-click header to pin open across saves"
      >
        <div className="zen-header-row">
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
            <span className="key-badge">{draft.key}</span>
            {isNewDraft ? (
              <span className="vitality-pill spark">New Draft</span>
            ) : dirty ? (
              <span className="vitality-pill active">Unsaved edits</span>
            ) : null}
            <AtlasSelect
              ariaLabel="Workspace"
              className="select-pill"
              disabled={workspaces.filter((w) => !w.deletedAt).length === 0}
              value={draft.workspaceId}
              onChange={(val) => patchDraft({ workspaceId: val, clusterId: null })}
              options={
                workspaces.filter((w) => !w.deletedAt).length === 0
                  ? [{ value: "", label: "No workspace" }]
                  : workspaces
                      .filter((w) => !w.deletedAt)
                      .map((w) => ({ value: w.id, label: `${w.icon} ${w.name}` }))
              }
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <button
              type="button"
              className={`icon-btn pin-btn ${pinned ? "pinned" : ""}`}
              onClick={() => setPinned((p) => !p)}
              title={pinned ? "Pinned open (click or right-click to unpin)" : "Pin open after save (or right-click header)"}
            >
              <Pin size={13} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="zen-header-row">
          <button
            type="button"
            className="primary-btn"
            style={{ padding: "5px 12px", fontSize: "var(--text-meta)" }}
            onClick={() => commitSave(!pinned)}
            title="Save (Ctrl/Cmd + S)"
          >
            <Save size={13} />
            <span>{isNewDraft ? (pinned ? "Create & Keep" : "Create & Save") : pinned ? "Save" : "Save & Close"}</span>
          </button>

          {isNewDraft && (
            <AutoStartTogglePill
              checked={autoStartOnCreate}
              hasActiveFocus={hasActiveFocus}
              onToggle={onToggleAutoStartOnCreate}
              className="zen-autostart-btn"
            />
          )}

          {!isNewDraft && (
            <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
              <button type="button" className="icon-btn" onClick={() => onDuplicate(draft)} title="Duplicate">
                <Copy size={14} />
              </button>
              <button type="button" className="icon-btn" style={{ color: "var(--danger)" }} onClick={() => onDelete(draft.id)} title="Delete">
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
