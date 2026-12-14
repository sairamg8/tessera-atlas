import type { FocusSession, Workspace } from "./types.ts";
import { shiftLocalIsoDate, toLocalIsoDate } from "./time.ts";
import { type FlowBlockSummary, type FocusHeatmapDay, type FocusHeatmapGrid, type WorkspaceFocusStat, filterRollingSessions, getSessionDaySlices, isQualifyingSession } from "./analyticsBase.ts";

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

/**
 * Builds a Monday-aligned Focus Activity heatmap grid.
 * - Default: rolling N weeks (default 12) ending today.
 * - `yearToDate: true`: Jan 1 of the current year through today only (no future cells), so a new box
 *   appears each day. Sessions crossing midnight are split across both days.
 */
export function buildFocusHeatmap(
  sessions: FocusSession[],
  opts?: { weeks?: number; nowTs?: number; yearToDate?: boolean }
): FocusHeatmapGrid {
  const nowTs = opts?.nowTs ?? Date.now();
  const today = new Date(nowTs);
  const todayIso = toLocalIsoDate(nowTs);
  let totalDays: number;
  let startIso: string;
  let leadingBlankDays = 0;
  if (opts?.yearToDate) {
    startIso = `${today.getFullYear()}-01-01`;
    totalDays = Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)) / 86_400_000) + 1;
    leadingBlankDays = (new Date(today.getFullYear(), 0, 1).getDay() + 6) % 7;
  } else {
    const numWeeks = Math.max(1, Math.min(52, Math.trunc(opts?.weeks ?? 12)));
    const mondayOffset = (today.getDay() + 6) % 7;
    totalDays = (numWeeks - 1) * 7 + mondayOffset + 1;
    startIso = shiftLocalIsoDate(todayIso, -(totalDays - 1));
  }

  const dayMap = new Map<string, { minutes: number; sessions: number }>();
  for (const s of sessions) {
    for (const slice of getSessionDaySlices(s)) {
      const cur = dayMap.get(slice.isoDate) ?? { minutes: 0, sessions: 0 };
      cur.minutes += slice.minutes;
      cur.sessions += 1;
      dayMap.set(slice.isoDate, cur);
    }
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

  // Current streak counts backwards from today (or yesterday if today hasn't logged yet),
  // independent of the visible window so it survives a year rollover.
  let currentStreakDays = 0;
  let cursorIso = todayIso;
  if ((dayMap.get(cursorIso)?.minutes ?? 0) === 0) cursorIso = shiftLocalIsoDate(cursorIso, -1);
  while ((dayMap.get(cursorIso)?.minutes ?? 0) > 0) {
    currentStreakDays += 1;
    cursorIso = shiftLocalIsoDate(cursorIso, -1);
  }

  const weeks: FocusHeatmapDay[][] = [];
  let cursor = 0;
  while (cursor < days.length) {
    const size = weeks.length === 0 ? 7 - leadingBlankDays : 7;
    weeks.push(days.slice(cursor, cursor + size));
    cursor += size;
  }

  return {
    weeks,
    days,
    totalMinutes,
    activeDays,
    currentStreakDays,
    longestStreakDays,
    maxDayMinutes,
    leadingBlankDays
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
