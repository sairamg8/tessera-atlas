import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Link2, Lock, X } from "lucide-react";
import { isAndroidTauriRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { hasOpenLoreweftOrAtlasOverlay, isForeignOrHiddenPaneTarget } from "../lib/paneShortcutGuards";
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
  exportCanvasToJsonFile,
  exportCanvasToPngFile,
  exportCanvasToSvgFile,
} from "./canvas/canvasExport";
import {
  applyAlignment,
  computeConnectorPath,
  computeFitTransform,
  isCanvasEdgeInteractive,
  isCanvasReadOnlyViewport,
  shouldAutoFitMobileCanvas,
  type AlignMode,
  type Rect,
  type SnapGuide,
} from "./canvas/canvasGeometry";
import { CanvasDesktopAndMobileToolbar } from "./canvas/CanvasDesktopAndMobileToolbar";
import { CanvasMediaCard } from "./canvas/CanvasMediaCard";
import { CanvasNodeOverlayHandles } from "./canvas/CanvasNodeOverlayHandles";
import { CanvasPresentationOverlay } from "./canvas/CanvasPresentationOverlay";
import { CanvasSelectionBar } from "./canvas/CanvasSelectionBar";
import { CanvasStaticNodeBodies } from "./canvas/CanvasStaticNodeBodies";
import type { CanvasTool } from "./canvas/CanvasToolDock";
import { useFitNoteWhiteboard } from "./canvas/useFitNoteWhiteboard";
import { useCanvasKeyboard } from "./canvas/useCanvasKeyboard";
import { useCanvasMediaAndSpawners } from "./canvas/useCanvasMediaAndSpawners";
import { useCanvasPointerInteractions } from "./canvas/useCanvasPointerInteractions";

function markerId(kind: ConnectorMarker | undefined, suffix: string): string | undefined {
  if (!kind || kind === "none") return undefined;
  return `url(#lw-marker-${kind}-${suffix})`;
}

