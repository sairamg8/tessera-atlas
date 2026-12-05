import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { TesseraItem } from "@tessera/core";

interface DeskCameraOptions {
  viewportRef: RefObject<HTMLDivElement | null>;
  scopedItems: TesseraItem[];
  allItems: TesseraItem[];
  cancelCardDragRef: RefObject<(() => void) | null>;
  cancelTetherDragRef?: RefObject<(() => void) | null>;
}

export function useDeskCamera({ viewportRef, scopedItems, allItems, cancelCardDragRef, cancelTetherDragRef }: DeskCameraOptions) {
  const [pan, setPan] = useState({ x: 48, y: 78 });
  const [zoom, setZoom] = useState(0.88);
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchPrevRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const panPrevRef = useRef<{ x: number; y: number } | null>(null);
  const clampPan = useCallback(
    (nx: number, ny: number, nz: number) => {
      const vw = viewportRef.current?.clientWidth || 1000;
      const vh = viewportRef.current?.clientHeight || 650;
      const list = scopedItems.length ? scopedItems : allItems;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      list.forEach((c) => {
        minX = Math.min(minX, c.x);
        minY = Math.min(minY, c.y);
        maxX = Math.max(maxX, c.x + 280);
        maxY = Math.max(maxY, c.y + 210);
      });
      if (!Number.isFinite(minX)) return { x: nx, y: ny };

      const cw = (maxX - minX) * nz;
      const ch = (maxY - minY) * nz;
      const keepX = Math.min(cw * 0.45, Math.max(180, vw * 0.35));
      const keepY = Math.min(ch * 0.45, Math.max(150, vh * 0.32));

      let minPanX = cw <= vw - 64 ? 32 - minX * nz : keepX - maxX * nz;
      let maxPanX = cw <= vw - 64 ? vw - 32 - maxX * nz : vw - keepX - minX * nz;
      let minPanY = ch <= vh - 96 ? 68 - minY * nz : 68 + keepY - maxY * nz;
      let maxPanY = ch <= vh - 96 ? vh - 48 - maxY * nz : vh - keepY - minY * nz;

      if (minPanX > maxPanX) minPanX = maxPanX = (minPanX + maxPanX) / 2;
      if (minPanY > maxPanY) minPanY = maxPanY = (minPanY + maxPanY) / 2;
      return {
        x: Math.min(maxPanX, Math.max(minPanX, nx)),
        y: Math.min(maxPanY, Math.max(minPanY, ny))
      };
    },
    [scopedItems, allItems]
  );

  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const mx = cx ?? (rect?.width || 900) / 2;
      const my = cy ?? (rect?.height || 600) / 2;
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const nextZoom = Math.min(1.8, Math.max(0.35, curZoom * factor));
      const ratio = nextZoom / curZoom;
      const clamped = clampPan(mx - (mx - curPan.x) * ratio, my - (my - curPan.y) * ratio, nextZoom);
      zoomRef.current = nextZoom;
      panRef.current = clamped;
      setZoom(nextZoom);
      setPan(clamped);
    },
    [clampPan, viewportRef]
  );

  const fitAll = useCallback(() => {
    const list = scopedItems;
    if (!list.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    list.forEach((c) => {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x + 280);
      maxY = Math.max(maxY, c.y + 200);
    });
    const vw = viewportRef.current?.clientWidth || 1000;
    const vh = viewportRef.current?.clientHeight || 650;
    const nz = Math.min(1.1, Math.max(0.4, Math.min((vw - 160) / Math.max(220, maxX - minX), (vh - 180) / Math.max(200, maxY - minY))));
    const clamped = clampPan((vw - (maxX - minX) * nz) / 2 - minX * nz, (vh - (maxY - minY) * nz) / 2 - minY * nz, nz);
    setZoom(nz);
    setPan(clamped);
  }, [scopedItems, clampPan]);

  useEffect(() => {
    const onResize = () => setPan((p) => clampPan(p.x, p.y, zoomRef.current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampPan]);

  const computePinchMetrics = useCallback(() => {
    const pts = Array.from(activePointersRef.current.values());
    if (pts.length < 2) return null;
    const rect = viewportRef.current?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    const p1 = pts[0]!;
    const p2 = pts[1]!;
    return {
      dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      midX: (p1.x + p2.x) / 2 - left,
      midY: (p1.y + p2.y) / 2 - top
    };
  }, []);

  useEffect(() => {
    const resetInteractions = () => {
      activePointersRef.current.clear();
      pinchPrevRef.current = null;
      panPrevRef.current = null;
    };

    const onWinMove = (mv: PointerEvent) => {
      if (!activePointersRef.current.has(mv.pointerId)) return;
      if (mv.pointerType === "mouse" && mv.buttons === 0) {
        resetInteractions();
        return;
      }
      activePointersRef.current.set(mv.pointerId, { x: mv.clientX, y: mv.clientY });

      if (activePointersRef.current.size >= 2) {
        const cur = computePinchMetrics();
        const prev = pinchPrevRef.current;
        if (cur && prev) {
          const curZoom = zoomRef.current;
          const nextZoom = Math.min(1.8, Math.max(0.35, curZoom * (cur.dist / prev.dist)));
          const ratio = nextZoom / curZoom;
          const clamped = clampPan(
            cur.midX - (prev.midX - panRef.current.x) * ratio,
            cur.midY - (prev.midY - panRef.current.y) * ratio,
            nextZoom
          );
          zoomRef.current = nextZoom;
          panRef.current = clamped;
          setZoom(nextZoom);
          setPan(clamped);
        }
        pinchPrevRef.current = cur;
        return;
      }

      if (activePointersRef.current.size === 1 && panPrevRef.current) {
        const dx = mv.clientX - panPrevRef.current.x;
        const dy = mv.clientY - panPrevRef.current.y;
        panPrevRef.current = { x: mv.clientX, y: mv.clientY };
        const clamped = clampPan(panRef.current.x + dx, panRef.current.y + dy, zoomRef.current);
        panRef.current = clamped;
        setPan(clamped);
      }
    };

    const onWinUp = (up: PointerEvent) => {
      if (!activePointersRef.current.has(up.pointerId)) return;
      activePointersRef.current.delete(up.pointerId);
      if (activePointersRef.current.size >= 2) {
        pinchPrevRef.current = computePinchMetrics();
        panPrevRef.current = null;
      } else if (activePointersRef.current.size === 1) {
        pinchPrevRef.current = null;
        const remaining = Array.from(activePointersRef.current.values())[0]!;
        panPrevRef.current = { x: remaining.x, y: remaining.y };
      } else {
        pinchPrevRef.current = null;
        panPrevRef.current = null;
      }
    };

    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinUp);
    window.addEventListener("blur", resetInteractions);
    window.addEventListener("contextmenu", resetInteractions);
    return () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinUp);
      window.removeEventListener("blur", resetInteractions);
      window.removeEventListener("contextmenu", resetInteractions);
    };
  }, [clampPan, computePinchMetrics]);

  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest(".desk-tabs-bar, .desk-hud, button, input, select, a, label")) return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2) {
      cancelCardDragRef.current?.();
      cancelCardDragRef.current = null;
      cancelTetherDragRef?.current?.();
      if (cancelTetherDragRef) cancelTetherDragRef.current = null;
      panPrevRef.current = null;
      pinchPrevRef.current = computePinchMetrics();
    } else if (!target.closest(".desk-card")) {
      panPrevRef.current = { x: e.clientX, y: e.clientY };
    } else {
      panPrevRef.current = null;
    }
  };


  return { pan, panRef, zoom, zoomRef, activePointersRef, zoomAt, fitAll, handleViewportPointerDownCapture };
}
