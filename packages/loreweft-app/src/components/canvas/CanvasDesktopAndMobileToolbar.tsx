import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type {
  CanvasBoard,
  CanvasNode,
  ConnectorRouting,
  RenderStyle,
  ShapeKind,
  VaultNote,
} from "../../types/vault";
import { findFreeCanvasSpot } from "./canvasGeometry";
import { CanvasToolDock, type CanvasTool } from "./CanvasToolDock";
import { MobileCanvasHeader } from "./MobileCanvasHeader";
import { visibleCanvasBoards } from "../../store/slices/noteWhiteboardLifecycle";

interface CanvasDesktopAndMobileToolbarProps {
  presentSlideIdx: number | null;
  isMobileViewer: boolean;
  canvasBoards: CanvasBoard[];
  activeCanvasBoardId: string;
  canvasNodes: CanvasNode[];
  frames: CanvasNode[];
  notes: VaultNote[];
  zoom: number;
  tool: CanvasTool;
  shapeKind: ShapeKind;
  renderStyle: RenderStyle;
  connectorRouting: ConnectorRouting;
  penColor: string;
  penWidth: number;
  canUndo: boolean;
  canRedo: boolean;
  mediaInputRef: RefObject<HTMLInputElement | null>;
  canvasToast: string | null;
  userInteractedBoardRef: MutableRefObject<boolean>;
  setTool: Dispatch<SetStateAction<CanvasTool>>;
  setShapeKind: Dispatch<SetStateAction<ShapeKind>>;
  setRenderStyle: Dispatch<SetStateAction<RenderStyle>>;
  setConnectorRouting: Dispatch<SetStateAction<ConnectorRouting>>;
  setPenColor: Dispatch<SetStateAction<string>>;
  setPenWidth: Dispatch<SetStateAction<number>>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeId: Dispatch<SetStateAction<string | null>>;
  setEditingNodeId: Dispatch<SetStateAction<string | null>>;
  setConnectFromId: Dispatch<SetStateAction<string | null>>;
  setPresentSlideIdx: Dispatch<SetStateAction<number | null>>;
  switchCanvasBoard: (id: string) => void;
  createCanvasBoard: (name: string) => void;
  renameCanvasBoard: (id: string, name: string) => void;
  deleteCanvasBoard: (id: string) => void;
  fitNodesInView: (targetNodes: CanvasNode[], pad?: number) => boolean;
  zoomAtPoint: (nextZoomRaw: number, clientX?: number, clientY?: number) => void;
  undoCanvas: () => void;
  redoCanvas: () => void;
  addNoteCard: (noteId: string, pos?: { x: number; y: number }) => string;
  addStickyNode: (pos?: { x: number; y: number }) => string;
  addCanvasNode: (node: Omit<CanvasNode, "id">) => string;
  viewportCenterWorld: () => { x: number; y: number };
  ensureSpotVisible: (x: number, y: number, w: number, h: number) => void;
  spawnMindmap: () => void;
  exportJsonCanvas: () => void;
  exportSvg: () => void;
  exportPng: () => void;
  handleImportMedia: () => Promise<void>;
  placeFilesOnCanvas: (files: File[], worldAnchor?: { x: number; y: number }) => Promise<void>;
}

export function CanvasDesktopAndMobileToolbar({
  presentSlideIdx,
  isMobileViewer,
  canvasBoards,
  activeCanvasBoardId,
  canvasNodes,
  frames,
  notes,
  zoom,
  tool,
  shapeKind,
  renderStyle,
  connectorRouting,
  penColor,
  penWidth,
  canUndo,
  canRedo,
  mediaInputRef,
  canvasToast,
  userInteractedBoardRef,
  setTool,
  setShapeKind,
  setRenderStyle,
  setConnectorRouting,
  setPenColor,
  setPenWidth,
  setSelectedNodeIds,
  setSelectedEdgeId,
  setEditingNodeId,
  setConnectFromId,
  setPresentSlideIdx,
  switchCanvasBoard,
  createCanvasBoard,
  renameCanvasBoard,
  deleteCanvasBoard,
  fitNodesInView,
  zoomAtPoint,
  undoCanvas,
  redoCanvas,
  addNoteCard,
  addStickyNode,
  addCanvasNode,
  viewportCenterWorld,
  ensureSpotVisible,
  spawnMindmap,
  exportJsonCanvas,
  exportSvg,
  exportPng,
  handleImportMedia,
  placeFilesOnCanvas,
}: CanvasDesktopAndMobileToolbarProps) {
  // A note's whiteboard is hidden while its note is in Trash.
  const pickerBoards = visibleCanvasBoards(canvasBoards, notes);
  const handleSwitchBoard = (id: string) => {
    switchCanvasBoard(id);
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setConnectFromId(null);
    setPresentSlideIdx(null);
  };

  return (
    <>
      {presentSlideIdx === null && isMobileViewer && (
        <MobileCanvasHeader
          boards={pickerBoards}
          activeBoardId={activeCanvasBoardId}
          zoom={zoom}
          hasFrames={frames.length > 0}
          onSwitchBoard={handleSwitchBoard}
          onFitScreen={() => {
            userInteractedBoardRef.current = true;
            fitNodesInView(canvasNodes, 36);
          }}
          onResetZoom={() => {
            userInteractedBoardRef.current = true;
            zoomAtPoint(1);
          }}
          onStartPresentation={() => setPresentSlideIdx(0)}
        />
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
          canUndo={canUndo}
          canRedo={canRedo}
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
              : findFreeCanvasSpot(canvasNodes, w, h, viewportCenterWorld(), {
                  gap: 60,
                  includeFrames: true,
                });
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
          boards={pickerBoards}
          activeBoardId={activeCanvasBoardId}
          onSwitchBoard={handleSwitchBoard}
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
    </>
  );
}
