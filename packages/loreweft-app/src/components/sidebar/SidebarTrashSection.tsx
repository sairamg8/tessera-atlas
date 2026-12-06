import { RotateCcw, Trash2 } from "lucide-react";
import type { VaultNote } from "../../types/vault";

interface SidebarTrashSectionProps {
  trashedNotes: VaultNote[];
  expanded: boolean;
  onToggleExpanded: () => void;
  onRequestEmptyTrash: () => void;
  onRestoreNote: (id: string) => void;
  onRequestDeleteSingle: (note: VaultNote) => void;
}

export function SidebarTrashSection({
  trashedNotes,
  expanded,
  onToggleExpanded,
  onRequestEmptyTrash,
  onRestoreNote,
  onRequestDeleteSingle,
}: SidebarTrashSectionProps) {
  if (trashedNotes.length === 0) return null;

  return (
    <div style={{ marginTop: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <button
          type="button"
          onClick={onToggleExpanded}
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "5px 8px",
            background: "none",
            border: "none",
            fontSize: "var(--text-micro)",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: "var(--text-muted)",
            cursor: "pointer",
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <Trash2 size={11} /> Trash ({trashedNotes.length})
          </span>
          <span>{expanded ? "▾" : "▸"}</span>
        </button>
        <button
          type="button"
          onClick={onRequestEmptyTrash}
          title="Empty Trash permanently"
          style={{
            background: "none",
            border: "none",
            color: "var(--status-warn)",
            fontSize: "var(--text-micro)",
            fontWeight: 600,
            cursor: "pointer",
            padding: "4px 6px",
            flexShrink: 0,
          }}
        >
          Empty
        </button>
      </div>
      {expanded && (
        <div style={{ display: "grid", gap: 4, padding: "4px 6px" }}>
          {trashedNotes.map((tn) => (
            <div
              key={tn.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 4,
                padding: "4px 7px",
                borderRadius: 6,
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                fontSize: "var(--text-meta)",
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "var(--text-muted)",
                }}
              >
                {tn.title || "Untitled Note"}
              </span>
              <span style={{ display: "flex", gap: 2, flexShrink: 0 }}>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onRestoreNote(tn.id)}
                  title="Restore note"
                  aria-label={`Restore ${tn.title || "note"}`}
                  style={{ color: "var(--status-ok)", padding: 4 }}
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onRequestDeleteSingle(tn)}
                  title="Delete permanently"
                  aria-label={`Delete ${tn.title || "note"} permanently`}
                  style={{ color: "var(--status-warn)", padding: 4 }}
                >
                  <Trash2 size={13} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
