import type { AnchorPort, CanvasEdge, CanvasNode, ConnectorRouting } from "../../types/vault.ts";
import type { Point } from "./canvasGeometryTypes.ts";

export function getPortPoint(node: CanvasNode, port: Exclude<AnchorPort, "auto">): Point {
  switch (port) {
    case "top":
      return { x: node.x + node.w / 2, y: node.y };
    case "right":
      return { x: node.x + node.w, y: node.y + node.h / 2 };
    case "bottom":
      return { x: node.x + node.w / 2, y: node.y + node.h };
    case "left":
      return { x: node.x, y: node.y + node.h / 2 };
  }
}

export function resolvePorts(
  fromNode: CanvasNode,
  toNode: CanvasNode,
  fromPort: AnchorPort = "auto",
  toPort: AnchorPort = "auto"
): { p1: Point; p2: Point; side1: Exclude<AnchorPort, "auto">; side2: Exclude<AnchorPort, "auto"> } {
  const cx1 = fromNode.x + fromNode.w / 2;
  const cy1 = fromNode.y + fromNode.h / 2;
  const cx2 = toNode.x + toNode.w / 2;
  const cy2 = toNode.y + toNode.h / 2;
  const dx = cx2 - cx1;
  const dy = cy2 - cy1;

  const autoSide1: Exclude<AnchorPort, "auto"> =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  const autoSide2: Exclude<AnchorPort, "auto"> =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";

  const side1 = fromPort === "auto" ? autoSide1 : fromPort;
  const side2 = toPort === "auto" ? autoSide2 : toPort;
  return {
    p1: getPortPoint(fromNode, side1),
    p2: getPortPoint(toNode, side2),
    side1,
    side2,
  };
}

function portNormal(side: Exclude<AnchorPort, "auto">): Point {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "right":
      return { x: 1, y: 0 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
  }
}

export function computeConnectorPath(
  fromNode: CanvasNode,
  toNode: CanvasNode,
  edge: CanvasEdge
): { d: string; labelPos: Point; p1: Point; p2: Point } {
  const routing: ConnectorRouting = edge.routing ?? "curve";
  const { p1, p2, side1, side2 } = resolvePorts(fromNode, toNode, edge.fromPort, edge.toPort);

  if (routing === "straight") {
    return {
      d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      labelPos: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      p1,
      p2,
    };
  }

  if (routing === "elbowed") {
    const pad = 28;
    const n1 = portNormal(side1);
    const n2 = portNormal(side2);
    const s1 = { x: p1.x + n1.x * pad, y: p1.y + n1.y * pad };
    const s2 = { x: p2.x + n2.x * pad, y: p2.y + n2.y * pad };

    const pts: Point[] = [p1, s1];
    const horizontalStart = side1 === "left" || side1 === "right";
    if (horizontalStart) {
      const midX = (s1.x + s2.x) / 2;
      pts.push({ x: midX, y: s1.y }, { x: midX, y: s2.y });
    } else {
      const midY = (s1.y + s2.y) / 2;
      pts.push({ x: s1.x, y: midY }, { x: s2.x, y: midY });
    }
    pts.push(s2, p2);

    const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ");
    const midIdx = Math.floor(pts.length / 2);
    const labelPos = {
      x: (pts[midIdx - 1].x + pts[midIdx].x) / 2,
      y: (pts[midIdx - 1].y + pts[midIdx].y) / 2,
    };
    return { d, labelPos, p1, p2 };
  }

  // Default: smooth cubic Bezier curve
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const ctrl = Math.max(48, Math.min(180, dist * 0.42));
  const n1 = portNormal(side1);
  const n2 = portNormal(side2);
  const c1 = { x: p1.x + n1.x * ctrl, y: p1.y + n1.y * ctrl };
  const c2 = { x: p2.x + n2.x * ctrl, y: p2.y + n2.y * ctrl };

  // Midpoint on cubic Bezier at t = 0.5
  const lx = 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x;
  const ly = 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
    labelPos: { x: lx, y: ly },
    p1,
    p2,
  };
}
