/**
 * Database block model (AFFiNE-style "database" inside a note).
 *
 * A database is a list of rows with typed columns, shown as a Table or a
 * Kanban board grouped by a select column. Every cell is stored as a string:
 *   title/text  -> the text
 *   number      -> "12.5" (or "")
 *   select      -> option name
 *   multi       -> option names joined by ", "
 *   date        -> "YYYY-MM-DD"
 *   checkbox    -> "true" or ""
 *   progress    -> "0".."100" (or "")
 *   url         -> the link
 * All operations are pure and return a new model.
 */

export type DbColumnType =
  | "title"
  | "text"
  | "number"
  | "select"
  | "multi"
  | "date"
  | "checkbox"
  | "progress"
  | "url";
export type DbView = "table" | "kanban";

export const DB_OPTION_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type DbOptionColor = (typeof DB_OPTION_COLORS)[number];

export interface DbOption {
  id: string;
  name: string;
  color: DbOptionColor;
}

export interface DbColumn {
  id: string;
  name: string;
  type: DbColumnType;
  options?: DbOption[];
}

export interface DbRow {
  id: string;
  cells: Record<string, string>;
}

export type DbFilterOp = "is" | "is-not" | "contains" | "empty" | "not-empty";

export interface DbFilter {
  col: string;
  op: DbFilterOp;
  value?: string;
}

export interface DbSort {
  col: string;
  dir: "asc" | "desc";
}

export interface DbModel {
  v: 1;
  title: string;
  view: DbView;
  groupBy?: string;
  sort?: DbSort;
  filters?: DbFilter[];
  columns: DbColumn[];
  rows: DbRow[];
}

export const DB_COLUMN_TYPE_LABELS: Record<DbColumnType, string> = {
  title: "Title",
  text: "Text",
  number: "Number",
  select: "Select",
  multi: "Multi-select",
  date: "Date",
  checkbox: "Checkbox",
  progress: "Progress",
  url: "Link",
};

let seq = 0;
export function dbId(prefix: string): string {
  seq = (seq + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function makeOption(name: string, color?: DbOptionColor, index = 0): DbOption {
  return { id: dbId("o"), name, color: color ?? DB_OPTION_COLORS[(index + 6) % DB_OPTION_COLORS.length] };
}

export function emptyRow(columns: DbColumn[], preset: Record<string, string> = {}): DbRow {
  const cells: Record<string, string> = {};
  for (const c of columns) cells[c.id] = preset[c.id] ?? "";
  return { id: dbId("r"), cells };
}

export function createDefaultDatabase(): DbModel {
  const columns: DbColumn[] = [
    { id: dbId("c"), name: "Name", type: "title" },
    {
      id: dbId("c"),
      name: "Status",
      type: "select",
      options: [makeOption("Todo", "gray"), makeOption("In progress", "orange"), makeOption("Done", "green")],
    },
    { id: dbId("c"), name: "Due", type: "date" },
  ];
  return {
    v: 1,
    title: "Untitled database",
    view: "table",
    groupBy: columns[1].id,
    columns,
    rows: [emptyRow(columns), emptyRow(columns), emptyRow(columns)],
  };
}

export function titleColumn(m: DbModel): DbColumn | undefined {
  return m.columns.find((c) => c.type === "title") ?? m.columns[0];
}

export function groupColumn(m: DbModel): DbColumn | undefined {
  const chosen = m.columns.find((c) => c.id === m.groupBy && c.type === "select");
  return chosen ?? m.columns.find((c) => c.type === "select");
}

// ---------- rows ----------

export function addRow(m: DbModel, preset: Record<string, string> = {}): DbModel {
  return { ...m, rows: [...m.rows, emptyRow(m.columns, preset)] };
}

export function deleteRow(m: DbModel, rowId: string): DbModel {
  return { ...m, rows: m.rows.filter((r) => r.id !== rowId) };
}

export function setCell(m: DbModel, rowId: string, colId: string, value: string): DbModel {
  return {
    ...m,
    rows: m.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: value } } : r)),
  };
}

export function moveRow(m: DbModel, rowId: string, toIndex: number): DbModel {
  const from = m.rows.findIndex((r) => r.id === rowId);
  if (from < 0) return m;
  const rows = [...m.rows];
  const [row] = rows.splice(from, 1);
  rows.splice(Math.max(0, Math.min(rows.length, toIndex)), 0, row);
  return { ...m, rows };
}

// ---------- columns ----------

