import type { VaultNote } from "../types/vault.ts";
import {
  computeUrgencyTier,
  diffCalendarDays,
  isDailyNote,
  parseTaskLines,
  type PendingDailyTask,
} from "./dailyTaskParser.ts";

/**
 * Scans previous Daily Notes (< targetDate) to find all unchecked tasks that were never
 * completed on a later date (and not already present on targetDate).
 */
export function computePendingCarryForwards(
  notes: VaultNote[],
  targetDate: string
): PendingDailyTask[] {
  const dailyNotes = notes
    .filter(isDailyNote)
    .sort((a, b) => a.title.localeCompare(b.title));

  const targetNote = dailyNotes.find((n) => n.title.trim() === targetDate);
  const dismissedKeys = new Set<string>(
    (targetNote?.properties?.dismissedTasks ?? "")
      .split("||")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  // Track each task's lifecycle chronologically through targetDate
  const tracker = new Map<
    string,
    {
      cleanText: string;
      originDate: string;
      scheduledDate: string | null;
      completedOnOrBeforeTarget: boolean;
      completedDate: string | null;
      presentOnTarget: boolean;
    }
  >();

  for (const dn of dailyNotes) {
    const noteDate = dn.title.trim();
    if (noteDate > targetDate) continue;

    for (const t of parseTaskLines(dn.body)) {
      const effectiveOrigin = t.originDate ?? noteDate;
      const existing = tracker.get(t.key);

      if (!existing) {
        tracker.set(t.key, {
          cleanText: t.cleanText,
          originDate: effectiveOrigin,
          scheduledDate: t.scheduledDate,
          completedOnOrBeforeTarget: t.checked,
          completedDate: t.checked ? noteDate : null,
          presentOnTarget: noteDate === targetDate,
        });
      } else {
        if (effectiveOrigin < existing.originDate && !existing.completedOnOrBeforeTarget) {
          existing.originDate = effectiveOrigin;
        }
        existing.scheduledDate = t.scheduledDate;
        existing.cleanText = t.cleanText;
        if (t.checked) {
          existing.completedOnOrBeforeTarget = true;
          existing.completedDate = noteDate;
        } else if (
          noteDate === targetDate ||
          (existing.completedOnOrBeforeTarget &&
            (!existing.completedDate || noteDate > existing.completedDate) &&
            !t.originDate)
        ) {
          // Explicitly reopened on targetDate or newly re-added on a later day
          existing.completedOnOrBeforeTarget = false;
          existing.originDate = effectiveOrigin;
        }
        if (noteDate === targetDate) {
          existing.presentOnTarget = true;
        }
      }
    }
  }

  const pending: PendingDailyTask[] = [];
  for (const [key, info] of tracker.entries()) {
    if (info.completedOnOrBeforeTarget) continue;
    if (info.presentOnTarget) continue;
    if (dismissedKeys.has(key)) continue;
    // If scheduled for a future date after targetDate, do not carry into targetDate yet
    if (info.scheduledDate && info.scheduledDate > targetDate) continue;

    const effectiveStart =
      info.scheduledDate && info.scheduledDate > info.originDate
        ? info.scheduledDate
        : info.originDate;
    const ageDays =
      info.scheduledDate === targetDate
        ? 0
        : Math.max(1, diffCalendarDays(effectiveStart, targetDate));
    const schedSuffix = info.scheduledDate ? ` 📅${info.scheduledDate}` : "";
    const rawLine = `- [ ] ${info.cleanText} ↻${info.originDate}${schedSuffix}`;
    pending.push({
      key,
      cleanText: info.cleanText,
      originDate: info.originDate,
      scheduledDate: info.scheduledDate,
      ageDays,
      urgency: computeUrgencyTier(ageDays),
      rawLine,
    });
  }

  // Sort oldest / most urgent first
  return pending.sort((a, b) => b.ageDays - a.ageDays);
}

/**
 * Injects newly rolled-over tasks into Today's Daily Note body under `## Carried Forward`
 * without disturbing existing notes or duplicating tasks.
 */
export function mergeCarryForwardsIntoBody(
  existingBody: string,
  rollovers: PendingDailyTask[]
): string {
  if (rollovers.length === 0) return existingBody;
  const linesToAdd = rollovers.map((r) => r.rawLine).join("\n");

  const sectionRe = /^##\s+Carried Forward\s*$/m;
  const match = existingBody.match(sectionRe);
  if (match && typeof match.index === "number") {
    const insertIdx = match.index + match[0].length;
    return `${existingBody.slice(0, insertIdx)}\n${linesToAdd}${existingBody.slice(insertIdx)}`;
  }

  const trimmed = existingBody.trim();
  if (!trimmed) {
    return `## Carried Forward\n${linesToAdd}\n`;
  }
  return `## Carried Forward\n${linesToAdd}\n\n${trimmed}`;
}
