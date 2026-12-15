import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import type {
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  RenderStyle,
  ShapeKind,
} from "../../types/vault";
import {
  computeSnap,
  isCanvasEdgeInteractive,
  normalizeRect,
  pointNearNode,
  rectsIntersect,
  type Rect,
  type SnapGuide,
} from "./canvasGeometry";
import type { CanvasTool } from "./CanvasToolDock";

export type ResizeDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface UseCanvasPointerInteractionsArgs {
  viewportRef: RefObject<HTMLDivElement | null>;
  userInteractedBoardRef: MutableRefObject<boolean>;
  isMobileViewer: boolean;
  tool: CanvasTool;
  spacePanning: boolean;
  shapeKind: ShapeKind;
  renderStyle: RenderStyle;
  connectorRouting: ConnectorRouting;
  penColor: string;
  penWidth: number;
  pan: { x: number; y: number };
  zoom: number;
  canvasNodes: CanvasNode[];
  frames: CanvasNode[];
  selectedNodeIds: string[];
  selectedSet: Set<string>;
  connectFromId: string | null;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  setZoom: Dispatch<SetStateAction<number>>;
  setTool: Dispatch<SetStateAction<CanvasTool>>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeId: Dispatch<SetStateAction<string | null>>;
  setEditingNodeId: Dispatch<SetStateAction<string | null>>;
  setConnectFromId: Dispatch<SetStateAction<string | null>>;
  setMarquee: Dispatch<SetStateAction<Rect | null>>;
  setDraftBox: Dispatch<SetStateAction<Rect | null>>;
  setDraftStroke: Dispatch<SetStateAction<Array<[number, number, number?]>>>;
  setSnapGuides: Dispatch<SetStateAction<SnapGuide[]>>;
  screenToWorld: (clientX: number, clientY: number) => { x: number; y: number };
  zoomAtPoint: (nextZoomRaw: number, clientX?: number, clientY?: number) => void;
  addCanvasNode: (node: Omit<CanvasNode, "id">) => string;
  addCanvasEdge: (
    from: string,
    to: string,
    label?: string,
    opts?: {
      routing?: ConnectorRouting;
      startMarker?: ConnectorMarker;
      endMarker?: ConnectorMarker;
    }
  ) => string | null;
  updateCanvasNodes: (fn: (nodes: CanvasNode[]) => CanvasNode[], pushHistory?: boolean, commit?: boolean) => void;
  deleteCanvasSelection: (nodeIds: string[], edgeIds?: string[]) => void;
  pushCanvasHistory: () => void;
  commitCanvasSave: () => void;
}

