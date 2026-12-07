import { useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { hasOpenLoreweftOrAtlasOverlay, isForeignOrHiddenPaneTarget } from "../../lib/paneShortcutGuards";
import type { CanvasNode, ConnectorRouting, ShapeKind } from "../../types/vault";
import { findFreeCanvasSpot } from "./canvasGeometry";
import type { CanvasTool } from "./CanvasToolDock";

const SHAPE_CYCLE: ShapeKind[] = ["rect", "roundedRect", "ellipse", "diamond", "triangle"];
const ROUTING_CYCLE: ConnectorRouting[] = ["curve", "elbowed", "straight"];

interface UseCanvasKeyboardArgs {
  isPaneActive: boolean;
  isMobileViewer: boolean;
  viewportRef: RefObject<HTMLDivElement | null>;
  userInteractedBoardRef: MutableRefObject<boolean>;
  tool: CanvasTool;
  zoom: number;
  canvasNodes: CanvasNode[];
  selectedNodeIds: string[];
  selectedNodes: CanvasNode[];
  selectedEdgeId: string | null;
  selectedSet: Set<string>;
  presentSlideIdx: number | null;
  frames: CanvasNode[];
  undoCanvas: () => void;
  redoCanvas: () => void;
  duplicateCanvasNodes: (ids: string[]) => string[];
  updateCanvasNodes: (fn: (nodes: CanvasNode[]) => CanvasNode[], pushHistory?: boolean, commit?: boolean) => void;
  deleteCanvasSelection: (nodeIds: string[], edgeIds?: string[]) => void;
  addStickyNode: (pos?: { x: number; y: number }) => string;
  zoomAtPoint: (nextZoomRaw: number, clientX?: number, clientY?: number) => void;
  fitNodesInView: (targetNodes: CanvasNode[], pad?: number) => boolean;
  spawnConnectedNode: (source: CanvasNode, dir: "right" | "bottom" | "left" | "top") => void;
  viewportCenterWorld: () => { x: number; y: number };
  ensureSpotVisible: (x: number, y: number, w: number, h: number) => void;
  setSpacePanning: Dispatch<SetStateAction<boolean>>;
  setEditingNodeId: Dispatch<SetStateAction<string | null>>;
  setPresentSlideIdx: Dispatch<SetStateAction<number | null>>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeId: Dispatch<SetStateAction<string | null>>;
  setConnectFromId: Dispatch<SetStateAction<string | null>>;
  setTool: Dispatch<SetStateAction<CanvasTool>>;
  setShapeKind: Dispatch<SetStateAction<ShapeKind>>;
  setConnectorRouting: Dispatch<SetStateAction<ConnectorRouting>>;
}

export function useCanvasKeyboard({
  isPaneActive,
  isMobileViewer,
  viewportRef,
  userInteractedBoardRef,
  tool,
  zoom,
  canvasNodes,
  selectedNodeIds,
  selectedNodes,
  selectedEdgeId,
  selectedSet,
  presentSlideIdx,
  frames,
  undoCanvas,
  redoCanvas,
  duplicateCanvasNodes,
  updateCanvasNodes,
  deleteCanvasSelection,
  addStickyNode,
  zoomAtPoint,
  fitNodesInView,
  spawnConnectedNode,
  viewportCenterWorld,
  ensureSpotVisible,
  setSpacePanning,
  setEditingNodeId,
  setPresentSlideIdx,
  setSelectedNodeIds,
  setSelectedEdgeId,
  setConnectFromId,
  setTool,
  setShapeKind,
  setConnectorRouting,
}: UseCanvasKeyboardArgs) {
  // Presentation mode jump
  useEffect(() => {
    if (presentSlideIdx === null) return;
    const frame = frames[presentSlideIdx];
    if (frame) {
      fitNodesInView([frame], 36);
    } else {
      setPresentSlideIdx(null);
    }
  }, [presentSlideIdx, frames, fitNodesInView, setPresentSlideIdx]);

  // Keyboard shortcuts (S1–S25)
  useEffect(() => {
    if (!isPaneActive) {
      setSpacePanning(false);
      return;
    }

    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        isForeignOrHiddenPaneTarget(
          e.target,
          document.activeElement,
          viewportRef.current,
          hasOpenLoreweftOrAtlasOverlay()
        )
      ) {
        return;
      }

      if (isTypingTarget(e.target)) {
        if (e.key === "Escape") {
          setEditingNodeId(null);
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (presentSlideIdx !== null) {
        if (e.key === "Escape") {
          setPresentSlideIdx(null);
          return;
        }
        if (e.key === "ArrowRight" || e.key === " ") {
          e.preventDefault();
          setPresentSlideIdx((i) => (i === null ? null : Math.min(frames.length - 1, i + 1)));
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setPresentSlideIdx((i) => (i === null ? null : Math.max(0, i - 1)));
          return;
        }
      }

      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        setSpacePanning(true);
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        userInteractedBoardRef.current = true;
        zoomAtPoint(zoom + 0.15);
        return;
      }
      if (mod && e.key === "-") {
        e.preventDefault();
        userInteractedBoardRef.current = true;
        zoomAtPoint(zoom - 0.15);
        return;
      }
      if (e.altKey && e.key === "0") {
        e.preventDefault();
        userInteractedBoardRef.current = true;
        zoomAtPoint(1);
        return;
      }
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        userInteractedBoardRef.current = true;
        fitNodesInView(canvasNodes);
        return;
      }
      if (e.altKey && e.key === "2" && selectedNodes.length > 0) {
        e.preventDefault();
        userInteractedBoardRef.current = true;
        fitNodesInView(selectedNodes);
        return;
      }

      if (e.key === "Escape") {
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setConnectFromId(null);
        setEditingNodeId(null);
        setTool("select");
        return;
      }

      if (isMobileViewer) return;

      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redoCanvas();
        else undoCanvas();
        return;
      }
      if (mod && k === "a") {
        e.preventDefault();
        setSelectedNodeIds(canvasNodes.map((n) => n.id));
        setSelectedEdgeId(null);
        return;
      }
      if (mod && k === "d" && selectedNodeIds.length > 0) {
        e.preventDefault();
        const created = duplicateCanvasNodes(selectedNodeIds);
        setSelectedNodeIds(created);
        return;
      }
      if (mod && k === "g" && selectedNodeIds.length >= 2) {
        e.preventDefault();
        const gid = e.shiftKey ? undefined : `GRP_${Date.now()}`;
        updateCanvasNodes(
          (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, groupId: gid } : n)),
          true
        );
        return;
      }

      if (
        (e.key === "Backspace" || e.key === "Delete") &&
        (selectedNodeIds.length > 0 || selectedEdgeId)
      ) {
        e.preventDefault();
        deleteCanvasSelection(selectedNodeIds, selectedEdgeId ? [selectedEdgeId] : []);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        return;
      }

      // Mindmap Tab = child right, Enter = edit text or sibling below
      if (e.key === "Tab" && selectedNodes.length === 1) {
        e.preventDefault();
        spawnConnectedNode(selectedNodes[0], "right");
        return;
      }
      if (e.key === "Enter" && selectedNodes.length === 1) {
        e.preventDefault();
        const target = selectedNodes[0];
        if (target.type === "shape" || target.type === "text" || target.type === "frame") {
          setEditingNodeId(target.id);
        }
        return;
      }

      // Arrow key nudging
      if (
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
        selectedNodeIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        updateCanvasNodes(
          (nodes) =>
            nodes.map((n) =>
              selectedSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n
            ),
          true
        );
        return;
      }

      if (mod || e.altKey) return;

      if (k === "v") setTool("select");
      else if (k === "h") setTool("pan");
      else if (k === "s") {
        if (tool === "shape") {
          setShapeKind((cur) => SHAPE_CYCLE[(SHAPE_CYCLE.indexOf(cur) + 1) % SHAPE_CYCLE.length]);
        } else {
          setTool("shape");
        }
      } else if (k === "c") {
        if (tool === "connector") {
          setConnectorRouting(
            (cur) => ROUTING_CYCLE[(ROUTING_CYCLE.indexOf(cur) + 1) % ROUTING_CYCLE.length]
          );
        } else {
          setTool("connector");
        }
      } else if (k === "p") {
        setTool(e.shiftKey ? "highlighter" : "pen");
      } else if (k === "e") setTool("eraser");
      else if (k === "t") setTool("text");
      else if (k === "f") setTool("frame");
      else if (k === "n") {
        const c = viewportCenterWorld();
        const spot = findFreeCanvasSpot(canvasNodes, 260, 140, c, { gap: 28 });
        const id = addStickyNode(spot);
        setSelectedNodeIds([id]);
        ensureSpotVisible(spot.x, spot.y, 260, 140);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePanning(false);
    };
    const onBlur = () => setSpacePanning(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    isPaneActive,
    isMobileViewer,
    viewportRef,
    userInteractedBoardRef,
    tool,
    zoom,
    canvasNodes,
    selectedNodeIds,
    selectedNodes,
    selectedEdgeId,
    selectedSet,
    presentSlideIdx,
    frames.length,
    undoCanvas,
    redoCanvas,
    duplicateCanvasNodes,
    updateCanvasNodes,
    deleteCanvasSelection,
    zoomAtPoint,
    fitNodesInView,
    spawnConnectedNode,
    viewportCenterWorld,
    ensureSpotVisible,
    addStickyNode,
    setSpacePanning,
    setEditingNodeId,
    setPresentSlideIdx,
    setSelectedNodeIds,
    setSelectedEdgeId,
    setConnectFromId,
    setTool,
    setShapeKind,
    setConnectorRouting,
  ]);
}
