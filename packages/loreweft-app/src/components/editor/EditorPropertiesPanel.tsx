import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import { ChevronDown, ChevronRight, Paperclip, Search, Trash2, X } from "lucide-react";
import type { NoteStatus, VaultNote } from "../../types/vault";
import { NoteStatusChip } from "./NoteStatusChip";
import { NoteModeSwitch } from "../NoteModeSwitch";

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
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            padding: "3px 8px",
            borderRadius: 6,
            border: "none",
            background: "transparent",
            color: "var(--text-muted)",
            fontSize: "var(--text-meta)",
            cursor: "pointer",
          }}
        >
          {expanded ? <ChevronDown size={14} style={{ flexShrink: 0 }} /> : <ChevronRight size={14} style={{ flexShrink: 0 }} />}
          <span style={{ flexShrink: 0 }}>Properties</span>
          <span style={{ color: "var(--link)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {note.tags.map((t) => `#${t}`).join(" ")}
          </span>
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <NoteModeSwitch noteId={note.id} mode="page" compact />
          <NoteStatusChip status={note.status} body={note.body} onChange={(next) => onUpdateNote(note.id, { status: next })} />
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
              <span className="prop-key">status</span>
              <div className="prop-val-wrap">
                <AtlasSelect<NoteStatus>
                  ariaLabel="Note status"
                  size="sm"
                  value={note.status}
                  onChange={(val) => onUpdateNote(note.id, { status: val })}
                  options={[
                    { value: "backlog", label: "Backlog" },
                    { value: "in-progress", label: "In progress" },
                    { value: "done", label: "Done" },
                  ]}
                />
              </div>
            </div>
            <div className="prop-cell">
              <span className="prop-key">folder</span>
              <div className="prop-val-wrap">
                <input
                  type="text"
                  className="prop-input"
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
                />
              </div>
            </div>
            <div className="prop-cell">
              <span className="prop-key">tags</span>
              <div className="prop-val-wrap">
                <input
                  type="text"
                  className="prop-input"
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
                  style={{ color: "var(--link)" }}
                />
              </div>
            </div>
            {Object.entries(note.properties ?? {}).map(([k, v]) => (
              <div key={k} className="prop-cell">
                <span className="prop-key" title={k}>{k}</span>
                <span className="prop-val-wrap">
                  <input
                    type="text"
                    className="prop-input"
                    value={v}
                    onChange={(e) =>
                      onUpdateNote(note.id, {
                        properties: { ...(note.properties ?? {}), [k]: e.target.value },
                      })
                    }
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveCustomProperty(k)}
                    aria-label={`Remove ${k} property`}
                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 0, flexShrink: 0 }}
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
