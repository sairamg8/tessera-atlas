import type { AnchorPort, CanvasEdge, CanvasNode, ConnectorRouting } from "../../types/vault.ts";

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SnapGuide {
  axis: "x" | "y";
  pos: number;
  start: number;
  end: number;
  kind: "align" | "distribute";
}

export function getPortPoint(node: CanvasNode, port: Exclude<AnchorPort, "auto">): Point {
  switch (port) {
    case "top":
      return { x: node.x + node.w / 2, y: node.y };
    case "right":
      return { x: node.x + node.w, y: node.y + node.h / 2 };
    case "bottom":
      return { x: node.x + node.w / 2, y: node.y + node.h };
    case "left":
      return { x: node.x, y: node.y + node.h / 2 };
  }
}

export function resolvePorts(
  fromNode: CanvasNode,
  toNode: CanvasNode,
  fromPort: AnchorPort = "auto",
  toPort: AnchorPort = "auto"
): { p1: Point; p2: Point; side1: Exclude<AnchorPort, "auto">; side2: Exclude<AnchorPort, "auto"> } {
  const cx1 = fromNode.x + fromNode.w / 2;
  const cy1 = fromNode.y + fromNode.h / 2;
  const cx2 = toNode.x + toNode.w / 2;
  const cy2 = toNode.y + toNode.h / 2;
  const dx = cx2 - cx1;
  const dy = cy2 - cy1;

  const autoSide1: Exclude<AnchorPort, "auto"> =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  const autoSide2: Exclude<AnchorPort, "auto"> =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";

  const side1 = fromPort === "auto" ? autoSide1 : fromPort;
  const side2 = toPort === "auto" ? autoSide2 : toPort;
  return {
    p1: getPortPoint(fromNode, side1),
    p2: getPortPoint(toNode, side2),
    side1,
    side2,
  };
}

function portNormal(side: Exclude<AnchorPort, "auto">): Point {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "right":
      return { x: 1, y: 0 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
  }
}

export function computeConnectorPath(
  fromNode: CanvasNode,
  toNode: CanvasNode,
  edge: CanvasEdge
): { d: string; labelPos: Point; p1: Point; p2: Point } {
  const routing: ConnectorRouting = edge.routing ?? "curve";
  const { p1, p2, side1, side2 } = resolvePorts(fromNode, toNode, edge.fromPort, edge.toPort);

  if (routing === "straight") {
    return {
      d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      labelPos: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      p1,
      p2,
    };
  }

  if (routing === "elbowed") {
    const pad = 28;
    const n1 = portNormal(side1);
    const n2 = portNormal(side2);
    const s1 = { x: p1.x + n1.x * pad, y: p1.y + n1.y * pad };
    const s2 = { x: p2.x + n2.x * pad, y: p2.y + n2.y * pad };

    const pts: Point[] = [p1, s1];
    const horizontalStart = side1 === "left" || side1 === "right";
    if (horizontalStart) {
      const midX = (s1.x + s2.x) / 2;
      pts.push({ x: midX, y: s1.y }, { x: midX, y: s2.y });
    } else {
      const midY = (s1.y + s2.y) / 2;
      pts.push({ x: s1.x, y: midY }, { x: s2.x, y: midY });
    }
    pts.push(s2, p2);

    const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ");
    const midIdx = Math.floor(pts.length / 2);
    const labelPos = {
      x: (pts[midIdx - 1].x + pts[midIdx].x) / 2,
      y: (pts[midIdx - 1].y + pts[midIdx].y) / 2,
    };
    return { d, labelPos, p1, p2 };
  }

  // Default: smooth cubic Bezier curve
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const ctrl = Math.max(48, Math.min(180, dist * 0.42));
  const n1 = portNormal(side1);
  const n2 = portNormal(side2);
  const c1 = { x: p1.x + n1.x * ctrl, y: p1.y + n1.y * ctrl };
  const c2 = { x: p2.x + n2.x * ctrl, y: p2.y + n2.y * ctrl };

  // Midpoint on cubic Bezier at t = 0.5
  const lx = 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x;
  const ly = 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
    labelPos: { x: lx, y: ly },
    p1,
    p2,
  };
}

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

export function pointNearNode(px: number, py: number, node: CanvasNode, pad = 10): boolean {
  return (
    px >= node.x - pad &&
    px <= node.x + node.w + pad &&
    py >= node.y - pad &&
    py <= node.y + node.h + pad
  );
}

/**
 * Finds the nearest collision-free (x, y) placement around `anchorCenter` so
 * newly inserted Stickies, Note Cards, Frames, Mindmaps, and Quick-Flow branches
 * never stack on top of existing elements.
 */
