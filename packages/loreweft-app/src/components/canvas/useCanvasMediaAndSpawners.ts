import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { getAttachmentKind } from "../../lib/assetResolver";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../../lib/nativeVault";
import { useVaultStore } from "../../store/useVaultStore";
import type {
  CanvasNode,
  ConnectorMarker,
  ConnectorRouting,
  RenderStyle,
  VaultAttachment,
  WorkspaceRecord,
} from "../../types/vault";
import { findFreeCanvasSpot } from "./canvasGeometry";

interface UseCanvasMediaAndSpawnersArgs {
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

export function useCanvasMediaAndSpawners({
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
}: UseCanvasMediaAndSpawnersArgs) {
  const viewportCenterWorld = useCallback(() => {
    const vp = viewportRef.current?.getBoundingClientRect();
    if (!vp) return { x: 240, y: 200 };
    return {
      x: Math.round((vp.width / 2 - pan.x) / zoom),
      y: Math.round((vp.height / 2 - pan.y) / zoom),
    };
  }, [viewportRef, pan, zoom]);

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
    [viewportRef, pan, zoom, setPan]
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
    [
      canvasNodes,
      addCanvasNode,
      addCanvasEdge,
      connectorRouting,
      renderStyle,
      ensureSpotVisible,
      setSelectedNodeIds,
      setSelectedEdgeId,
      setEditingNodeId,
    ]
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
  }, [
    canvasNodes,
    viewportCenterWorld,
    addCanvasNode,
    addCanvasEdge,
    renderStyle,
    ensureSpotVisible,
    setSelectedNodeIds,
  ]);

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
            ? {
                x: Math.round(worldAnchor.x - w / 2 + offset),
                y: Math.round(worldAnchor.y - h / 2 + offset),
              }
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
    [uploadAttachmentFile, viewportCenterWorld, addCanvasNode, showCanvasToast, setSelectedNodeIds]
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
  }, [
    workspaces,
    activeWorkspaceId,
    importDesktopAttachments,
    viewportCenterWorld,
    addCanvasNode,
    showCanvasToast,
    mediaInputRef,
    setSelectedNodeIds,
  ]);

  return {
    viewportCenterWorld,
    ensureSpotVisible,
    spawnConnectedNode,
    spawnMindmap,
    placeFilesOnCanvas,
    handleImportMedia,
  };
}
