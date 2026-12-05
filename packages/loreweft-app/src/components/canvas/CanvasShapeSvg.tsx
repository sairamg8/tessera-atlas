import { useEffect, useMemo, useRef } from "react";
import rough from "roughjs";
import { getStroke } from "perfect-freehand";
import type { CanvasNode } from "../../types/vault";
import { strokeToSvgPath } from "./canvasGeometry";

interface CanvasShapeSvgProps {
  node: CanvasNode;
}

function hashSeed(id: string): number {
  let h = 1;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 2147483647;
  return Math.max(1, h);
}

export function CanvasShapeSvg({ node }: CanvasShapeSvgProps) {
  const roughRef = useRef<SVGGElement>(null);
  const kind = node.shapeKind ?? "roundedRect";
  const style = node.renderStyle ?? "general";
  const fill = node.fillColor ?? "var(--bg-surface)";
  const stroke = node.strokeStyle === "none" ? "none" : (node.strokeColor ?? "var(--accent)");
  const strokeWidth = node.strokeWidth ?? 2;
  const dash = node.strokeStyle === "dashed" ? "8 6" : undefined;

  const pad = 4;
  const w = Math.max(20, node.w - pad * 2);
  const h = Math.max(20, node.h - pad * 2);

  useEffect(() => {
    const g = roughRef.current;
    if (!g) return;
    g.innerHTML = "";
    if (style !== "scribbled") return;

    const svgEl = g.ownerSVGElement;
    if (!svgEl) return;

    const computed = getComputedStyle(svgEl);
    const resolveCss = (val: string) => {
      if (!val.includes("var(") && !val.includes("color-mix(")) return val;
      const expanded = val.replace(
        /var\((--[^,)]+)(?:,\s*([^)]+))?\)/g,
        (_, name: string, fallback?: string) =>
          computed.getPropertyValue(name.trim()).trim() || fallback?.trim() || "#4aa38b"
      );
      if (!expanded.includes("color-mix(")) return expanded;
      if (typeof document !== "undefined" && svgEl.parentElement) {
        const probe = document.createElement("span");
        probe.style.display = "none";
        probe.style.color = expanded;
        svgEl.parentElement.appendChild(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        if (resolved) return resolved;
      }
      return "#4aa38b";
    };

    const rc = rough.svg(svgEl);
    const opts = {
      seed: hashSeed(node.id),
      roughness: 1.6,
      bowing: 1.3,
      stroke: stroke === "none" ? "transparent" : resolveCss(stroke),
      strokeWidth,
      fill: fill === "transparent" ? undefined : resolveCss(fill),
      fillStyle: "hachure" as const,
      hachureGap: 7,
      strokeLineDash: node.strokeStyle === "dashed" ? [8, 6] : undefined,
    };

    let drawn: SVGElement;
    if (kind === "ellipse") {
      drawn = rc.ellipse(pad + w / 2, pad + h / 2, w, h, opts);
    } else if (kind === "diamond") {
      drawn = rc.polygon(
        [
          [pad + w / 2, pad],
          [pad + w, pad + h / 2],
          [pad + w / 2, pad + h],
          [pad, pad + h / 2],
        ],
        opts
      );
    } else if (kind === "triangle") {
      drawn = rc.polygon(
        [
          [pad + w / 2, pad],
          [pad + w, pad + h],
          [pad, pad + h],
        ],
        opts
      );
    } else {
      drawn = rc.rectangle(pad, pad, w, h, opts);
    }
    g.appendChild(drawn);
  }, [style, kind, fill, stroke, strokeWidth, node.strokeStyle, node.id, w, h]);

  return (
    <svg
      width={node.w}
      height={node.h}
      viewBox={`0 0 ${node.w} ${node.h}`}
      style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
    >
      {style === "scribbled" ? (
        <g ref={roughRef} />
      ) : (
        <>
          {kind === "rect" && (
            <rect
              x={pad}
              y={pad}
              width={w}
              height={h}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
            />
          )}
          {kind === "roundedRect" && (
            <rect
              x={pad}
              y={pad}
              width={w}
              height={h}
              rx={14}
              ry={14}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
            />
          )}
          {kind === "ellipse" && (
            <ellipse
              cx={pad + w / 2}
              cy={pad + h / 2}
              rx={w / 2}
              ry={h / 2}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
            />
          )}
          {kind === "diamond" && (
            <polygon
              points={`${pad + w / 2},${pad} ${pad + w},${pad + h / 2} ${pad + w / 2},${pad + h} ${pad},${pad + h / 2}`}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
            />
          )}
          {kind === "triangle" && (
            <polygon
              points={`${pad + w / 2},${pad} ${pad + w},${pad + h} ${pad},${pad + h}`}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
            />
          )}
        </>
      )}
    </svg>
  );
}

interface FreehandStrokeSvgProps {
  node: CanvasNode;
}

export function FreehandStrokeSvg({ node }: FreehandStrokeSvgProps) {
  const isHighlighter = node.strokeKind === "highlighter";
  const pathD = useMemo(() => {
    const pts = node.points ?? [];
    if (pts.length < 2) return "";
    const outline = getStroke(
      pts.map(([x, y, p]) => [x, y, p ?? 0.5]),
      {
      size: node.strokeWidth ?? (isHighlighter ? 22 : 4.5),
      thinning: isHighlighter ? 0.05 : 0.45,
      smoothing: 0.55,
      streamline: 0.55,
      simulatePressure: true,
    });
    return strokeToSvgPath(pts, outline);
  }, [node.points, node.strokeWidth, isHighlighter]);

  return (
    <svg
      width={Math.max(10, node.w)}
      height={Math.max(10, node.h)}
      viewBox={`0 0 ${Math.max(10, node.w)} ${Math.max(10, node.h)}`}
      style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
    >
      <path
        d={pathD}
        fill={node.strokeColor ?? (isHighlighter ? "#eab308" : "var(--text-primary)")}
        fillOpacity={isHighlighter ? 0.34 : 0.95}
      />
    </svg>
  );
}
