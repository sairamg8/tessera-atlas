import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { extractWikilinks } from "../lib/markdown";
import { useVaultStore } from "../store/useVaultStore";

interface PositionedNode {
  id: string;
  title: string;
  x: number;
  y: number;
}

export function GraphView() {
  const { notes, activeNoteId, theme, setActiveNote } = useVaultStore();
  const liveNotes = useMemo(() => notes.filter((n) => !n.trashedAt), [notes]);
  const edges = useMemo(() => {
    const byLowerTitle = new Map<string, string>();
    for (const n of liveNotes) {
      const key = n.title.trim().toLowerCase();
      if (key && !byLowerTitle.has(key)) byLowerTitle.set(key, n.id);
    }
    const list: Array<[string, string]> = [];
    for (const src of liveNotes) {
      for (const targetTitle of extractWikilinks(src.body)) {
        const dstId = byLowerTitle.get(targetTitle.trim().toLowerCase());
        if (dstId) list.push([src.id, dstId]);
      }
    }
    return list;
  }, [liveNotes]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<PositionedNode[]>([]);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const viewRef = useRef<{ scale: number; tx: number; ty: number }>({ scale: 1, tx: 0, ty: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    scale: number;
    tx: number;
    ty: number;
  } | null>(null);
  const draggingRef = useRef<
    | { kind: "node"; pointerId: number; id: string; startX: number; startY: number; moved: boolean }
    | { kind: "pan"; pointerId: number; startX: number; startY: number; startTx: number; startTy: number }
    | null
  >(null);
  const rafRef = useRef<number | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const ensurePositions = useCallback(
    (width: number, height: number) => {
      const cx = width / 2;
      const cy = height / 2;
      const prevSize = sizeRef.current;
      const scaleX = prevSize.w > 10 ? width / prevSize.w : 1;
      const scaleY = prevSize.h > 10 ? height / prevSize.h : 1;
      sizeRef.current = { w: width, h: height };

      const radius = Math.max(40, Math.min(width, height) * 0.3);
      const existing = new Map(nodesRef.current.map((n) => [n.id, n]));

      nodesRef.current = liveNotes.map((n, idx) => {
        const prev = existing.get(n.id);
        if (prev) {
          return {
            ...prev,
            title: n.title,
            x: liveNotes.length === 1 ? cx : prev.x * scaleX,
            y: liveNotes.length === 1 ? cy : prev.y * scaleY,
          };
        }
        if (liveNotes.length === 1) {
          return { id: n.id, title: n.title, x: cx, y: cy };
        }
        const angle = (idx / Math.max(1, liveNotes.length)) * Math.PI * 2 - Math.PI / 2;
        return {
          id: n.id,
          title: n.title,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
        };
      });
    },
    [liveNotes]
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    ensurePositions(rect.width, rect.height);
    const positioned = nodesRef.current;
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

    const { scale, tx, ty } = viewRef.current;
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
  }, [liveNotes, edges, activeNoteId, theme, hoveredId, ensurePositions]);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      draw();
    });
  }, [draw]);

  useEffect(() => {
    draw();
    const offThemeSync = atlasBus.on("theme-sync", () => scheduleDraw());
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", draw);
      return () => {
        offThemeSync();
        window.removeEventListener("resize", draw);
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }
    const ro = new ResizeObserver(() => scheduleDraw());
    ro.observe(parent);
    return () => {
      offThemeSync();
      ro.disconnect();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [draw, scheduleDraw]);

  const toGraphCoords = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { scale, tx, ty } = viewRef.current;
    return {
      sx,
      sy,
      gx: (sx - tx) / scale,
      gy: (sy - ty) / scale,
    };
  };

  const hitTest = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, gx, gy } = toGraphCoords(e.clientX, e.clientY, e.currentTarget);
    const radius = (e.pointerType === "touch" ? 26 : 18) / Math.max(0.5, viewRef.current.scale);
    let hit: PositionedNode | undefined;
    let bestDist = radius;
    for (const p of nodesRef.current) {
      const d = Math.hypot(p.x - gx, p.y - gy);
      if (d < bestDist) {
        bestDist = d;
        hit = p;
      }
    }
    return { sx, sy, gx, gy, node: hit };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== "touch" && e.button !== 0 && e.button !== 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    activePointersRef.current.set(e.pointerId, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      pinchRef.current = {
        dist,
        midX,
        midY,
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
      };
      draggingRef.current = null;
      return;
    }

    const { sx, sy, node } = hitTest(e);
    if (node) {
      draggingRef.current = {
        kind: "node",
        pointerId: e.pointerId,
        id: node.id,
        startX: sx,
        startY: sy,
        moved: false,
      };
    } else {
      draggingRef.current = {
        kind: "pan",
        pointerId: e.pointerId,
        startX: sx,
        startY: sy,
        startTx: viewRef.current.tx,
        startTy: viewRef.current.ty,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }

    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextScale = Math.min(3, Math.max(0.35, pinchRef.current.scale * (dist / pinchRef.current.dist)));
      const ratio = nextScale / pinchRef.current.scale;
      viewRef.current = {
        scale: nextScale,
        tx: midX - (pinchRef.current.midX - pinchRef.current.tx) * ratio,
        ty: midY - (pinchRef.current.midY - pinchRef.current.ty) * ratio,
      };
      scheduleDraw();
      return;
    }

    const { sx, sy, gx, gy, node } = hitTest(e);
    const drag = draggingRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.kind === "node") {
        if (!drag.moved && Math.hypot(sx - drag.startX, sy - drag.startY) <= 8) {
          return;
        }
        const target = nodesRef.current.find((p) => p.id === drag.id);
        if (target) {
          target.x = gx;
          target.y = gy;
          drag.moved = true;
          scheduleDraw();
        }
      } else {
        viewRef.current.tx = drag.startTx + (sx - drag.startX);
        viewRef.current.ty = drag.startTy + (sy - drag.startY);
        scheduleDraw();
      }
      return;
    }

    const nextHover = node?.id ?? null;
    if (nextHover !== hoveredId) setHoveredId(nextHover);
  };

  const releasePointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    activePointersRef.current.delete(e.pointerId);
    const wasPinching = Boolean(pinchRef.current);
    if (activePointersRef.current.size >= 2 && wasPinching) {
      const pts = Array.from(activePointersRef.current.values());
      pinchRef.current = {
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
      };
    } else if (activePointersRef.current.size === 1 && wasPinching) {
      pinchRef.current = null;
      const [[remId, remPt]] = Array.from(activePointersRef.current.entries());
      draggingRef.current = {
        kind: "pan",
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        startTx: viewRef.current.tx,
        startTy: viewRef.current.ty,
      };
    } else if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const drag = draggingRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (!cancelled && drag.kind === "node" && !drag.moved) {
        setActiveNote(drag.id, true);
      }
      draggingRef.current = null;
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const prev = viewRef.current;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextScale = Math.min(3, Math.max(0.35, prev.scale * factor));
    const ratio = nextScale / prev.scale;
    viewRef.current = {
      scale: nextScale,
      tx: sx - (sx - prev.tx) * ratio,
      ty: sy - (sy - prev.ty) * ratio,
    };
    scheduleDraw();
  };

  return (
    <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => releasePointer(e, false)}
        onPointerCancel={(e) => releasePointer(e, true)}
        onWheel={onWheel}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          cursor: hoveredId ? "pointer" : "default",
          touchAction: "none",
        }}
      />
      {liveNotes.length === 0 ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            padding: 24,
          }}
        >
          <div
            style={{
              padding: "14px 18px",
              borderRadius: 12,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-secondary)",
              fontSize: "var(--fs-secondary)",
              textAlign: "center",
              maxWidth: 320,
            }}
          >
            No live notes to visualize yet. Create a note to see its connections here.
          </div>
        </div>
      ) : (
        <div
          style={{
            position: "absolute",
            top: 14,
            left: 14,
            right: 14,
            maxWidth: "calc(100% - 28px)",
            width: "fit-content",
            padding: "6px 12px",
            borderRadius: 9,
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            fontSize: "var(--text-meta)",
            color: "var(--text-secondary)",
            boxShadow: "var(--shadow-sm)",
            pointerEvents: "none",
          }}
        >
          Pinch/drag to zoom · Tap node to open
        </div>
      )}
    </div>
  );
}
