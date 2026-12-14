import test from "node:test";
import assert from "node:assert/strict";
import {
  PRIORITY_FOLDERS,
  createInitialSnapshot,
  isPastIsoDate,
  mergeItems3Way,
  resolveDueDatePatch,
  rollOverOverdueItems,
  sanitizeDueDate,
  sanitizeSnapshot
} from "../src/index.ts";

test("rollOverOverdueItems carries unfinished overdue tasks to Today and preserves original carriedFromDate", () => {
  const base = createInitialSnapshot(1_700_000_000_000);
  const template = base.items[0]!;
  const items = [
    {
      ...template,
      id: "todo_overdue",
      key: "TES-10",
      status: "todo" as const,
      priority: "critical" as const,
      dueDate: "2026-12-11",
      carriedFromDate: null,
      updatedAt: 1000
    },
    {
      ...template,
      id: "todo_already_carried",
      key: "TES-11",
      status: "inprogress" as const,
      priority: "high" as const,
      dueDate: "2026-12-12",
      carriedFromDate: "2026-12-09",
      updatedAt: 1000
    },
    {
      ...template,
      id: "todo_done",
      key: "TES-12",
      status: "done" as const,
      dueDate: "2026-12-10",
      updatedAt: 1000
    },
    {
      ...template,
      id: "todo_deleted",
      key: "TES-13",
      status: "todo" as const,
      dueDate: "2026-12-10",
      deletedAt: 2000,
      updatedAt: 2000
    },
    {
      ...template,
      id: "todo_today",
      key: "TES-14",
      status: "todo" as const,
      dueDate: "2026-12-13",
      updatedAt: 1000
    }
  ];

  const res = rollOverOverdueItems(items, "2026-12-13", 9999);
  assert.equal(res.carriedCount, 2);

  const overdue = res.items.find((i) => i.id === "todo_overdue")!;
  assert.equal(overdue.dueDate, "2026-12-13");
  assert.equal(overdue.carriedFromDate, "2026-12-11");
  assert.equal(overdue.updatedAt, 9999);

  const alreadyCarried = res.items.find((i) => i.id === "todo_already_carried")!;
  assert.equal(alreadyCarried.dueDate, "2026-12-13");
  assert.equal(alreadyCarried.carriedFromDate, "2026-12-09");

  assert.equal(res.items.find((i) => i.id === "todo_done")?.dueDate, "2026-12-10");
  assert.equal(res.items.find((i) => i.id === "todo_deleted")?.dueDate, "2026-12-10");

  const secondPass = rollOverOverdueItems(res.items, "2026-12-13", 10_000);
  assert.equal(secondPass.carriedCount, 0);
  assert.equal(secondPass.items, res.items);
});

test("PRIORITY_FOLDERS defines P0-P3 and sanitizeSnapshot preserves critical priority and carriedFromDate", () => {
  assert.deepEqual(
    PRIORITY_FOLDERS.map((p) => p.code),
    ["P0", "P1", "P2", "P3"]
  );
  const sanitized = sanitizeSnapshot({
    workspaces: [{ id: "ws_1", name: "Personal" }],
    items: [
      {
        id: "it_p0",
        key: "TES-99",
        title: "Urgent Prod Fix",
        priority: "critical",
        dueDate: "2026-12-13",
        carriedFromDate: "2026-12-11"
      }
    ]
  });
  assert.equal(sanitized.items[0]?.priority, "critical");
  assert.equal(sanitized.items[0]?.carriedFromDate, "2026-12-11");
});

test("sanitizeDueDate, resolveDueDatePatch, workspace-scoped rollover, and 3-way merge remote-done protection", () => {
  assert.equal(isPastIsoDate("2026-12-12", "2026-12-14"), true);
  assert.equal(isPastIsoDate("2026-12-14", "2026-12-14"), false);
  assert.equal(sanitizeDueDate("2026-12-12", { minIso: "2026-12-14" }), null);
  assert.equal(sanitizeDueDate("2026-12-15", { minIso: "2026-12-14" }), "2026-12-15");
  assert.equal(sanitizeDueDate("2026-02-30"), null);

  assert.deepEqual(
    resolveDueDatePatch({ dueDate: "2026-12-14", carriedFromDate: "2026-12-10" }, "2026-12-16", "2026-12-14"),
    { dueDate: "2026-12-16", carriedFromDate: null }
  );
  assert.deepEqual(
    resolveDueDatePatch({ dueDate: "2026-12-14", carriedFromDate: "2026-12-10" }, null, "2026-12-14"),
    { dueDate: null, carriedFromDate: null }
  );

  const base = createInitialSnapshot(1_700_000_000_000);
  const tmpl = base.items[0]!;
  const wsItems = [
    { ...tmpl, id: "a", workspaceId: "ws_1", status: "todo" as const, dueDate: "2026-12-12", updatedAt: 100 },
    { ...tmpl, id: "b", workspaceId: "ws_2", status: "todo" as const, dueDate: "2026-12-12", updatedAt: 100 }
  ];
  const scoped = rollOverOverdueItems(wsItems, "2026-12-14", 500, { workspaceId: "ws_1" });
  assert.equal(scoped.carriedCount, 1);
  assert.equal(scoped.items.find((i) => i.id === "a")?.dueDate, "2026-12-14");
  assert.equal(scoped.items.find((i) => i.id === "b")?.dueDate, "2026-12-12");

  const ancestor = { ...tmpl, id: "t1", status: "todo" as const, dueDate: "2026-12-13", carriedFromDate: null, updatedAt: 1000 };
  const localRolled = { ...ancestor, dueDate: "2026-12-14", carriedFromDate: "2026-12-13", updatedAt: 3000 };
  const remoteDone = { ...ancestor, status: "done" as const, updatedAt: 2000 };
  const merged = mergeItems3Way([ancestor], [localRolled], [remoteDone], "auto");
  assert.equal(merged.items[0]?.status, "done");
  assert.equal(merged.items[0]?.dueDate, "2026-12-13");
  assert.equal(merged.items[0]?.carriedFromDate, null);
});
