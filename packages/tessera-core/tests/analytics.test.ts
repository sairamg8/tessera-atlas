import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFocusHeatmap,
  computePeakFocusWindow,
  computePlanAccuracyPercent,
  computeWorkspaceBreakdown,
  createBreakTimer,
  createInitialSnapshot,
  detectFlowBlocks,
  extendBreakTimer,
  formatDueDateLabel,
  getOverdueItems,
  getQualifyingSessionIsoDate,
  getQualifyingSessionTimestamp,
  getSessionDaySlices,
  getSessionMinutesOnDate,
  isItemOverdue,
  shiftLocalIsoDate,
  tickBreakTimer,
  toggleBreakPause,
  toLocalIsoDate
} from "../src/index.ts";
import type { FocusSession } from "../src/types.ts";

function makeSession(overrides: Partial<FocusSession>): FocusSession {
  const start = overrides.startTime ?? new Date(2026, 11, 3, 10, 0, 0).getTime();
  const actual = overrides.actualMinutes ?? 30;
  return {
    id: overrides.id ?? `s_${Math.random().toString(36).slice(2, 7)}`,
    itemId: overrides.itemId ?? "n_1",
    itemKey: overrides.itemKey ?? "TES-1",
    itemTitle: overrides.itemTitle ?? "Deep work",
    workspaceId: overrides.workspaceId ?? "ws_eng",
    startTime: start,
    endTime: overrides.endTime ?? start + actual * 60_000,
    plannedMinutes: overrides.plannedMinutes ?? 30,
    actualMinutes: actual,
    interruptions: overrides.interruptions ?? [],
    fqs: overrides.fqs ?? 92,
    completed: overrides.completed ?? true,
    updatedAt: overrides.updatedAt ?? start + actual * 60_000,
    deletedAt: overrides.deletedAt ?? null
  };
}

test("dueDate helpers detect overdue unfinished tasks and format labels cleanly", () => {
  const now = new Date(2026, 11, 3, 11, 0, 0).getTime(); // 2026-12-03
  const today = toLocalIsoDate(now);
  assert.equal(today, "2026-12-03");
  assert.equal(shiftLocalIsoDate(today, 1), "2026-12-04");
  assert.equal(shiftLocalIsoDate(today, -2), "2026-12-01");

  const snap = createInitialSnapshot(now);
  const items = [
    { ...snap.items[0]!, id: "a", status: "todo" as const, dueDate: "2026-12-01" },
    { ...snap.items[1]!, id: "b", status: "done" as const, dueDate: "2026-11-30" },
    { ...snap.items[2]!, id: "c", status: "inprogress" as const, dueDate: "2026-12-02" },
    { ...snap.items[3]!, id: "d", status: "todo" as const, dueDate: "2026-12-03" },
    { ...snap.items[4]!, id: "e", status: "todo" as const, dueDate: "2026-11-29", deletedAt: now }
  ];

  assert.equal(isItemOverdue(items[0]!, now), true);
  assert.equal(isItemOverdue(items[1]!, now), false);
  assert.equal(isItemOverdue(items[3]!, now), false);
  assert.equal(isItemOverdue(items[4]!, now), false);

  const overdue = getOverdueItems(items, now);
  assert.deepEqual(overdue.map((i) => i.id), ["a", "c"]);

  assert.equal(formatDueDateLabel("2026-12-03", now).tone, "today");
  assert.equal(formatDueDateLabel("2026-12-04", now).tone, "tomorrow");
  assert.equal(formatDueDateLabel("2026-12-01", now).tone, "overdue");
  assert.equal(formatDueDateLabel("2026-12-10", now).tone, "upcoming");
  assert.equal(formatDueDateLabel(null, now).tone, "none");
});

