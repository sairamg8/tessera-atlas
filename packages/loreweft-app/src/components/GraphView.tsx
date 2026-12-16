import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { extractWikilinks } from "../lib/markdown";
import { useVaultStore } from "../store/useVaultStore";
import { layoutGraphNodes, type PositionedNode } from "./graph/graphLayout";
import { paintGraph } from "./graph/graphPaint";
import { useGraphPointer } from "./graph/useGraphPointer";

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
  const rafRef = useRef<number | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const ensurePositions = useCallback(
    (width: number, height: number) => {
      nodesRef.current = layoutGraphNodes(liveNotes, nodesRef.current, sizeRef.current, width, height);
      sizeRef.current = { w: width, h: height };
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

    paintGraph({
      ctx,
      canvas,
      positioned: nodesRef.current,
      edges,
      view: viewRef.current,
      theme,
      activeNoteId,
      hoveredId,
    });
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

  const { onPointerDown, onPointerMove, releasePointer, onWheel } = useGraphPointer({
    nodesRef,
    viewRef,
    hoveredId,
    setHoveredId,
    scheduleDraw,
    openNote: (id) => setActiveNote(id, true),
  });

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
