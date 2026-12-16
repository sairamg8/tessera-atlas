import { FileText, PenTool } from "lucide-react";
import { useVaultStore } from "../../store/useVaultStore";
import type { NoteMode } from "../../types/vault";

const MODES: Array<{ id: NoteMode; label: string; Icon: typeof FileText }> = [
  { id: "page", label: "Page", Icon: FileText },
  { id: "whiteboard", label: "Whiteboard", Icon: PenTool },
];

/** Settings: whether a brand-new note opens as a page or as its whiteboard. */
export function NewNoteModeSetting() {
  const newNoteMode = useVaultStore((s) => s.newNoteMode);
  const setNewNoteMode = useVaultStore((s) => s.setNewNoteMode);
  return (
    <section className="lw-sync-card">
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--fs-secondary)" }}>
        <PenTool size={14} style={{ color: "var(--accent)" }} />
        New notes open as
      </div>
      <div className="lw-btn-grid-2" role="radiogroup" aria-label="New notes open as">
        {MODES.map(({ id, label, Icon }) => {
          const active = newNoteMode === id;
          return (
            <button
              type="button"
              key={id}
              role="radio"
              aria-checked={active}
              onClick={() => setNewNoteMode(id)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: 9,
                border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                background: active ? "var(--accent-soft)" : "var(--bg-app)",
                cursor: "pointer",
                fontSize: "var(--text-meta)",
                fontWeight: 600,
              }}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>
      <p style={{ margin: 0, fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
        Any note can switch with the Page / Whiteboard toggle or Alt+S.
      </p>
    </section>
  );
}