export function InfiniteCanvas() {
  const isPaneActive = useLoreweftPaneActive();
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
  const [isMobileViewer, setIsMobileViewer] = useState<boolean>(() => {
    if (typeof window === "undefined") return isAndroidTauriRuntime();
    const scopeEl = document.querySelector<HTMLElement>(".atlas-scope-loreweft");
    return isCanvasReadOnlyViewport({
      isAndroidNative: isAndroidTauriRuntime(),
      windowWidth: window.innerWidth,
      containerWidth: scopeEl?.clientWidth,
    });
  });

  const viewportRef = useRef<HTMLDivElement>(null);
  const autoFittedBoardIdRef = useRef<string | null>(null);
  const userInteractedBoardRef = useRef<boolean>(false);

  const [pan, setPan] = useState({ x: 48, y: 48 });
  const [zoom, setZoom] = useState(1);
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    const scopeEl = document.querySelector<HTMLElement>(".atlas-scope-loreweft");
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () =>
      setIsMobileViewer(
        isCanvasReadOnlyViewport({
          isAndroidNative: isAndroidTauriRuntime(),
          windowWidth: window.innerWidth,
          containerWidth: scopeEl?.clientWidth,
        })
      );
    sync();
    mq.addEventListener("change", sync);
    const ro = scopeEl && typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (ro && scopeEl) ro.observe(scopeEl);
    return () => {
      mq.removeEventListener("change", sync);
      ro?.disconnect();
    };
  }, []);

  const showCanvasToast = useCallback((msg: string) => {
    setCanvasToast(msg);
    setTimeout(() => setCanvasToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  useEffect(() => {
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setConnectFromId(null);
    setPresentSlideIdx(null);
    userInteractedBoardRef.current = false;
  }, [activeCanvasBoardId]);

  useEffect(() => {
    userInteractedBoardRef.current = false;
    if (!isMobileViewer) {
      autoFittedBoardIdRef.current = null;
      return;
    }
    setEditingNodeId(null);
    setConnectFromId(null);
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setMarquee(null);
    setDraftBox(null);
    setDraftStroke([]);
    setSnapGuides([]);
    setTool("select");
  }, [isMobileViewer]);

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

  const fitNodesInView = useCallback((targetNodes: CanvasNode[], pad = 72): boolean => {
    const vp = viewportRef.current?.getBoundingClientRect();
    if (!vp) return false;
    const next = computeFitTransform(targetNodes, vp.width, vp.height, pad);
    if (!next) return false;
    setZoom(next.zoom);
    setPan(next.pan);
    return true;
  }, []);

  useEffect(() => {
    if (canvasNodes.length === 0) {
      if (autoFittedBoardIdRef.current === activeCanvasBoardId) {
        autoFittedBoardIdRef.current = null;
      }
      return;
    }
    if (
      !shouldAutoFitMobileCanvas({
        isMobileViewer,
        nodeCount: canvasNodes.length,
        activeBoardId: activeCanvasBoardId,
        lastFittedBoardId: autoFittedBoardIdRef.current,
        userInteracted: userInteractedBoardRef.current,
      })
    ) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      if (
        shouldAutoFitMobileCanvas({
          isMobileViewer,
          nodeCount: canvasNodes.length,
          activeBoardId: activeCanvasBoardId,
          lastFittedBoardId: autoFittedBoardIdRef.current,
          userInteracted: userInteractedBoardRef.current,
        }) &&
        fitNodesInView(canvasNodes, 36)
      ) {
        autoFittedBoardIdRef.current = activeCanvasBoardId;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isMobileViewer, activeCanvasBoardId, canvasNodes, fitNodesInView]);

  useFitNoteWhiteboard(activeCanvasBoardId, canvasBoards, canvasNodes, fitNodesInView);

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

  const {
    viewportCenterWorld,
    ensureSpotVisible,
    spawnConnectedNode,
    spawnMindmap,
    placeFilesOnCanvas,
    handleImportMedia,
  } = useCanvasMediaAndSpawners({
    viewportRef,
    mediaInputRef,
    pan,
    zoom,
    setPan,
    canvasNodes,
    renderStyle,
    connectorRouting,
    workspaces,
    activeWorkspaceId,
    addCanvasNode,
    addCanvasEdge,
    uploadAttachmentFile,
    importDesktopAttachments,
    setSelectedNodeIds,
    setSelectedEdgeId,
    setEditingNodeId,
    showCanvasToast,
  });

  useCanvasKeyboard({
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
  });

  const {
    onViewportWheel,
    onViewportPointerDown,
    onNodePointerDown,
    startResize,
    startRotate,
  } = useCanvasPointerInteractions({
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
  });

  // Export JSON Canvas 1.0, SVG, and PNG
  const exportJsonCanvas = () => {
    const activeBoard = canvasBoards.find((b) => b.id === activeCanvasBoardId);
    exportCanvasToJsonFile(activeBoard, canvasNodes, canvasEdges, notes);
  };

  const exportSvg = () => {
    exportCanvasToSvgFile(canvasNodes, sortedNodes, canvasEdges, notes);
  };

  const exportPng = () => {
    exportCanvasToPngFile(canvasNodes, sortedNodes, canvasEdges, notes);
  };

  const cursorStyle =
    spacePanning || tool === "pan"
      ? "grab"
      : tool === "pen" ||
        tool === "highlighter" ||
        tool === "shape" ||
        tool === "frame" ||
        tool === "connector"
      ? "crosshair"
      : tool === "eraser"
      ? "not-allowed"
      : tool === "text"
      ? "text"
      : "default";

  // Paste screenshots/images directly onto the canvas (Ctrl/Cmd+V)
  useEffect(() => {
    if (!isPaneActive || isMobileViewer) return;
    const onPaste = (e: ClipboardEvent) => {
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
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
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
  }, [isPaneActive, isMobileViewer, placeFilesOnCanvas]);

  return (
    <div
      ref={viewportRef}
      className="canvas-viewport"
      onWheel={onViewportWheel}
      onPointerDown={onViewportPointerDown}
      onDragOver={(e) => {
        if (isMobileViewer) return;
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDragOverCanvas(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverCanvas(false);
      }}
      onDrop={(e) => {
        if (isMobileViewer) return;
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
      <CanvasDesktopAndMobileToolbar
        presentSlideIdx={presentSlideIdx}
        isMobileViewer={isMobileViewer}
        canvasBoards={canvasBoards}
        activeCanvasBoardId={activeCanvasBoardId}
        canvasNodes={canvasNodes}
        frames={frames}
        notes={notes}
        zoom={zoom}
        tool={tool}
        shapeKind={shapeKind}
        renderStyle={renderStyle}
        connectorRouting={connectorRouting}
        penColor={penColor}
        penWidth={penWidth}
        canUndo={canvasHistoryPast.length > 0}
        canRedo={canvasHistoryFuture.length > 0}
        mediaInputRef={mediaInputRef}
        canvasToast={canvasToast}
        userInteractedBoardRef={userInteractedBoardRef}
        setTool={setTool}
        setShapeKind={setShapeKind}
        setRenderStyle={setRenderStyle}
        setConnectorRouting={setConnectorRouting}
        setPenColor={setPenColor}
        setPenWidth={setPenWidth}
        setSelectedNodeIds={setSelectedNodeIds}
        setSelectedEdgeId={setSelectedEdgeId}
        setEditingNodeId={setEditingNodeId}
        setConnectFromId={setConnectFromId}
        setPresentSlideIdx={setPresentSlideIdx}
        switchCanvasBoard={switchCanvasBoard}
        createCanvasBoard={createCanvasBoard}
        renameCanvasBoard={renameCanvasBoard}
        deleteCanvasBoard={deleteCanvasBoard}
        fitNodesInView={fitNodesInView}
        zoomAtPoint={zoomAtPoint}
        undoCanvas={undoCanvas}
        redoCanvas={redoCanvas}
        addNoteCard={addNoteCard}
        addStickyNode={addStickyNode}
        addCanvasNode={addCanvasNode}
        viewportCenterWorld={viewportCenterWorld}
        ensureSpotVisible={ensureSpotVisible}
        spawnMindmap={spawnMindmap}
        exportJsonCanvas={exportJsonCanvas}
        exportSvg={exportSvg}
        exportPng={exportPng}
        handleImportMedia={handleImportMedia}
        placeFilesOnCanvas={placeFilesOnCanvas}
      />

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
        <CanvasPresentationOverlay
          frames={frames}
          slideIndex={presentSlideIdx}
          onPrev={() => setPresentSlideIdx((i) => Math.max(0, (i ?? 0) - 1))}
          onNext={() => setPresentSlideIdx((i) => Math.min(frames.length - 1, (i ?? 0) + 1))}
          onExit={() => setPresentSlideIdx(null)}
        />
      )}

      {/* Mobile Empty Canvas State */}
      {presentSlideIdx === null && isMobileViewer && canvasNodes.length === 0 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            pointerEvents: "none",
            zIndex: 10,
          }}
        >
          <div
            style={{
              maxWidth: 320,
              padding: "16px 18px",
              borderRadius: 14,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              boxShadow: "var(--shadow-md)",
              textAlign: "center",
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: "var(--fs-secondary)", color: "var(--text-primary)" }}>
              Canvas board is empty
            </div>
            <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)", lineHeight: 1.45 }}>
              Mobile Canvas is view-only. Open this board on a tablet or desktop screen to draw, add cards, and connect ideas.
            </div>
          </div>
        </div>
      )}

      {/* Connector Mode Hint Pill */}
      {!isMobileViewer && (connectFromId || tool === "connector") && presentSlideIdx === null && (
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
            const edgeInteractive = isCanvasEdgeInteractive({ isMobileViewer, spacePanning, tool });
            return (
              <g key={edge.id}>
                {/* Wide transparent hit area for clicking connectors (desktop editable select mode only) */}
                <path
                  className="canvas-edge-hit"
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  style={{
                    pointerEvents: edgeInteractive ? "stroke" : "none",
                    cursor: edgeInteractive ? "pointer" : undefined,
                  }}
                  onPointerDown={(e) => {
                    if (!edgeInteractive) return;
                    if (e.pointerType !== "touch" && e.button !== 0) return;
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
              <CanvasStaticNodeBodies
                node={node}
                isEditing={isEditing}
                isMobileViewer={isMobileViewer}
                updateCanvasNodes={updateCanvasNodes}
                onStopEditing={() => setEditingNodeId(null)}
              />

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
                            fontSize: "var(--fs-secondary)",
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
                          {!isMobileViewer && (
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
                          )}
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
                          fontSize: "var(--fs-secondary)",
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
                <CanvasNodeOverlayHandles
                  node={node}
                  onStartResize={startResize}
                  onStartRotate={startRotate}
                  onSpawnConnectedNode={spawnConnectedNode}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
