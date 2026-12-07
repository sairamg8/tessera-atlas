import { MoreVertical, Paperclip, Pin } from "lucide-react";
import type { VaultAttachment, VaultNote, WorkspaceMode } from "../../types/vault";

interface SidebarPinnedSectionProps {
  pinnedNotes: VaultNote[];
  pinnedAttachments: VaultAttachment[];
  activeNoteId: string;
  activeMode: WorkspaceMode;
  onSelectNote: (noteId: string) => void;
  onOpenNoteActions: (note: VaultNote) => void;
  onOpenFiles: () => void;
  onUnpinAttachment: (relPath: string) => void;
}

export function SidebarPinnedSection({
  pinnedNotes,
  pinnedAttachments,
  activeNoteId,
  activeMode,
  onSelectNote,
  onOpenNoteActions,
  onOpenFiles,
  onUnpinAttachment,
}: SidebarPinnedSectionProps) {
  if (pinnedNotes.length === 0 && pinnedAttachments.length === 0) return null;

  return (
    <div style={{ marginBottom: 14 }}>
      <div
        style={{
          padding: "0 8px 6px",
          fontSize: "var(--text-micro)",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          color: "var(--accent)",
          display: "flex",
          alignItems: "center",
          gap: 5,
        }}
      >
        <Pin size={11} />
        <span>Pinned</span>
      </div>
      <div style={{ display: "grid", gap: 2 }}>
        {pinnedNotes.map((n) => {
          const isActive = n.id === activeNoteId && activeMode === "page";
          return (
            <div
              key={`pin-${n.id}`}
              className={`lw-note-row ${isActive ? "active" : ""}`}
              onContextMenu={(e) => {
                e.preventDefault();
                onOpenNoteActions(n);
              }}
            >
              <button
                type="button"
                onClick={() => onSelectNote(n.id)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  textAlign: "left",
                  padding: "5px 9px",
                  border: "none",
                  background: "transparent",
                  color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                  fontWeight: isActive ? 500 : 400,
                  fontSize: "var(--text-meta)",
                  cursor: "pointer",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {n.icon ? `${n.icon} ` : ""}
                {n.title || "Untitled Note"}
              </button>
              <span
                className="lw-note-actions"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="lw-note-more"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenNoteActions(n);
                  }}
                  title={`Actions for ${n.title || "note"}`}
                  aria-label={`Actions for ${n.title || "note"}`}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <MoreVertical size={13} />
                </button>
              </span>
            </div>
          );
        })}

        {pinnedAttachments.map((att) => (
          <div key={`pin-att-${att.relPath}`} className="lw-note-row">
            <button
              type="button"
              onClick={onOpenFiles}
              title={att.relPath}
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 6,
                textAlign: "left",
                padding: "5px 9px",
                border: "none",
                background: "transparent",
                color: "var(--text-secondary)",
                fontSize: "var(--text-meta)",
                cursor: "pointer",
              }}
            >
              <Paperclip size={11.5} style={{ flexShrink: 0, color: "var(--accent)" }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {att.fileName}
              </span>
            </button>
            <span
              className="lw-note-actions"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="lw-note-more"
                onClick={(e) => {
                  e.stopPropagation();
                  onUnpinAttachment(att.relPath);
                }}
                title="Unpin file from vault"
                aria-label={`Unpin ${att.fileName}`}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--accent)",
                  cursor: "pointer",
                }}
              >
                <Pin size={12} />
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
