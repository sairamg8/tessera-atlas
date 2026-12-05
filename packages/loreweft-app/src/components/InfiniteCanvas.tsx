import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Link2,
  Lock,
  Maximize2,
  Play,
  Plus,
  RotateCw,
  X,
} from "lucide-react";
import { getAttachmentKind } from "../lib/assetResolver";
import { sanitizeFilename } from "../lib/markdown";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useVaultStore } from "../store/useVaultStore";
import type {
  CanvasEdge,
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  RenderStyle,
  ShapeKind,
} from "../types/vault";
import {
  applyAlignment,
  computeBounds,
  computeConnectorPath,
  computeSnap,
  findFreeCanvasSpot,
  normalizeRect,
  pointNearNode,
  rectsIntersect,
  type AlignMode,
  type Rect,
  type SnapGuide,
} from "./canvas/canvasGeometry";
import { CanvasMediaCard } from "./canvas/CanvasMediaCard";
import { CanvasSelectionBar } from "./canvas/CanvasSelectionBar";
import { CanvasShapeSvg, FreehandStrokeSvg } from "./canvas/CanvasShapeSvg";
import { CanvasToolDock, type CanvasTool } from "./canvas/CanvasToolDock";

const SHAPE_CYCLE: ShapeKind[] = ["rect", "roundedRect", "ellipse", "diamond", "triangle"];
const ROUTING_CYCLE: ConnectorRouting[] = ["curve", "elbowed", "straight"];

type ResizeDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

function markerId(kind: ConnectorMarker | undefined, suffix: string): string | undefined {
  if (!kind || kind === "none") return undefined;
  return `url(#lw-marker-${kind}-${suffix})`;
}

