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

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TASK_LINE_RE = /^(\s*)-\s*\[([ xX])\]\s+(.+)$/;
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

export interface ParsedTaskLine {
  checked: boolean;
  cleanText: string;
  key: string;
  originDate: string | null;
  scheduledDate: string | null;
}

export function parseTaskLines(body: string): ParsedTaskLine[] {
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
