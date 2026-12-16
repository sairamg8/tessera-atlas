import { Check, Globe, HardDrive, Pin, Trash2 } from "lucide-react";
import type { WorkspaceRecord } from "../../types/vault";

interface Props {
  ws: WorkspaceRecord;
  active: boolean;
  canDelete: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
  onRequestDelete: () => void;
}

export function WorkspaceMenuRow({ ws, active, canDelete, onSelect, onTogglePin, onRequestDelete }: Props) {
  return (
      <div
        key={ws.id}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 7px",
          borderRadius: 8,
          background: active ? "var(--accent-soft)" : "transparent",
          border: `1px solid ${active ? "var(--accent)" : "transparent"}`,
        }}
      >
        <button
          type="button"
          onClick={onSelect}
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: 8,
            background: "none",
            border: "none",
            padding: 0,
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              background: `${ws.accentColor}26`,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "var(--text-meta)",
              flexShrink: 0,
            }}
          >
            {ws.icon}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: "var(--fs-secondary)",
                fontWeight: active ? 600 : 500,
                color: "var(--text-primary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {ws.name}
            </div>
            <div
              style={{
                fontSize: "var(--text-micro)",
                color: "var(--text-muted)",
                display: "flex",
                alignItems: "center",
                gap: 4,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {ws.storageKind === "local-folder" ? <HardDrive size={9} /> : <Globe size={9} />}
              <span>
                {ws.path
                  ? ws.path.split(/[\\/]/).slice(-2).join("/")
                  : "Browser IndexedDB"}
              </span>
            </div>
          </div>
          {active && <Check size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />}
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onTogglePin}
          title={ws.pinned ? "Unpin workspace" : "Pin workspace"}
          aria-label={ws.pinned ? "Unpin workspace" : "Pin workspace"}
          style={{
            color: ws.pinned ? "var(--accent)" : "var(--text-muted)",
            padding: 4,
          }}
        >
          <Pin size={13} />
        </button>
        {canDelete && (
          <button
            type="button"
            className="icon-btn"
            onClick={onRequestDelete}
            title={
              ws.storageKind === "local-folder"
                ? "Detach folder from list"
                : "Delete workspace"
            }
            aria-label={
              ws.storageKind === "local-folder"
                ? `Detach ${ws.name}`
                : `Delete ${ws.name}`
            }
            style={{
              color: "var(--text-muted)",
              padding: 4,
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
  );
}
