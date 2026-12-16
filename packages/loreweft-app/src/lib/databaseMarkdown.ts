/**
 * Database block <-> Markdown.
 *
 * A database is saved as ONE hidden schema line followed by a plain GFM table,
 * so Obsidian, GitHub and any Markdown viewer still show the data:
 *
 *   <!-- loreweft-db {"v":1,"title":"Tasks","view":"table","columns":[...],"rows":["r1","r2"]} -->
 *   | Name | Status | Due |
 *   | --- | --- | --- |
 *   | Ship beta | In progress | 2027-01-09 |
 *
 * The schema keeps column ids, types, select options, the view, sort and
 * filters, plus the row ids in order. Cell values live only in the table, so a
 * cell edited in another app is picked up on the next load. Columns are matched
 * by position; extra table columns become Text columns, extra rows get new ids.
 */
import {
  type DbColumn,
  type DbModel,
  type DbRow,
  addOption,
  dbId,
  isTruthyCell,
  splitMulti,
} from "./databaseModel.ts";

export const DB_MARKER_RE = /^<!--\s*loreweft-db\s+(\{.*\})\s*-->\s*$/;

interface StoredSchema {
  v: 1;
  title: string;
  view: DbModel["view"];
  groupBy?: string;
  sort?: DbModel["sort"];
  filters?: DbModel["filters"];
  columns: DbColumn[];
  rows: string[];
}

// ---------- write ----------

export function escapeCell(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function cellToMarkdown(col: DbColumn, raw: string): string {
  if (col.type === "checkbox") return raw === "true" ? "[x]" : "[ ]";
  return escapeCell(raw ?? "");
}

export function databaseToMarkdown(m: DbModel): string {
  const schema: StoredSchema = {
    v: 1,
    title: m.title,
    view: m.view,
    ...(m.groupBy ? { groupBy: m.groupBy } : {}),
    ...(m.sort ? { sort: m.sort } : {}),
    ...(m.filters && m.filters.length > 0 ? { filters: m.filters } : {}),
    columns: m.columns,
    rows: m.rows.map((r) => r.id),
  };
  // "--" inside an HTML comment ends it early in some parsers; JSON never needs it raw.
  const json = JSON.stringify(schema).replace(/--/g, "-\\u002d");
  const header = `| ${m.columns.map((c) => escapeCell(c.name) || " ").join(" | ")} |`;
  const sep = `| ${m.columns.map(() => "---").join(" | ")} |`;
  const body = m.rows.map((r) => `| ${m.columns.map((c) => cellToMarkdown(c, r.cells[c.id] ?? "")).join(" | ")} |`);
  return [`<!-- loreweft-db ${json} -->`, header, sep, ...body].join("\n");
}

// ---------- read ----------

/** Split one GFM table line into raw cell strings, honouring `\|` escapes. */
export function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && (s[i + 1] === "|" || s[i + 1] === "\\")) {
      cur += s[i + 1];
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

const isSeparatorRow = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));

function parseSchema(json: string): StoredSchema | null {
  try {
    const raw = JSON.parse(json) as Partial<StoredSchema>;
    if (!raw || raw.v !== 1 || !Array.isArray(raw.columns)) return null;
    const columns = raw.columns.filter(
      (c): c is DbColumn => !!c && typeof c.id === "string" && typeof c.name === "string" && typeof c.type === "string"
    );
    return {
      v: 1,
      title: typeof raw.title === "string" ? raw.title : "Untitled database",
      view: raw.view === "kanban" ? "kanban" : "table",
      groupBy: typeof raw.groupBy === "string" ? raw.groupBy : undefined,
      sort: raw.sort && typeof raw.sort.col === "string" ? { col: raw.sort.col, dir: raw.sort.dir === "desc" ? "desc" : "asc" } : undefined,
      filters: Array.isArray(raw.filters) ? raw.filters.filter((f) => f && typeof f.col === "string") : undefined,
      columns,
      rows: Array.isArray(raw.rows) ? raw.rows.filter((r): r is string => typeof r === "string") : [],
    };
  } catch {
    return null;
  }
}

function cellFromMarkdown(col: DbColumn, text: string): string {
  if (col.type === "checkbox") return isTruthyCell(text) ? "true" : "";
  return text;
}

/**
 * Build a model from the schema line and the table lines after it.
 * Returns null when the schema is unreadable (the caller then leaves the text as is).
 */
export function databaseFromMarkdown(markerLine: string, tableLines: string[]): DbModel | null {
  const match = markerLine.trim().match(DB_MARKER_RE);
  if (!match) return null;
  const schema = parseSchema(match[1]);
  if (!schema) return null;

  const rowsRaw = tableLines.map(splitTableRow);
  const header = rowsRaw[0] ?? [];
  const dataRows = rowsRaw.slice(1).filter((cells) => !isSeparatorRow(cells));

  const columns: DbColumn[] = schema.columns.map((c) => (c.options ? { ...c, options: [...c.options] } : { ...c }));
  for (let i = columns.length; i < header.length; i++) {
    columns.push({ id: dbId("c"), name: header[i] || `Column ${i + 1}`, type: "text" });
  }
  if (columns.length === 0) columns.push({ id: dbId("c"), name: "Name", type: "title" });
  // A header renamed in another app wins over the stored name.
  header.forEach((name, i) => {
    if (name && columns[i]) columns[i] = { ...columns[i], name };
  });

  const rows: DbRow[] = dataRows.map((cells, ri) => {
    const out: Record<string, string> = {};
    columns.forEach((c, ci) => {
      out[c.id] = cellFromMarkdown(c, cells[ci] ?? "");
    });
    return { id: schema.rows[ri] ?? dbId("r"), cells: out };
  });

  let model: DbModel = {
    v: 1,
    title: schema.title,
    view: schema.view,
    ...(schema.groupBy ? { groupBy: schema.groupBy } : {}),
    ...(schema.sort ? { sort: schema.sort } : {}),
    ...(schema.filters && schema.filters.length > 0 ? { filters: schema.filters } : {}),
    columns,
    rows,
  };
  // Select values typed in another app become options.
  for (const col of columns) {
    if (col.type !== "select" && col.type !== "multi") continue;
    for (const r of rows) {
      for (const name of splitMulti(r.cells[col.id] ?? "")) {
        model = addOption(model, col.id, name).model;
      }
    }
  }
  return model;
}

/** Count the table lines that belong to a database starting after `start`. */
export function collectTableLines(lines: string[], start: number): string[] {
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}
