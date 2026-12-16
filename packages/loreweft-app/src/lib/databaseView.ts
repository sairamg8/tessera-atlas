/**
 * Read-side helpers for a database block: which rows show, in what order,
 * how they group into kanban lanes, and the footer summaries.
 */
import { type DbColumn, type DbFilter, type DbModel, type DbRow, groupColumn, splitMulti } from "./databaseModel.ts";

export const FILTER_OP_LABELS: Record<DbFilter["op"], string> = {
  is: "is",
  "is-not": "is not",
  contains: "contains",
  empty: "is empty",
  "not-empty": "is not empty",
};

export function rowMatchesFilter(row: DbRow, col: DbColumn | undefined, f: DbFilter): boolean {
  if (!col) return true;
  const raw = row.cells[col.id] ?? "";
  const value = (f.value ?? "").trim().toLowerCase();
  const parts = col.type === "multi" ? splitMulti(raw).map((s) => s.toLowerCase()) : [raw.trim().toLowerCase()];
  switch (f.op) {
    case "empty":
      return raw.trim() === "";
    case "not-empty":
      return raw.trim() !== "";
    case "is":
      return parts.includes(value);
    case "is-not":
      return !parts.includes(value);
    case "contains":
      return raw.toLowerCase().includes(value);
    default:
      return true;
  }
}

function compareValues(col: DbColumn, a: string, b: string): number {
  const ea = a.trim() === "";
  const eb = b.trim() === "";
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1; // empty always last
  if (col.type === "number" || col.type === "progress") return Number(a) - Number(b);
  if (col.type === "checkbox") return (a === "true" ? 1 : 0) - (b === "true" ? 1 : 0);
  if (col.type === "select") {
    const order = (col.options ?? []).map((o) => o.name);
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** Rows after filters and sort; the stored order is kept when there is no sort. */
export function visibleRows(m: DbModel): DbRow[] {
  const byId = new Map(m.columns.map((c) => [c.id, c]));
  let rows = m.rows;
  for (const f of m.filters ?? []) rows = rows.filter((r) => rowMatchesFilter(r, byId.get(f.col), f));
  const sort = m.sort;
  const col = sort ? byId.get(sort.col) : undefined;
  if (sort && col) {
    const dir = sort.dir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const ea = (a.cells[col.id] ?? "").trim() === "";
      const eb = (b.cells[col.id] ?? "").trim() === "";
      if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
      return dir * compareValues(col, a.cells[col.id] ?? "", b.cells[col.id] ?? "");
    });
  }
  return rows;
}

export interface KanbanLane {
  key: string; // option name, or "" for rows with no value
  label: string;
  color: string;
  rows: DbRow[];
}

export function kanbanLanes(m: DbModel): { column: DbColumn | undefined; lanes: KanbanLane[] } {
  const column = groupColumn(m);
  const rows = visibleRows(m);
  if (!column) return { column, lanes: [{ key: "", label: "All rows", color: "gray", rows }] };
  const options = column.options ?? [];
  const lanes: KanbanLane[] = options.map((o) => ({ key: o.name, label: o.name, color: o.color, rows: [] }));
  const empty: KanbanLane = { key: "", label: "No " + column.name.toLowerCase(), color: "gray", rows: [] };
  for (const r of rows) {
    const v = (r.cells[column.id] ?? "").trim();
    const lane = lanes.find((l) => l.key.toLowerCase() === v.toLowerCase());
    (lane ?? empty).rows.push(r);
  }
  return { column, lanes: [...lanes, empty] };
}

/** Footer text under a table column. */
export function columnSummary(col: DbColumn, rows: DbRow[]): string {
  const values = rows.map((r) => (r.cells[col.id] ?? "").trim());
  const filled = values.filter((v) => v !== "");
  if (col.type === "title") return `Count ${rows.length}`;
  if (col.type === "checkbox") return `${values.filter((v) => v === "true").length} of ${rows.length} checked`;
  if (col.type === "number" || col.type === "progress") {
    const nums = filled.map(Number).filter((n) => Number.isFinite(n));
    if (nums.length === 0) return "";
    const avg = nums.reduce((s, n) => s + n, 0) / nums.length;
    return col.type === "progress" ? `Avg ${Math.round(avg)}%` : `Sum ${+nums.reduce((s, n) => s + n, 0).toFixed(2)}`;
  }
  if (col.type === "date") {
    const sorted = [...filled].sort();
    return sorted.length ? `Earliest ${sorted[0]}` : "";
  }
  return filled.length ? `${filled.length} filled` : "";
}
