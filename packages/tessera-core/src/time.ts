import type { ActiveFocusState, TesseraItem, TimeFilter } from "./types.ts";

export interface TimeBounds {
  startToday: number;
  startThisWeek: number;
  startLastWeek: number;
  endLastWeek: number;
  endThisWeek: number;
  startThisMonth: number;
  endThisMonth: number;
  startThisYear: number;
  endThisYear: number;
  todayIso: string;
}

/** Returns true when value is a valid YYYY-MM-DD local calendar date (optionally bounded by maxIso inclusive). */
export function isValidIsoDate(value: unknown, maxIso?: string): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, day] = value.split("-").map(Number);
  if (!y || !m || !day) return false;
  const dt = new Date(y, m - 1, day);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== day) return false;
  if (maxIso && /^\d{4}-\d{2}-\d{2}$/.test(maxIso) && value > maxIso) return false;
  return true;
}

/** Normalizes a candidate YYYY-MM-DD string (optionally clamped <= maxIso), returning null when invalid. */
export function normalizeIsoDate(value: unknown, maxIso?: string): string | null {
  return isValidIsoDate(value, maxIso) ? value : null;
}

/** Returns true when iso is a valid YYYY-MM-DD strictly earlier than todayIso. */
export function isPastIsoDate(iso: string | null | undefined, todayIso: string): boolean {
  return isValidIsoDate(iso) && isValidIsoDate(todayIso) && iso < todayIso;
}

/** Validates a candidate dueDate string, optionally rejecting dates earlier than minIso. */
export function sanitizeDueDate(value: unknown, opts?: { minIso?: string }): string | null {
  if (!isValidIsoDate(value)) return null;
  if (opts?.minIso && isValidIsoDate(opts.minIso) && value < opts.minIso) return null;
  return value;
}

/** Formats local YYYY-MM-DD for execution-anchored due dates. */
export function toLocalIsoDate(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Shifts a local timestamp or YYYY-MM-DD string by whole calendar days. */
export function shiftLocalIsoDate(base: string | number, days: number): string {
  let d: Date;
  if (isValidIsoDate(base)) {
    const [y, m, day] = base.split("-").map(Number);
    d = new Date(y!, (m! - 1), day!);
  } else {
    d = new Date(typeof base === "number" && Number.isFinite(base) ? base : Date.now());
  }
  d.setDate(d.getDate() + Math.trunc(days));
  return toLocalIsoDate(d.getTime());
}

/** Returns true when an active, unfinished item has a dueDate strictly before today. */
export function isItemOverdue(
  item: Pick<TesseraItem, "dueDate" | "status" | "deletedAt">,
  nowTs: number = Date.now()
): boolean {
  if (item.deletedAt || item.status === "done") return false;
  if (!item.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)) return false;
  return item.dueDate < toLocalIsoDate(nowTs);
}

/** Returns overdue unfinished items ordered oldest due date first. */
export function getOverdueItems(items: TesseraItem[], nowTs: number = Date.now()): TesseraItem[] {
  return items
    .filter((item) => isItemOverdue(item, nowTs))
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
}

/** Formats a dueDate string into a concise display label and visual tone. */
export function formatDueDateLabel(
  dueDate: string | null | undefined,
  nowTsOrOpts: number | { nowTs?: number; completed?: boolean } = Date.now()
): { label: string; tone: "overdue" | "today" | "tomorrow" | "upcoming" | "none" } {
  const nowTs = typeof nowTsOrOpts === "number" ? nowTsOrOpts : (nowTsOrOpts.nowTs ?? Date.now());
  const completed = typeof nowTsOrOpts === "object" && Boolean(nowTsOrOpts.completed);
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { label: "No date", tone: "none" };
  }
  const todayIso = toLocalIsoDate(nowTs);
  if (dueDate === todayIso) return { label: "Today", tone: "today" };
  const tomorrowIso = shiftLocalIsoDate(todayIso, 1);
  if (dueDate === tomorrowIso) return { label: "Tomorrow", tone: "tomorrow" };
  const [y, m, day] = dueDate.split("-").map(Number);
  const shortDate = new Date(y!, m! - 1, day!).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (dueDate < todayIso && !completed) return { label: `Overdue · ${shortDate}`, tone: "overdue" };
  return { label: shortDate, tone: "upcoming" };
}

