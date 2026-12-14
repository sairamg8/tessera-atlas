import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFocusQualityScore,
  createActiveFocus,
  createInitialSnapshot,
  enterOvertime,
  extendActiveFocus,
  finalizeFocusSession,
  formatClock,
  formatFocusDisplay,
  pauseActiveFocus,
  tickActiveFocus,
  toggleFocusPause,
  updateActiveFocusDuration
} from "../src/index.ts";

test("wall-clock focus engine records silent interruptions and computes real elapsed minutes", () => {
  const start = 1_700_000_000_000;
  const item = createInitialSnapshot(start).items[3]!; // TES-4: 40m, 0m logged
  let active = createActiveFocus(item, start);
  assert.equal(active.plannedSec, 40 * 60);

  active = tickActiveFocus(active, start + 120_000).next;
  assert.equal(active.activeElapsedSec, 120);
  active = toggleFocusPause(active, start + 120_000); // pause
  assert.equal(active.running, false);
  active = toggleFocusPause(active, start + 180_000); // resume after 60s
  assert.equal(active.running, true);
  assert.equal(active.interruptions.length, 1);
  assert.equal(active.interruptions[0]?.durationSeconds, 60);

  const session = finalizeFocusSession(active, item, false, start + 180_000);
  assert.equal(session.actualMinutes, 2);
  assert.ok(session.fqs < 100);
  assert.equal(computeFocusQualityScore(1500, 1500, []), 100);
});

test("wall-clock focus engine transitions to Overtime at 00:00 and extends cleanly with +15m", () => {
  const start = 1_700_000_000_000;
  const item = { ...createInitialSnapshot(start).items[0]!, estimatedMin: 1, loggedMin: 0 };
  let active = createActiveFocus(item, start);
  assert.equal(active.remainingSec, 60);
  assert.equal(active.isOvertime, false);

  const mid = tickActiveFocus(active, start + 59_000);
  assert.equal(mid.enteredOvertime, false);
  assert.equal(mid.next.remainingSec, 1);

  const atZero = tickActiveFocus(mid.next, start + 60_000);
  assert.equal(atZero.enteredOvertime, true);
  assert.equal(atZero.next.isOvertime, false);
  assert.equal(atZero.next.running, false);
  assert.equal(atZero.next.remainingSec, 0);

  const continuedOt = toggleFocusPause(atZero.next, start + 60_000);
  assert.equal(continuedOt.running, true);

  const fiveSecOt = tickActiveFocus(continuedOt, start + 65_000);
  assert.equal(fiveSecOt.next.isOvertime, true);
  assert.equal(formatFocusDisplay(fiveSecOt.next), "+00:05 OT");

  const extended = extendActiveFocus(fiveSecOt.next, 15, start + 65_000);
  assert.equal(extended.isOvertime, false);
  assert.equal(extended.remainingSec, 15 * 60);
  assert.equal(formatFocusDisplay(extended), "15:00");

  const held = pauseActiveFocus(extended, start + 75_000);
  assert.equal(held.running, false);
  assert.equal(held.activeElapsedSec, 75);
});

test("resuming into Overtime from 00:00 does not record a fake interruption or penalize FQS", () => {
  const snap = createInitialSnapshot(1_000_000);
  const item = { ...snap.items[0]!, estimatedMin: 10, loggedMin: 0 };
  const started = createActiveFocus(item, 1_000_000);

  // Reach 00:00 (600s elapsed) -> pauses at 00:00 awaiting user action
  const completed = tickActiveFocus(started, 1_600_000).next;
  assert.equal(completed.running, false);
  assert.equal(completed.lastPauseAt, null);

  // Wait 5 minutes before clicking Continue OT -> should NOT log a 5-min interruption
  const resumedOt = toggleFocusPause(completed, 1_900_000);
  assert.equal(resumedOt.running, true);
  assert.equal(resumedOt.interruptions.length, 0);

  const session = finalizeFocusSession(resumedOt, item, true, 1_960_000);
  assert.equal(session.fqs, 100);
});

