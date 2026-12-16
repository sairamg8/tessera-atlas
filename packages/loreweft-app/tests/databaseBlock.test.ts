import test from "node:test";
import assert from "node:assert/strict";
import {
  addColumn,
  addOption,
  addRow,
  changeColumnType,
  createDefaultDatabase,
  deleteColumn,
  setCell,
  type DbModel,
} from "../src/lib/databaseModel.ts";
import { databaseFromMarkdown, databaseToMarkdown, splitTableRow } from "../src/lib/databaseMarkdown.ts";
import { extractDatabaseBlocks } from "../src/lib/markdownDatabaseBlocks.ts";

function roundTrip(m: DbModel): DbModel {
  const lines = databaseToMarkdown(m).split("\n");
  const parsed = databaseFromMarkdown(lines[0], lines.slice(1));
  assert.ok(parsed, "schema line parses");
  return parsed!;
}

function sample(): DbModel {
  let m = createDefaultDatabase();
  const [name, status, due] = m.columns;
  m = setCell(m, m.rows[0].id, name.id, "Ship | beta");
  m = setCell(m, m.rows[0].id, status.id, "In progress");
  m = setCell(m, m.rows[0].id, due.id, "2027-01-09");
  m = addColumn(m, "checkbox", "Done");
  m = setCell(m, m.rows[1].id, m.columns[3].id, "true");
  return m;
}

test("database saves as a schema line plus a plain Markdown table", () => {
  const md = databaseToMarkdown(sample());
  const lines = md.split("\n");
  assert.match(lines[0], /^<!-- loreweft-db \{.*\} -->$/);
  assert.equal(lines[1], "| Name | Status | Due | Done |");
  assert.equal(lines[2], "| --- | --- | --- | --- |");
  assert.equal(lines[3], "| Ship \\| beta | In progress | 2027-01-09 | [ ] |");
  assert.equal(lines[4], "|  |  |  | [x] |");
});

test("round trip keeps ids, types, options, cells and is stable", () => {
  const m = sample();
  const back = roundTrip(m);
  assert.deepEqual(back.columns, m.columns);
  assert.deepEqual(back.rows, m.rows);
  assert.equal(databaseToMarkdown(back), databaseToMarkdown(m));
});

test("schema JSON never contains a raw -- that would close the comment", () => {
  let m = createDefaultDatabase();
  m = { ...m, title: "a --> b -- c" };
  const md = databaseToMarkdown(m);
  assert.ok(!md.split("\n")[0].slice(4, -3).includes("--"));
  assert.equal(roundTrip(m).title, "a --> b -- c");
});

test("edits made in another app are picked up", () => {
  const m = sample();
  const lines = databaseToMarkdown(m).split("\n");
  lines[1] = "| Task | Status | Due | Done | Notes |";
  lines.push("| New row | Blocked | | x | extra |");
  const back = databaseFromMarkdown(lines[0], lines.slice(1))!;
  assert.equal(back.columns[0].name, "Task");
  assert.equal(back.columns[4].name, "Notes");
  assert.equal(back.columns[4].type, "text");
  const last = back.rows[back.rows.length - 1];
  assert.equal(last.cells[back.columns[0].id], "New row");
  assert.equal(last.cells[back.columns[3].id], "true");
  assert.ok(back.columns[1].options!.some((o) => o.name === "Blocked"), "new select value becomes an option");
});

test("broken schema returns null so the text stays untouched", () => {
  assert.equal(databaseFromMarkdown("<!-- loreweft-db {not json} -->", ["| a |"]), null);
  assert.equal(databaseFromMarkdown("<!-- something else -->", []), null);
});

test("splitTableRow honours escaped pipes", () => {
  assert.deepEqual(splitTableRow("| a \\| b | c |"), ["a | b", "c"]);
  assert.deepEqual(splitTableRow("|  | x |"), ["", "x"]);
});

test("extractDatabaseBlocks pulls blocks out, but not from code fences", () => {
  const db = databaseToMarkdown(sample());
  const md = ["# Plan", "", db, "", "after", "", "```", db, "```"].join("\n");
  const { markdown, blocks } = extractDatabaseBlocks(md);
  assert.equal(blocks.size, 1);
  assert.ok(markdown.includes("LOREWEFTDBTOKEN0END"));
  assert.ok(markdown.includes("after"));
  assert.equal(markdown.split("<!-- loreweft-db").length - 1, 1, "fenced copy kept as text");
  assert.ok(!markdown.split("```")[0].includes("| Name |"), "table lines consumed");
});

test("column changes: type conversion, options, delete clears sort and filters", () => {
  let m = sample();
  const due = m.columns[2];
  m = changeColumnType(m, due.id, "text");
  assert.equal(m.rows[0].cells[due.id], "2027-01-09");
  m = changeColumnType(m, due.id, "number");
  assert.equal(m.rows[0].cells[due.id], "");
  const status = m.columns[1];
  const before = status.options!.length;
  m = addOption(m, status.id, "todo").model;
  assert.equal(m.columns[1].options!.length, before, "options match case-insensitively");
  m = { ...m, sort: { col: due.id, dir: "asc" }, filters: [{ col: due.id, op: "empty" }] };
  m = deleteColumn(m, due.id);
  assert.equal(m.sort, undefined);
  assert.deepEqual(m.filters, []);
  m = addRow(m);
  assert.equal(m.rows.length, 4);
  assert.equal(deleteColumn(m, m.columns[0].id), m, "title column cannot be deleted");
});
