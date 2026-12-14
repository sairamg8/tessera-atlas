import type { TesseraItem } from "./types.ts";
import { isValidIsoDate } from "./time.ts";

/**
 * Rolls over any non-deleted, unfinished tasks whose dueDate is strictly before `todayIso`
 * to `todayIso`, preserving their original dueDate in `carriedFromDate`.
 */
export function rollOverOverdueItems(
  items: TesseraItem[],
  todayIso: string,
  nowTs: number = Date.now()
): { items: TesseraItem[]; carriedCount: number } {
  let carriedCount = 0;
  const next = items.map((it) => {
    if (it.deletedAt || it.status === "done") return it;
    if (!it.dueDate || !isValidIsoDate(it.dueDate) || it.dueDate >= todayIso) return it;
    carriedCount += 1;
    return {
      ...it,
      dueDate: todayIso,
      carriedFromDate: it.carriedFromDate || it.dueDate,
      updatedAt: nowTs
    };
  });
  return carriedCount > 0 ? { items: next, carriedCount } : { items, carriedCount: 0 };
}
