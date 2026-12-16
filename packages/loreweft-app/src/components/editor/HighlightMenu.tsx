import type { Editor } from "@tiptap/react";
import { TEXT_COLORS, type TextColor } from "../../lib/textColors.ts";

const HIGHLIGHT_COLORS = [
  { label: "Warm Amber", color: "rgba(217, 147, 76, 0.34)" },
  { label: "Soft Mint", color: "rgba(74, 163, 139, 0.30)" },
  { label: "Calm Sky", color: "rgba(92, 158, 196, 0.30)" },
  { label: "Gentle Rose", color: "rgba(200, 93, 107, 0.28)" },
  { label: "Soft Violet", color: "rgba(134, 104, 199, 0.28)" },
];

const label = (c: string) => c[0].toUpperCase() + c.slice(1);

/**
 * Colour menu of the bubble toolbar (AFFiNE parity item 3b): text colour on
 * the first row (palette names, see lib/textColors.ts), background highlight
 * on the second. "Default" / "×" remove the colour.
 */
export function HighlightMenu({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const activeText = editor.getAttributes("textColor").color as TextColor | undefined;
  const pickText = (c: TextColor | null) => {
    const chain = editor.chain().focus();
    (c ? chain.setTextColor(c) : chain.unsetTextColor()).run();
    onClose();
  };

  return (
    <div className="affine-floating-menu lw-color-menu" role="menu" aria-label="Text and highlight colour">
      <span className="lw-color-menu__label">Text</span>
      <div className="lw-color-menu__row">
        <button
          type="button"
          title="Default text colour"
          aria-label="Default text colour"
          className={`lw-color-swatch ${activeText ? "" : "is-active"}`}
          onClick={() => pickText(null)}
        >
          A
        </button>
        {TEXT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            title={`${label(c)} text`}
            aria-label={`${label(c)} text`}
            data-text-color={c}
            className={`lw-color-swatch ${activeText === c ? "is-active" : ""}`}
            onClick={() => pickText(c)}
          >
            A
          </button>
        ))}
      </div>
      <span className="lw-color-menu__label">Highlight</span>
      <div className="lw-color-menu__row">
        {HIGHLIGHT_COLORS.map((hc) => (
          <button
            key={hc.label}
            type="button"
            title={hc.label}
            aria-label={`${hc.label} highlight`}
            className="lw-color-swatch lw-color-swatch--dot"
            style={{ background: hc.color }}
            onClick={() => {
              editor.chain().focus().toggleHighlight({ color: hc.color }).run();
              onClose();
            }}
          />
        ))}
        <button
          type="button"
          title="Clear Highlight"
          aria-label="Clear highlight"
          className="lw-color-swatch"
          onClick={() => {
            editor.chain().focus().unsetHighlight().run();
            onClose();
          }}
        >
          ×
        </button>
      </div>
    </div>
  );
}