test("Focus Intelligence computes peak circadian window, plan accuracy, and flow blocks", () => {
  const s1 = makeSession({
    id: "s1",
    workspaceId: "ws_eng",
    startTime: new Date(2026, 11, 2, 9, 0).getTime(),
    plannedMinutes: 45,
    actualMinutes: 45,
    fqs: 96
  });
  const s2 = makeSession({
    id: "s2",
    workspaceId: "ws_eng",
    startTime: new Date(2026, 11, 2, 9, 55).getTime(), // 10m gap after s1 ends at 9:45 -> flow block!
    plannedMinutes: 40,
    actualMinutes: 30,
    fqs: 88
  });
  const s3 = makeSession({
    id: "s3",
    workspaceId: "ws_eng",
    startTime: new Date(2026, 11, 3, 10, 15).getTime(),
    plannedMinutes: 30,
    actualMinutes: 30,
    fqs: 94
  });
  const s4 = makeSession({
    id: "s4",
    workspaceId: "ws_design",
    startTime: new Date(2026, 11, 3, 16, 0).getTime(),
    plannedMinutes: 25,
    actualMinutes: 25,
    fqs: 70
  });

  const peak = computePeakFocusWindow([s1, s2, s3, s4]);
  assert.ok(peak);
  assert.equal(peak.startHour, 9);
  assert.equal(peak.endHour, 11);
  assert.equal(peak.sessionCount, 3);
  assert.equal(peak.formattedRange, "9:00 AM – 11:00 AM");
  assert.equal(computePeakFocusWindow([s1, s2]), null);

  // Plan accuracy: (1.0 + 0.75 + 1.0 + 1.0) / 4 = 93.75 -> 94%
  assert.equal(computePlanAccuracyPercent([s1, s2, s3, s4]), 94);

  const flow = detectFlowBlocks([s1, s2, s3, s4]);
  assert.equal(flow.blockCount, 1);
  assert.equal(flow.totalFlowMinutes, 75);
  assert.equal(flow.flowSessionIds.has("s1"), true);
  assert.equal(flow.flowSessionIds.has("s2"), true);
  assert.equal(flow.flowSessionIds.has("s3"), false);
});

test("buildFocusHeatmap and computeWorkspaceBreakdown produce accurate streaks and shares", () => {
  const now = new Date(2026, 11, 3, 14, 0).getTime(); // Thu Dec 3, 2026
  const snap = createInitialSnapshot(now);
  const sessions = [
    makeSession({ id: "h1", workspaceId: "ws_eng", startTime: new Date(2026, 11, 1, 10, 0).getTime(), actualMinutes: 30 }),
    makeSession({ id: "h2", workspaceId: "ws_eng", startTime: new Date(2026, 11, 2, 10, 0).getTime(), actualMinutes: 60 }),
    makeSession({ id: "h3", workspaceId: "ws_design", startTime: new Date(2026, 11, 3, 10, 0).getTime(), actualMinutes: 30 })
  ];

  const grid = buildFocusHeatmap(sessions, { weeks: 12, nowTs: now });
  assert.equal(grid.weeks.length, 12);
  assert.equal(grid.totalMinutes, 120);
  assert.equal(grid.activeDays, 3);
  assert.equal(grid.currentStreakDays, 3);
  assert.equal(grid.longestStreakDays, 3);
  assert.equal(grid.days[grid.days.length - 1]?.isoDate, "2026-12-03");

  const breakdown = computeWorkspaceBreakdown(sessions, snap.workspaces, { days: 7, nowTs: now });
  assert.equal(breakdown.length, 2);
  assert.equal(breakdown[0]?.workspaceId, "ws_eng");
  assert.equal(breakdown[0]?.sharePercent, 75);
  assert.equal(breakdown[1]?.workspaceId, "ws_design");
  assert.equal(breakdown[1]?.sharePercent, 25);
});

test("optional break timer counts down, pauses, resumes, extends, and completes cleanly", () => {
  const t0 = 2_000_000;
  let br = createBreakTimer(5, t0, "Short Break");
  assert.equal(br.plannedSec, 300);
  assert.equal(br.remainingSec, 300);
  assert.equal(br.running, true);

  const mid = tickBreakTimer(br, t0 + 120_000);
  assert.equal(mid.justCompleted, false);
  assert.equal(mid.next.remainingSec, 180);

  br = toggleBreakPause(mid.next, t0 + 120_000);
  assert.equal(br.running, false);
  assert.equal(br.remainingSec, 180);

  // Stay paused for 60s -> remaining stays 180
  br = toggleBreakPause(br, t0 + 180_000);
  assert.equal(br.running, true);

  const done = tickBreakTimer(br, t0 + 360_000);
  assert.equal(done.justCompleted, true);
  assert.equal(done.next.completed, true);
  assert.equal(done.next.remainingSec, 0);

  const extended = extendBreakTimer(done.next, 5, t0 + 365_000);
  assert.equal(extended.completed, false);
  assert.equal(extended.running, true);
  assert.equal(extended.remainingSec, 300);
});

