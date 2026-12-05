import assert from "node:assert/strict";
import test from "node:test";
import { runDraftRecovery } from "../src/components/runDraftRecovery.ts";

test("successful deleted-task recovery clears the retained editor draft", () => {
  const draft = { id: "deleted-task", title: "Preserved draft" };
  const recovered = { id: "new-task", title: "Preserved draft" };
  let cleared = false;

  const result = runDraftRecovery(draft, (candidate) => {
    assert.equal(candidate, draft);
    return recovered;
  }, () => {
    cleared = true;
  });

  assert.equal(result, recovered);
  assert.equal(cleared, true);
});

test("failed deleted-task recovery keeps the retained editor draft", () => {
  const draft = { id: "deleted-task", title: "Preserved draft" };
  let cleared = false;

  const result = runDraftRecovery(draft, () => null, () => {
    cleared = true;
  });

  assert.equal(result, null);
  assert.equal(cleared, false);
  assert.equal(draft.title, "Preserved draft");
});
