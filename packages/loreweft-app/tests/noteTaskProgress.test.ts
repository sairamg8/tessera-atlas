import test from "node:test";
import assert from "node:assert/strict";
import {
  autoStatusForBodyChange,
  countTaskProgress,
  deriveStatusFromProgress,
  formatTaskProgress,
} from "../src/lib/noteTaskProgress.ts";

test("countTaskProgress counts -, *, + and numbered checkboxes, nested too", () => {
  const body = [
    "# Today",
    "- [ ] one",
    "  - [x] nested done",
    "* [X] star done",
    "+ [ ] plus",
    "1. [ ] numbered",
    "2) [x] numbered done",
    "- plain bullet",
    "- [ ]",
  ].join("\n");
  assert.deepEqual(countTaskProgress(body), { done: 3, total: 7 });
});

test("countTaskProgress ignores boxes inside code fences and lookalikes", () => {
  const body = [
    "- [ ] real",
    "```md",
    "- [x] inside fence",
    "```",
    "~~~",
    "- [ ] inside tilde fence",
    "~~~",
    "-[x] no space after dash",
    "- [y] not a box",
    "- [x]glued text",
    "text - [x] mid line",
  ].join("\r\n");
  assert.deepEqual(countTaskProgress(body), { done: 0, total: 1 });
});

test("countTaskProgress handles empty bodies", () => {
  assert.deepEqual(countTaskProgress(""), { done: 0, total: 0 });
  assert.deepEqual(countTaskProgress(undefined), { done: 0, total: 0 });
});

test("deriveStatusFromProgress maps counts to statuses", () => {
  assert.equal(deriveStatusFromProgress({ done: 0, total: 0 }), null);
  assert.equal(deriveStatusFromProgress({ done: 0, total: 3 }), "backlog");
  assert.equal(deriveStatusFromProgress({ done: 1, total: 3 }), "in-progress");
  assert.equal(deriveStatusFromProgress({ done: 3, total: 3 }), "done");
});

test("autoStatusForBodyChange follows ticks and keeps a manual status while typing", () => {
  const two = "- [ ] a\n- [ ] b";
  const oneTicked = "- [x] a\n- [ ] b";
  const allTicked = "- [x] a\n- [x] b";
  assert.equal(autoStatusForBodyChange(two, oneTicked, "backlog"), "in-progress");
  assert.equal(autoStatusForBodyChange(oneTicked, allTicked, "in-progress"), "done");
  assert.equal(autoStatusForBodyChange(allTicked, oneTicked, "done"), "in-progress");
  // Manual "done" survives typing that does not change the boxes.
  assert.equal(autoStatusForBodyChange(two, two + "\nmore words", "done"), null);
  // Already matching status: nothing to do.
  assert.equal(autoStatusForBodyChange(two, oneTicked, "in-progress"), null);
  // Adding an unticked box to a done list reopens it.
  assert.equal(autoStatusForBodyChange(allTicked, allTicked + "\n- [ ] c", "done"), "in-progress");
  // Removing the last box leaves the status alone.
  assert.equal(autoStatusForBodyChange("- [x] a", "a", "done"), null);
  assert.equal(autoStatusForBodyChange(two, two, "backlog"), null);
});

test("formatTaskProgress renders a short chip label", () => {
  assert.equal(formatTaskProgress({ done: 3, total: 6 }), "3/6 done");
});
