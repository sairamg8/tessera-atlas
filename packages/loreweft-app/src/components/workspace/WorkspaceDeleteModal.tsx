import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type { WorkspaceRecord } from "../../types/vault";

interface WorkspaceDeleteModalProps {
  target: WorkspaceRecord;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
}

export function WorkspaceDeleteModal({
  target,
  onClose,
  onConfirm,
}: WorkspaceDeleteModalProps) {
  return createPortal(
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Remove Workspace"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 400, display: "grid", gap: 12 }}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
            {target.storageKind === "local-folder"
              ? `Detach “${target.name}”?`
              : `Delete “${target.name}”?`}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
          {target.storageKind === "local-folder"
            ? "This removes the workspace shortcut from Loreweft. Your local Markdown files and attachments on disk will NOT be deleted."
            : "This permanently deletes this browser workspace and all of its stored notes and attachments."}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="icon-btn bordered" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="icon-btn bordered"
            style={{ color: "var(--status-warn)", fontWeight: 600, padding: "0 14px" }}
            onClick={() => void onConfirm(target.id)}
          >
            {target.storageKind === "local-folder" ? "Detach" : "Delete"}
          </button>
        </div>
      </div>
    </div>,
    getLoreweftPortalTarget()
  );
}
