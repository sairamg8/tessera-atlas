/**
 * Text colour palette (AFFiNE parity item 3b). Stored in notes by NAME, never
 * as a CSS value, so the colour follows the theme and nothing from a note file
 * reaches a `style` attribute. Used by TextColorMark (editor), the Markdown
 * serializer and the md -> editor allow-list (SAFE_INLINE_HTML_RE).
 */
export const TEXT_COLORS = ["gray", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
export type TextColor = (typeof TEXT_COLORS)[number];

export function isTextColor(value: unknown): value is TextColor {
  return typeof value === "string" && (TEXT_COLORS as readonly string[]).includes(value);
}
