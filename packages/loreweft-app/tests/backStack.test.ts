import test from "node:test";
import assert from "node:assert/strict";
import { dispatchLoreweftBack, hasLoreweftBackHandlers, registerLoreweftBackHandler } from "../src/lib/backStack.ts";

test("backStack dispatches highest priority first and LIFO within same priority without fan-out", () => {
  const closed: string[] = [];
  const offInline = registerLoreweftBackHandler(() => {
    closed.push("inline-find");
    return true;
  }, 10);
  const offMenu = registerLoreweftBackHandler(() => {
    closed.push("menu");
    return true;
  }, 20);
  const offModalA = registerLoreweftBackHandler(() => {
    closed.push("modal-a");
    return true;
  }, 30);
  const offModalB = registerLoreweftBackHandler(() => {
    closed.push("modal-b");
    return true;
  }, 30);

  assert.equal(hasLoreweftBackHandlers(), true);
  assert.equal(dispatchLoreweftBack(), true);
  assert.deepEqual(closed, ["modal-b"]);

  offModalB();
  assert.equal(dispatchLoreweftBack(), true);
  assert.deepEqual(closed, ["modal-b", "modal-a"]);

  offModalA();
  assert.equal(dispatchLoreweftBack(), true);
  assert.deepEqual(closed, ["modal-b", "modal-a", "menu"]);

  offMenu();
  assert.equal(dispatchLoreweftBack(), true);
  assert.deepEqual(closed, ["modal-b", "modal-a", "menu", "inline-find"]);

  offInline();
  assert.equal(hasLoreweftBackHandlers(), false);
  assert.equal(dispatchLoreweftBack(), false);
});
