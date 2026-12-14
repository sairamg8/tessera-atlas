import type { FocusSession, Workspace } from "./types.ts";
import { shiftLocalIsoDate, toLocalIsoDate } from "./time.ts";


export interface PeakFocusWindow {
  startHour: number;
  endHour: number;
  sessionCount: number;
  totalMinutes: number;
  formattedRange: string;
}

export interface FlowBlockSummary {
  flowSessionIds: Set<string>;
  totalFlowMinutes: number;
  blockCount: number;
}

export interface FocusHeatmapDay {
  isoDate: string;
  label: string;
  minutes: number;
  sessions: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface FocusHeatmapGrid {
  weeks: FocusHeatmapDay[][];
  days: FocusHeatmapDay[];
  totalMinutes: number;
  activeDays: number;
  currentStreakDays: number;
  longestStreakDays: number;
  maxDayMinutes: number;
  /** Empty cells before the first day in the first week column (year-to-date mode, Monday-aligned). */
  leadingBlankDays: number;
}

export interface WorkspaceFocusStat {
  workspaceId: string;
  name: string;
  icon: string;
  colorHex: string;
  minutes: number;
  sessionCount: number;
  sharePercent: number;
}

export function isQualifyingSession(s: FocusSession): boolean {
  return !s.deletedAt && Number.isFinite(s.actualMinutes) && s.actualMinutes > 0;
}

/** Returns the canonical positive epoch timestamp for a qualifying focus session, or null if invalid/non-qualifying. */
export function getQualifyingSessionTimestamp(s: FocusSession): number | null {
  if (!isQualifyingSession(s)) return null;
  const ts = Number.isFinite(s.endTime) && s.endTime > 0 ? s.endTime : s.startTime;
  return Number.isFinite(ts) && ts > 0 ? ts : null;
}

/** Returns the local YYYY-MM-DD calendar date for a qualifying focus session, matching FocusHeatmap aggregation. */
export function getQualifyingSessionIsoDate(s: FocusSession): string | null {
  const ts = getQualifyingSessionTimestamp(s);
  return ts === null ? null : toLocalIsoDate(ts);
}

export interface SessionDaySlice {
  isoDate: string;
  minutes: number;
}

const MAX_SESSION_SPAN_DAYS = 14;

function nextLocalMidnight(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

/**
 * Splits a qualifying focus session's active minutes across the local calendar days it touched.
 * A session that runs 11:50 PM -> 12:10 AM contributes 10m to each day (pauses are excluded),
 * while same-day sessions keep a single slice with the exact `actualMinutes`.
 */
export function getSessionDaySlices(s: FocusSession): SessionDaySlice[] {
  const endIso = getQualifyingSessionIsoDate(s);
  if (!endIso) return [];
  const fallback: SessionDaySlice[] = [{ isoDate: endIso, minutes: s.actualMinutes }];
  const start = s.startTime;
  const end = s.endTime;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) return fallback;
  if (toLocalIsoDate(start) === toLocalIsoDate(end)) return fallback;
  if (end - start > MAX_SESSION_SPAN_DAYS * 86_400_000) return fallback;

  const segments: Array<[number, number]> = [];
  let cursor = start;
  const pauses = [...(s.interruptions ?? [])]
    .filter((i) => Number.isFinite(i.pausedAt))
    .sort((a, b) => a.pausedAt - b.pausedAt);
  for (const p of pauses) {
    const pausedAt = Math.max(cursor, Math.min(end, p.pausedAt));
    if (pausedAt > cursor) segments.push([cursor, pausedAt]);
    const resumedAt =
      typeof p.resumedAt === "number" && Number.isFinite(p.resumedAt)
        ? p.resumedAt
        : p.durationSeconds > 0
          ? p.pausedAt + p.durationSeconds * 1000
          : end;
    cursor = Math.max(cursor, Math.min(end, resumedAt));
  }
  if (end > cursor) segments.push([cursor, end]);

  const msByDay = new Map<string, number>();
  for (const [segStart, segEnd] of segments) {
    let t = segStart;
    while (t < segEnd) {
      const chunkEnd = Math.min(nextLocalMidnight(t), segEnd);
      const iso = toLocalIsoDate(t);
      msByDay.set(iso, (msByDay.get(iso) ?? 0) + (chunkEnd - t));
      t = chunkEnd;
    }
  }
  const totalMs = Array.from(msByDay.values()).reduce((a, b) => a + b, 0);
  if (totalMs <= 0 || msByDay.size <= 1) return fallback;

  const days = Array.from(msByDay.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const slices: SessionDaySlice[] = [];
  let assigned = 0;
  days.forEach(([isoDate, ms], idx) => {
    const isLast = idx === days.length - 1;
    const minutes = isLast
      ? Math.max(0, s.actualMinutes - assigned)
      : Math.round((s.actualMinutes * ms) / totalMs);
    assigned += minutes;
    if (minutes > 0) slices.push({ isoDate, minutes });
  });
  return slices.length ? slices : fallback;
}

/** Minutes of this session that fall on the given local calendar date (0 when it did not touch that day). */
export function getSessionMinutesOnDate(s: FocusSession, isoDate: string): number {
  return getSessionDaySlices(s).find((slice) => slice.isoDate === isoDate)?.minutes ?? 0;
}

export function formatHourLabel(hour24: number): string {
  const normalized = ((Math.trunc(hour24) % 24) + 24) % 24;
  const suffix = normalized >= 12 ? "PM" : "AM";
  const hour12 = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${hour12}:00 ${suffix}`;
}

/** Filters focus sessions to the rolling N-day window (inclusive of today). */
export function filterRollingSessions(
  sessions: FocusSession[],
  days: number,
  nowTs: number = Date.now()
): FocusSession[] {
  const safeDays = Math.max(1, Math.trunc(days));
  const cutoffIso = shiftLocalIsoDate(nowTs, -(safeDays - 1));
  return sessions.filter((s) => {
    const iso = getQualifyingSessionIsoDate(s);
    return iso !== null && iso >= cutoffIso;
  });
}

/**
 * Finds the best 2-hour circadian focus window weighted by logged minutes and FQS.
 * Ported directly from FlexPomo's FocusAnalytics.computePeakFocusWindow.
 */
export function computePeakFocusWindow(
  sessions: FocusSession[],
  opts?: { minSessions?: number }
): PeakFocusWindow | null {
  const minSessions = opts?.minSessions ?? 3;
  const valid = sessions.filter(isQualifyingSession);
  if (valid.length < minSessions) return null;

  const hourScores = new Array<number>(24).fill(0);
  const hourMinutes = new Array<number>(24).fill(0);
  const hourCounts = new Array<number>(24).fill(0);

  for (const s of valid) {
    const ts = Number.isFinite(s.startTime) && s.startTime > 0 ? s.startTime : s.endTime;
    const hour = new Date(ts).getHours();
    const mins = s.actualMinutes;
    const fqs = Number.isFinite(s.fqs) ? Math.max(0, Math.min(100, s.fqs)) : 80;
    const quality = fqs / 100;
    hourScores[hour] = (hourScores[hour] ?? 0) + mins * (0.5 + 0.5 * quality);
    hourMinutes[hour] = (hourMinutes[hour] ?? 0) + mins;
    hourCounts[hour] = (hourCounts[hour] ?? 0) + 1;
  }

  let bestHour = 0;
  let bestScore = -1;
  for (let h = 0; h < 24; h++) {
    const next = (h + 1) % 24;
    const score = (hourScores[h] ?? 0) + (hourScores[next] ?? 0);
    if (score > bestScore) {
      bestScore = score;
      bestHour = h;
    }
  }

  if (bestScore <= 0) return null;
  const nextHour = (bestHour + 1) % 24;
  const endHour = (bestHour + 2) % 24;
  return {
    startHour: bestHour,
    endHour,
    sessionCount: (hourCounts[bestHour] ?? 0) + (hourCounts[nextHour] ?? 0),
    totalMinutes: (hourMinutes[bestHour] ?? 0) + (hourMinutes[nextHour] ?? 0),
    formattedRange: `${formatHourLabel(bestHour)} – ${formatHourLabel(endHour)}`
  };
}