export function findFreeCanvasSpot(
  existingNodes: CanvasNode[],
  w: number,
  h: number,
  anchorCenter: Point,
  opts?: { gap?: number; includeFrames?: boolean }
): Point {
  const gap = opts?.gap ?? 28;
  const obstacles = existingNodes.filter((n) =>
    opts?.includeFrames ? true : n.type !== "frame"
  );

  const isFree = (x: number, y: number): boolean => {
    const candidate: Rect = { x: x - gap / 2, y: y - gap / 2, w: w + gap, h: h + gap };
    return !obstacles.some((o) =>
      rectsIntersect(candidate, { x: o.x, y: o.y, w: o.w, h: o.h })
    );
  };

  const baseX = Math.round(anchorCenter.x - w / 2);
  const baseY = Math.round(anchorCenter.y - h / 2);
  if (isFree(baseX, baseY)) return { x: baseX, y: baseY };

  const stepX = Math.max(80, Math.round(w + gap));
  const stepY = Math.max(80, Math.round(h + gap));

  // Expanding grid spiral: right -> down -> right-down -> left -> up ...
  for (let ring = 1; ring <= 14; ring++) {
    const candidates: Point[] = [];
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.abs(dx) !== ring && Math.abs(dy) !== ring) continue;
        candidates.push({ x: baseX + dx * stepX, y: baseY + dy * stepY });
      }
    }
    // Prefer positions closest to anchor, slightly favoring right/down reading flow
    candidates.sort((a, b) => {
      const da = Math.hypot(a.x - baseX, a.y - baseY) - (a.x >= baseX ? 12 : 0) - (a.y >= baseY ? 6 : 0);
      const db = Math.hypot(b.x - baseX, b.y - baseY) - (b.x >= baseX ? 12 : 0) - (b.y >= baseY ? 6 : 0);
      return da - db;
    });
    for (const c of candidates) {
      if (isFree(c.x, c.y)) return c;
    }
  }

  // Fallback: place neatly to the right of all existing content
  const bounds = computeBounds(obstacles);
  if (bounds) {
    return { x: Math.round(bounds.x + bounds.w + gap * 2), y: Math.round(bounds.y) };
  }
  return { x: baseX + 48, y: baseY + 48 };
}

export const MOBILE_CANVAS_BREAKPOINT = 768;

/** Returns true when the Canvas should run in read-only mobile viewer mode (<= 768px or Android native). */
export function isCanvasReadOnlyViewport(params: {
  isAndroidNative: boolean;
  windowWidth: number;
  containerWidth?: number;
}): boolean {
  if (params.isAndroidNative) return true;
  const effectiveWidth =
    params.containerWidth && params.containerWidth > 0
      ? Math.min(params.windowWidth, params.containerWidth)
      : params.windowWidth;
  return effectiveWidth <= MOBILE_CANVAS_BREAKPOINT;
}

/** Computes zoom + pan to fit all target nodes cleanly within a non-empty viewport. */
export function computeFitTransform(
  targetNodes: CanvasNode[],
  viewportWidth: number,
  viewportHeight: number,
  pad = 72
): { zoom: number; pan: Point } | null {
  const bounds = computeBounds(targetNodes);
  if (!bounds || viewportWidth <= 0 || viewportHeight <= 0) return null;
  const scaleX = (viewportWidth - pad * 2) / Math.max(bounds.w, 80);
  const scaleY = (viewportHeight - pad * 2) / Math.max(bounds.h, 80);
  const zoom = Math.max(0.25, Math.min(1.6, Number(Math.min(scaleX, scaleY).toFixed(2))));
  return {
    zoom,
    pan: {
      x: Math.round(viewportWidth / 2 - (bounds.x + bounds.w / 2) * zoom),
      y: Math.round(viewportHeight / 2 - (bounds.y + bounds.h / 2) * zoom),
    },
  };
}

/** Decides whether mobile viewer auto-fit should run for the current board (including after async Drive sync). */
export function shouldAutoFitMobileCanvas(params: {
  isMobileViewer: boolean;
  nodeCount: number;
  activeBoardId: string;
  lastFittedBoardId: string | null;
  userInteracted: boolean;
}): boolean {
  if (!params.isMobileViewer || params.nodeCount === 0) return false;
  if (params.userInteracted) return false;
  return params.lastFittedBoardId !== params.activeBoardId;
}

/** Connectors only capture pointer taps in desktop editable select mode (never in read-only mobile or pan mode). */
export function isCanvasEdgeInteractive(params: {
  isMobileViewer: boolean;
  spacePanning: boolean;
  tool: string;
}): boolean {
  return !params.isMobileViewer && !params.spacePanning && params.tool === "select";
}
