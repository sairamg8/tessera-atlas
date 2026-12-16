import { useRef, type MutableRefObject, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import type { PositionedNode } from "./graphLayout";

type View = { scale: number; tx: number; ty: number };

interface Args {
  nodesRef: MutableRefObject<PositionedNode[]>;
  viewRef: MutableRefObject<View>;
  hoveredId: string | null;
  setHoveredId: (id: string | null) => void;
  scheduleDraw: () => void;
  openNote: (id: string) => void;
}

/** Pointer, pinch, pan, node-drag and wheel-zoom handling for the graph canvas. */
export function useGraphPointer({ nodesRef, viewRef, hoveredId, setHoveredId, scheduleDraw, openNote }: Args) {
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    scale: number;
    tx: number;
    ty: number;
  } | null>(null);
  const draggingRef = useRef<
    | { kind: "node"; pointerId: number; id: string; startX: number; startY: number; moved: boolean }
    | { kind: "pan"; pointerId: number; startX: number; startY: number; startTx: number; startTy: number }
    | null
  >(null);

  const toGraphCoords = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { scale, tx, ty } = viewRef.current;
    return {
      sx,
      sy,
      gx: (sx - tx) / scale,
      gy: (sy - ty) / scale,
    };
  };

  const hitTest = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, gx, gy } = toGraphCoords(e.clientX, e.clientY, e.currentTarget);
    const radius = (e.pointerType === "touch" ? 26 : 18) / Math.max(0.5, viewRef.current.scale);
    let hit: PositionedNode | undefined;
    let bestDist = radius;
    for (const p of nodesRef.current) {
      const d = Math.hypot(p.x - gx, p.y - gy);
      if (d < bestDist) {
        bestDist = d;
        hit = p;
      }
    }
    return { sx, sy, gx, gy, node: hit };
  };

  const onPointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== "touch" && e.button !== 0 && e.button !== 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    activePointersRef.current.set(e.pointerId, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      pinchRef.current = {
        dist,
        midX,
        midY,
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
      };
      draggingRef.current = null;
      return;
    }

    const { sx, sy, node } = hitTest(e);
    if (node) {
      draggingRef.current = {
        kind: "node",
        pointerId: e.pointerId,
        id: node.id,
        startX: sx,
        startY: sy,
        moved: false,
      };
    } else {
      draggingRef.current = {
        kind: "pan",
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        startTx: viewRef.current.tx,
        startTy: viewRef.current.ty,
      };
    }
  };

  const onPointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }

    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextScale = Math.min(3, Math.max(0.35, pinchRef.current.scale * (dist / pinchRef.current.dist)));
      const ratio = nextScale / pinchRef.current.scale;
      viewRef.current = {
        scale: nextScale,
        tx: midX - (pinchRef.current.midX - pinchRef.current.tx) * ratio,
        ty: midY - (pinchRef.current.midY - pinchRef.current.ty) * ratio,
      };
      scheduleDraw();
      return;
    }

    const { sx, sy, gx, gy, node } = hitTest(e);
    const drag = draggingRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.kind === "node") {
        if (!drag.moved && Math.hypot(sx - drag.startX, sy - drag.startY) <= 8) {
          return;
        }
        const target = nodesRef.current.find((p) => p.id === drag.id);
        if (target) {
          target.x = gx;
          target.y = gy;
          drag.moved = true;
          scheduleDraw();
        }
      } else {
        viewRef.current.tx = drag.startTx + (sx - drag.startX);
        viewRef.current.ty = drag.startTy + (sy - drag.startY);
        scheduleDraw();
      }
      return;
    }

    const nextHover = node?.id ?? null;
    if (nextHover !== hoveredId) setHoveredId(nextHover);
  };

  const releasePointer = (e: RPointerEvent<HTMLCanvasElement>, cancelled = false) => {
    activePointersRef.current.delete(e.pointerId);
    const wasPinching = Boolean(pinchRef.current);
    if (activePointersRef.current.size >= 2 && wasPinching) {
      const pts = Array.from(activePointersRef.current.values());
      pinchRef.current = {
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
      };
    } else if (activePointersRef.current.size === 1 && wasPinching) {
      pinchRef.current = null;
      const [[remId, remPt]] = Array.from(activePointersRef.current.entries());
      draggingRef.current = {
        kind: "pan",
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        startTx: viewRef.current.tx,
        startTy: viewRef.current.ty,
      };
    } else if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const drag = draggingRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (!cancelled && drag.kind === "node" && !drag.moved) {
        openNote(drag.id);
      }
      draggingRef.current = null;
    }
  };

  const onWheel = (e: RWheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const prev = viewRef.current;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextScale = Math.min(3, Math.max(0.35, prev.scale * factor));
    const ratio = nextScale / prev.scale;
    viewRef.current = {
      scale: nextScale,
      tx: sx - (sx - prev.tx) * ratio,
      ty: sy - (sy - prev.ty) * ratio,
    };
    scheduleDraw();
  };

  return { onPointerDown, onPointerMove, releasePointer, onWheel };
}
