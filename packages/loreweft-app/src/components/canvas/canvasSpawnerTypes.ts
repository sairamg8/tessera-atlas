import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  RenderStyle,
  VaultAttachment,
  WorkspaceRecord,
} from "../../types/vault";

export interface UseCanvasMediaAndSpawnersArgs {
  viewportRef: RefObject<HTMLDivElement | null>;
  mediaInputRef: RefObject<HTMLInputElement | null>;
  pan: { x: number; y: number };
  zoom: number;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  canvasNodes: CanvasNode[];
  renderStyle: RenderStyle;
  connectorRouting: ConnectorRouting;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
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
  uploadAttachmentFile: (file: File) => Promise<VaultAttachment>;
  importDesktopAttachments: (kind?: "all" | "image" | "pdf" | "audio") => Promise<VaultAttachment[]>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeId: Dispatch<SetStateAction<string | null>>;
  setEditingNodeId: Dispatch<SetStateAction<string | null>>;
  showCanvasToast: (msg: string) => void;
}
