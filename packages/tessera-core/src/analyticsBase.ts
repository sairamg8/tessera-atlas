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
