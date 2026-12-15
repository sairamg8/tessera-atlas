import type { CanvasNode } from "../../types/vault.ts";
import type { Point, Rect } from "./canvasGeometryTypes.ts";
import { rectsIntersect } from "./canvasLayout.ts";
import { computeBounds } from "./canvasLayout.ts";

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
