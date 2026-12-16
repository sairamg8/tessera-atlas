import type { TesseraItem } from "@tessera/core";

export const parseTagTokens = (raw: string): string[] =>
  raw
    .split(",")
    .map((part) => part.trim().replace(/^#+/, "").toLowerCase())
    .filter(Boolean);

/** Up to six most-used tags across live items that the draft does not already have. */
export function suggestTags(allItems: TesseraItem[], existingTags: string[]): string[] {
  const existing = new Set(existingTags);
  const counts = new Map<string, number>();
  allItems.forEach((it) => {
    if (it.deletedAt) return;
    it.tags.forEach((t) => {
      if (!existing.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
    });
  });
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([t]) => t);
}

/** Folds any typed-but-unsubmitted tags into the draft and cleans the title before saving. */
export function normalizeZenDraft(src: TesseraItem, tagInput: string): TesseraItem {
  const pendingTags = parseTagTokens(tagInput).filter((t) => !src.tags.includes(t));
  return {
    ...src,
    tags: pendingTags.length ? [...src.tags, ...pendingTags] : src.tags,
    title: src.title.replace(/[\r\n]+/g, " ").trim() || src.body.trim().slice(0, 48) || "Untitled Note",
    updatedAt: Date.now()
  };
}
