import test from "node:test";
import assert from "node:assert/strict";
import { ERROR_POPUP_AFTER_HOVER_MS, ERROR_POPUP_MS, pushErrorItem } from "../src/components/errorPopupModel.ts";

test("repeated errors bump a count; a new error replaces the shown one", () => {
  let items = pushErrorItem([], { title: "Sync failed", message: "offline" }, 1);
  items = pushErrorItem(items, { title: "Sync failed", message: "offline" }, 2);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 2);
  assert.equal(items[0].id, 2, "new id re-arms the dismiss timer");
  for (let i = 0; i < 6; i += 1) items = pushErrorItem(items, { title: "E", message: `m${i}` }, 10 + i);
  assert.equal(items.length, 1);
  assert.equal(items[0].message, "m5");
});

test("errors stay long enough to read and clear soon after hover ends", () => {
  assert.ok(ERROR_POPUP_MS >= 8000);
  assert.ok(ERROR_POPUP_AFTER_HOVER_MS >= 3000 && ERROR_POPUP_AFTER_HOVER_MS < ERROR_POPUP_MS);
});
