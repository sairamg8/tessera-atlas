import { ALL_WORKSPACES_ID, type TesseraItem } from "./types.ts";
import { isValidIsoDate } from "./time.ts";

/**
 * Rolls over any non-deleted, unfinished tasks whose dueDate is strictly before `todayIso`
 * to `todayIso`, preserving their original dueDate in `carriedFromDate`.
 */
export function rollOverOverdueItems(
  items: TesseraItem[],
  todayIso: string,
  nowTs: number = Date.now(),
  opts?: { workspaceId?: string }
): { items: TesseraItem[]; carriedCount: number } {
  const wsFilter = opts?.workspaceId && opts.workspaceId !== ALL_WORKSPACES_ID ? opts.workspaceId : null;
  let carriedCount = 0;
  const next = items.map((it) => {
    if (it.deletedAt || it.status === "done") return it;
    if (wsFilter && it.workspaceId !== wsFilter) return it;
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

/**
 * Computes the dueDate + carriedFromDate patch when a user explicitly changes or clears a task's dueDate.
 * Clears stale `carriedFromDate` on clear, future reschedule, or explicit move to Today.
 */
export function resolveDueDatePatch(
  existing: Pick<TesseraItem, "dueDate" | "carriedFromDate">,
  nextDueDate: string | null | undefined,
  todayIso: string
): Pick<TesseraItem, "dueDate" | "carriedFromDate"> {
  const validNext = isValidIsoDate(nextDueDate) ? nextDueDate : null;
  if (validNext === null || validNext > todayIso) {
    return { dueDate: validNext, carriedFromDate: null };
  }
  if (validNext === todayIso && existing.dueDate !== todayIso) {
    return { dueDate: validNext, carriedFromDate: null };
  }
  return {
    dueDate: validNext,
    carriedFromDate: existing.carriedFromDate ?? null
  };
}
