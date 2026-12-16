import type { AtlasErrorDetail } from "@atlas/shared";

/** How long an error stays when nobody hovers it, and after the pointer leaves it. */
export const ERROR_POPUP_MS = 9000;
export const ERROR_POPUP_AFTER_HOVER_MS = 4000;
/** One error bar at the bottom: a new error replaces the old one. */
const MAX_VISIBLE = 1;

export interface ErrorPopupItem extends AtlasErrorDetail {
  id: number;
  count: number;
}

/** Adds an error; the same title+message again bumps its count instead of stacking a copy. */
export function pushErrorItem(items: ErrorPopupItem[], detail: AtlasErrorDetail, id: number): ErrorPopupItem[] {
  const same = items.find((i) => i.title === detail.title && i.message === detail.message);
  if (same) return items.map((i) => (i === same ? { ...i, count: i.count + 1, id } : i));
  return [...items, { ...detail, id, count: 1 }].slice(-MAX_VISIBLE);
}
