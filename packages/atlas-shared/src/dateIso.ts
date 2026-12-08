const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDateString(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function toLocalIsoDate(ts: number = Date.now()): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function shiftLocalIsoDate(base: string | number, days: number): string {
  let d: Date;
  if (isIsoDateString(base)) {
    const [y, m, day] = base.split("-").map(Number);
    d = new Date(y!, m! - 1, day!);
  } else {
    d = new Date(typeof base === "number" && Number.isFinite(base) ? base : Date.now());
  }
  d.setDate(d.getDate() + Math.trunc(days));
  return toLocalIsoDate(d.getTime());
}

export function diffCalendarDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromUtc = Date.UTC(fy || 1970, (fm || 1) - 1, fd || 1);
  const toUtc = Date.UTC(ty || 1970, (tm || 1) - 1, td || 1);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}
