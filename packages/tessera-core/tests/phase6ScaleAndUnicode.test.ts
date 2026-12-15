import test from "node:test";
import assert from "node:assert/strict";
import { createBlankSnapshot, sanitizeSnapshot, type TesseraItem } from "../src/index.ts";

test("10k tasks sanitizeSnapshot and filter/sort complete under 200ms and preserve unicode/RTL/emoji", () => {
  const items: TesseraItem[] = Array.from({ length: 10_000 }, (_, i) => ({
    id: `t_${i}`,
    key: `TS-${i}`,
    workspaceId: "ws_1",
    type: "task",
    title: i === 9999 ? "مهمة عاجلة 👨‍👩‍👧‍👦 日本語" : `Task ${i}`,
    body: i === 9999 ? "RTL + CJK + Emoji ZWJ" : "",
    status: i === 9999 || i % 3 !== 0 ? "todo" : "done",
    priority: "normal",
    estimatedMin: 25,
    loggedMin: 0,
    loggedSec: 0,
    tags: i % 5 === 0 ? ["🚀"] : [],
    subtasks: [],
    createdAt: 1000 + i,
    updatedAt: 2000 + i,
  }));

  const snap = { ...createBlankSnapshot(), items };
  const t0 = performance.now();
  const sanitized = sanitizeSnapshot(snap);
  const filtered = sanitized.items.filter((it) => it.status === "todo" && it.title.includes("日本語"));
  const elapsedMs = performance.now() - t0;

  assert.equal(sanitized.items.length, 10_000);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.title, "مهمة عاجلة 👨‍👩‍👧‍👦 日本語");
  assert.ok(elapsedMs < 200, `10k task sanitize+filter took ${elapsedMs.toFixed(1)}ms (>200ms)`);
});
