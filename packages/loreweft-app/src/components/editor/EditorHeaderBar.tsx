import type { RefObject } from "react";
import { PanelRight, Pin, Star } from "lucide-react";
import type { VaultNote } from "../../types/vault";

const DOC_ICONS = ["📝", "🧭", "⚡", "🧠", "📐", "📌", "📚", "🚀", "🔬", "🎨"];

interface EditorHeaderBarProps {
  note: VaultNote;
  titleInputRef: RefObject<HTMLInputElement | null>;
  titleDraft: string;
  iconPickerOpen: boolean;
  onToggleIconPicker: () => void;
  onSelectIcon: (icon: string) => void;
  onTitleChange: (title: string) => void;
  onCommitTitle: () => void;
  onTitleEnter: () => void;
  onTogglePin: () => void;
  onToggleFavorite: () => void;
  onToggleInspector?: () => void;
}

export function EditorHeaderBar({
  note,
  titleInputRef,
  titleDraft,
  iconPickerOpen,
  onToggleIconPicker,
  onSelectIcon,
  onTitleChange,
  onCommitTitle,
  onTitleEnter,
  onTogglePin,
  onToggleFavorite,
  onToggleInspector,
}: EditorHeaderBarProps) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, position: "relative" }}>
      <button
        type="button"
        onClick={onToggleIconPicker}
        title="Choose document icon"
        style={{
          fontSize: 28,
          lineHeight: 1,
          background: "none",
          border: "none",
          cursor: "pointer",
          padding: "2px 4px",
          borderRadius: 8,
        }}
      >
        {note.icon ?? "📝"}
      </button>
      {iconPickerOpen && (
        <div
          className="affine-floating-menu"
          style={{
            position: "absolute",
            top: 44,
            left: 0,
            display: "flex",
            flexWrap: "wrap",
            maxWidth: "calc(100vw - 32px)",
            gap: 4,
            padding: 6,
            zIndex: 55,
          }}
        >
          {DOC_ICONS.map((ic) => (
            <button
              type="button"
              key={ic}
              onClick={() => onSelectIcon(ic)}
              style={{
                fontSize: 18,
                padding: "4px 6px",
                border: "none",
                background: "transparent",
                borderRadius: 6,
                cursor: "pointer",
              }}
            >
              {ic}
            </button>
          ))}
        </div>
      )}

      <input
        ref={titleInputRef}
        type="text"
        className="lore-title-input"
        value={titleDraft}
        placeholder="Untitled Note"
        onChange={(e) => onTitleChange(e.target.value)}
        onBlur={onCommitTitle}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onTitleEnter();
          }
        }}
      />

      <button
        type="button"
        className="icon-btn"
        onClick={onTogglePin}
        title={note.pinned ? "Unpin from Vault" : "Pin to Vault"}
        aria-label={note.pinned ? "Unpin from Vault" : "Pin to Vault"}
        style={{ color: note.pinned ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }}
      >
        <Pin size={17} />
      </button>

      <button
        type="button"
        className="icon-btn"
        onClick={onToggleFavorite}
        title={note.favorite ? "Remove from Favorites" : "Add to Favorites"}
        aria-label={note.favorite ? "Remove from Favorites" : "Add to Favorites"}
        style={{ color: note.favorite ? "var(--status-warn)" : "var(--text-muted)", flexShrink: 0 }}
      >
        <Star size={18} fill={note.favorite ? "currentColor" : "none"} />
      </button>

      {onToggleInspector && (
        <button
          type="button"
          className="icon-btn only-mobile"
          onClick={onToggleInspector}
          title="Page Info & History"
          aria-label="Open Page Inspector"
          style={{ color: "var(--text-muted)", flexShrink: 0 }}
        >
          <PanelRight size={17} />
        </button>
      )}
    </div>
  );
}