test("getQualifyingSessionIsoDate matches buildFocusHeatmap qualifying filter", () => {
  const dayTs = new Date(2026, 11, 3, 14, 0).getTime();
  const valid = makeSession({ id: "q1", startTime: dayTs - 600_000, endTime: dayTs, actualMinutes: 10 });
  const zeroMin = makeSession({ id: "q2", startTime: dayTs - 600_000, endTime: dayTs, actualMinutes: 0 });
  const deleted = makeSession({ id: "q3", startTime: dayTs - 600_000, endTime: dayTs, actualMinutes: 15, deletedAt: dayTs });
  const badTs = makeSession({ id: "q4", startTime: 0, endTime: Number.NaN, actualMinutes: 20 });
  const fallbackStart = makeSession({ id: "q5", startTime: dayTs, endTime: 0, actualMinutes: 12 });

  assert.equal(getQualifyingSessionIsoDate(valid), toLocalIsoDate(dayTs));
  assert.equal(getQualifyingSessionIsoDate(zeroMin), null);
  assert.equal(getQualifyingSessionIsoDate(deleted), null);
  assert.equal(getQualifyingSessionIsoDate(badTs), null);
  assert.equal(getQualifyingSessionTimestamp(fallbackStart), dayTs);
  assert.equal(getQualifyingSessionIsoDate(fallbackStart), toLocalIsoDate(dayTs));

  const grid = buildFocusHeatmap([valid, zeroMin, deleted, badTs, fallbackStart], { weeks: 2, nowTs: dayTs });
  const cell = grid.days.find((d) => d.isoDate === toLocalIsoDate(dayTs));
  assert.equal(cell?.sessions, 2);
  assert.equal(cell?.minutes, 22);
});

test("buildFocusHeatmap yearToDate spans Jan 1 through today and splits midnight-crossing sessions", () => {
  const dec14 = new Date(2026, 11, 14, 15, 0).getTime();
  const dec15 = new Date(2026, 11, 15, 9, 0).getTime();

  // Empty year-to-date grid on Dec 14 starts Jan 1 and ends Dec 14 (no future cells)
  const gridDec14 = buildFocusHeatmap([], { yearToDate: true, nowTs: dec14 });
  assert.equal(gridDec14.days[0]?.isoDate, "2026-01-01");
  assert.equal(gridDec14.days[gridDec14.days.length - 1]?.isoDate, "2026-12-14");
  assert.equal(gridDec14.leadingBlankDays, 3); // 2026-01-01 is Thursday -> Mon/Tue/Wed blank
  assert.equal(gridDec14.totalMinutes, 0);

  // Next day (Dec 15) automatically adds 1 new box
  const gridDec15 = buildFocusHeatmap([], { yearToDate: true, nowTs: dec15 });
  assert.equal(gridDec15.days.length, gridDec14.days.length + 1);
  assert.equal(gridDec15.days[gridDec15.days.length - 1]?.isoDate, "2026-12-15");

  // Session 23:50 Dec 14 -> 00:10 Dec 15 splits 10m to Dec 14 and 10m to Dec 15
  const overnight = makeSession({
    id: "overnight",
    startTime: new Date(2026, 11, 14, 23, 50, 0).getTime(),
    endTime: new Date(2026, 11, 15, 0, 10, 0).getTime(),
    plannedMinutes: 20,
    actualMinutes: 20
  });
  const slices = getSessionDaySlices(overnight);
  assert.deepEqual(slices, [
    { isoDate: "2026-12-14", minutes: 10 },
    { isoDate: "2026-12-15", minutes: 10 }
  ]);
  assert.equal(getSessionMinutesOnDate(overnight, "2026-12-14"), 10);
  assert.equal(getSessionMinutesOnDate(overnight, "2026-12-15"), 10);

  const gridWithOvernight = buildFocusHeatmap([overnight], { yearToDate: true, nowTs: dec15 });
  const d14 = gridWithOvernight.days.find((d) => d.isoDate === "2026-12-14");
  const d15 = gridWithOvernight.days.find((d) => d.isoDate === "2026-12-15");
  assert.equal(d14?.minutes, 10);
  assert.equal(d15?.minutes, 10);
  assert.equal(gridWithOvernight.currentStreakDays, 2);
});