/** Computes local calendar boundaries using Monday as start of week. */
export function getTimeBounds(nowTs: number = Date.now()): TimeBounds {
  const d = new Date(nowTs);
  const startToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const mondayOffset = (d.getDay() + 6) % 7;
  const startThisWeek = new Date(d.getFullYear(), d.getMonth(), d.getDate() - mondayOffset).getTime();
  const startLastWeek = new Date(d.getFullYear(), d.getMonth(), d.getDate() - mondayOffset - 7).getTime();
  const endThisWeek = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (7 - mondayOffset)).getTime();
  const endLastWeek = startThisWeek;
  const startThisMonth = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const endThisMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const startThisYear = new Date(d.getFullYear(), 0, 1).getTime();
  const endThisYear = new Date(d.getFullYear() + 1, 0, 1).getTime();
  return {
    startToday,
    startThisWeek,
    startLastWeek,
    endLastWeek,
    endThisWeek,
    startThisMonth,
    endThisMonth,
    startThisYear,
    endThisYear,
    todayIso: toLocalIsoDate(nowTs)
  };
}

export function getTimeBucketLabel(ts: number, nowTs: number = Date.now()): string {
  const b = getTimeBounds(nowTs);
  if (ts >= b.startToday) return "Today";
  if (ts >= b.startThisWeek) return "This Week";
  if (ts >= b.startLastWeek) return "Last Week";
  if (ts >= b.startThisMonth) return "This Month";
  if (ts >= b.startThisYear) return "This Year";
  return "Earlier";
}

/**
 * Matches a TesseraItem against a timeframe filter.
 * Today is execution-anchored to the item's due date. Other calendar filters include
 * matching due dates as well as activity timestamps within the bounded period.
 */
export function matchesTimeFilter(
  item: Pick<TesseraItem, "updatedAt" | "createdAt" | "dueDate">,
  filter: TimeFilter,
  nowTs: number = Date.now()
): boolean {
  if (filter === "all") return true;
  const b = getTimeBounds(nowTs);
  const ts =
    typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) && item.updatedAt > 0
      ? item.updatedAt
      : typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? item.createdAt
        : nowTs;
  switch (filter) {
    case "today":
      return item.dueDate === b.todayIso;
    case "this_week":
      return (
        (item.dueDate != null && item.dueDate >= toLocalIsoDate(b.startThisWeek) && item.dueDate < toLocalIsoDate(b.endThisWeek)) ||
        (ts >= b.startThisWeek && ts < b.endThisWeek)
      );
    case "last_week":
      return (
        (item.dueDate != null && item.dueDate >= toLocalIsoDate(b.startLastWeek) && item.dueDate < toLocalIsoDate(b.endLastWeek)) ||
        (ts >= b.startLastWeek && ts < b.endLastWeek)
      );
    case "this_month":
      return (
        (item.dueDate != null && item.dueDate >= toLocalIsoDate(b.startThisMonth) && item.dueDate < toLocalIsoDate(b.endThisMonth)) ||
        (ts >= b.startThisMonth && ts < b.endThisMonth)
      );
    case "this_year":
      return (
        (item.dueDate != null && item.dueDate >= toLocalIsoDate(b.startThisYear) && item.dueDate < toLocalIsoDate(b.endThisYear)) ||
        (ts >= b.startThisYear && ts < b.endThisYear)
      );
    default:
      return true;
  }
}

/** Returns true when an item belongs to a specific local YYYY-MM-DD calendar date (due date, activity timestamp, or logged focus session). */
export function matchesIsoDate(
  item: Pick<TesseraItem, "id" | "dueDate" | "updatedAt" | "createdAt">,
  isoDate: string,
  sessionItemIds?: ReadonlySet<string>
): boolean {
  if (!isValidIsoDate(isoDate)) return true;
  if (sessionItemIds?.has(item.id)) return true;
  if (item.dueDate === isoDate) return true;
  const ts =
    typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) && item.updatedAt > 0
      ? item.updatedAt
      : typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? item.createdAt
        : null;
  return ts !== null && toLocalIsoDate(ts) === isoDate;
}

export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hrs = Math.floor(s / 3600);
  const mins = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const rem = String(s % 60).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mins}:${rem}` : `${mins}:${rem}`;
}

export function formatFocusDisplay(
  state: Pick<ActiveFocusState, "isOvertime" | "overtimeSec" | "remainingSec">
): string {
  return state.isOvertime ? `+${formatClock(state.overtimeSec)} OT` : formatClock(state.remainingSec);
}

export function formatTimeAgo(ts: number, nowTs: number = Date.now()): string {
  if (!Number.isFinite(ts) || !Number.isFinite(nowTs)) return "just now";
  const diffMs = nowTs - ts;
  if (diffMs < 60_000) return "just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
