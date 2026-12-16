import { createPortal } from "react-dom";
import { Copy, Folder, FolderInput, Pencil, Pin, Star, Trash2, X } from "lucide-react";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type { NoteMenuState } from "./sidebarModalTypes";

interface NoteMenuDialogProps {
  noteMenu: NonNullable<NoteMenuState>
  noteRenameInput: string
  setNoteRenameInput: (v: string) => void
  setNoteMenu: (next: NoteMenuState) => void
  folders: string[]
  renameNoteAndLinks: (id: string, nextTitle: string) => void
  moveNoteToFolder: (id: string, folder: string) => void
  duplicateNote: (id: string) => string | null
  togglePinNote: (id: string) => void
  toggleFavoriteNote: (id: string) => void
  deleteNote: (id: string) => void
  onExpandFolder: (folder: string) => void
  onCloseMobile: () => void
}

export function NoteMenuDialog({ noteMenu, noteRenameInput, setNoteRenameInput, setNoteMenu, folders, renameNoteAndLinks, moveNoteToFolder, duplicateNote, togglePinNote, toggleFavoriteNote, deleteNote, onExpandFolder, onCloseMobile }: NoteMenuDialogProps) {
  const portalTarget = getLoreweftPortalTarget();
  return createPortal(
    <div className="lw-modal-backdrop" onClick={() => setNoteMenu(null)}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Note Actions"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 420, display: "grid", gap: 12 }}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div
            style={{
              fontSize: "var(--text-title)",
              fontWeight: 650,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {noteMenu.view === "rename"
              ? "Rename Note"
              : noteMenu.view === "move"
              ? "Move Note to Folder"
              : noteMenu.note.title || "Untitled Note"}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setNoteMenu(null)}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {noteMenu.view === "menu" && (
          <div style={{ display: "grid", gap: 8 }}>
            <button
              type="button"
              className="lw-action-row"
              onClick={() => {
                togglePinNote(noteMenu.note.id);
                setNoteMenu(null);
              }}
            >
              <Pin
                size={18}
                style={{ color: "var(--accent)", flexShrink: 0 }}
              />
              <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                {noteMenu.note.pinned ? "Unpin from Vault" : "Pin to Vault"}
              </span>
            </button>
            <button
              type="button"
              className="lw-action-row"
              onClick={() => {
                setNoteRenameInput(noteMenu.note.title);
                setNoteMenu({ note: noteMenu.note, view: "rename" });
              }}
            >
              <Pencil size={18} style={{ color: "var(--accent)", flexShrink: 0 }} />
              <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                Rename Note
              </span>
            </button>
            <button
              type="button"
              className="lw-action-row"
              onClick={() => setNoteMenu({ note: noteMenu.note, view: "move" })}
            >
              <FolderInput size={18} style={{ color: "var(--status-info)", flexShrink: 0 }} />
              <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                Move to Folder ({noteMenu.note.folder})
              </span>
            </button>
            <button
              type="button"
              className="lw-action-row"
              onClick={() => {
                duplicateNote(noteMenu.note.id);
                setNoteMenu(null);
                onCloseMobile();
              }}
            >
              <Copy size={18} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />
              <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                Duplicate Note
              </span>
            </button>
            <button
              type="button"
              className="lw-action-row"
              onClick={() => {
                toggleFavoriteNote(noteMenu.note.id);
                setNoteMenu(null);
              }}
            >
              <Star
                size={18}
                fill={noteMenu.note.favorite ? "currentColor" : "none"}
                style={{ color: "var(--status-warn)", flexShrink: 0 }}
              />
              <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                {noteMenu.note.favorite ? "Remove from Favorites" : "Add to Favorites"}
              </span>
            </button>
            <button
              type="button"
              className="lw-action-row"
              style={{ borderColor: "var(--status-warn)" }}
              onClick={() => {
                deleteNote(noteMenu.note.id);
                setNoteMenu(null);
              }}
            >
              <Trash2 size={18} style={{ color: "var(--status-warn)", flexShrink: 0 }} />
              <span
                style={{
                  flex: 1,
                  fontSize: "var(--text-body)",
                  fontWeight: 600,
                  color: "var(--status-warn)",
                }}
              >
                Move to Trash
              </span>
            </button>
          </div>
        )}

        {noteMenu.view === "rename" && (
          <>
            <input
              autoFocus
              className="lw-input"
              value={noteRenameInput}
              onChange={(e) => setNoteRenameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  renameNoteAndLinks(noteMenu.note.id, noteRenameInput);
                  setNoteMenu(null);
                }
              }}
              placeholder="Note title"
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                outline: "none",
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setNoteMenu({ note: noteMenu.note, view: "menu" })}
              >
                Back
              </button>
              <button
                type="button"
                className="icon-btn bordered active"
                style={{ fontWeight: 600, padding: "0 14px" }}
                onClick={() => {
                  renameNoteAndLinks(noteMenu.note.id, noteRenameInput);
                  setNoteMenu(null);
                }}
              >
                Save Name
              </button>
            </div>
          </>
        )}

        {noteMenu.view === "move" && (
          <>
            <div style={{ display: "grid", gap: 6, maxHeight: 280, overflowY: "auto" }}>
              {Array.from(new Set(["Inbox", ...folders]))
                .sort((a, b) => a.localeCompare(b))
                .map((f) => {
                  const isCurrent = noteMenu.note.folder === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      className="lw-action-row"
                      style={{
                        borderColor: isCurrent ? "var(--accent)" : undefined,
                        background: isCurrent ? "var(--accent-soft)" : undefined,
                      }}
                      onClick={() => {
                        moveNoteToFolder(noteMenu.note.id, f);
                        onExpandFolder(f);
                        setNoteMenu(null);
                      }}
                    >
                      <Folder
                        size={16}
                        style={{ color: isCurrent ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }}
                      />
                      <span
                        style={{
                          flex: 1,
                          fontSize: "var(--text-body)",
                          fontWeight: isCurrent ? 600 : 450,
                        }}
                      >
                        {f}
                      </span>
                      {isCurrent && (
                        <span style={{ fontSize: "var(--text-micro)", color: "var(--accent)" }}>
                          Current
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setNoteMenu({ note: noteMenu.note, view: "menu" })}
              >
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    portalTarget
  );
}
