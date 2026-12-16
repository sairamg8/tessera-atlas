import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type { ConfirmTrashState } from "./sidebarModalTypes";

interface ConfirmTrashDialogProps {
  confirmTrash: NonNullable<ConfirmTrashState>
  trashedCount: number
  setConfirmTrash: (next: ConfirmTrashState) => void
  emptyTrash: () => Promise<void>
  permanentlyDeleteNote: (id: string) => void
}

export function ConfirmTrashDialog({ confirmTrash, trashedCount, setConfirmTrash, emptyTrash, permanentlyDeleteNote }: ConfirmTrashDialogProps) {
  const portalTarget = getLoreweftPortalTarget();
  return createPortal(
    <div className="lw-modal-backdrop" onClick={() => setConfirmTrash(null)}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Confirm Permanent Delete"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 400, display: "grid", gap: 12 }}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
            {confirmTrash.kind === "empty"
              ? `Empty Trash (${trashedCount})?`
              : `Delete “${confirmTrash.note.title || "Untitled Note"}” permanently?`}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setConfirmTrash(null)}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>
        <div style={{ fontSize: "var(--fs-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
          {confirmTrash.kind === "empty"
            ? "This permanently deletes all trashed notes from this workspace and removes their .md files from disk. This cannot be undone."
            : "This permanently deletes the note and removes its .md file from disk. This cannot be undone."}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            className="icon-btn bordered"
            onClick={() => setConfirmTrash(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="icon-btn bordered"
            style={{ color: "var(--status-warn)", fontWeight: 600, padding: "0 14px" }}
            onClick={async () => {
              const target = confirmTrash;
              setConfirmTrash(null);
              if (target.kind === "empty") {
                await emptyTrash();
              } else {
                permanentlyDeleteNote(target.note.id);
              }
            }}
          >
            Delete Forever
          </button>
        </div>
      </div>
    </div>,
    portalTarget
  );
}
