import { useEffect, useRef } from "react";
import type { TesseraItem, Tether, ThemeMode } from "@tessera/core";

interface ConstellationViewProps {
  items: TesseraItem[];
  tethers: Tether[];
  theme: ThemeMode;
  onSelectItem: (id: string) => void;
}

const CONSTELLATION_MAX = 400;

export function ConstellationView({ items, tethers, theme, onSelectItem }: ConstellationViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onSelectRef = useRef(onSelectItem);
  onSelectRef.current = onSelectItem;
  const positionsRef = useRef<Map<string, { x: number; y: number; vx: number; vy: number }>>(new Map());

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let w = container.clientWidth || 900;
    let h = container.clientHeight || 600;
    let dpr = window.devicePixelRatio || 1;
    const syncCanvasSize = () => {
      w = container.clientWidth || 900;
      h = container.clientHeight || 600;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    };
    syncCanvasSize();

    // The layout is an O(n^2) force simulation: cap to the most recently updated items
    // (15k tasks blocked the UI for 11 s).
    const visible = items.length > CONSTELLATION_MAX
      ? [...items].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CONSTELLATION_MAX)
      : items;
    const nodes = visible.map((item, idx) => {
      const saved = positionsRef.current.get(item.id);
      if (saved) {
        return { item, x: saved.x, y: saved.y, vx: saved.vx, vy: saved.vy };
      }
      const ang = (idx / Math.max(1, visible.length)) * Math.PI * 2;
      const rad = Math.min(w, h) * (idx % 2 === 0 ? 0.34 : 0.21);
      return {
        item,
        x: w / 2 + Math.cos(ang) * rad,
        y: h / 2 + Math.sin(ang) * rad,
        vx: 0,
        vy: 0
      };
    });
    const nodeMap = new Map(nodes.map((n) => [n.item.id, n]));
    const liveTethers = tethers.filter((t) => !t.deletedAt);

    let dragged: (typeof nodes)[number] | null = null;
    let dragPointerId: number | null = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let moved = false;
    let rafId = 0;
    let running = false;
    let frames = 0;

    const clampCoord = (val: number, maxSize: number) => {
      const pad = Math.min(48, Math.max(16, maxSize * 0.15));
      return Math.max(pad, Math.min(Math.max(pad, maxSize - pad), val));
    };

    const clampNodesToBounds = () => {
      for (const n of nodes) {
        n.x = clampCoord(n.x, w);
        n.y = clampCoord(n.y, h);
      }
    };
    clampNodesToBounds();

    const drawFrame = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Shared tag dotted lines
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = theme === "warm" ? "rgba(104,94,82,0.22)" : "rgba(148,163,184,0.22)";
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!;
          const b = nodes[j]!;
          if (a.item.tags.some((t) => b.item.tags.includes(t))) {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // Manual tethers
      ctx.strokeStyle = theme === "warm" ? "rgba(217,119,54,0.75)" : "rgba(96,165,250,0.75)";
      ctx.lineWidth = 2;
      liveTethers.forEach((t) => {
        const a = nodeMap.get(t.from);
        const b = nodeMap.get(t.to);
        if (!a || !b) return;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      });

      const vColors: Record<string, string> = {
        spark: "#d97706",
        active: "#0284c7",
        crystallized: "#059669",
        patina: "#8b7e6d"
      };
      const isNarrowViewport = window.matchMedia("(max-width: 640px)").matches;
      const labelSize = isNarrowViewport ? 14 : 12;
      nodes.forEach((n) => {
        const col = vColors[n.item.vitality] ?? "#0284c7";
        ctx.beginPath();
        ctx.arc(n.x, n.y, 13, 0, Math.PI * 2);
        ctx.fillStyle = `${col}30`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(n.x, n.y, 9, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.fillStyle = theme === "warm" ? "#0f172a" : "#f1f5f9";
        ctx.font = `500 ${labelSize}px "Inter Variable", "Inter", sans-serif`;
        ctx.textAlign = "center";
        const label = n.item.title.length > 22 ? `${n.item.title.slice(0, 21)}…` : n.item.title;
        ctx.fillText(label, n.x, n.y + 24);
      });
    };

    const tick = () => {
      const cx = w / 2;
      const cy = h / 2;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        a.vx += (cx - a.x) * 0.002;
        a.vy += (cy - a.y) * 0.002;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy + 140;
          const d = Math.sqrt(d2);
          const f = 2400 / d2;
          a.vx -= (dx / d) * f;
          a.vy -= (dy / d) * f;
          b.vx += (dx / d) * f;
          b.vy += (dy / d) * f;
        }
      }

      liveTethers.forEach((t) => {
        const a = nodeMap.get(t.from);
        const b = nodeMap.get(t.to);
        if (!a || !b) return;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const pull = (d - 140) * 0.012;
        a.vx += (dx / d) * pull;
        a.vy += (dy / d) * pull;
        b.vx -= (dx / d) * pull;
        b.vy -= (dy / d) * pull;
      });

      let maxSpeed = 0;
      nodes.forEach((n) => {
        if (n !== dragged) {
          n.vx *= 0.84;
          n.vy *= 0.84;
          n.x = clampCoord(n.x + n.vx, w);
          n.y = clampCoord(n.y + n.vy, h);
          maxSpeed = Math.max(maxSpeed, Math.hypot(n.vx, n.vy));
        }
      });

      drawFrame();
      frames += 1;

      // Sleep cleanly once layout settles (zero idle CPU/GPU loop)
      if (!dragged && (maxSpeed < 0.06 && frames > 18 || frames > 240)) {
        running = false;
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    const wakeSimulation = (resetFrames = true) => {
      if (resetFrames) frames = 0;
      if (!running) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    const onDown = (e: PointerEvent) => {
      if ((e.pointerType === "mouse" && e.button !== 0) || dragged) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const hit = nodes.find((n) => Math.hypot(n.x - x, n.y - y) <= 20) ?? null;
      if (!hit) return;
      dragged = hit;
      dragPointerId = e.pointerId;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      moved = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragged || e.pointerId !== dragPointerId) return;
      if (!moved && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) <= 5) return;
      const r = canvas.getBoundingClientRect();
      dragged.x = clampCoord(e.clientX - r.left, w);
      dragged.y = clampCoord(e.clientY - r.top, h);
      dragged.vx = 0;
      dragged.vy = 0;
      moved = true;
      wakeSimulation();
    };
    const onUp = (e: PointerEvent) => {
      if (!dragged || e.pointerId !== dragPointerId) return;
      const targetId = dragged.item.id;
      const wasClick = !moved;
      dragged = null;
      dragPointerId = null;
      moved = false;
      if (wasClick) onSelectRef.current(targetId);
    };
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId !== dragPointerId) return;
      dragged = null;
      dragPointerId = null;
      moved = false;
    };

    const observer = new ResizeObserver(() => {
      syncCanvasSize();
      clampNodesToBounds();
      drawFrame();
      wakeSimulation();
    });
    observer.observe(container);

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    wakeSimulation();

    return () => {
      const nextPositions = new Map<string, { x: number; y: number; vx: number; vy: number }>();
      for (const n of nodes) {
        nextPositions.set(n.item.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy });
      }
      positionsRef.current = nextPositions;
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [items, tethers, theme]);

  return (
    <div ref={containerRef} style={{ width: "100%", height: "100%", position: "relative" }}>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block", touchAction: "none" }} />
      <div className="constellation-hint">
        Drag nodes to pull · Tap any node to open in Zen Sheet{items.length > CONSTELLATION_MAX ? ` · showing the ${CONSTELLATION_MAX} most recent of ${items.length}` : ""}
      </div>
    </div>
  );
}
