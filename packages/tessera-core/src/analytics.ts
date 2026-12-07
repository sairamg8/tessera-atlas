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

/** Average ratio of actual logged minutes vs. planned minutes, clamped 0–100%. */
export function computePlanAccuracyPercent(sessions: FocusSession[]): number | null {
  const valid = sessions.filter(
    (s) => isQualifyingSession(s) && Number.isFinite(s.plannedMinutes) && s.plannedMinutes > 0
  );
  if (!valid.length) return null;

  const totalRatio = valid.reduce((sum, s) => {
    const ratio = Math.max(0, Math.min(1, s.actualMinutes / s.plannedMinutes));
    return sum + ratio;
  }, 0);
  return Math.round((totalRatio / valid.length) * 100);
}

/**
 * Detects runs of 2+ consecutive sessions in the same workspace within maxGapMinutes (default 15m).
 * Ported from FlexPomo's FocusAnalytics.detectFlowBlocks.
 */
export function detectFlowBlocks(
  sessions: FocusSession[],
  opts?: { maxGapMinutes?: number }
): FlowBlockSummary {
  const maxGapMs = Math.max(1, opts?.maxGapMinutes ?? 15) * 60_000;
  const sorted = sessions
    .filter(isQualifyingSession)
    .sort((a, b) => a.startTime - b.startTime);

  const flowSessionIds = new Set<string>();
  let blockCount = 0;
  let totalFlowMinutes = 0;

  let i = 0;
  while (i < sorted.length) {
    const run: FocusSession[] = [sorted[i]!];
    let j = i + 1;
    while (j < sorted.length) {
      const prev = run[run.length - 1]!;
      const curr = sorted[j]!;
      const prevEnd =
        Number.isFinite(prev.endTime) && prev.endTime >= prev.startTime
          ? prev.endTime
          : prev.startTime + prev.actualMinutes * 60_000;
      const gapMs = curr.startTime - prevEnd;
      const sameContext = prev.workspaceId === curr.workspaceId || prev.itemId === curr.itemId;
      if (sameContext && gapMs >= 0 && gapMs <= maxGapMs) {
        run.push(curr);
        j++;
      } else {
        break;
      }
    }

    if (run.length >= 2) {
      blockCount++;
      for (const s of run) {
        flowSessionIds.add(s.id);
        totalFlowMinutes += s.actualMinutes;
      }
    }
    i = j;
  }

  return { flowSessionIds, totalFlowMinutes, blockCount };
}

/** Builds a Monday-aligned N-week Focus Activity heatmap grid (default 12 weeks). */
export function buildFocusHeatmap(
  sessions: FocusSession[],
  opts?: { weeks?: number; nowTs?: number }
): FocusHeatmapGrid {
  const numWeeks = Math.max(1, Math.min(52, Math.trunc(opts?.weeks ?? 12)));
  const nowTs = opts?.nowTs ?? Date.now();
  const today = new Date(nowTs);
  const todayIso = toLocalIsoDate(nowTs);
  const mondayOffset = (today.getDay() + 6) % 7;
  const totalDays = (numWeeks - 1) * 7 + mondayOffset + 1;
  const startIso = shiftLocalIsoDate(todayIso, -(totalDays - 1));

  const dayMap = new Map<string, { minutes: number; sessions: number }>();
  for (const s of sessions) {
    const iso = getQualifyingSessionIsoDate(s);
    if (!iso) continue;
    const cur = dayMap.get(iso) ?? { minutes: 0, sessions: 0 };
    cur.minutes += s.actualMinutes;
    cur.sessions += 1;
    dayMap.set(iso, cur);
  }

  const rawDays: Array<{ isoDate: string; label: string; minutes: number; sessions: number }> = [];
  let maxDayMinutes = 0;
  let totalMinutes = 0;
  let activeDays = 0;

  for (let offset = 0; offset < totalDays; offset++) {
    const isoDate = shiftLocalIsoDate(startIso, offset);
    const stat = dayMap.get(isoDate) ?? { minutes: 0, sessions: 0 };
    const [y, m, d] = isoDate.split("-").map(Number);
    const label = new Date(y!, m! - 1, d!).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric"
    });
    if (stat.minutes > maxDayMinutes) maxDayMinutes = stat.minutes;
    if (stat.minutes > 0) {
      totalMinutes += stat.minutes;
      activeDays += 1;
    }
    rawDays.push({ isoDate, label, minutes: stat.minutes, sessions: stat.sessions });
  }

  const computeLevel = (minutes: number): 0 | 1 | 2 | 3 | 4 => {
    if (minutes <= 0) return 0;
    const scale = Math.max(60, maxDayMinutes);
    const ratio = minutes / scale;
    if (ratio >= 0.75) return 4;
    if (ratio >= 0.45) return 3;
    if (ratio >= 0.2) return 2;
    return 1;
  };

  const days: FocusHeatmapDay[] = rawDays.map((d) => ({
    ...d,
    level: computeLevel(d.minutes)
  }));

  // Compute streaks across the grid
  let longestStreakDays = 0;
  let runningStreak = 0;
  for (const day of days) {
    if (day.minutes > 0) {
      runningStreak += 1;
      if (runningStreak > longestStreakDays) longestStreakDays = runningStreak;
    } else {
      runningStreak = 0;
    }
  }

  // Current streak counts backwards from today (or yesterday if today hasn't logged yet)
  let currentStreakDays = 0;
  let idx = days.length - 1;
  if (idx >= 0 && days[idx]!.minutes === 0) {
    idx -= 1;
  }
  while (idx >= 0 && days[idx]!.minutes > 0) {
    currentStreakDays += 1;
    idx -= 1;
  }

  const weeks: FocusHeatmapDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return {
    weeks,
    days,
    totalMinutes,
    activeDays,
    currentStreakDays,
    longestStreakDays,
    maxDayMinutes
  };
}

/** Computes focus minute totals and share per workspace over a rolling day window (default 7 days). */
export function computeWorkspaceBreakdown(
  sessions: FocusSession[],
  workspaces: Workspace[],
  opts?: { days?: number; nowTs?: number }
): WorkspaceFocusStat[] {
  const scoped = opts?.days ? filterRollingSessions(sessions, opts.days, opts.nowTs) : sessions.filter(isQualifyingSession);
  const byWs = new Map<string, { minutes: number; sessionCount: number }>();
  let totalMinutes = 0;

  for (const s of scoped) {
    const cur = byWs.get(s.workspaceId) ?? { minutes: 0, sessionCount: 0 };
    cur.minutes += s.actualMinutes;
    cur.sessionCount += 1;
    byWs.set(s.workspaceId, cur);
    totalMinutes += s.actualMinutes;
  }

  if (totalMinutes <= 0) return [];

  const wsMap = new Map(workspaces.map((w) => [w.id, w]));
  return Array.from(byWs.entries())
    .map(([workspaceId, stat]) => {
      const ws = wsMap.get(workspaceId);
      return {
        workspaceId,
        name: ws?.name ?? "Workspace",
        icon: ws?.icon ?? "◉",
        colorHex: ws?.colorHex ?? "#4f46e5",
        minutes: stat.minutes,
        sessionCount: stat.sessionCount,
        sharePercent: Math.round((stat.minutes / totalMinutes) * 100)
      };
    })
    .sort((a, b) => b.minutes - a.minutes);
}
