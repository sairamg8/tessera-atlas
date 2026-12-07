import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import { ChevronDown, ChevronRight, Paperclip, Search, Trash2, X } from "lucide-react";
import type { NoteStatus, VaultNote } from "../../types/vault";

interface EditorPropertiesPanelProps {
  note: VaultNote;
  expanded: boolean;
  onToggleExpanded: () => void;
  folderDraft: string;
  setFolderDraft: (v: string) => void;
  tagsDraft: string;
  setTagsDraft: (v: string) => void;
  newPropKey: string;
  setNewPropKey: (v: string) => void;
  newPropVal: string;
  setNewPropVal: (v: string) => void;
  onUpdateNote: (id: string, patch: Partial<VaultNote>) => void;
  onDeleteNote: (id: string) => void;
  onAddCustomProperty: () => void;
  onRemoveCustomProperty: (key: string) => void;
  onAttachClick: () => void;
  onToggleFind: () => void;
}

export function EditorPropertiesPanel({
  note,
  expanded,
  onToggleExpanded,
  folderDraft,
  setFolderDraft,
  tagsDraft,
  setTagsDraft,
  newPropKey,
  setNewPropKey,
  newPropVal,
  setNewPropVal,
  onUpdateNote,
  onDeleteNote,
  onAddCustomProperty,
  onRemoveCustomProperty,
  onAttachClick,
  onToggleFind,
}: EditorPropertiesPanelProps) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <button
          type="button"
          onClick={onToggleExpanded}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "3px 8px",
            borderRadius: 6,
            border: "none",
            background: "transparent",
            color: "var(--text-muted)",
            fontSize: "var(--text-meta)",
            cursor: "pointer",
          }}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>Properties</span>
          <span style={{ opacity: 0.7 }}>· {note.status}</span>
          <span style={{ color: "var(--link)" }}>{note.tags.map((t) => `#${t}`).join(" ")}</span>
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={onAttachClick}
            title="Attach Image, PDF, Audio, or File (or paste / drag-and-drop)"
            aria-label="Attach File"
            style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}
          >
            <Paperclip size={18} />
            <span className="only-desktop">Attach</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleFind}
            title="Find & Replace in Note (Ctrl/⌘F)"
            aria-label="Find in Note"
            style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}
          >
            <Search size={18} />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="properties-card" style={{ marginTop: 8, marginBottom: 4 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              color: "var(--text-muted)",
              fontSize: "var(--text-micro)",
            }}
          >
            <span style={{ fontFamily: "var(--font-mono)" }}>id: {note.id}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onDeleteNote(note.id)}
              title="Move note to Trash"
              aria-label="Move note to Trash"
              style={{ color: "var(--status-warn)", padding: 4 }}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <div className="prop-grid">
            <div className="prop-cell">
              <span style={{ color: "var(--text-secondary)" }}>status</span>
              <AtlasSelect<NoteStatus>
                ariaLabel="Note status"
                size="sm"
                value={note.status}
                onChange={(val) => onUpdateNote(note.id, { status: val })}
                options={[
                  { value: "backlog", label: "backlog" },
                  { value: "in-progress", label: "in-progress" },
                  { value: "done", label: "done" },
                ]}
              />
            </div>
            <div className="prop-cell">
              <span style={{ color: "var(--text-secondary)" }}>folder</span>
              <input
                type="text"
                value={folderDraft}
                onChange={(e) => setFolderDraft(e.target.value)}
                onBlur={() => {
                  const next = folderDraft.trim() || "Inbox";
                  onUpdateNote(note.id, { folder: next });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const next = folderDraft.trim() || "Inbox";
                    onUpdateNote(note.id, { folder: next });
                  }
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  textAlign: "right",
                  fontWeight: 500,
                  width: 110,
                  minWidth: 0,
                  outline: "none",
                }}
              />
            </div>
            <div className="prop-cell">
              <span style={{ color: "var(--text-secondary)" }}>tags</span>
              <input
                type="text"
                value={tagsDraft}
                placeholder="tag1, tag2"
                onChange={(e) => setTagsDraft(e.target.value)}
                onBlur={() => {
                  onUpdateNote(note.id, {
                    tags: tagsDraft
                      .split(",")
                      .map((t) => t.trim().replace(/^#/, ""))
                      .filter(Boolean),
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onUpdateNote(note.id, {
                      tags: tagsDraft
                        .split(",")
                        .map((t) => t.trim().replace(/^#/, ""))
                        .filter(Boolean),
                    });
                  }
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  textAlign: "right",
                  color: "var(--link)",
                  fontWeight: 500,
                  width: 130,
                  minWidth: 0,
                  outline: "none",
                }}
              />
            </div>
            {Object.entries(note.properties ?? {}).map(([k, v]) => (
              <div key={k} className="prop-cell">
                <span style={{ color: "var(--text-secondary)" }}>{k}</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <input
                    type="text"
                    value={v}
                    onChange={(e) =>
                      onUpdateNote(note.id, {
                        properties: { ...(note.properties ?? {}), [k]: e.target.value },
                      })
                    }
                    style={{
                      background: "transparent",
                      border: "none",
                      textAlign: "right",
                      fontWeight: 500,
                      width: 96,
                      outline: "none",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveCustomProperty(k)}
                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0 }}
                  >
                    <X size={11} />
                  </button>
                </span>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            <input
              value={newPropKey}
              onChange={(e) => setNewPropKey(e.target.value)}
              placeholder="Custom key (e.g. priority)"
              style={{
                flex: 1,
                minWidth: 110,
                padding: "4px 7px",
                borderRadius: 6,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                fontSize: "var(--text-meta)",
                outline: "none",
              }}
            />
            <input
              value={newPropVal}
              onChange={(e) => setNewPropVal(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onAddCustomProperty()}
              placeholder="Value (e.g. P0)"
              style={{
                flex: 1,
                minWidth: 100,
                padding: "4px 7px",
                borderRadius: 6,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface)",
                fontSize: "var(--text-meta)",
                outline: "none",
              }}
            />
            <button
              type="button"
              className="icon-btn bordered"
              onClick={onAddCustomProperty}
              style={{ fontSize: "var(--text-micro)" }}
            >
              + Prop
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
