import type { CanvasNode } from "../../types/vault.ts";
import type { Rect, SnapGuide } from "./canvasGeometryTypes.ts";

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

export function computeBounds(nodes: CanvasNode[]): Rect | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function computeSnap(
  moving: Rect,
  others: CanvasNode[],
  threshold = 7
): { dx: number; dy: number; guides: SnapGuide[] } {
  let bestDx = 0;
  let bestDy = 0;
  let minAbsDx = threshold + 1;
  let minAbsDy = threshold + 1;
  const guides: SnapGuide[] = [];

  const mXs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const mYs = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];

  let snapXGuide: SnapGuide | null = null;
  let snapYGuide: SnapGuide | null = null;

  for (const o of others) {
    const oXs = [o.x, o.x + o.w / 2, o.x + o.w];
    const oYs = [o.y, o.y + o.h / 2, o.y + o.h];

    for (const mx of mXs) {
      for (const ox of oXs) {
        const diff = ox - mx;
        if (Math.abs(diff) < minAbsDx) {
          minAbsDx = Math.abs(diff);
          bestDx = diff;
          snapXGuide = {
            axis: "x",
            pos: ox,
            start: Math.min(moving.y, o.y) - 18,
            end: Math.max(moving.y + moving.h, o.y + o.h) + 18,
            kind: "align",
          };
        }
      }
    }

    for (const my of mYs) {
      for (const oy of oYs) {
        const diff = oy - my;
        if (Math.abs(diff) < minAbsDy) {
          minAbsDy = Math.abs(diff);
          bestDy = diff;
          snapYGuide = {
            axis: "y",
            pos: oy,
            start: Math.min(moving.x, o.x) - 18,
            end: Math.max(moving.x + moving.w, o.x + o.w) + 18,
            kind: "align",
          };
        }
      }
    }
  }

  if (snapXGuide) guides.push(snapXGuide);
  if (snapYGuide) guides.push(snapYGuide);
  return { dx: bestDx, dy: bestDy, guides };
}

export type AlignMode = "left" | "centerH" | "right" | "top" | "centerV" | "bottom" | "distH" | "distV";

export function applyAlignment(nodes: CanvasNode[], selectedIds: Set<string>, mode: AlignMode): CanvasNode[] {
  const selected = nodes.filter((n) => selectedIds.has(n.id) && !n.locked);
  if (selected.length < 2) return nodes;

  const bounds = computeBounds(selected);
  if (!bounds) return nodes;

  const updates = new Map<string, { x: number; y: number }>();

  if (mode === "distH" && selected.length >= 3) {
    const sorted = [...selected].sort((a, b) => a.x - b.x);
    const totalWidth = sorted.reduce((acc, n) => acc + n.w, 0);
    const span = sorted[sorted.length - 1].x + sorted[sorted.length - 1].w - sorted[0].x;
    const gap = (span - totalWidth) / (sorted.length - 1);
    let cursor = sorted[0].x;
    for (const n of sorted) {
      updates.set(n.id, { x: Math.round(cursor), y: n.y });
      cursor += n.w + gap;
    }
  } else if (mode === "distV" && selected.length >= 3) {
    const sorted = [...selected].sort((a, b) => a.y - b.y);
    const totalHeight = sorted.reduce((acc, n) => acc + n.h, 0);
    const span = sorted[sorted.length - 1].y + sorted[sorted.length - 1].h - sorted[0].y;
    const gap = (span - totalHeight) / (sorted.length - 1);
    let cursor = sorted[0].y;
    for (const n of sorted) {
      updates.set(n.id, { x: n.x, y: Math.round(cursor) });
      cursor += n.h + gap;
    }
  } else {
    for (const n of selected) {
      let x = n.x;
      let y = n.y;
      if (mode === "left") x = bounds.x;
      if (mode === "centerH") x = Math.round(bounds.x + bounds.w / 2 - n.w / 2);
      if (mode === "right") x = Math.round(bounds.x + bounds.w - n.w);
      if (mode === "top") y = bounds.y;
      if (mode === "centerV") y = Math.round(bounds.y + bounds.h / 2 - n.h / 2);
      if (mode === "bottom") y = Math.round(bounds.y + bounds.h - n.h);
      updates.set(n.id, { x, y });
    }
  }

  return nodes.map((n) => {
    const u = updates.get(n.id);
    return u ? { ...n, x: u.x, y: u.y } : n;
  });
}

export function strokeToSvgPath(points: Array<[number, number, number?]>, stroke: number[][]): string {
  if (!stroke.length) {
    if (!points.length) return "";
    return points.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  }
  const d: (string | number)[] = [];
  const [first, ...rest] = stroke;
  d.push("M", first[0].toFixed(1), first[1].toFixed(1), "Q");
  for (let i = 0; i < rest.length; i++) {
    const [x0, y0] = rest[i];
    const [x1, y1] = rest[(i + 1) % rest.length];
    d.push(x0.toFixed(1), y0.toFixed(1), ((x0 + x1) / 2).toFixed(1), ((y0 + y1) / 2).toFixed(1));
  }
  d.push("Z");
  return d.join(" ");
}
