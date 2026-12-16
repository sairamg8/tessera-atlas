/**
 * Text colour (AFFiNE parity item 3b).
 *
 * A fixed palette, stored by NAME, never as a raw CSS value, so the colour
 * follows the active theme (light/dark palettes restyle `[data-text-color]`)
 * and nothing from a note file ever reaches a `style` attribute.
 *
 * Markdown form: `<span data-text-color="red">text</span>`. The md -> editor
 * parser only lets this exact span through (SAFE_INLINE_HTML_RE), and
 * parseHTML drops any colour name not in TEXT_COLORS (the text stays).
 * Obsidian / GitHub show the text uncoloured.
 */
import { Mark, mergeAttributes } from "@tiptap/core";
import { isTextColor, type TextColor } from "../../../lib/textColors.ts";

export { TEXT_COLORS, isTextColor, type TextColor } from "../../../lib/textColors.ts";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (color: TextColor) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
  }
}

export const TextColorMark = Mark.create({
  name: "textColor",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => {
          const c = el.getAttribute("data-text-color");
          return isTextColor(c) ? c : null;
        },
        renderHTML: (attrs) => (isTextColor(attrs.color) ? { "data-text-color": attrs.color } : {}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-text-color]",
        // Unknown colour names: no mark, the text itself is kept by the paragraph.
        getAttrs: (el) => (isTextColor((el as HTMLElement).getAttribute("data-text-color")) ? null : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});
