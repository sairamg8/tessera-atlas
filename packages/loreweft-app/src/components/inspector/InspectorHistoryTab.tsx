import { useState } from "react";
import { BookmarkPlus, RotateCcw, Trash2 } from "lucide-react";
import { formatRelativeTime } from "../../lib/markdown";
import type { VaultStore } from "../../store/vaultTypes";
import type { NoteCheckpoint, VaultNote } from "../../types/vault";

interface Props {
  note: VaultNote;
  checkpoints: NoteCheckpoint[];
  saveCheckpoint: VaultStore["saveCheckpoint"];
  restoreCheckpoint: VaultStore["restoreCheckpoint"];
  deleteCheckpoint: VaultStore["deleteCheckpoint"];
}

export function InspectorHistoryTab({ note, checkpoints, saveCheckpoint, restoreCheckpoint, deleteCheckpoint }: Props) {
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const noteCheckpoints = checkpoints.filter((c) => c.noteId === note.id);

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
        }}
      >
        <span
          style={{
            fontSize: "var(--text-micro)",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: "var(--text-muted)",
          }}
        >
          Checkpoints ({noteCheckpoints.length})
        </span>
        <button
          className="icon-btn bordered"
          style={{ height: 24, fontSize: "var(--text-micro)", padding: "0 7px" }}
          onClick={() => saveCheckpoint(note.id)}
          title="Save local snapshot of this note"
        >
          <BookmarkPlus size={12} /> Save
        </button>
      </div>
      <div style={{ display: "grid", gap: 6, fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
        <div
          style={{
            padding: "7px 9px",
            borderRadius: 8,
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>Current</span>
          <span>{formatRelativeTime(note.updatedAt)}</span>
        </div>
        {noteCheckpoints.map((cp) => (
          <div
            key={cp.id}
            style={{
              padding: "7px 9px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 500,
                    color: "var(--text-primary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {cp.label}
                </div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                  {formatRelativeTime(cp.createdAt)}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                <button
                  className="icon-btn"
                  style={{ padding: 4 }}
                  onClick={() => setConfirmRestoreId(confirmRestoreId === cp.id ? null : cp.id)}
                  title="Restore this snapshot"
                  aria-label={`Restore ${cp.label}`}
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  className="icon-btn"
                  style={{ padding: 4, color: "var(--text-muted)" }}
                  onClick={() => deleteCheckpoint(cp.id)}
                  title="Delete snapshot"
                  aria-label={`Delete ${cp.label}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
            {confirmRestoreId === cp.id && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, paddingTop: 4, borderTop: "1px solid var(--border-subtle)" }}>
                <span style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>Replace current text?</span>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    className="icon-btn bordered"
                    style={{ padding: "2px 6px", fontSize: "var(--text-micro)" }}
                    onClick={() => setConfirmRestoreId(null)}
                  >
                    Cancel
                  </button>
                  <button
                    className="icon-btn bordered active"
                    style={{ padding: "2px 8px", fontSize: "var(--text-micro)", fontWeight: 600 }}
                    onClick={() => {
                      saveCheckpoint(note.id, "Before restore");
                      restoreCheckpoint(cp.id);
                      setConfirmRestoreId(null);
                    }}
                  >
                    Restore
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