test("updateActiveFocusDuration adjusts plannedSec and remainingSec mid-focus and handles overtime transitions", () => {
  const start = 1_000_000;
  const snap = createInitialSnapshot(start);
  const item = { ...snap.items[0]!, estimatedMin: 25, loggedMin: 0 };
  const started = createActiveFocus(item, start);

  // 10 minutes elapsed (600s) -> 15m remaining
  const at10m = tickActiveFocus(started, start + 600_000).next;
  assert.equal(at10m.remainingSec, 900);

  // Increase duration to 45m -> plannedSec 2700s, remainingSec 2100s (35m), still running
  const extended = updateActiveFocusDuration(at10m, 45, 0, start + 600_000);
  assert.equal(extended.plannedSec, 2700);
  assert.equal(extended.remainingSec, 2100);
  assert.equal(extended.isOvertime, false);
  assert.equal(extended.running, true);

  // Decrease duration to 5m (300s) while paused at 10m elapsed -> transitions to +05:00 OT
  const paused = pauseActiveFocus(extended, start + 600_000);
  const shortened = updateActiveFocusDuration(paused, 5, 0, start + 600_000);
  assert.equal(shortened.plannedSec, 300);
  assert.equal(shortened.remainingSec, 0);
  assert.equal(shortened.isOvertime, true);
  assert.equal(shortened.overtimeSec, 300);
  assert.equal(shortened.running, false);

  // Increase duration back to 30m (1800s) -> exits overtime back to 20m remaining
  const restored = updateActiveFocusDuration(shortened, 30, 0, start + 600_000);
  assert.equal(restored.plannedSec, 1800);
  assert.equal(restored.remainingSec, 1200);
  assert.equal(restored.isOvertime, false);
  assert.equal(restored.overtimeSec, 0);
  assert.equal(restored.completedSoundPlayed, false);

  // Shrinking duration below running elapsed preserves actual accumulatedActiveMs and activeElapsedSec
  const runningItem = createInitialSnapshot(start).items[0]!;
  const activeRun = createActiveFocus({ ...runningItem, estimatedMin: 25, loggedMin: 0 }, start);
  const runTick = tickActiveFocus(activeRun, start + 900_000).next; // 15m elapsed while running
  const shrunkRunning = updateActiveFocusDuration(runTick, 10, 0, start + 900_000);
  assert.equal(shrunkRunning.running, false);
  assert.equal(shrunkRunning.accumulatedActiveMs, 900_000);
  assert.equal(shrunkRunning.activeElapsedSec, 900);
  assert.equal(shrunkRunning.plannedSec, 600);
  assert.equal(shrunkRunning.isOvertime, true);
  assert.equal(shrunkRunning.overtimeSec, 300);
});

test("focus helpers guard against NaN, Infinity, and negative loggedMin", () => {
  assert.equal(computeFocusQualityScore(Number.NaN, 100, []), 0);
  assert.equal(computeFocusQualityScore(600, Number.POSITIVE_INFINITY, []), 0);
  assert.equal(formatClock(Number.NaN), "00:00");
  assert.equal(formatClock(Number.POSITIVE_INFINITY), "00:00");

  const snap = createInitialSnapshot(1_000_000);
  const badItem = { ...snap.items[0]!, estimatedMin: 20, loggedMin: -10 };
  const created = createActiveFocus(badItem, 1_000_000);
  assert.equal(created.plannedSec, 20 * 60);

  const extended = extendActiveFocus(created, Number.NaN, 1_000_000);
  assert.equal(extended.plannedSec, 35 * 60);
});

test("enterOvertime transitions cleanly from time-up and toggleFocusPause does not prematurely enter OT", () => {
  const start = 1_000_000;
  const snap = createInitialSnapshot(start);
  const item = { ...snap.items[0]!, estimatedMin: 1, loggedMin: 0 };
  const started = createActiveFocus(item, start);
  const atTarget = tickActiveFocus(started, start + 60_000).next;
  assert.equal(atTarget.running, false);
  assert.equal(atTarget.isOvertime, false);
  assert.equal(atTarget.completedSoundPlayed, true);

  const ot = enterOvertime(atTarget, start + 90_000);
  assert.equal(ot.running, true);
  assert.equal(ot.isOvertime, true);
  assert.equal(ot.overtimeSec, 0);
  assert.equal(ot.interruptions.length, 0);

  const pausedInOt = toggleFocusPause(ot, start + 105_000);
  assert.equal(pausedInOt.running, false);
  assert.equal(pausedInOt.isOvertime, true);
  assert.equal(pausedInOt.overtimeSec, 15);
});
