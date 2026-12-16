import type { RefObject } from "react";
import { Plus } from "lucide-react";
import type { TesseraItem } from "@tessera/core";

interface Props {
  draft: TesseraItem;
  tagInput: string;
  setTagInput: (value: string) => void;
  tagInputRef: RefObject<HTMLInputElement | null>;
  suggestedTags: string[];
  addTag: (raw: string) => void;
  patchDraft: (patch: Partial<TesseraItem>) => void;
}

export function ZenTagsSection({ draft, tagInput, setTagInput, tagInputRef, suggestedTags, addTag, patchDraft }: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-secondary)" }}>Tags</span>
      <div className="zen-tag-composer" onClick={() => tagInputRef.current?.focus()}>
        {draft.tags.map((tag) => (
          <span key={tag} className="zen-tag-chip">
            <span>#{tag}</span>
            <button
              type="button"
              className="tab-del-x"
              title="Remove tag"
              aria-label={`Remove tag ${tag}`}
              onClick={(e) => {
                e.stopPropagation();
                patchDraft({ tags: draft.tags.filter((t) => t !== tag) });
              }}
            >
              ✕
            </button>
          </span>
        ))}
        <input
          ref={tagInputRef}
          type="text"
          enterKeyHint="done"
          autoCapitalize="none"
          autoCorrect="off"
          className="zen-tag-input"
          placeholder={draft.tags.length ? "Add tag…" : "Type tag name…"}
          value={tagInput}
          onChange={(e) => {
            const val = e.target.value;
            if (val.includes(",")) {
              const segments = val.split(",");
              const trailing = segments.pop() ?? "";
              const committed = segments.join(",");
              if (committed.trim()) addTag(committed);
              setTagInput(trailing);
            } else {
              setTagInput(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addTag(tagInput);
            } else if (e.key === "Backspace" && !tagInput && draft.tags.length) {
              patchDraft({ tags: draft.tags.slice(0, -1) });
            }
          }}
          onBlur={() => {
            if (tagInput.trim()) addTag(tagInput);
          }}
        />
        <button
          type="button"
          className="pill-btn zen-tag-add-btn"
          aria-label="Add tag"
          disabled={!tagInput.trim()}
          onClick={(e) => {
            e.stopPropagation();
            if (tagInput.trim()) addTag(tagInput);
            tagInputRef.current?.focus();
          }}
        >
          <Plus size={13} />
          <span>Add</span>
        </button>
      </div>
      {suggestedTags.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {suggestedTags.map((t) => (
            <button
              key={t}
              type="button"
              className="ws-tab"
              style={{ fontSize: "var(--text-micro)", padding: "3px 9px" }}
              onClick={() => addTag(t)}
            >
              + #{t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
