import test from "node:test";
import assert from "node:assert/strict";
import { describeDeleted, describeOverwritten, planExternalChanges, type ExternalChange } from "../src/lib/externalVaultChanges.ts";

const ch = (relPath: string, kind: ExternalChange["kind"], mtimeMs = 10): ExternalChange => ({ relPath, kind, mtimeMs });

test("clean notes reload, notes with unsaved edits become conflicts, deletions are reported", () => {
  const pathToId = new Map([
    ["A.md", "a"],
    ["B.md", "b"],
    ["C.md", "c"],
  ]);
  const seen = new Set<string>();
  const plan = planExternalChanges(
    [ch("A.md", "modified"), ch("B.md", "modified"), ch("C.md", "deleted", 0), ch("New.md", "added")],
    pathToId,
    (id) => id === "b",
    seen
  );
  assert.deepEqual(plan.reload.map((c) => c.relPath), ["A.md", "New.md"]);
  assert.deepEqual(plan.conflicts.map((c) => [c.relPath, c.noteId]), [["B.md", "b"]]);
  assert.deepEqual(plan.deleted.map((c) => [c.relPath, c.noteId]), [["C.md", "c"]]);
});

test("one outside edit asks only once, a newer edit asks again", () => {
  const pathToId = new Map([["B.md", "b"]]);
  const seen = new Set<string>();
  const dirty = () => true;
  assert.equal(planExternalChanges([ch("B.md", "modified", 10)], pathToId, dirty, seen).conflicts.length, 1);
  assert.equal(planExternalChanges([ch("B.md", "modified", 10)], pathToId, dirty, seen).conflicts.length, 0);
  assert.equal(planExternalChanges([ch("B.md", "modified", 20)], pathToId, dirty, seen).conflicts.length, 1);
});

test("an added file whose note is unknown is reloaded, never a conflict", () => {
  const plan = planExternalChanges([ch("Moved/A.md", "added")], new Map(), () => true, new Set());
  assert.equal(plan.reload.length, 1);
  assert.equal(plan.conflicts.length, 0);
});

test("deleted message names up to three notes", () => {
  assert.equal(describeDeleted([]), null);
  const msg = describeDeleted([ch("P1/One.md", "deleted"), ch("Two.md", "deleted"), ch("x/Three.md", "deleted"), ch("Four.md", "deleted")]);
  assert.match(msg ?? "", /^4 note files were deleted outside the app \(One, Two, Three and 1 more\)/);
});

test("overwritten saves are reported with the kept copy path", () => {
  const plan = planExternalChanges(
    [{ relPath: "P1/Note.md", kind: "overwritten", mtimeMs: 0, copyPath: ".loreweft/conflicts/Note-5.md" }],
    new Map([["P1/Note.md", "n"]]),
    () => true,
    new Set()
  );
  assert.equal(plan.overwritten.length, 1);
  assert.equal(plan.conflicts.length + plan.reload.length, 0);
  assert.match(describeOverwritten(plan.overwritten) ?? "", /"Note" was also changed outside the app.*\.loreweft\/conflicts\/Note-5\.md/);
});