export function InfiniteCanvas() {
  const {
    notes,
    canvasNodes,
    canvasEdges,
    canvasBoards,
    activeCanvasBoardId,
    canvasHistoryPast,
    canvasHistoryFuture,
    addStickyNode,
    addNoteCard,
    addCanvasNode,
    updateCanvasNodes,
    updateCanvasEdges,
    commitCanvasSave,
    pushCanvasHistory,
    undoCanvas,
    redoCanvas,
    updateStickyNode,
    updateStickyTitle,
    deleteCanvasSelection,
    duplicateCanvasNodes,
    promoteStickyToNote,
    addCanvasEdge,
    createCanvasBoard,
    switchCanvasBoard,
    renameCanvasBoard,
    deleteCanvasBoard,
    updateNote,
    restoreTrashedNote,
    setActiveNote,
    uploadAttachmentFile,
    importDesktopAttachments,
    workspaces,
    activeWorkspaceId,
  } = useVaultStore();

  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const [canvasToast, setCanvasToast] = useState<string | null>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [isMobileViewer, setIsMobileViewer] = useState<boolean>(() =>
    isAndroidTauriRuntime() || (typeof window !== "undefined" ? window.innerWidth <= 768 : false)
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () => setIsMobileViewer(isAndroidTauriRuntime() || mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const showCanvasToast = useCallback((msg: string) => {
    setCanvasToast(msg);
    setTimeout(() => setCanvasToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const viewportRef = useRef<HTMLDivElement>(null);
  const activeCleanupsRef = useRef<Set<() => void>>(new Set());
  const touchTapRef = useRef<{ id: string; time: number } | null>(null);
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);
  const [pan, setPan] = useState({ x: 48, y: 48 });
  const [zoom, setZoom] = useState(1);

  const clearActivePointerOps = useCallback(() => {
    for (const fn of Array.from(activeCleanupsRef.current)) {
      fn();
    }
    activeCleanupsRef.current.clear();
  }, []);

  useEffect(() => clearActivePointerOps, [clearActivePointerOps]);

  useEffect(() => {
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setConnectFromId(null);
    setPresentSlideIdx(null);
  }, [activeCanvasBoardId]);

  const [tool, setTool] = useState<CanvasTool>("select");
  const [spacePanning, setSpacePanning] = useState(false);
  const [shapeKind, setShapeKind] = useState<ShapeKind>("roundedRect");
  const [renderStyle, setRenderStyle] = useState<RenderStyle>("general");
  const [connectorRouting, setConnectorRouting] = useState<ConnectorRouting>("curve");
  const [penColor, setPenColor] = useState("#4aa38b");
  const [penWidth, setPenWidth] = useState(5);

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);

  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [draftBox, setDraftBox] = useState<Rect | null>(null);
  const [draftStroke, setDraftStroke] = useState<Array<[number, number, number?]>>([]);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [presentSlideIdx, setPresentSlideIdx] = useState<number | null>(null);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedNodes = useMemo(
    () => canvasNodes.filter((n) => selectedSet.has(n.id)),
    [canvasNodes, selectedSet]
  );
  const selectedEdge = useMemo(
    () => canvasEdges.find((e) => e.id === selectedEdgeId) ?? null,
    [canvasEdges, selectedEdgeId]
  );
  const frames = useMemo(
    () =>
      canvasNodes
        .filter((n) => n.type === "frame")
        .sort((a, b) => (a.presentationOrder ?? 0) - (b.presentationOrder ?? 0) || a.x - b.x),
    [canvasNodes]
  );

  const sortedNodes = useMemo(
    () =>
      [...canvasNodes].sort((a, b) => {
        const za = a.type === "frame" ? (a.zIndex ?? -100) : (a.zIndex ?? 0);
        const zb = b.type === "frame" ? (b.zIndex ?? -100) : (b.zIndex ?? 0);
        return za - zb;
      }),
    [canvasNodes]
  );

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const fitNodesInView = useCallback((targetNodes: CanvasNode[], pad = 72) => {
    const vp = viewportRef.current?.getBoundingClientRect();
    const bounds = computeBounds(targetNodes);
    if (!vp || !bounds) return;
    const scaleX = (vp.width - pad * 2) / Math.max(bounds.w, 80);
    const scaleY = (vp.height - pad * 2) / Math.max(bounds.h, 80);
    const nextZoom = Math.max(0.25, Math.min(1.6, Number(Math.min(scaleX, scaleY).toFixed(2))));
    setZoom(nextZoom);
    setPan({
      x: Math.round(vp.width / 2 - (bounds.x + bounds.w / 2) * nextZoom),
      y: Math.round(vp.height / 2 - (bounds.y + bounds.h / 2) * nextZoom),
    });
  }, []);

  useEffect(() => {
    if (!isMobileViewer || canvasNodes.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      fitNodesInView(canvasNodes, 36);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isMobileViewer, activeCanvasBoardId, fitNodesInView]);

  const zoomAtPoint = useCallback(
    (nextZoomRaw: number, clientX?: number, clientY?: number) => {
      const vp = viewportRef.current?.getBoundingClientRect();
      const nextZoom = Math.max(0.2, Math.min(3.0, Number(nextZoomRaw.toFixed(2))));
      if (!vp) {
        setZoom(nextZoom);
        return;
      }
      const cx = clientX ?? vp.left + vp.width / 2;
      const cy = clientY ?? vp.top + vp.height / 2;
      const wx = (cx - vp.left - pan.x) / zoom;
      const wy = (cy - vp.top - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({
        x: cx - vp.left - wx * nextZoom,
        y: cy - vp.top - wy * nextZoom,
      });
    },
    [pan, zoom]
  );

  const viewportCenterWorld = useCallback(() => {
    const vp = viewportRef.current?.getBoundingClientRect();
    if (!vp) return { x: 240, y: 200 };
    return {
      x: Math.round((vp.width / 2 - pan.x) / zoom),
      y: Math.round((vp.height / 2 - pan.y) / zoom),
    };
  }, [pan, zoom]);

  const ensureSpotVisible = useCallback(
    (x: number, y: number, w: number, h: number) => {
      const vp = viewportRef.current?.getBoundingClientRect();
      if (!vp) return;
      const sx = x * zoom + pan.x;
      const sy = y * zoom + pan.y;
      const sw = w * zoom;
      const sh = h * zoom;
      const pad = 80;
      const outOfView =
        sx < pad || sy < pad || sx + sw > vp.width - pad || sy + sh > vp.height - pad;
      if (outOfView) {
        setPan({
          x: Math.round(vp.width / 2 - (x + w / 2) * zoom),
          y: Math.round(vp.height / 2 - (y + h / 2) * zoom),
        });
      }
    },
    [pan, zoom]
  );

  // Spawn connected sibling (Quick Flow '+' or Mindmap Tab/Enter) without overlapping existing siblings
  const spawnConnectedNode = useCallback(
    (source: CanvasNode, dir: "right" | "bottom" | "left" | "top") => {
      const gap = 86;
      const w = source.type === "shape" ? source.w : 220;
      const h = source.type === "shape" ? source.h : 96;
      const idealX =
        dir === "right"
          ? source.x + source.w + gap
          : dir === "left"
          ? source.x - w - gap
          : source.x;
      const idealY =
        dir === "bottom"
          ? source.y + source.h + gap
          : dir === "top"
          ? source.y - h - gap
          : source.y;

      const spot = findFreeCanvasSpot(
        canvasNodes,
        w,
        h,
        { x: idealX + w / 2, y: idealY + h / 2 },
        { gap: 24 }
      );

      const newId = addCanvasNode({
        type: "shape",
        shapeKind: source.shapeKind ?? "roundedRect",
        renderStyle: source.renderStyle ?? renderStyle,
        fillColor: source.fillColor ?? "var(--bg-surface)",
        strokeColor: source.strokeColor ?? "var(--accent)",
        strokeWidth: 2,
        text: "New Node",
        x: spot.x,
        y: spot.y,
        w,
        h,
      });
      addCanvasEdge(source.id, newId, "", { routing: connectorRouting, endMarker: "arrow" });
      setSelectedNodeIds([newId]);
      setSelectedEdgeId(null);
      setEditingNodeId(newId);
      ensureSpotVisible(spot.x, spot.y, w, h);
    },
    [canvasNodes, addCanvasNode, addCanvasEdge, connectorRouting, renderStyle, ensureSpotVisible]
  );

  const spawnMindmap = useCallback(() => {
    const c = viewportCenterWorld();
    const mapW = 500;
    const mapH = 290;
    const spot = findFreeCanvasSpot(canvasNodes, mapW, mapH, c, { gap: 40 });
    const rootX = spot.x;
    const rootY = spot.y + 104;

    const rootId = addCanvasNode({
      type: "shape",
      shapeKind: "roundedRect",
      renderStyle,
      fillColor: "#2f8f7b28",
      strokeColor: "#2f8f7b",
      strokeWidth: 2.5,
      text: "Central Topic",
      x: rootX,
      y: rootY,
      w: 190,
      h: 72,
    });
    const branches = ["Core Idea", "Key Details", "Next Steps"];
    branches.forEach((label, i) => {
      const bid = addCanvasNode({
        type: "shape",
        shapeKind: "roundedRect",
        renderStyle,
        fillColor: "var(--bg-surface)",
        strokeColor: "#4d8bc4",
        strokeWidth: 2,
        text: label,
        x: rootX + 280,
        y: spot.y + i * 98,
        w: 185,
        h: 64,
      });
      addCanvasEdge(rootId, bid, "", { routing: "curve", endMarker: "none" });
    });
    setSelectedNodeIds([rootId]);
    ensureSpotVisible(spot.x, spot.y, mapW, mapH);
  }, [canvasNodes, viewportCenterWorld, addCanvasNode, addCanvasEdge, renderStyle, ensureSpotVisible]);

  // Presentation mode jump
  useEffect(() => {
    if (presentSlideIdx === null) return;
    const frame = frames[presentSlideIdx];
    if (frame) {
      fitNodesInView([frame], 36);
    } else {
      setPresentSlideIdx(null);
    }
  }, [presentSlideIdx, frames, fitNodesInView]);

  // Keyboard shortcuts (S1–S25)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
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
      if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoomAtPoint(zoom + 0.15);
        return;
      }
      if (mod && e.key === "-") {
        e.preventDefault();
        zoomAtPoint(zoom - 0.15);
        return;
      }
      if (e.altKey && e.key === "0") {
        e.preventDefault();
        zoomAtPoint(1);
        return;
      }
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        fitNodesInView(canvasNodes);
        return;
      }
      if (e.altKey && e.key === "2" && selectedNodes.length > 0) {
        e.preventDefault();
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

      if ((e.key === "Backspace" || e.key === "Delete") && (selectedNodeIds.length > 0 || selectedEdgeId)) {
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
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && selectedNodeIds.length > 0) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        updateCanvasNodes(
          (nodes) =>
            nodes.map((n) => (selectedSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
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
          setConnectorRouting((cur) => ROUTING_CYCLE[(ROUTING_CYCLE.indexOf(cur) + 1) % ROUTING_CYCLE.length]);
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
    addStickyNode,
  ]);

  // Zoom-to-cursor wheel handler
  const onViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      zoomAtPoint(zoom * factor, e.clientX, e.clientY);
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  };

  const registerPointerOp = useCallback((cleanup: () => void) => {
    activeCleanupsRef.current.add(cleanup);
    return () => {
      cleanup();
      activeCleanupsRef.current.delete(cleanup);
    };
  }, []);

  useEffect(() => {
    const onTouchTrackMove = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch" || !activeTouchesRef.current.has(ev.pointerId)) return;
      activeTouchesRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (activeTouchesRef.current.size >= 2 && pinchStateRef.current) {
        const pts = Array.from(activeTouchesRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const vp = viewportRef.current?.getBoundingClientRect();
        const originLeft = vp?.left ?? 0;
        const originTop = vp?.top ?? 0;
        const nextZoom = Math.max(
          0.2,
          Math.min(3.0, Number((pinchStateRef.current.zoom * (dist / pinchStateRef.current.dist)).toFixed(3)))
        );
        const ratio = nextZoom / pinchStateRef.current.zoom;
        setZoom(nextZoom);
        setPan({
          x: (midX - originLeft) - (pinchStateRef.current.midX - originLeft - pinchStateRef.current.panX) * ratio,
          y: (midY - originTop) - (pinchStateRef.current.midY - originTop - pinchStateRef.current.panY) * ratio,
        });
      }
    };
    const onTouchTrackEnd = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch") return;
      activeTouchesRef.current.delete(ev.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchStateRef.current = null;
      }
    };
    window.addEventListener("pointermove", onTouchTrackMove);
    window.addEventListener("pointerup", onTouchTrackEnd);
    window.addEventListener("pointercancel", onTouchTrackEnd);
    return () => {
      window.removeEventListener("pointermove", onTouchTrackMove);
      window.removeEventListener("pointerup", onTouchTrackEnd);
      window.removeEventListener("pointercancel", onTouchTrackEnd);
    };
  }, []);

  // Viewport background pointer interaction (Pan, Marquee, Shape/Frame draw, Text, Pen/Highlighter, Eraser)
  const onViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" && e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest(".canvas-toolbar")) return;

    if (e.pointerType === "touch") {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size === 2) {
        clearActivePointerOps();
        setDraftBox(null);
        setDraftStroke([]);
        setMarquee(null);
        setSnapGuides([]);
        const pts = Array.from(activeTouchesRef.current.values());
        pinchStateRef.current = {
          dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          zoom,
          panX: pan.x,
          panY: pan.y,
        };
        return;
      }
    }

    if ((e.target as HTMLElement).closest(".canvas-element") && tool === "select" && !spacePanning) return;
    if ((e.target as HTMLElement).closest(".canvas-edge-hit") && tool === "select") return;

    setEditingNodeId(null);

    const activeTool: CanvasTool = isMobileViewer || spacePanning || e.button === 1 ? "pan" : tool;
    const startPointerId = e.pointerId;

    // 1. Hand / Pan
    if (activeTool === "pan") {
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...pan };
      let finishOp = () => {};
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
        setPan({ x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY) });
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId) return;
        finishOp();
      };
      finishOp = registerPointerOp(() => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      });
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return;
    }

    if (activeTool === "connector") {
      if (connectFromId) setConnectFromId(null);
      return;
    }

    const startWorld = screenToWorld(e.clientX, e.clientY);

    // 2. Standalone Text
    if (activeTool === "text") {
      const id = addCanvasNode({
        type: "text",
        text: "Type text…",
        fontSize: 18,
        x: Math.round(startWorld.x),
        y: Math.round(startWorld.y - 14),
        w: 220,
        h: 44,
      });
      setSelectedNodeIds([id]);
      setEditingNodeId(id);
      setTool("select");
      return;
    }

    // 3. Freehand Pen / Highlighter
    if (activeTool === "pen" || activeTool === "highlighter") {
      const isHi = activeTool === "highlighter";
      const pts: Array<[number, number, number?]> = [[startWorld.x, startWorld.y, e.pressure || 0.5]];
      setDraftStroke([...pts]);
      let finishOp = () => {};
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
        const w = screenToWorld(ev.clientX, ev.clientY);
        pts.push([w.x, w.y, ev.pressure || 0.5]);
        setDraftStroke([...pts]);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId) return;
        finishOp();
        setDraftStroke([]);
        if (ev.type !== "pointercancel" && pts.length >= 2) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const [px, py] of pts) {
            minX = Math.min(minX, px);
            minY = Math.min(minY, py);
            maxX = Math.max(maxX, px);
            maxY = Math.max(maxY, py);
          }
          const relPts: Array<[number, number, number?]> = pts.map(([px, py, pr]) => [px - minX, py - minY, pr]);
          addCanvasNode({
            type: "stroke",
            strokeKind: isHi ? "highlighter" : "pen",
            strokeColor: isHi ? "#eab308" : penColor,
            strokeWidth: isHi ? 22 : penWidth,
            points: relPts,
            x: Math.round(minX),
            y: Math.round(minY),
            w: Math.max(12, Math.round(maxX - minX)),
            h: Math.max(12, Math.round(maxY - minY)),
          });
        }
      };
      finishOp = registerPointerOp(() => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      });
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return;
    }

    // 4. Object Eraser
    if (activeTool === "eraser") {
      const doomed = new Set<string>();
      const checkHit = (clientX: number, clientY: number) => {
        const w = screenToWorld(clientX, clientY);
        for (const n of canvasNodes) {
          if (!n.locked && pointNearNode(w.x, w.y, n, 6)) {
            doomed.add(n.id);
          }
        }
      };
      checkHit(e.clientX, e.clientY);
      let finishOp = () => {};
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
        checkHit(ev.clientX, ev.clientY);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId) return;
        finishOp();
        if (ev.type !== "pointercancel" && doomed.size > 0) {
          deleteCanvasSelection(Array.from(doomed));
        }
      };
      finishOp = registerPointerOp(() => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      });
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return;
    }

    // 5. Drag-to-Create Shape or Frame
    if (activeTool === "shape" || activeTool === "frame") {
      let currentRect: Rect = { x: startWorld.x, y: startWorld.y, w: 1, h: 1 };
      setDraftBox(currentRect);
      let finishOp = () => {};
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
        const cur = screenToWorld(ev.clientX, ev.clientY);
        currentRect = normalizeRect(startWorld.x, startWorld.y, cur.x, cur.y);
        setDraftBox(currentRect);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== startPointerId) return;
        finishOp();
        setDraftBox(null);
        if (ev.type === "pointercancel") return;
        const w = currentRect.w < 24 ? (activeTool === "frame" ? 640 : 180) : Math.round(currentRect.w);
        const h = currentRect.h < 24 ? (activeTool === "frame" ? 400 : 96) : Math.round(currentRect.h);
        const id =
          activeTool === "frame"
            ? addCanvasNode({
                type: "frame",
                title: `Frame ${frames.length + 1}`,
                presentationOrder: frames.length,
                fillColor: "transparent",
                x: Math.round(currentRect.x),
                y: Math.round(currentRect.y),
                w,
                h,
              })
            : addCanvasNode({
                type: "shape",
                shapeKind,
                renderStyle,
                fillColor: "var(--bg-surface)",
                strokeColor: "var(--accent)",
                strokeWidth: 2,
                strokeStyle: "solid",
                text: "",
                x: Math.round(currentRect.x),
                y: Math.round(currentRect.y),
                w,
                h,
              });
        setSelectedNodeIds([id]);
        setTool("select");
      };
      finishOp = registerPointerOp(() => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      });
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return;
    }

    // 6. Default Select Tool: Marquee Rubber-Band Multi-Select
    setSelectedEdgeId(null);
    setConnectFromId(null);
    if (!e.shiftKey) setSelectedNodeIds([]);

    let box: Rect = { x: startWorld.x, y: startWorld.y, w: 0, h: 0 };
    let finishOp = () => {};
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
      const cur = screenToWorld(ev.clientX, ev.clientY);
      box = normalizeRect(startWorld.x, startWorld.y, cur.x, cur.y);
      setMarquee(box);
      const hits = canvasNodes
        .filter((n) => rectsIntersect(box, { x: n.x, y: n.y, w: n.w, h: n.h }))
        .map((n) => n.id);
      setSelectedNodeIds(hits);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      finishOp();
      setMarquee(null);
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Element selection & group-aware drag with live Snap Guides
  const onNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    if (isMobileViewer) return;
    if (e.pointerType !== "touch" && e.button !== 0) return;
    if (spacePanning || tool === "pan" || tool === "pen" || tool === "highlighter" || tool === "eraser") return;
    if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA") {
      return;
    }
    if (e.pointerType === "touch" && activeTouchesRef.current.size >= 1) {
      // Allow two-finger pinch gesture on the viewport when a second touch arrives
      return;
    }
    e.stopPropagation();

    // Connector mode click-to-connect
    if (tool === "connector" || connectFromId) {
      if (!connectFromId) {
        setConnectFromId(node.id);
      } else {
        if (connectFromId !== node.id) {
          const eid = addCanvasEdge(connectFromId, node.id, "", {
            routing: connectorRouting,
            endMarker: "arrow",
          });
          if (eid) setSelectedEdgeId(eid);
        }
        setConnectFromId(null);
        setTool("select");
      }
      return;
    }

    setSelectedEdgeId(null);

    if (e.pointerType === "touch") {
      const now = Date.now();
      const prevTap = touchTapRef.current;
      touchTapRef.current = { id: node.id, time: now };
      if (
        prevTap &&
        prevTap.id === node.id &&
        now - prevTap.time < 340 &&
        !node.locked &&
        (node.type === "shape" || node.type === "text" || node.type === "frame")
      ) {
        setSelectedNodeIds([node.id]);
        setEditingNodeId(node.id);
        touchTapRef.current = null;
        return;
      }
    }

    // Group-aware selection
    const groupMembers = node.groupId
      ? canvasNodes.filter((n) => n.groupId === node.groupId).map((n) => n.id)
      : [node.id];

    let nextSel: string[];
    if (e.shiftKey) {
      const already = selectedSet.has(node.id);
      nextSel = already
        ? selectedNodeIds.filter((id) => !groupMembers.includes(id))
        : Array.from(new Set([...selectedNodeIds, ...groupMembers]));
    } else if (selectedSet.has(node.id)) {
      nextSel = selectedNodeIds;
    } else {
      nextSel = groupMembers;
    }
    setSelectedNodeIds(nextSel);

    if (node.locked) return;

    const dragIds = new Set(nextSel);
    // If dragging a frame, automatically carry elements fully inside it
    if (node.type === "frame") {
      for (const other of canvasNodes) {
        if (
          other.id !== node.id &&
          other.x >= node.x &&
          other.y >= node.y &&
          other.x + other.w <= node.x + node.w &&
          other.y + other.h <= node.y + node.h
        ) {
          dragIds.add(other.id);
        }
      }
    }

    const startPointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const origPos = new Map(
      canvasNodes.filter((n) => dragIds.has(n.id)).map((n) => [n.id, { x: n.x, y: n.y }])
    );
    const others = canvasNodes.filter((n) => !dragIds.has(n.id));
    let moved = false;
    let finishOp = () => {};

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId || pinchStateRef.current) return;
      const rawDx = (ev.clientX - startX) / zoom;
      const rawDy = (ev.clientY - startY) / zoom;
      if (!moved && Math.hypot(rawDx, rawDy) < 2) return;
      if (!moved) {
        moved = true;
        pushCanvasHistory();
      }

      const primaryOrig = origPos.get(node.id);
      let snapDx = 0;
      let snapDy = 0;
      if (primaryOrig && !ev.altKey) {
        const snap = computeSnap(
          { x: primaryOrig.x + rawDx, y: primaryOrig.y + rawDy, w: node.w, h: node.h },
          others
        );
        snapDx = snap.dx;
        snapDy = snap.dy;
        setSnapGuides(snap.guides);
      } else {
        setSnapGuides([]);
      }

      updateCanvasNodes(
        (nodes) =>
          nodes.map((n) => {
            const o = origPos.get(n.id);
            if (!o || n.locked) return n;
            return {
              ...n,
              x: Math.round(o.x + rawDx + snapDx),
              y: Math.round(o.y + rawDy + snapDy),
            };
          }),
        false,
        false
      );
    };

    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      finishOp();
      setSnapGuides([]);
      if (moved) commitCanvasSave();
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // 8-Point Resize Handle drag
  const startResize = (e: React.PointerEvent, node: CanvasNode, dir: ResizeDir) => {
    if (e.pointerType !== "touch" && e.button !== 0) return;
    e.stopPropagation();
    if (node.locked) return;
    pushCanvasHistory();
    const startPointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { x: node.x, y: node.y, w: node.w, h: node.h };
    const ratio = orig.w / Math.max(1, orig.h);
    let finishOp = () => {};

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      let { x, y, w, h } = orig;
      if (dir.includes("e")) w = Math.max(60, orig.w + dx);
      if (dir.includes("s")) h = Math.max(40, orig.h + dy);
      if (dir.includes("w")) {
        const nextW = Math.max(60, orig.w - dx);
        x = orig.x + (orig.w - nextW);
        w = nextW;
      }
      if (dir.includes("n")) {
        const nextH = Math.max(40, orig.h - dy);
        y = orig.y + (orig.h - nextH);
        h = nextH;
      }
      if (ev.shiftKey && (dir === "nw" || dir === "ne" || dir === "se" || dir === "sw")) {
        const nextH = Math.max(40, w / ratio);
        if (dir.includes("n")) {
          y = orig.y + (orig.h - nextH);
        }
        h = nextH;
      }
      updateCanvasNodes(
        (nodes) =>
          nodes.map((n) =>
            n.id === node.id ? { ...n, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : n
          ),
        false,
        false
      );
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      finishOp();
      commitCanvasSave();
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Rotation Handle drag
  const startRotate = (e: React.PointerEvent, node: CanvasNode) => {
    if (e.pointerType !== "touch" && e.button !== 0) return;
    e.stopPropagation();
    if (node.locked) return;
    pushCanvasHistory();
    const startPointerId = e.pointerId;
    const center = { x: node.x + node.w / 2, y: node.y + node.h / 2 };
    let finishOp = () => {};
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      const w = screenToWorld(ev.clientX, ev.clientY);
      let deg = (Math.atan2(w.y - center.y, w.x - center.x) * 180) / Math.PI + 90;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      else deg = Math.round(deg);
      updateCanvasNodes(
        (nodes) => nodes.map((n) => (n.id === node.id ? { ...n, rotation: deg } : n)),
        false,
        false
      );
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      finishOp();
      commitCanvasSave();
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Export JSON Canvas 1.0
  const exportJsonCanvas = () => {
    const activeBoard = canvasBoards.find((b) => b.id === activeCanvasBoardId);
    const jsonCanvas = {
      nodes: canvasNodes.map((n) =>
        n.type === "note"
          ? {
              id: n.id,
              type: "file",
              file: `${sanitizeFilename(notes.find((x) => x.id === n.noteId)?.title ?? "Note")}.md`,
              loreweftNoteId: n.noteId,
              x: n.x,
              y: n.y,
              width: n.w,
              height: n.h,
            }
          : n.type === "image" || n.type === "file"
          ? {
              id: n.id,
              type: "file",
              file: n.attachmentPath ?? n.fileName ?? "",
              loreweftType: n.type,
              x: n.x,
              y: n.y,
              width: n.w,
              height: n.h,
            }
          : n.type === "frame"
          ? { id: n.id, type: "group", label: n.title ?? "Frame", x: n.x, y: n.y, width: n.w, height: n.h }
          : {
              id: n.id,
              type: "text",
              text: n.text ?? n.title ?? "",
              loreweftType: n.type,
              shapeKind: n.shapeKind,
              x: n.x,
              y: n.y,
              width: n.w,
              height: n.h,
            }
      ),
      edges: canvasEdges.map((e) => ({
        id: e.id,
        fromNode: e.from,
        toNode: e.to,
        label: e.label,
        routing: e.routing,
      })),
    };
    const blob = new Blob([JSON.stringify(jsonCanvas, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${sanitizeFilename(activeBoard?.name ?? "Loreweft")}.canvas`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  // Build clean vector SVG string for both SVG and PNG exports
  const buildCanvasSvgString = () => {
    const bounds = computeBounds(canvasNodes) ?? { x: 0, y: 0, w: 800, h: 600 };
    const pad = 40;
    const vx = bounds.x - pad;
    const vy = bounds.y - pad;
    const vw = bounds.w + pad * 2;
    const vh = bounds.h + pad * 2;
    const escapeXml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const edgeSvg = canvasEdges
      .map((edge) => {
        const a = canvasNodes.find((n) => n.id === edge.from);
        const b = canvasNodes.find((n) => n.id === edge.to);
        if (!a || !b) return "";
        const { d, labelPos } = computeConnectorPath(a, b, edge);
        return `<path d="${d}" fill="none" stroke="#64748b" stroke-width="2" />${
          edge.label
            ? `<text x="${labelPos.x}" y="${labelPos.y - 6}" text-anchor="middle" fill="#64748b" font-size="12" font-family="sans-serif">${escapeXml(edge.label)}</text>`
            : ""
        }`;
      })
      .join("");

    const nodeSvg = sortedNodes
      .map((n) => {
        const title =
          n.type === "note"
            ? notes.find((x) => x.id === n.noteId)?.title ?? "Note"
            : n.title || n.text || "";
        const fill = n.type === "frame" ? "rgba(128,128,128,0.06)" : "#ffffff";
        const stroke = n.type === "frame" ? "#94a3b8" : "#2f6f5e";
        return `<g transform="translate(${n.x},${n.y})">
          <rect width="${n.w}" height="${n.h}" rx="${n.shapeKind === "rect" ? 0 : 12}" fill="${fill}" stroke="${stroke}" stroke-width="2" />
          <text x="12" y="24" fill="#1d1c1a" font-size="13" font-weight="600" font-family="sans-serif">${escapeXml(title.slice(0, 48))}</text>
        </g>`;
      })
      .join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">
      <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#faf9f7"/>
      ${edgeSvg}${nodeSvg}
    </svg>`;
  };

  const exportSvg = () => {
    const svg = buildCanvasSvgString();
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "loreweft-canvas.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const exportPng = () => {
    const svg = buildCanvasSvgString();
    const img = new Image();
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = Math.min(4096, Math.max(800, img.width * 2));
      c.height = Math.min(4096, Math.max(600, img.height * 2));
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.scale(c.width / img.width, c.height / img.height);
      ctx.drawImage(img, 0, 0);
      const a = document.createElement("a");
      a.href = c.toDataURL("image/png");
      a.download = "loreweft-canvas.png";
      a.click();
    };
    img.src = svgUrl;
  };

  const cursorStyle =
    spacePanning || tool === "pan"
      ? "grab"
      : tool === "pen" || tool === "highlighter" || tool === "shape" || tool === "frame" || tool === "connector"
      ? "crosshair"
      : tool === "eraser"
      ? "not-allowed"
      : tool === "text"
      ? "text"
      : "default";

  // Upload dropped, pasted, or picked files onto the Infinite Canvas
  const placeFilesOnCanvas = useCallback(
    async (files: File[], worldAnchor?: { x: number; y: number }) => {
      let offset = 0;
      const createdIds: string[] = [];
      let failed = 0;
      let firstErr = "";
      for (const file of files) {
        try {
          const att = await uploadAttachmentFile(file);
          const kind = getAttachmentKind(att.mimeType, att.relPath);
          const isImg = kind === "image";
          const w = isImg ? 340 : 280;
          const h = isImg ? 240 : 120;
          const latestNodes = useVaultStore.getState().canvasNodes;
          const base = worldAnchor
            ? { x: Math.round(worldAnchor.x - w / 2 + offset), y: Math.round(worldAnchor.y - h / 2 + offset) }
            : findFreeCanvasSpot(latestNodes, w, h, viewportCenterWorld(), { gap: 28 });
          const id = addCanvasNode({
            type: isImg ? "image" : "file",
            title: file.name || att.fileName,
            fileName: file.name || att.fileName,
            attachmentPath: att.relPath,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            x: base.x,
            y: base.y,
            w,
            h,
          });
          createdIds.push(id);
          offset += 34;
        } catch (err) {
          failed++;
          if (!firstErr && err instanceof Error) firstErr = err.message;
        }
      }
      if (createdIds.length > 0) {
        setSelectedNodeIds(createdIds);
      }
      if (failed > 0) {
        showCanvasToast(
          createdIds.length > 0
            ? `Added ${createdIds.length} item(s); ${failed} failed`
            : firstErr || "Failed to place file on canvas"
        );
      }
    },
    [uploadAttachmentFile, viewportCenterWorld, addCanvasNode, showCanvasToast]
  );

  const handleImportMedia = useCallback(async () => {
    const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
    const isLocalDisk = activeWs?.storageKind === "local-folder";
    if (isDesktopRuntime() && !isAndroidTauriRuntime() && isLocalDisk) {
      try {
        const imported = await importDesktopAttachments("all");
        if (imported.length === 0) return;
        const createdIds: string[] = [];
        for (const att of imported) {
          const kind = getAttachmentKind(att.mimeType, att.relPath);
          const isImg = kind === "image";
          const w = isImg ? 340 : 280;
          const h = isImg ? 240 : 120;
          const latestNodes = useVaultStore.getState().canvasNodes;
          const base = findFreeCanvasSpot(latestNodes, w, h, viewportCenterWorld(), { gap: 28 });
          const id = addCanvasNode({
            type: isImg ? "image" : "file",
            title: att.fileName,
            fileName: att.fileName,
            attachmentPath: att.relPath,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            x: base.x,
            y: base.y,
            w,
            h,
          });
          createdIds.push(id);
        }
        if (createdIds.length > 0) setSelectedNodeIds(createdIds);
      } catch (err) {
        showCanvasToast(err instanceof Error ? err.message : "Failed to import attachment");
      }
      return;
    }
    mediaInputRef.current?.click();
  }, [workspaces, activeWorkspaceId, importDesktopAttachments, viewportCenterWorld, addCanvasNode, showCanvasToast]);

  // Paste screenshots/images directly onto the canvas (Ctrl/Cmd+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const files = e.clipboardData?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const named = Array.from(files).map((f, idx) => {
        if (f.name && f.name !== "image.png" && f.name !== "blob") return f;
        const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
        return new File([f], `canvas-paste-${stamp}${idx > 0 ? `-${idx}` : ""}.${ext}`, {
          type: f.type || "image/png",
        });
      });
      void placeFilesOnCanvas(named);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [placeFilesOnCanvas]);

  return (
    <div
      ref={viewportRef}
      className="canvas-viewport"
      onWheel={onViewportWheel}
      onPointerDown={onViewportPointerDown}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDragOverCanvas(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverCanvas(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        setDragOverCanvas(false);
        const worldPos = screenToWorld(e.clientX, e.clientY);
        void placeFilesOnCanvas(Array.from(e.dataTransfer.files), worldPos);
      }}
      style={{
        cursor: cursorStyle,
        outline: dragOverCanvas ? "2px dashed var(--accent)" : undefined,
        outlineOffset: dragOverCanvas ? -6 : undefined,
      }}
    >
      {/* Tool Dock + Board Switcher (Desktop) OR Minimal Read-Only Viewer Bar (Mobile/Android) */}
      {presentSlideIdx === null && isMobileViewer && (
        <div className="canvas-top-wrap">
          <div className="canvas-toolbar canvas-top-pill">
            <select
              value={activeCanvasBoardId}
              aria-label="Switch Canvas Board"
              onChange={(e) => {
                switchCanvasBoard(e.target.value);
                setSelectedNodeIds([]);
                setSelectedEdgeId(null);
                setEditingNodeId(null);
                setConnectFromId(null);
                setPresentSlideIdx(null);
              }}
              style={{
                background: "transparent",
                border: "none",
                fontWeight: 600,
                fontSize: "var(--text-secondary)",
                outline: "none",
                maxWidth: 150,
              }}
            >
              {canvasBoards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <span
              style={{
                fontSize: "var(--text-micro)",
                color: "var(--text-muted)",
                padding: "2px 6px",
                borderRadius: 6,
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              View Only
            </span>
          </div>

          <div className="canvas-toolbar canvas-top-pill">
            <button
              className="icon-btn"
              onClick={() => fitNodesInView(canvasNodes, 36)}
              title="Fit Canvas to Screen"
              aria-label="Fit Canvas to Screen"
            >
              <Maximize2 size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => zoomAtPoint(1)}
              title="Reset Zoom to 100%"
              style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", minWidth: 42 }}
            >
              {Math.round(zoom * 100)}%
            </button>
            {frames.length > 0 && (
              <button
                className="icon-btn bordered"
                onClick={() => setPresentSlideIdx(0)}
                title="Present Frames"
              >
                <Play size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {presentSlideIdx === null && !isMobileViewer && (
        <CanvasToolDock
          tool={tool}
          setTool={setTool}
          shapeKind={shapeKind}
          setShapeKind={setShapeKind}
          renderStyle={renderStyle}
          setRenderStyle={setRenderStyle}
          connectorRouting={connectorRouting}
          setConnectorRouting={setConnectorRouting}
          penColor={penColor}
          setPenColor={setPenColor}
          penWidth={penWidth}
          setPenWidth={setPenWidth}
          zoom={zoom}
          onZoomIn={() => zoomAtPoint(zoom + 0.15)}
          onZoomOut={() => zoomAtPoint(zoom - 0.15)}
          onZoomReset={() => zoomAtPoint(1)}
          onFitScreen={() => fitNodesInView(canvasNodes)}
          canUndo={canvasHistoryPast.length > 0}
          canRedo={canvasHistoryFuture.length > 0}
          onUndo={undoCanvas}
          onRedo={redoCanvas}
          notes={notes}
          onAddNoteCard={(noteId) => {
            const c = viewportCenterWorld();
            const spot = findFreeCanvasSpot(canvasNodes, 340, 220, c, { gap: 32 });
            const id = addNoteCard(noteId, spot);
            setSelectedNodeIds([id]);
            ensureSpotVisible(spot.x, spot.y, 340, 220);
          }}
          onAddSticky={() => {
            const c = viewportCenterWorld();
            const spot = findFreeCanvasSpot(canvasNodes, 260, 140, c, { gap: 28 });
            const id = addStickyNode(spot);
            setSelectedNodeIds([id]);
            ensureSpotVisible(spot.x, spot.y, 260, 140);
          }}
          onAddFramePreset={(label, w, h) => {
            const lastFrame = frames[frames.length - 1];
            const spot = lastFrame
              ? { x: Math.round(lastFrame.x + lastFrame.w + 80), y: Math.round(lastFrame.y) }
              : findFreeCanvasSpot(canvasNodes, w, h, viewportCenterWorld(), { gap: 60, includeFrames: true });
            const id = addCanvasNode({
              type: "frame",
              title: `${label} #${frames.length + 1}`,
              presentationOrder: frames.length,
              x: spot.x,
              y: spot.y,
              w,
              h,
            });
            setSelectedNodeIds([id]);
            ensureSpotVisible(spot.x, spot.y, w, h);
          }}
          onAddMindmap={spawnMindmap}
          frameCount={frames.length}
          onStartPresentation={() => setPresentSlideIdx(0)}
          onExportCanvas={exportJsonCanvas}
          onExportSvg={exportSvg}
          onExportPng={exportPng}
          boards={canvasBoards}
          activeBoardId={activeCanvasBoardId}
          onSwitchBoard={(id) => {
            switchCanvasBoard(id);
            setSelectedNodeIds([]);
            setSelectedEdgeId(null);
            setEditingNodeId(null);
            setConnectFromId(null);
            setPresentSlideIdx(null);
          }}
          onCreateBoard={() => createCanvasBoard(`Canvas ${canvasBoards.length + 1}`)}
          onRenameBoard={renameCanvasBoard}
          onDeleteBoard={deleteCanvasBoard}
          onImportMedia={() => void handleImportMedia()}
        />
      )}

      <input
        ref={mediaInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files?.length) {
            void placeFilesOnCanvas(Array.from(e.target.files));
            e.target.value = "";
          }
        }}
      />

      {canvasToast && (
        <div
          className="canvas-toolbar"
          style={{
            position: "absolute",
            top: 66,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 60,
            padding: "8px 14px",
            borderRadius: 9,
            background: "var(--bg-elevated)",
            border: "1px solid var(--accent)",
            boxShadow: "var(--shadow-md)",
            fontSize: "var(--text-meta)",
            color: "var(--text-primary)",
          }}
        >
          {canvasToast}
        </div>
      )}

      {/* Selection Context Bar (Desktop Only) */}
      {presentSlideIdx === null && !isMobileViewer && (
        <CanvasSelectionBar
          selectedNodes={selectedNodes}
          selectedEdge={selectedEdge}
          onEditText={(nodeId) => setEditingNodeId(nodeId)}
          onPatchNodes={(patch) =>
            updateCanvasNodes(
              (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, ...patch } : n)),
              true
            )
          }
          onAlign={(mode: AlignMode) =>
            updateCanvasNodes((nodes) => applyAlignment(nodes, selectedSet, mode), true)
          }
          onBringToFront={() => {
            const maxZ = canvasNodes.reduce((m, n) => Math.max(m, n.zIndex ?? 0), 0);
            updateCanvasNodes(
              (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, zIndex: maxZ + 1 } : n)),
              true
            );
          }}
          onSendToBack={() => {
            const minZ = canvasNodes.reduce((m, n) => Math.min(m, n.zIndex ?? 0), 0);
            updateCanvasNodes(
              (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, zIndex: minZ - 1 } : n)),
              true
            );
          }}
          onToggleGroup={() => {
            const alreadyGrouped =
              selectedNodes.length >= 2 &&
              selectedNodes.every((n) => n.groupId && n.groupId === selectedNodes[0].groupId);
            const gid = alreadyGrouped ? undefined : `GRP_${Date.now()}`;
            updateCanvasNodes(
              (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, groupId: gid } : n)),
              true
            );
          }}
          onToggleLock={() => {
            const nextLocked = !selectedNodes.every((n) => n.locked);
            updateCanvasNodes(
              (nodes) => nodes.map((n) => (selectedSet.has(n.id) ? { ...n, locked: nextLocked } : n)),
              true
            );
          }}
          onDuplicate={() => {
            const copies = duplicateCanvasNodes(selectedNodeIds);
            setSelectedNodeIds(copies);
          }}
          onDelete={() => {
            deleteCanvasSelection(selectedNodeIds);
            setSelectedNodeIds([]);
          }}
          onPromoteSticky={promoteStickyToNote}
          onPatchEdge={(edgeId, patch) =>
            updateCanvasEdges((edges) => edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)), true)
          }
          onFlipEdge={(edgeId) =>
            updateCanvasEdges(
              (edges) => edges.map((e) => (e.id === edgeId ? { ...e, from: e.to, to: e.from } : e)),
              true
            )
          }
          onDeleteEdge={(edgeId) => {
            deleteCanvasSelection([], [edgeId]);
            setSelectedEdgeId(null);
          }}
        />
      )}

      {/* Presentation Mode Floating Pill */}
      {presentSlideIdx !== null && (
        <div
          className="canvas-toolbar"
          style={{
            position: "absolute",
            bottom: 20,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 40,
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 14px",
            borderRadius: 999,
            background: "var(--bg-elevated)",
            border: "1px solid var(--accent)",
            boxShadow: "var(--shadow-lg)",
            fontSize: "var(--text-secondary)",
          }}
        >
          <button
            className="icon-btn"
            disabled={presentSlideIdx <= 0}
            onClick={() => setPresentSlideIdx((i) => Math.max(0, (i ?? 0) - 1))}
          >
            <ChevronLeft size={16} />
          </button>
          <span style={{ fontWeight: 600 }}>
            {frames[presentSlideIdx]?.title ?? "Slide"} ({presentSlideIdx + 1}/{frames.length})
          </span>
          <button
            className="icon-btn"
            disabled={presentSlideIdx >= frames.length - 1}
            onClick={() => setPresentSlideIdx((i) => Math.min(frames.length - 1, (i ?? 0) + 1))}
          >
            <ChevronRight size={16} />
          </button>
          <button className="icon-btn bordered" onClick={() => setPresentSlideIdx(null)}>
            Exit (Esc)
          </button>
        </div>
      )}

      {/* Connector Mode Hint Pill */}
      {(connectFromId || tool === "connector") && presentSlideIdx === null && (
        <div
          className="canvas-toolbar canvas-connector-pill"
          style={{
            position: "absolute",
            bottom: 76,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 25,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 12px 6px 14px",
            borderRadius: 999,
            background: "var(--accent)",
            color: "var(--accent-fg)",
            fontSize: "var(--text-meta)",
            fontWeight: 600,
            boxShadow: "var(--shadow-md)",
            maxWidth: "calc(100vw - 24px)",
          }}
        >
          <span>
            {connectFromId
              ? "Tap destination element to connect"
              : `Connector Mode (${connectorRouting}) · Tap source element`}
          </span>
          <button
            type="button"
            onClick={() => {
              setConnectFromId(null);
              setTool("select");
            }}
            style={{
              background: "rgba(255,255,255,0.2)",
              color: "inherit",
              border: "none",
              borderRadius: 999,
              padding: "2px 8px",
              fontSize: "var(--text-micro)",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* World Transform Stage */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          transformOrigin: "0 0",
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* Connectors & Snap Guides SVG Layer */}
        <svg
          style={{
            position: "absolute",
            inset: 0,
            width: 4000,
            height: 3000,
            overflow: "visible",
            pointerEvents: "none",
          }}
        >
          <defs>
            {(["default", "selected"] as const).map((variant) => {
              const color = variant === "selected" ? "var(--accent)" : "var(--border-strong)";
              return (
                <g key={variant}>
                  <marker id={`lw-marker-arrow-${variant}`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
                    <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
                  </marker>
                  <marker id={`lw-marker-triangle-${variant}`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
                    <polygon points="1,1 9,5 1,9" fill={color} />
                  </marker>
                  <marker id={`lw-marker-circle-${variant}`} markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto">
                    <circle cx="4" cy="4" r="3" fill={color} />
                  </marker>
                  <marker id={`lw-marker-diamond-${variant}`} markerWidth="10" markerHeight="10" refX="5" refY="5" orient="auto">
                    <polygon points="5,1 9,5 5,9 1,5" fill={color} />
                  </marker>
                </g>
              );
            })}
          </defs>

          {/* Smart Connectors */}
          {canvasEdges.map((edge: CanvasEdge) => {
            const a = canvasNodes.find((n) => n.id === edge.from);
            const b = canvasNodes.find((n) => n.id === edge.to);
            if (!a || !b) return null;
            const { d, labelPos } = computeConnectorPath(a, b, edge);
            const isSel = selectedEdgeId === edge.id;
            const suffix = isSel ? "selected" : "default";
            return (
              <g key={edge.id}>
                {/* Wide transparent hit area for clicking connectors */}
                <path
                  className="canvas-edge-hit"
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  style={{ pointerEvents: "stroke", cursor: "pointer" }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedNodeIds([]);
                    setSelectedEdgeId(edge.id);
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={isSel ? "var(--accent)" : (edge.strokeColor ?? "var(--border-strong)")}
                  strokeWidth={isSel ? 2.8 : (edge.strokeWidth ?? 2)}
                  strokeDasharray={edge.strokeStyle === "dashed" ? "7 5" : undefined}
                  markerStart={markerId(edge.startMarker, suffix)}
                  markerEnd={markerId(edge.endMarker ?? "arrow", suffix)}
                />
                {edge.label && (
                  <g transform={`translate(${labelPos.x}, ${labelPos.y})`}>
                    <rect
                      x={-(edge.label.length * 3.6 + 8)}
                      y={-11}
                      width={edge.label.length * 7.2 + 16}
                      height={20}
                      rx={6}
                      fill="var(--bg-elevated)"
                      stroke="var(--border-subtle)"
                    />
                    <text
                      textAnchor="middle"
                      y={3}
                      fill="var(--text-secondary)"
                      fontSize={11.5}
                      fontWeight={500}
                    >
                      {edge.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Smart Alignment Snap Guides */}
          {snapGuides.map((g, idx) =>
            g.axis === "x" ? (
              <line
                key={idx}
                x1={g.pos}
                y1={g.start}
                x2={g.pos}
                y2={g.end}
                stroke="var(--accent)"
                strokeWidth={1.2}
                strokeDasharray="4 4"
              />
            ) : (
              <line
                key={idx}
                x1={g.start}
                y1={g.pos}
                x2={g.end}
                y2={g.pos}
                stroke="var(--accent)"
                strokeWidth={1.2}
                strokeDasharray="4 4"
              />
            )
          )}

          {/* Live Freehand Draft Stroke */}
          {draftStroke.length > 1 && (
            <path
              d={draftStroke.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0]} ${p[1]}`).join(" ")}
              fill="none"
              stroke={tool === "highlighter" ? "#eab308" : penColor}
              strokeOpacity={tool === "highlighter" ? 0.35 : 0.9}
              strokeWidth={tool === "highlighter" ? 22 : penWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>

        {/* Draft Shape / Frame / Marquee Box */}
        {draftBox && (
          <div
            style={{
              position: "absolute",
              left: draftBox.x,
              top: draftBox.y,
              width: draftBox.w,
              height: draftBox.h,
              border: "2px dashed var(--accent)",
              background: "var(--accent-soft)",
              borderRadius: tool === "frame" ? 12 : 8,
              pointerEvents: "none",
            }}
          />
        )}
        {marquee && (
          <div
            style={{
              position: "absolute",
              left: marquee.x,
              top: marquee.y,
              width: marquee.w,
              height: marquee.h,
              border: "1.5px solid var(--accent)",
              background: "var(--accent-soft)",
              borderRadius: 4,
              pointerEvents: "none",
              zIndex: 999,
            }}
          />
        )}

        {/* Canvas Elements */}
        {sortedNodes.map((node) => {
          const isSelected = selectedSet.has(node.id);
          const isSingleSelected = isSelected && selectedNodeIds.length === 1 && presentSlideIdx === null;
          const srcNote = node.type === "note" ? notes.find((n) => n.id === node.noteId) : null;
          const isEditing = editingNodeId === node.id;

          return (
            <div
              key={node.id}
              className={`canvas-element ${node.type === "note" || node.type === "sticky" ? "canvas-card" : ""}`}
              onPointerDown={(e) => onNodePointerDown(e, node)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!isMobileViewer && !node.locked && (node.type === "shape" || node.type === "text" || node.type === "frame")) {
                  setEditingNodeId(node.id);
                }
              }}
              style={{
                position: "absolute",
                left: node.x,
                top: node.y,
                width: node.w,
                height: node.collapsed ? 38 : node.h,
                transform: node.rotation ? `rotate(${node.rotation}deg)` : undefined,
                outline: isSelected ? "2px solid var(--accent)" : undefined,
                outlineOffset: node.type === "frame" ? 0 : 2,
                borderRadius: node.type === "frame" ? 14 : node.type === "note" || node.type === "sticky" ? 12 : 4,
                border:
                  node.type === "frame"
                    ? "1.5px dashed var(--border-strong)"
                    : node.type === "note" || node.type === "sticky"
                    ? `1px solid ${connectFromId === node.id ? "var(--accent)" : "var(--border-subtle)"}`
                    : "none",
                background:
                  node.type === "frame"
                    ? node.fillColor || "rgba(128,128,128,0.04)"
                    : node.type === "sticky"
                    ? node.fillColor || "var(--bg-surface)"
                    : node.type === "note"
                    ? "var(--bg-surface)"
                    : "transparent",
                boxShadow: node.type === "note" || node.type === "sticky" ? "var(--shadow-md)" : "none",
                display: "flex",
                flexDirection: "column",
                userSelect: "none",
              }}
            >
              {/* FRAME ELEMENT */}
              {node.type === "frame" && (
                <div
                  style={{
                    position: "absolute",
                    top: -26,
                    left: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: "var(--text-meta)",
                    fontWeight: 600,
                    color: "var(--text-secondary)",
                  }}
                >
                  {isEditing ? (
                    <input
                      autoFocus
                      value={node.title ?? "Frame"}
                      onChange={(e) =>
                        updateCanvasNodes((ns) =>
                          ns.map((x) => (x.id === node.id ? { ...x, title: e.target.value } : x))
                        )
                      }
                      onBlur={() => setEditingNodeId(null)}
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--accent)",
                        borderRadius: 5,
                        padding: "1px 6px",
                        fontSize: "var(--text-meta)",
                        fontWeight: 600,
                        outline: "none",
                      }}
                    />
                  ) : (
                    <span>{node.title ?? "Frame"}</span>
                  )}
                  {node.locked && <Lock size={11} />}
                </div>
              )}

              {/* SHAPE ELEMENT (General + Rough.js Scribbled) */}
              {node.type === "shape" && (
                <>
                  <CanvasShapeSvg node={node} />
                  <div
                    style={{
                      position: "relative",
                      zIndex: 1,
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: 14,
                      textAlign: node.textAlign ?? "center",
                    }}
                  >
                    {isEditing ? (
                      <textarea
                        autoFocus
                        value={node.text ?? ""}
                        onChange={(e) =>
                          updateCanvasNodes((ns) =>
                            ns.map((x) => (x.id === node.id ? { ...x, text: e.target.value } : x))
                          )
                        }
                        onBlur={() => setEditingNodeId(null)}
                        style={{
                          width: "100%",
                          height: "100%",
                          background: "transparent",
                          border: "none",
                          textAlign: "center",
                          fontSize: node.fontSize ?? 13.5,
                          fontWeight: 500,
                          resize: "none",
                          outline: "none",
                          userSelect: "text",
                        }}
                      />
                    ) : (
                      <span
                        style={{
                          fontSize: node.fontSize ?? 13.5,
                          fontWeight: 500,
                          color: node.textColor ?? "var(--text-primary)",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {node.text}
                      </span>
                    )}
                  </div>
                </>
              )}

              {/* STANDALONE BORDERLESS TEXT */}
              {node.type === "text" && (
                <div style={{ flex: 1, display: "flex", alignItems: "center", padding: "4px 6px" }}>
                  {isEditing ? (
                    <textarea
                      autoFocus
                      value={node.text ?? ""}
                      onChange={(e) =>
                        updateCanvasNodes((ns) =>
                          ns.map((x) => (x.id === node.id ? { ...x, text: e.target.value } : x))
                        )
                      }
                      onBlur={() => setEditingNodeId(null)}
                      style={{
                        width: "100%",
                        height: "100%",
                        background: "transparent",
                        border: "none",
                        fontSize: node.fontSize ?? 18,
                        fontWeight: 600,
                        resize: "none",
                        outline: "none",
                        userSelect: "text",
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        fontSize: node.fontSize ?? 18,
                        fontWeight: 600,
                        color: node.textColor ?? "var(--text-primary)",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {node.text || "Double-click to edit"}
                    </div>
                  )}
                </div>
              )}

              {/* FREEHAND PEN / HIGHLIGHTER STROKE */}
              {node.type === "stroke" && <FreehandStrokeSvg node={node} />}

              {/* LIVE EDITABLE NOTE CARD & STICKY CARD */}
              {(node.type === "note" || node.type === "sticky") && (
                <>
                  <div
                    style={{
                      padding: "7px 10px",
                      borderBottom: node.collapsed ? "none" : "1px solid var(--border-subtle)",
                      background: "var(--bg-sidebar)",
                      borderRadius: node.collapsed ? 11 : "11px 11px 0 0",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      cursor: node.locked ? "default" : "grab",
                      fontSize: "var(--text-meta)",
                    }}
                  >
                    <span style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: "50%",
                          background: node.type === "note" ? "var(--accent)" : "var(--status-warn)",
                          flexShrink: 0,
                        }}
                      />
                      {node.type === "note" ? (
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {srcNote ? (srcNote.trashedAt ? `${srcNote.title} (Trash)` : srcNote.title) : "Deleted Note"}
                        </span>
                      ) : isMobileViewer ? (
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {node.title ?? "Sticky"}
                        </span>
                      ) : (
                        <input
                          type="text"
                          value={node.title ?? "Sticky"}
                          onChange={(e) => updateStickyTitle(node.id, e.target.value)}
                          style={{
                            background: "transparent",
                            border: "none",
                            fontWeight: 600,
                            fontSize: "var(--text-meta)",
                            width: "100%",
                            outline: "none",
                          }}
                        />
                      )}
                      {node.locked && <Lock size={11} style={{ color: "var(--text-muted)" }} />}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
                      {node.type === "note" && srcNote && !srcNote.trashedAt && (
                        <button
                          onClick={() => setActiveNote(srcNote.id, true)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--link)",
                            fontSize: "var(--text-micro)",
                            cursor: "pointer",
                          }}
                        >
                          Open
                        </button>
                      )}
                      {!isMobileViewer && (
                        <>
                          <button
                            onClick={() =>
                              updateCanvasNodes((ns) =>
                                ns.map((x) => (x.id === node.id ? { ...x, collapsed: !x.collapsed } : x))
                              )
                            }
                            title={node.collapsed ? "Expand Card" : "Collapse Card"}
                            style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex" }}
                          >
                            {node.collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                          </button>
                          <button
                            onClick={() => setConnectFromId(connectFromId === node.id ? null : node.id)}
                            title="Connect edge from this card"
                            style={{
                              background: "none",
                              border: "none",
                              color: connectFromId === node.id ? "var(--accent)" : "var(--text-muted)",
                              cursor: "pointer",
                              display: "inline-flex",
                            }}
                          >
                            <Link2 size={12} />
                          </button>
                          <button
                            onClick={() => deleteCanvasSelection([node.id])}
                            title="Remove from canvas"
                            style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", display: "inline-flex" }}
                          >
                            <X size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {!node.collapsed &&
                    (node.type === "note" ? (
                      srcNote && !srcNote.trashedAt ? (
                        <textarea
                          value={srcNote.body}
                          readOnly={isMobileViewer}
                          onChange={(e) => {
                            if (!isMobileViewer) updateNote(srcNote.id, { body: e.target.value });
                          }}
                          placeholder="Edit live vault note right on canvas…"
                          style={{
                            flex: 1,
                            padding: 12,
                            border: "none",
                            background: "transparent",
                            fontFamily: "var(--lore-font-family)",
                            fontSize: "var(--text-secondary)",
                            lineHeight: 1.65,
                            color: "var(--text-primary)",
                            resize: "none",
                            outline: "none",
                            userSelect: isMobileViewer ? "none" : "text",
                            pointerEvents: isMobileViewer ? "none" : "auto",
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            flex: 1,
                            padding: 14,
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "center",
                            alignItems: "center",
                            gap: 10,
                            textAlign: "center",
                            color: "var(--text-muted)",
                            fontSize: "var(--text-meta)",
                          }}
                        >
                          <div>
                            {srcNote?.trashedAt
                              ? `"${srcNote.title || "Note"}" is currently in Trash.`
                              : "This linked note was permanently deleted."}
                          </div>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
                            {srcNote?.trashedAt && (
                              <button
                                className="icon-btn bordered"
                                style={{ fontSize: "var(--text-micro)", color: "var(--accent)" }}
                                onClick={() => restoreTrashedNote(srcNote.id)}
                              >
                                Restore Note
                              </button>
                            )}
                            <button
                              className="icon-btn bordered"
                              style={{ fontSize: "var(--text-micro)", color: "var(--status-warn)" }}
                              onClick={() => deleteCanvasSelection([node.id])}
                            >
                              Remove Card
                            </button>
                          </div>
                        </div>
                      )
                    ) : (
                      <textarea
                        value={node.text ?? ""}
                        readOnly={isMobileViewer}
                        onChange={(e) => {
                          if (!isMobileViewer) updateStickyNode(node.id, e.target.value);
                        }}
                        style={{
                          flex: 1,
                          padding: 12,
                          border: "none",
                          background: "transparent",
                          fontSize: "var(--text-secondary)",
                          lineHeight: 1.6,
                          resize: "none",
                          outline: "none",
                          userSelect: isMobileViewer ? "none" : "text",
                          pointerEvents: isMobileViewer ? "none" : "auto",
                        }}
                      />
                    ))}
                </>
              )}

              {/* IMAGE & FILE ATTACHMENT CARDS */}
              {(node.type === "image" || node.type === "file") && (
                <CanvasMediaCard node={node} />
              )}

              {/* 8-Point Resize + Rotation + Quick-Flow '+' Auto-Complete Handles (Desktop Only) */}
              {isSingleSelected && !node.locked && !isMobileViewer && (
                <>
                  {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as ResizeDir[]).map((dir) => {
                    const pos: React.CSSProperties = {
                      position: "absolute",
                      width: 9,
                      height: 9,
                      borderRadius: 2,
                      background: "var(--bg-surface)",
                      border: "2px solid var(--accent)",
                      zIndex: 10,
                      cursor: `${dir}-resize`,
                      left: dir.includes("w") ? -5 : dir.includes("e") ? undefined : "calc(50% - 4.5px)",
                      right: dir.includes("e") ? -5 : undefined,
                      top: dir.includes("n") ? -5 : dir.includes("s") ? undefined : "calc(50% - 4.5px)",
                      bottom: dir.includes("s") ? -5 : undefined,
                    };
                    return <div key={dir} style={pos} onPointerDown={(e) => startResize(e, node, dir)} />;
                  })}

                  {/* Rotation Handle */}
                  <button
                    onPointerDown={(e) => startRotate(e, node)}
                    title="Rotate (hold Shift to snap 15°)"
                    style={{
                      position: "absolute",
                      top: -32,
                      left: "calc(50% - 10px)",
                      width: 20,
                      height: 20,
                      borderRadius: "50%",
                      background: "var(--bg-elevated)",
                      border: "1.5px solid var(--accent)",
                      color: "var(--accent)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "grab",
                      zIndex: 12,
                      padding: 0,
                    }}
                  >
                    <RotateCw size={10} />
                  </button>

                  {/* Quick-Flow '+' Auto-Complete Buttons (Shapes, Stickies, Notes) */}
                  {(node.type === "shape" || node.type === "sticky" || node.type === "note") && (
                    <>
                      {(["right", "bottom", "left", "top"] as const).map((dir) => (
                        <button
                          key={dir}
                          onClick={(e) => {
                            e.stopPropagation();
                            spawnConnectedNode(node, dir);
                          }}
                          title={`Quick-Flow: Spawn connected node (${dir})`}
                          style={{
                            position: "absolute",
                            width: 18,
                            height: 18,
                            borderRadius: "50%",
                            border: "1px solid var(--accent)",
                            background: "var(--bg-elevated)",
                            color: "var(--accent)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                            padding: 0,
                            zIndex: 11,
                            opacity: 0.85,
                            right: dir === "right" ? -26 : undefined,
                            left: dir === "left" ? -26 : dir === "top" || dir === "bottom" ? "calc(50% - 9px)" : undefined,
                            top: dir === "top" ? -56 : dir === "left" || dir === "right" ? "calc(50% - 9px)" : undefined,
                            bottom: dir === "bottom" ? -26 : undefined,
                          }}
                        >
                          <Plus size={11} />
                        </button>
                      ))}
                    </>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
