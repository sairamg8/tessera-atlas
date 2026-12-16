import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type { CanvasNode, ConnectorRouting, ShapeKind } from "../../types/vault";
import type { CanvasTool } from "./CanvasToolDock";

export interface UseCanvasKeyboardArgs {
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
