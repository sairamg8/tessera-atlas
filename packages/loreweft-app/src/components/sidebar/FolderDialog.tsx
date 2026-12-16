import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type { FolderDialogState } from "./sidebarModalTypes";

interface FolderDialogProps {
  folderDialog: NonNullable<FolderDialogState>
  folderNameInput: string
  folderError: string | null
  setFolderNameInput: (v: string) => void
  setFolderDialog: (next: FolderDialogState) => void
  submitFolderDialog: () => Promise<void>
  deleteFolder: (path: string, mode: "move-to-inbox" | "trash-notes") => Promise<void>
}

export function FolderDialog({ folderDialog, folderNameInput, folderError, setFolderNameInput, setFolderDialog, submitFolderDialog, deleteFolder }: FolderDialogProps) {
  const portalTarget = getLoreweftPortalTarget();
  return createPortal(
    <div className="lw-modal-backdrop" onClick={() => setFolderDialog(null)}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Folder Action"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 400, display: "grid", gap: 12 }}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        {folderDialog.mode === "delete" ? (
          <>
            <div className="lw-modal-header">
              <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                Delete folder “{folderDialog.folderPath}”?
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFolderDialog(null)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <div style={{ fontSize: "var(--fs-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
              Choose what happens to notes inside this folder and its subfolders:
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              {folderDialog.folderPath !== "Inbox" && (
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ justifyContent: "flex-start", fontSize: "var(--fs-secondary)" }}
                  onClick={async () => {
                    await deleteFolder(folderDialog.folderPath, "move-to-inbox");
                    setFolderDialog(null);
                  }}
                >
                  Move notes to Inbox &amp; remove folder (Recommended)
                </button>
              )}
              <button
                type="button"
                className="icon-btn bordered"
                style={{
                  justifyContent: "flex-start",
                  fontSize: "var(--fs-secondary)",
                  color: "var(--status-warn)",
                }}
                onClick={async () => {
                  await deleteFolder(folderDialog.folderPath, "trash-notes");
                  setFolderDialog(null);
                }}
              >
                {folderDialog.folderPath === "Inbox"
                  ? "Move all notes in Inbox to Trash"
                  : "Move notes to Trash & delete folder"}
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setFolderDialog(null)}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="lw-modal-header">
              <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                {folderDialog.mode === "create"
                  ? folderDialog.parentPath
                    ? `New Subfolder in "${folderDialog.parentPath}"`
                    : "New Folder"
                  : `Rename "${folderDialog.folderPath}"`}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFolderDialog(null)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <input
              autoFocus
              className="lw-input"
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitFolderDialog();
                if (e.key === "Escape") setFolderDialog(null);
              }}
              placeholder={
                folderDialog.mode === "create"
                  ? "e.g. Architecture or Work/Q4 (up to 8 levels)"
                  : "New folder name"
              }
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                outline: "none",
              }}
            />
            {folderError && (
              <div style={{ fontSize: "var(--text-meta)", color: "var(--status-warn)" }}>
                {folderError}
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setFolderDialog(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="icon-btn bordered active"
                style={{ fontWeight: 600, padding: "0 14px" }}
                onClick={() => void submitFolderDialog()}
              >
                {folderDialog.mode === "create" ? "Create Folder" : "Rename"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    portalTarget
  );
}
