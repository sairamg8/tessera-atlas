import { MoreVertical, Star } from "lucide-react";
import type { VaultNote } from "../../types/vault";

interface SidebarFavoritesProps {
  favoriteNotes: VaultNote[];
  activeNoteId: string | null;
  activeMode: string;
  onSelectNote: (id: string) => void;
  onOpenNoteActions: (note: VaultNote) => void;
}

export function SidebarFavorites({
  favoriteNotes,
  activeNoteId,
  activeMode,
  onSelectNote,
  onOpenNoteActions
}: SidebarFavoritesProps) {
  if (favoriteNotes.length === 0) return null;
  return (
      <div style={{ marginBottom: 14 }}>
        <div
          style={{
            padding: "0 8px 6px",
            fontSize: "var(--text-micro)",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: "var(--status-warn)",
            display: "flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Star size={11} fill="currentColor" />
          <span>Favorites</span>
        </div>
        <div style={{ display: "grid", gap: 2 }}>
          {favoriteNotes.map((n) => {
            const isActive = n.id === activeNoteId && activeMode === "page";
            return (
              <div
                key={`fav-${n.id}`}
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
        </div>
      </div>
  );
}
