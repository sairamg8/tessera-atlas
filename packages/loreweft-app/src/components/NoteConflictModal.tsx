import { createPortal } from "react-dom";
import { AlertTriangle, Check, GitMerge, X } from "lucide-react";
import { getLoreweftPortalTarget } from "../lib/portalHost";
import { useVaultStore } from "../store/useVaultStore";

export function NoteConflictModal() {
  const pendingNoteConflicts = useVaultStore((s) => s.pendingNoteConflicts);
  const resolveNoteConflict = useVaultStore((s) => s.resolveNoteConflict);
  const dismissNoteConflicts = useVaultStore((s) => s.dismissNoteConflicts);

  const active = pendingNoteConflicts[0];
  if (!active) return null;
  // B-03: the same modal resolves "file changed outside the app" conflicts.
  const fromDisk = active.source === "disk";
  const otherLabel = fromDisk ? "Disk" : "Remote";

  const target = getLoreweftPortalTarget();
  const modal = (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1200 }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={fromDisk ? "Resolve Note Changed On Disk" : "Resolve Note Sync Conflict"}
        style={{ maxWidth: 680, width: "92vw", maxHeight: "86vh", display: "flex", flexDirection: "column", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={18} style={{ color: "var(--spark, #f59e0b)" }} />
            <h3 style={{ margin: 0, fontSize: 16 }}>
              {fromDisk ? "Changed on disk" : "Sync Conflict"} ({pendingNoteConflicts.length} remaining): {active.title}
            </h3>
          </div>
          <button type="button" className="icon-btn" onClick={dismissNoteConflicts} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
          {fromDisk
            ? "This note's file was changed outside the app while you had unsaved edits. Choose which version to keep (the disk version is also kept in .loreweft/conflicts/ if you keep yours):"
            : "Both local and Google Drive edited this note. Choose how to replace this note in-place (no duplicate file will be created):"}
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, minHeight: 160, maxHeight: 300, overflow: "hidden" }}>
          <div style={{ border: "1px solid var(--border-subtle)", borderRadius: 8, padding: 10, display: "flex", flexDirection: "column", gap: 6, overflow: "auto" }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>Local Version</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Updated {new Date(active.localNote.updatedAt).toLocaleString()}
            </div>
            <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>
              {active.localNote.body || "(empty)"}
            </pre>
          </div>
          <div style={{ border: "1px solid var(--border-subtle)", borderRadius: 8, padding: 10, display: "flex", flexDirection: "column", gap: 6, overflow: "auto" }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>{fromDisk ? "Disk Version" : "Remote (Drive) Version"}</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Updated {new Date(active.remoteNote.updatedAt).toLocaleString()}
            </div>
            <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>
              {active.remoteNote.body || "(empty)"}
            </pre>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            className="pill-btn"
            onClick={() => resolveNoteConflict(active.noteId, "remote")}
          >
            <Check size={14} />
            <span>Replace with {otherLabel}</span>
          </button>
          <button
            type="button"
            className="pill-btn"
            onClick={() => resolveNoteConflict(active.noteId, "local")}
          >
            <Check size={14} />
            <span>Replace with Local</span>
          </button>
          <button
            type="button"
            className="pill-btn primary"
            onClick={() => resolveNoteConflict(active.noteId, "merged")}
          >
            <GitMerge size={14} />
            <span>Merge Both In-Place</span>
          </button>
        </div>
      </div>
    </div>
  );

  return target ? createPortal(modal, target) : modal;
}