export function addColumn(m: DbModel, type: DbColumnType, name?: string): DbModel {
  const t: DbColumnType = type === "title" ? "text" : type;
  const col: DbColumn = {
    id: dbId("c"),
    name: name ?? uniqueColumnName(m, DB_COLUMN_TYPE_LABELS[t]),
    type: t,
    ...(t === "select" || t === "multi" ? { options: [] } : {}),
  };
  return {
    ...m,
    columns: [...m.columns, col],
    rows: m.rows.map((r) => ({ ...r, cells: { ...r.cells, [col.id]: "" } })),
  };
}

function uniqueColumnName(m: DbModel, base: string): string {
  const names = new Set(m.columns.map((c) => c.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let n = 2;
  while (names.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

export function renameColumn(m: DbModel, colId: string, name: string): DbModel {
  const clean = name.trim();
  if (!clean) return m;
  return { ...m, columns: m.columns.map((c) => (c.id === colId ? { ...c, name: clean } : c)) };
}

export function deleteColumn(m: DbModel, colId: string): DbModel {
  const col = m.columns.find((c) => c.id === colId);
  if (!col || col.type === "title") return m;
  return {
    ...m,
    groupBy: m.groupBy === colId ? undefined : m.groupBy,
    sort: m.sort?.col === colId ? undefined : m.sort,
    filters: m.filters?.filter((f) => f.col !== colId),
    columns: m.columns.filter((c) => c.id !== colId),
    rows: m.rows.map((r) => {
      const cells = { ...r.cells };
      delete cells[colId];
      return { ...r, cells };
    }),
  };
}

/** Change a column's type, converting existing values where it makes sense. */
export function changeColumnType(m: DbModel, colId: string, type: DbColumnType): DbModel {
  const col = m.columns.find((c) => c.id === colId);
  if (!col || col.type === "title" || type === "title" || col.type === type) return m;
  const values = m.rows.map((r) => r.cells[colId] ?? "");
  let options = col.options ?? [];
  if (type === "select" || type === "multi") {
    const names = new Set<string>();
    for (const v of values) for (const part of splitMulti(v)) names.add(part);
    for (const o of options) names.delete(o.name);
    options = [...options, ...[...names].map((n, i) => makeOption(n, undefined, options.length + i))];
  }
  const convert = (v: string): string => {
    if (type === "number") return Number.isFinite(Number(v)) && v.trim() !== "" ? String(Number(v)) : "";
    if (type === "progress") return clampProgress(v);
    if (type === "checkbox") return isTruthyCell(v) ? "true" : "";
    if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : "";
    if (type === "select") return splitMulti(v)[0] ?? "";
    if (col.type === "checkbox") return v === "true" ? "Yes" : "";
    return v;
  };
  return {
    ...m,
    groupBy: m.groupBy === colId && type !== "select" ? undefined : m.groupBy,
    columns: m.columns.map((c) =>
      c.id === colId
        ? { id: c.id, name: c.name, type, ...(type === "select" || type === "multi" ? { options } : {}) }
        : c
    ),
    rows: m.rows.map((r) => ({ ...r, cells: { ...r.cells, [colId]: convert(r.cells[colId] ?? "") } })),
  };
}

export function addOption(m: DbModel, colId: string, name: string): { model: DbModel; option: DbOption | null } {
  const clean = name.trim();
  const col = m.columns.find((c) => c.id === colId);
  if (!clean || !col) return { model: m, option: null };
  const existing = col.options?.find((o) => o.name.toLowerCase() === clean.toLowerCase());
  if (existing) return { model: m, option: existing };
  const option = makeOption(clean, undefined, col.options?.length ?? 0);
  return {
    model: {
      ...m,
      columns: m.columns.map((c) => (c.id === colId ? { ...c, options: [...(c.options ?? []), option] } : c)),
    },
    option,
  };
}

export function setView(m: DbModel, view: DbView): DbModel {
  return { ...m, view };
}

export function setGroupBy(m: DbModel, colId: string): DbModel {
  return { ...m, groupBy: colId };
}

export function setTitle(m: DbModel, title: string): DbModel {
  return { ...m, title: title.trim() || "Untitled database" };
}

// ---------- helpers ----------

export function splitMulti(v: string): string[] {
  return v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isTruthyCell(v: string): boolean {
  return /^(true|yes|y|x|\[x\]|1|✓|☑)$/i.test(v.trim());
}

export function clampProgress(v: string): string {
  if (v.trim() === "") return "";
  const n = Number(v.replace("%", ""));
  if (!Number.isFinite(n)) return "";
  return String(Math.round(Math.max(0, Math.min(100, n))));
}
