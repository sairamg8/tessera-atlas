import type { MutableRefObject } from "react";
import type { CanvasNode } from "../../types/vault";

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

interface ZoomShortcutCtx {
  zoom: number;
  canvasNodes: CanvasNode[];
  selectedNodes: CanvasNode[];
  userInteractedBoardRef: MutableRefObject<boolean>;
  zoomAtPoint: (nextZoomRaw: number, clientX?: number, clientY?: number) => void;
  fitNodesInView: (targetNodes: CanvasNode[], pad?: number) => boolean;
}

/** Handles zoom/fit shortcuts; returns true when the event was consumed. */
export function handleZoomShortcut(e: KeyboardEvent, mod: boolean, ctx: ZoomShortcutCtx): boolean {
  const { zoom, canvasNodes, selectedNodes, userInteractedBoardRef, zoomAtPoint, fitNodesInView } = ctx;
  if (mod && (e.key === "=" || e.key === "+")) {
    e.preventDefault();
    userInteractedBoardRef.current = true;
    zoomAtPoint(zoom + 0.15);
    return true;
  }
  if (mod && e.key === "-") {
    e.preventDefault();
    userInteractedBoardRef.current = true;
    zoomAtPoint(zoom - 0.15);
    return true;
  }
  if (e.altKey && e.key === "0") {
    e.preventDefault();
    userInteractedBoardRef.current = true;
    zoomAtPoint(1);
    return true;
  }
  if (e.altKey && e.key === "1") {
    e.preventDefault();
    userInteractedBoardRef.current = true;
    fitNodesInView(canvasNodes);
    return true;
  }
  if (e.altKey && e.key === "2" && selectedNodes.length > 0) {
    e.preventDefault();
    userInteractedBoardRef.current = true;
    fitNodesInView(selectedNodes);
    return true;
  }
  return false;
}
