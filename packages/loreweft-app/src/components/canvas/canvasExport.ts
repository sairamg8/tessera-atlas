import { sanitizeFilename } from "../../lib/markdown";
import type { CanvasBoard, CanvasEdge, CanvasNode, VaultNote } from "../../types/vault";
import { computeBounds, computeConnectorPath } from "./canvasGeometry";

export function exportCanvasToJsonFile(
  activeBoard: CanvasBoard | undefined,
  canvasNodes: CanvasNode[],
  canvasEdges: CanvasEdge[],
  notes: VaultNote[]
): void {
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
}

export function buildCanvasSvgString(
  canvasNodes: CanvasNode[],
  sortedNodes: CanvasNode[],
  canvasEdges: CanvasEdge[],
  notes: VaultNote[]
): string {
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
}

export function exportCanvasToSvgFile(
  canvasNodes: CanvasNode[],
  sortedNodes: CanvasNode[],
  canvasEdges: CanvasEdge[],
  notes: VaultNote[]
): void {
  const svg = buildCanvasSvgString(canvasNodes, sortedNodes, canvasEdges, notes);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "loreweft-canvas.svg";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function exportCanvasToPngFile(
  canvasNodes: CanvasNode[],
  sortedNodes: CanvasNode[],
  canvasEdges: CanvasEdge[],
  notes: VaultNote[]
): void {
  const svg = buildCanvasSvgString(canvasNodes, sortedNodes, canvasEdges, notes);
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
}
