import type { CanvasNode } from "../../types/vault.ts";
import type { Point } from "./canvasGeometryTypes.ts";
import { computeBounds } from "./canvasLayout.ts";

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
