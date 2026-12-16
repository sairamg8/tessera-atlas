import type { PositionedNode } from "./graphLayout";

interface PaintArgs {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  positioned: PositionedNode[];
  edges: Array<[string, string]>;
  view: { scale: number; tx: number; ty: number };
  theme: string;
  activeNoteId: string;
  hoveredId: string | null;
}

/** Paints edges and nodes (theme-aware) onto an already cleared, DPR-scaled canvas context. */
export function paintGraph({ ctx, canvas, positioned, edges, view, theme, activeNoteId, hoveredId }: PaintArgs): void {
  const posById = new Map(positioned.map((p) => [p.id, p]));
  const styleTarget =
    (canvas.closest("[data-atlas-theme]") as HTMLElement | null) ??
    document.documentElement;
  const cs = getComputedStyle(styleTarget);
  const isDarkTheme =
    theme === "dark" ||
    theme === "comfort-dark" ||
    styleTarget.getAttribute("data-atlas-theme") === "obsidian";
  const fg = cs.getPropertyValue("--text-primary").trim() || (isDarkTheme ? "#f1f5f9" : "#0f172a");
  const muted = cs.getPropertyValue("--text-muted").trim() || (isDarkTheme ? "#94a3b8" : "#64748b");
  const accent = cs.getPropertyValue("--accent").trim() || (isDarkTheme ? "#60a5fa" : "#4f46e5");
  const border = cs.getPropertyValue("--border-strong").trim() || (isDarkTheme ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.2)");
  const statusOk = cs.getPropertyValue("--status-ok").trim() || (isDarkTheme ? "#10b981" : "#059669");
  const statusInfo = cs.getPropertyValue("--status-info").trim() || (isDarkTheme ? "#38bdf8" : "#0284c7");
  const statusWarn = cs.getPropertyValue("--status-warn").trim() || (isDarkTheme ? "#f59e0b" : "#d97706");

  const degreeById = new Map<string, number>();
  for (const [srcId, dstId] of edges) {
    degreeById.set(srcId, (degreeById.get(srcId) ?? 0) + 1);
    degreeById.set(dstId, (degreeById.get(dstId) ?? 0) + 1);
  }

  const { scale, tx, ty } = view;
  ctx.save();
  ctx.translate(tx, ty);
  ctx.scale(scale, scale);

  // Draw edges (highlight edges connected to hovered node)
  for (const [srcId, dstId] of edges) {
    const srcPos = posById.get(srcId);
    const dstPos = posById.get(dstId);
    if (!srcPos || !dstPos) continue;
    const isHighlighted = Boolean(hoveredId && (srcId === hoveredId || dstId === hoveredId));
    ctx.strokeStyle = isHighlighted ? accent : border;
    ctx.lineWidth = (isHighlighted ? 2.2 : 1.4) / Math.max(0.5, scale);
    ctx.beginPath();
    ctx.moveTo(srcPos.x, srcPos.y);
    ctx.lineTo(dstPos.x, dstPos.y);
    ctx.stroke();
  }

  // Draw nodes with semantic degree/active colors
  for (const p of positioned) {
    const active = p.id === activeNoteId;
    const hovered = p.id === hoveredId;
    const deg = degreeById.get(p.id) ?? 0;
    const nodeColor =
      hovered || active
        ? accent
        : deg >= 2
        ? statusOk
        : deg === 1
        ? statusInfo
        : statusWarn || muted;
    const radius = hovered ? 11 : active ? 10 : deg >= 2 ? 8.5 : 7;

    if (hovered || active) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius + 5, 0, Math.PI * 2);
      ctx.fillStyle = isDarkTheme ? "rgba(96, 165, 250, 0.22)" : "rgba(79, 70, 229, 0.16)";
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = nodeColor;
    ctx.fill();

    ctx.font = `${hovered || active ? "600" : "500"} 12.5px Inter, -apple-system, sans-serif`;
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.fillText(p.title || "Untitled", p.x, p.y + 24);
  }
  ctx.restore();
}
