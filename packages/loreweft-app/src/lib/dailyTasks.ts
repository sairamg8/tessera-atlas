/**
 * Lightweight, 100% Plain-Markdown Daily Carry-Forward & Urgency Engine.
 *
 * - Keeps all past Daily Notes untouched as honest historical records.
 * - Automatically carries forward unchecked `[ ]` tasks from earlier Daily Notes into Today.
 * - Immediately stops carrying forward once checked `[x]` (or explicitly dismissed) on a later day.
 * - Computes 3-tier blush-pink → rose → deep-crimson urgency levels for subconscious motivation.
 */

import type { VaultNote } from "../types/vault.ts";

export type UrgencyTier = 0 | 1 | 2 | 3;

export interface PendingDailyTask {
  key: string;
  cleanText: string;
  originDate: string; // YYYY-MM-DD (earliest date it appeared)
  scheduledDate: string | null; // YYYY-MM-DD if explicitly scheduled with 📅YYYY-MM-DD
  ageDays: number;
  urgency: UrgencyTier;
  rawLine: string;
}

export interface DailyTaskSummary {
  todayOpenCount: number;
  carryForwardCount: number;
  scheduledTodayCount: number;
  totalPendingCount: number;
  maxAgeDays: number;
  urgency: UrgencyTier;
  pendingRollovers: PendingDailyTask[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TASK_LINE_RE = /^(\s*)-\s*\[([ xX])\]\s+(.+)$/;
const ORIGIN_TOKEN_RE = /\s*↻(\d{4}-\d{2}-\d{2})/g;
const SCHEDULE_TOKEN_RE = /\s*📅(\d{4}-\d{2}-\d{2})/g;

export function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return formatLocalDate(dt);
}

export function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = fromDateStr.split("-").map(Number);
  const [ty, tm, td] = toDateStr.split("-").map(Number);
  const fromUtc = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/**
 * 3-tier subconscious pink → rose → deep crimson urgency mapping:
 * - Tier 1 (1–2 days): soft blush pink
 * - Tier 2 (3–4 days): medium rose pink
 * - Tier 3 (5+ days): deep crimson pink
 */
export function computeUrgencyTier(days: number): UrgencyTier {
  if (days <= 0) return 0;
  if (days <= 2) return 1;
  if (days <= 4) return 2;
  return 3;
}

export function stripTaskMetaTokens(text: string): string {
  return text
    .replace(ORIGIN_TOKEN_RE, "")
    .replace(SCHEDULE_TOKEN_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeTaskKey(text: string): string {
  return stripTaskMetaTokens(text).toLowerCase();
}

export function extractOriginToken(text: string): string | null {
  const m = text.match(/↻(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function extractScheduleToken(text: string): string | null {
  const m = text.match(/📅(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

interface ParsedTaskLine {
  checked: boolean;
  cleanText: string;
  key: string;
  originDate: string | null;
  scheduledDate: string | null;
}

function parseTaskLines(body: string): ParsedTaskLine[] {
  const out: ParsedTaskLine[] = [];
  let fence: { char: string; len: number } | null = null;
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const fm = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fm) {
      const marker = fm[1];
      const info = fm[2];
      if (!fence) {
        if (marker[0] === "~" || !info.includes("`")) {
          fence = { char: marker[0], len: marker.length };
        }
        continue;
      } else if (marker[0] === fence.char && marker.length >= fence.len && info.trim() === "") {
        fence = null;
        continue;
      }
    }
    if (fence) continue;

    const m = line.match(TASK_LINE_RE);
    if (!m) continue;
    const checked = m[2].toLowerCase() === "x";
    const rawContent = m[3].trim();
    const cleanText = stripTaskMetaTokens(rawContent);
    if (!cleanText) continue;
    out.push({
      checked,
      cleanText,
      key: cleanText.toLowerCase(),
      originDate: extractOriginToken(rawContent),
      scheduledDate: extractScheduleToken(rawContent),
    });
  }
  return out;
}

export function isDailyNote(note: VaultNote): boolean {
  return (
    !note.trashedAt &&
    (note.folder === "Daily" || note.folder.startsWith("Daily/")) &&
    DATE_RE.test(note.title.trim())
  );
}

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
