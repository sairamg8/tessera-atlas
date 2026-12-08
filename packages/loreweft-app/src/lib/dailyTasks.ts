import type { VaultNote } from "../types/vault.ts";
import {
  computeUrgencyTier,
  diffCalendarDays,
  formatLocalDate,
  isDailyNote,
  parseTaskLines,
  type DailyTaskSummary,
} from "./dailyTaskParser.ts";
import { computePendingCarryForwards } from "./dailyTaskCarryForward.ts";

export * from "./dailyTaskParser.ts";
export { computePendingCarryForwards, mergeCarryForwardsIntoBody } from "./dailyTaskCarryForward.ts";

/**
 * Computes Sidebar notification badge count & highest urgency tier for Today.
 */
export function getDailyTaskSummary(
  notes: VaultNote[],
  todayStr = formatLocalDate()
): DailyTaskSummary {
  const pendingRollovers = computePendingCarryForwards(notes, todayStr);
  const todayNote = notes.find((n) => isDailyNote(n) && n.title.trim() === todayStr);

  let todayOpenCount = 0;
  let carriedInToday = 0;
  let scheduledTodayCount = 0;
  let maxAgeDays = pendingRollovers.reduce((m, r) => Math.max(m, r.ageDays), 0);

  if (todayNote) {
    for (const t of parseTaskLines(todayNote.body)) {
      if (t.checked) continue;
      if (t.scheduledDate && t.scheduledDate > todayStr) continue;
      todayOpenCount++;
      const effectiveOrigin =
        t.scheduledDate && t.originDate && t.scheduledDate > t.originDate
          ? t.scheduledDate
          : t.originDate;
      if (effectiveOrigin && effectiveOrigin < todayStr) {
        carriedInToday++;
        maxAgeDays = Math.max(maxAgeDays, diffCalendarDays(effectiveOrigin, todayStr));
      } else if (t.scheduledDate && t.scheduledDate < todayStr) {
        carriedInToday++;
        maxAgeDays = Math.max(maxAgeDays, diffCalendarDays(t.scheduledDate, todayStr));
      }
      if (t.scheduledDate === todayStr) {
        scheduledTodayCount++;
      }
    }
  }

  const carryForwardCount = carriedInToday + pendingRollovers.length;
  const totalPendingCount = todayOpenCount + pendingRollovers.length;
  const urgency = computeUrgencyTier(maxAgeDays);

  return {
    todayOpenCount,
    carryForwardCount,
    scheduledTodayCount,
    totalPendingCount,
    maxAgeDays,
    urgency,
    pendingRollovers,
  };
}
