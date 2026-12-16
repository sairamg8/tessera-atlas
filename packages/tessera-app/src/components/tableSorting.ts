import type { TesseraItem, Workspace } from "@tessera/core";
import { PRIORITY_FOLDERS, getTimeBucketLabel } from "@tessera/core";
import type { PriorityFilter, TableGroupMode } from "./TableToolbar";

export type SortField = "key" | "priority" | "title" | "status" | "vitality" | "dueDate" | "updatedAt";
const PRIO_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const STATUS_RANK: Record<string, number> = { todo: 0, inprogress: 1, on_hold: 2, blocked: 3, done: 4 };
const VITALITY_RANK: Record<string, number> = { spark: 0, active: 1, crystallized: 2, patina: 3 };
const PRIO_LABEL_MAP = new Map(PRIORITY_FOLDERS.map((p) => [p.key, p.label]));

type GroupMeta = (item: TesseraItem) => { key: string; rank: number };

/** Builds the function mapping an item to its group label and sort rank for the active grouping mode. */
export function makeGroupMeta(
  groupBy: TableGroupMode,
  statusLabelMap: Map<string, string>,
  wsMap: Map<string, Workspace>
): GroupMeta {
  return (item) => {
    if (groupBy === "priority") {
      const p = item.priority || "medium";
      return { key: PRIO_LABEL_MAP.get(p) ?? "P2 · Normal", rank: PRIO_RANK[p] ?? 2 };
    }
    if (groupBy === "workspace") {
      return { key: wsMap.get(item.workspaceId)?.name ?? "Workspace", rank: 0 };
    }
    if (groupBy === "time") {
      const bucket = getTimeBucketLabel(item.updatedAt || item.createdAt);
      const order = ["Today", "This Week", "Last Week", "This Month", "This Year", "Earlier"];
      return { key: bucket, rank: order.indexOf(bucket) };
    }
    if (groupBy === "status") {
      return { key: statusLabelMap.get(item.status) ?? item.status.toUpperCase(), rank: STATUS_RANK[item.status] ?? 9 };
    }
    if (groupBy === "vitality") {
      return { key: item.vitality.toUpperCase(), rank: VITALITY_RANK[item.vitality] ?? 9 };
    }
    return { key: "", rank: 0 };
  };
}

interface FilterSortOptions {
  search: string;
  priorityFilter: PriorityFilter;
  sortField: SortField;
  sortDir: "asc" | "desc";
  groupBy: TableGroupMode;
  getGroupMeta: GroupMeta;
}

/** Applies search + priority filtering, then stable group-then-field sorting. */
export function filterAndSortItems(
  items: TesseraItem[],
  { search, priorityFilter, sortField, sortDir, groupBy, getGroupMeta }: FilterSortOptions
): TesseraItem[] {
  const q = search.trim().toLowerCase();
  const list = items.filter((item) => {
    if (priorityFilter !== "all" && (item.priority || "medium") !== priorityFilter) return false;
    if (!q) return true;
    return (
      item.key.toLowerCase().includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.body.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
  const mul = sortDir === "asc" ? 1 : -1;
  const compareItems = (a: TesseraItem, b: TesseraItem): number => {
    if (sortField === "key") return a.key.localeCompare(b.key, undefined, { numeric: true }) * mul;
    if (sortField === "priority") {
      const diff = (PRIO_RANK[a.priority || "medium"] ?? 2) - (PRIO_RANK[b.priority || "medium"] ?? 2);
      return diff !== 0 ? diff * mul : b.updatedAt - a.updatedAt;
    }
    if (sortField === "title") return a.title.localeCompare(b.title) * mul;
    if (sortField === "status") {
      const diff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
      return (diff !== 0 ? diff : a.status.localeCompare(b.status)) * mul;
    }
    if (sortField === "vitality") return ((VITALITY_RANK[a.vitality] ?? 9) - (VITALITY_RANK[b.vitality] ?? 9)) * mul;
    if (sortField === "dueDate") {
      if (!a.dueDate && !b.dueDate) return b.updatedAt - a.updatedAt;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate) * mul;
    }
    return (a.updatedAt - b.updatedAt) * mul;
  };

  return [...list].sort((a, b) => {
    if (groupBy !== "none") {
      const ga = getGroupMeta(a);
      const gb = getGroupMeta(b);
      if (ga.rank !== gb.rank) return ga.rank - gb.rank;
      const labelDiff = ga.key.localeCompare(gb.key);
      if (labelDiff !== 0) return labelDiff;
    }
    return compareItems(a, b);
  });
}
