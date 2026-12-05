import test from "node:test";
import assert from "node:assert/strict";
import {
  canStatusAutoStart,
  getDefaultAutoStartOnCreate,
  resolveTaskCreationAutoStart
} from "../src/hooks/itemCreationPolicy.ts";

test("canStatusAutoStart allows undefined, todo, and inprogress only", () => {
  assert.equal(canStatusAutoStart(undefined), true);
  assert.equal(canStatusAutoStart("todo"), true);
  assert.equal(canStatusAutoStart("inprogress"), true);
  assert.equal(canStatusAutoStart("on_hold"), false);
  assert.equal(canStatusAutoStart("blocked"), false);
  assert.equal(canStatusAutoStart("done"), false);
});

test("getDefaultAutoStartOnCreate respects preference, focus state, and status", () => {
  assert.equal(getDefaultAutoStartOnCreate({ autoStartPref: true, hasActiveFocus: false, status: "todo" }), true);
  assert.equal(getDefaultAutoStartOnCreate({ autoStartPref: false, hasActiveFocus: false, status: "todo" }), false);
  assert.equal(getDefaultAutoStartOnCreate({ autoStartPref: true, hasActiveFocus: true, status: "todo" }), false);
  assert.equal(getDefaultAutoStartOnCreate({ autoStartPref: true, hasActiveFocus: false, status: "done" }), false);
});

test("resolveTaskCreationAutoStart honors per-task false override even when global autoStart is enabled", () => {
  const res = resolveTaskCreationAutoStart({
    autoStartPref: true,
    autoStartOverride: false,
    hasActiveFocus: false,
    hasExplicitTitle: true,
    requestedStatus: "todo"
  });
  assert.deepEqual(res, {
    startImmediately: false,
    requestFocusSwitch: false,
    nextStatus: "todo"
  });
});

test("resolveTaskCreationAutoStart honors per-task true override when global autoStart is disabled", () => {
  const res = resolveTaskCreationAutoStart({
    autoStartPref: false,
    autoStartOverride: true,
    hasActiveFocus: false,
    hasExplicitTitle: true,
    requestedStatus: "todo"
  });
  assert.deepEqual(res, {
    startImmediately: true,
    requestFocusSwitch: false,
    nextStatus: "inprogress"
  });
});

test("resolveTaskCreationAutoStart requests focus switch instead of disrupting active focus on true override", () => {
  const res = resolveTaskCreationAutoStart({
    autoStartPref: true,
    autoStartOverride: true,
    hasActiveFocus: true,
    hasExplicitTitle: true,
    requestedStatus: "inprogress"
  });
  assert.deepEqual(res, {
    startImmediately: false,
    requestFocusSwitch: true,
    nextStatus: "todo"
  });
});

test("resolveTaskCreationAutoStart respects skipAutoStart and blank titles", () => {
  assert.deepEqual(
    resolveTaskCreationAutoStart({
      autoStartPref: true,
      autoStartOverride: true,
      skipAutoStart: true,
      hasActiveFocus: false,
      hasExplicitTitle: true,
      requestedStatus: "todo"
    }),
    { startImmediately: false, requestFocusSwitch: false, nextStatus: "todo" }
  );
  assert.deepEqual(
    resolveTaskCreationAutoStart({
      autoStartPref: true,
      autoStartOverride: true,
      hasActiveFocus: false,
      hasExplicitTitle: false,
      requestedStatus: "todo"
    }),
    { startImmediately: false, requestFocusSwitch: false, nextStatus: "todo" }
  );
});
