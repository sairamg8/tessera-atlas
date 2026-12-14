import test from "node:test";
import assert from "node:assert/strict";
import {
  createActiveFocus,
  createInitialSnapshot,
  isSnapshotEquivalent,
  mergeSnapshots3Way,
  tickActiveFocus
} from "../src/index.ts";

test("mergeSnapshots3Way keeps remotely started running timer even if idle device has higher activeFocusUpdatedAt", () => {
  const base = createInitialSnapshot(1000);
  const item = base.items[0]!;
  const androidFocus = createActiveFocus(item, 5000, "android_dev_1");

  const desktopIdleWithSkew = {
    ...base,
    activeFocus: null,
    activeFocusUpdatedAt: 9000,
    updatedAt: 9000
  };
  const androidRunning = {
    ...base,
    items: base.items.map((it, idx) =>
      idx === 0 ? { ...it, status: "inprogress" as const, updatedAt: 5000 } : it
    ),
    activeFocus: androidFocus,
    activeFocusUpdatedAt: 5000,
    updatedAt: 5000
  };

  const merged = mergeSnapshots3Way(base, desktopIdleWithSkew, androidRunning, "auto");
  assert.equal(merged.merged.activeFocus?.itemId, item.id);
  assert.equal(merged.merged.activeFocus?.running, true);
  assert.equal(merged.merged.activeFocus?.deviceId, "android_dev_1");
});

test("mergeSnapshots3Way clears activeFocus when item is completed or explicitly stopped after base", () => {
  const base = createInitialSnapshot(1000);
  const item = base.items[0]!;
  const running = createActiveFocus(item, 1500, "android_dev_1");
  const baseWithRunning = {
    ...base,
    activeFocus: running,
    activeFocusUpdatedAt: 1500,
    updatedAt: 1500
  };

  const localStopped = {
    ...base,
    activeFocus: null,
    activeFocusUpdatedAt: 3000,
    updatedAt: 3000
  };
  const remoteStillRunning = {
    ...base,
    activeFocus: running,
    activeFocusUpdatedAt: 1500,
    updatedAt: 1500
  };
  const stoppedRes = mergeSnapshots3Way(baseWithRunning, localStopped, remoteStillRunning, "auto");
  assert.equal(stoppedRes.merged.activeFocus, null);

  const remoteDone = {
    ...base,
    items: base.items.map((it, idx) =>
      idx === 0 ? { ...it, status: "done" as const, updatedAt: 4000 } : it
    ),
    activeFocus: null,
    activeFocusUpdatedAt: 4000,
    updatedAt: 4000
  };
  const doneRes = mergeSnapshots3Way(baseWithRunning, remoteStillRunning, remoteDone, "auto");
  assert.equal(doneRes.merged.activeFocus, null);
});

test("isSnapshotEquivalent ignores per-second focus tick counters but detects real focus state changes", () => {
  const base = createInitialSnapshot(1000);
  const focusStart = createActiveFocus(base.items[0]!, 1000, "android_dev_1");
  const focusTicked = tickActiveFocus(focusStart, 16_000).next;

  const snapA = { ...base, activeFocus: focusStart, activeFocusUpdatedAt: 1000 };
  const snapB = { ...base, activeFocus: focusTicked, activeFocusUpdatedAt: 1000 };
  assert.equal(isSnapshotEquivalent(snapA, snapB), true);

  const snapPaused = {
    ...base,
    activeFocus: { ...focusTicked, running: false, lastPauseAt: 16_000 },
    activeFocusUpdatedAt: 16_000
  };
  assert.equal(isSnapshotEquivalent(snapA, snapPaused), false);
});