export function useCanvasPointerInteractions({
  viewportRef,
  userInteractedBoardRef,
  isMobileViewer,
  tool,
  spacePanning,
  shapeKind,
  renderStyle,
  connectorRouting,
  penColor,
  penWidth,
  pan,
  zoom,
  canvasNodes,
  frames,
  selectedNodeIds,
  selectedSet,
  connectFromId,
  setPan,
  setZoom,
  setTool,
  setSelectedNodeIds,
  setSelectedEdgeId,
  setEditingNodeId,
  setConnectFromId,
  setMarquee,
  setDraftBox,
  setDraftStroke,
  setSnapGuides,
  screenToWorld,
  zoomAtPoint,
  addCanvasNode,
  addCanvasEdge,
  updateCanvasNodes,
  deleteCanvasSelection,
  pushCanvasHistory,
  commitCanvasSave,
}: UseCanvasPointerInteractionsArgs) {
  const activeCleanupsRef = useRef<Set<() => void>>(new Set());
  const touchTapRef = useRef<{ id: string; time: number } | null>(null);
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const canPanOnTouchRef = useRef(isMobileViewer || spacePanning || tool === "pan" || tool === "select");
  canPanOnTouchRef.current = isMobileViewer || spacePanning || tool === "pan" || tool === "select";
  const postPinchPanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);

  const clearActivePointerOps = useCallback(() => {
    for (const fn of Array.from(activeCleanupsRef.current)) {
      fn();
    }
    activeCleanupsRef.current.clear();
  }, []);

  useEffect(() => clearActivePointerOps, [clearActivePointerOps]);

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
        postPinchPanRef.current = null;
        const pts = Array.from(activeTouchesRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const vp = viewportRef.current?.getBoundingClientRect();
        const originLeft = vp?.left ?? 0;
        const originTop = vp?.top ?? 0;
        const nextZoom = Math.max(
          0.2,
          Math.min(
            3.0,
            Number((pinchStateRef.current.zoom * (dist / pinchStateRef.current.dist)).toFixed(3))
          )
        );
        const ratio = nextZoom / pinchStateRef.current.zoom;
        const nextPan = {
          x:
            midX -
            originLeft -
            (pinchStateRef.current.midX - originLeft - pinchStateRef.current.panX) * ratio,
          y:
            midY -
            originTop -
            (pinchStateRef.current.midY - originTop - pinchStateRef.current.panY) * ratio,
        };
        userInteractedBoardRef.current = true;
        zoomRef.current = nextZoom;
        panRef.current = nextPan;
        setZoom(nextZoom);
        setPan(nextPan);
      } else if (activeTouchesRef.current.size === 1 && postPinchPanRef.current?.pointerId === ev.pointerId) {
        const pp = postPinchPanRef.current;
        const nextPan = {
          x: pp.origPanX + (ev.clientX - pp.startX),
          y: pp.origPanY + (ev.clientY - pp.startY),
        };
        userInteractedBoardRef.current = true;
        panRef.current = nextPan;
        setPan(nextPan);
      }
    };
    const onTouchTrackEnd = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch") return;
      activeTouchesRef.current.delete(ev.pointerId);
      const wasPinching = Boolean(pinchStateRef.current);
      if (activeTouchesRef.current.size >= 2 && wasPinching) {
        const pts = Array.from(activeTouchesRef.current.values());
        pinchStateRef.current = {
          dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          zoom: zoomRef.current,
          panX: panRef.current.x,
          panY: panRef.current.y,
        };
        postPinchPanRef.current = null;
      } else if (activeTouchesRef.current.size === 1 && wasPinching) {
        pinchStateRef.current = null;
        if (canPanOnTouchRef.current) {
          const [[remId, remPt]] = Array.from(activeTouchesRef.current.entries());
          postPinchPanRef.current = {
            pointerId: remId,
            startX: remPt.x,
            startY: remPt.y,
            origPanX: panRef.current.x,
            origPanY: panRef.current.y,
          };
        } else {
          postPinchPanRef.current = null;
        }
      } else {
        pinchStateRef.current = null;
        if (postPinchPanRef.current?.pointerId === ev.pointerId || activeTouchesRef.current.size === 0) {
          postPinchPanRef.current = null;
        }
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
  }, [viewportRef, userInteractedBoardRef, setZoom, setPan]);

  // Zoom-to-cursor wheel handler
  const onViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    userInteractedBoardRef.current = true;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      zoomAtPoint(zoom * factor, e.clientX, e.clientY);
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  };

  // Viewport background pointer interaction (Pan, Marquee, Shape/Frame draw, Text, Pen/Highlighter, Eraser)
  const onViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" && e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest(".canvas-toolbar")) return;

    if (e.pointerType === "touch") {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size >= 2) {
        postPinchPanRef.current = null;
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
          zoom: zoomRef.current,
          panX: panRef.current.x,
          panY: panRef.current.y,
        };
        return;
      }
    }

    const edgeInteractive = isCanvasEdgeInteractive({ isMobileViewer, spacePanning, tool });
    if (!isMobileViewer && !spacePanning && e.button !== 1 && tool === "select") {
      if ((e.target as HTMLElement).closest(".canvas-element")) return;
      if (edgeInteractive && (e.target as HTMLElement).closest(".canvas-edge-hit")) return;
    }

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
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.hypot(dx, dy) >= 2) {
          userInteractedBoardRef.current = true;
        }
        setPan({ x: orig.x + dx, y: orig.y + dy });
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
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          for (const [px, py] of pts) {
            minX = Math.min(minX, px);
            minY = Math.min(minY, py);
            maxX = Math.max(maxX, px);
            maxY = Math.max(maxY, py);
          }
          const relPts: Array<[number, number, number?]> = pts.map(([px, py, pr]) => [
            px - minX,
            py - minY,
            pr,
          ]);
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
        const w =
          currentRect.w < 24 ? (activeTool === "frame" ? 640 : 180) : Math.round(currentRect.w);
        const h =
          currentRect.h < 24 ? (activeTool === "frame" ? 400 : 96) : Math.round(currentRect.h);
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
    if (
      spacePanning ||
      tool === "pan" ||
      tool === "pen" ||
      tool === "highlighter" ||
      tool === "eraser"
    )
      return;
    if (
      (e.target as HTMLElement).closest("button") ||
      (e.target as HTMLElement).tagName === "INPUT" ||
      (e.target as HTMLElement).tagName === "TEXTAREA"
    ) {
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
    let committed = false;
    let finishOp = () => {};
    const commitOnce = () => {
      if (!committed && moved) {
        committed = true;
        commitCanvasSave();
      }
    };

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
      commitOnce();
      finishOp();
      setSnapGuides([]);
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setSnapGuides([]);
      commitOnce();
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
    let resized = false;
    let committed = false;
    let finishOp = () => {};
    const commitOnce = () => {
      if (!committed && resized) {
        committed = true;
        commitCanvasSave();
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      resized = true;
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
            n.id === node.id
              ? { ...n, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }
              : n
          ),
        false,
        false
      );
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      commitOnce();
      finishOp();
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      commitOnce();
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
    let rotated = false;
    let committed = false;
    let finishOp = () => {};
    const commitOnce = () => {
      if (!committed && rotated) {
        committed = true;
        commitCanvasSave();
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== startPointerId) return;
      rotated = true;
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
      commitOnce();
      finishOp();
    };
    finishOp = registerPointerOp(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      commitOnce();
    });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return {
    onViewportWheel,
    onViewportPointerDown,
    onNodePointerDown,
    startResize,
    startRotate,
  };
}
