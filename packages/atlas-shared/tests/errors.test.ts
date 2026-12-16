import test from "node:test";
import assert from "node:assert/strict";
import { ATLAS_ERROR_EVENT, errorText, reportError } from "../src/errors.ts";

test("errorText keeps the real message from Errors, Tauri strings and message objects", () => {
  assert.equal(errorText(new Error("boom"), "Fallback"), "boom");
  assert.equal(errorText("invalid_scope: Invalid device flow scope", "Fallback"), "invalid_scope: Invalid device flow scope");
  assert.equal(errorText({ message: "from object" }, "Fallback"), "from object");
  assert.equal(errorText("   ", "Fallback"), "Fallback");
  assert.equal(errorText(undefined, "Fallback"), "Fallback");
  assert.equal(errorText(new Error(""), "Fallback"), "Fallback");
});

test("reportError dispatches title + real message and returns the message", () => {
  const seen: unknown[] = [];
  const target = new EventTarget();
  const g = globalThis as unknown as { window?: EventTarget };
  const prev = g.window;
  g.window = target;
  target.addEventListener(ATLAS_ERROR_EVENT, (e) => seen.push((e as CustomEvent).detail));
  try {
    assert.equal(reportError("Drive 403", "Sync failed"), "Drive 403");
  } finally {
    g.window = prev;
  }
  assert.deepEqual(seen, [{ title: "Sync failed", message: "Drive 403" }]);
});
