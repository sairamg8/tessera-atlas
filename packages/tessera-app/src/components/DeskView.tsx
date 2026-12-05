import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ActiveFocusState,
  ClusterZone,
  DeskTab,
  TesseraItem,
  Tether,
  TimeFilter,
  VitalityState,
  Workspace
} from "@tessera/core";
import { formatFocusDisplay } from "@tessera/core";
import { DeskScopeControls } from "./DeskScopeControls";
import { DeskWorld } from "./DeskWorld";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { useDeskCamera } from "../hooks/useDeskCamera";

interface DeskViewProps {
  items: TesseraItem[];
  allItems: TesseraItem[];
  overdueItems?: TesseraItem[];
  onRollOverOverdue?: () => void;
  clusters: ClusterZone[];
  tethers: Tether[];
  workspaces: Workspace[];
  deskTabs: DeskTab[];
  activeDeskTabId: string;
  clusterFilter: string | "all";
  activeFocus: ActiveFocusState | null;
  selectedItemId: string | null;
  deskTimeFilter: TimeFilter;
  vitalityFilter: VitalityState | "all";
  controlsHidden: boolean;
  onSelectDeskTab: (tabId: string) => void;
  onAddDeskTab: () => void;
  onDeleteDeskTab: (tabId: string) => void;
  onChangeDeskTimeFilter: (tf: TimeFilter) => void;
  onChangeVitalityFilter: (v: VitalityState | "all") => void;
  onSelectItem: (id: string) => void;
  onMoveItem: (id: string, x: number, y: number) => void;
  onCreateAtPoint: (x: number, y: number, clusterId: string | null) => void;
  onCreateTether: (fromId: string, toId: string) => void;
  onEditTether: (tether: Tether) => void;
  onStartFocus: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
}

export function DeskView({
  items,
  allItems,
  overdueItems = [],
  onRollOverOverdue,
  clusters,
  tethers,
  workspaces,
  deskTabs,
  activeDeskTabId,
  clusterFilter,
  activeFocus,
  selectedItemId,
  deskTimeFilter,
  vitalityFilter,
  controlsHidden,
  onSelectDeskTab,
  onAddDeskTab,
  onDeleteDeskTab,
  onChangeDeskTimeFilter,
  onChangeVitalityFilter,
  onSelectItem,
  onMoveItem,
  onCreateAtPoint,
  onCreateTether,
  onEditTether,
  onStartFocus,
  onUpdateItem
}: DeskViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const cancelCardDragRef = useRef<(() => void) | null>(null);
  const cancelTetherDragRef = useRef<(() => void) | null>(null);
  const [draftLine, setDraftLine] = useState<string | null>(null);
  // Local transient drag offset avoids writing localStorage on every pointermove frame
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const didDragRef = useRef(false);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);

  const workspaceClusterIds = useMemo(() => new Set(clusters.map((c) => c.id)), [clusters]);
  const visibleTabs = useMemo(
    () => deskTabs.filter((t) => !t.deletedAt && (t.clusterId === "all" || workspaceClusterIds.has(t.clusterId))),
    [deskTabs, workspaceClusterIds]
  );
  const activeTab = visibleTabs.find((t) => t.id === activeDeskTabId) ?? visibleTabs[0];
  const effectiveClusterFilter =
    clusterFilter !== "all" && workspaceClusterIds.has(clusterFilter) ? clusterFilter : "all";

  const scopedItems = useMemo(() => {
    if (effectiveClusterFilter === "all") return items;
    return items.filter((i) => i.clusterId === effectiveClusterFilter);
  }, [items, effectiveClusterFilter]);

  const scopedClusters = useMemo(() => {
    if (effectiveClusterFilter === "all") return clusters;
    return clusters.filter((c) => c.id === effectiveClusterFilter);
  }, [clusters, effectiveClusterFilter]);

  const visibleIds = useMemo(() => new Set(scopedItems.map((i) => i.id)), [scopedItems]);

  useEffect(() => () => {
    cancelCardDragRef.current?.();
    cancelTetherDragRef.current?.();
  }, []);

  const { pan, panRef, zoom, zoomRef, activePointersRef, zoomAt, fitAll, handleViewportPointerDownCapture } = useDeskCamera({
    viewportRef,
    scopedItems,
    allItems,
    cancelCardDragRef,
    cancelTetherDragRef
  });

  const startCardDrag = (e: React.PointerEvent, item: TesseraItem) => {
    e.stopPropagation();
    if ((e.pointerType === "mouse" && e.button !== 0) || activePointersRef.current.size >= 2) return;
    const dragPointerId = e.pointerId;
    const sx = e.clientX, sy = e.clientY, ox = item.x, oy = item.y;
    didDragRef.current = false;
    let latestX = ox;
    let latestY = oy;
    let cancelled = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };

    cancelCardDragRef.current = () => {
      cancelled = true;
      didDragRef.current = false;
      setDragPos(null);
      cleanup();
    };

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== dragPointerId || cancelled || activePointersRef.current.size >= 2) return;
      if (mv.pointerType === "mouse" && mv.buttons === 0) {
        onCancel(mv);
        return;
      }
      if (Math.hypot(mv.clientX - sx, mv.clientY - sy) > 4) didDragRef.current = true;
      latestX = Math.max(20, Math.min(3700, Math.round(ox + (mv.clientX - sx) / zoomRef.current)));
      latestY = Math.max(20, Math.min(2780, Math.round(oy + (mv.clientY - sy) / zoomRef.current)));
      setDragPos({ id: item.id, x: latestX, y: latestY });
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== dragPointerId) return;
      cleanup();
      cancelCardDragRef.current = null;
      if (cancelled) return;
      setDragPos(null);
      if (didDragRef.current) {
        onMoveItem(item.id, latestX, latestY);
        window.setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }
    };
    window.addEventListener("pointermove", onMove);
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== dragPointerId) return;
      cancelled = true;
      didDragRef.current = false;
      cleanup();
      cancelCardDragRef.current = null;
      setDragPos(null);
    };
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startTetherDrag = (e: React.PointerEvent, fromItem: TesseraItem, side: "left" | "right") => {
    e.stopPropagation();
    if ((e.pointerType === "mouse" && e.button !== 0) || activePointersRef.current.size >= 2) return;
    const dragPointerId = e.pointerId;
    const x1 = side === "right" ? fromItem.x + 268 : fromItem.x;
    const y1 = fromItem.y + 72;
    const outDir = side === "right" ? 1 : -1;
    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== dragPointerId || cancelled || activePointersRef.current.size >= 2) return;
      if (mv.pointerType === "mouse" && mv.buttons === 0) {
        cancel();
        return;
      }
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const wx = (mv.clientX - rect.left - panRef.current.x) / zoomRef.current;
      const wy = (mv.clientY - rect.top - panRef.current.y) / zoomRef.current;
      const dx = Math.max(40, Math.abs(wx - x1) * 0.45);
      setDraftLine(`M ${x1} ${y1} C ${x1 + outDir * dx} ${y1}, ${wx - outDir * dx} ${wy}, ${wx} ${wy}`);
    };
    let cancelled = false;
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const cancel = () => {
      cancelled = true;
      cleanup();
      cancelTetherDragRef.current = null;
      setDraftLine(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== dragPointerId) return;
      cleanup();
      cancelTetherDragRef.current = null;
      setDraftLine(null);
      if (cancelled) return;
      const target = document.elementFromPoint(up.clientX, up.clientY)?.closest("[data-card-id]") as HTMLElement | null;
      const toId = target?.dataset.cardId;
      if (toId && toId !== fromItem.id) onCreateTether(fromItem.id, toId);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === dragPointerId) cancel();
    };
    cancelTetherDragRef.current?.();
    cancelTetherDragRef.current = cancel;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const getItemPos = (it: TesseraItem) => (dragPos && dragPos.id === it.id ? { x: dragPos.x, y: dragPos.y } : { x: it.x, y: it.y });
  const itemMap = useMemo(() => new Map(scopedItems.map((i) => [i.id, i])), [scopedItems]);
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAtRef.current(e.deltaY < 0 ? 1.08 : 0.92, e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div
      ref={viewportRef}
      className="desk-viewport"
      onPointerDownCapture={handleViewportPointerDownCapture}
      onDoubleClick={(e) => {
        if ((e.target as Element | null)?.closest(".desk-card, .desk-hud, .desk-tabs-bar, .overdue-banner, svg text, svg path, button, input, select, a, label")) {
          return;
        }
        const rect = viewportRef.current?.getBoundingClientRect();
        if (!rect) return;
        const x = Math.max(20, Math.min(3700, Math.round((e.clientX - rect.left - pan.x) / zoom - 134)));
        const y = Math.max(20, Math.min(2780, Math.round((e.clientY - rect.top - pan.y) / zoom - 60)));
        onCreateAtPoint(x, y, effectiveClusterFilter === "all" ? null : effectiveClusterFilter);
      }}
    >
      <div className="desk-top-overlay">
        <DeskScopeControls
          controlsHidden={controlsHidden}
          visibleTabs={visibleTabs}
          activeTab={activeTab}
          deskTimeFilter={deskTimeFilter}
          vitalityFilter={vitalityFilter}
          onSelectDeskTab={onSelectDeskTab}
          onAddDeskTab={onAddDeskTab}
          onDeleteDeskTab={onDeleteDeskTab}
          onChangeDeskTimeFilter={onChangeDeskTimeFilter}
          onChangeVitalityFilter={onChangeVitalityFilter}
        />

        {!controlsHidden && deskTimeFilter === "today" && overdueItems.length > 0 && onRollOverOverdue && (
          <OverdueCarryoverBanner
            overdueItems={overdueItems}
            floating
            onRollOverAll={onRollOverOverdue}
            onShowAllTime={() => onChangeDeskTimeFilter("all")}
          />
        )}
      </div>

      <DeskWorld
        pan={pan}
        zoom={zoom}
        scopedClusters={scopedClusters}
        tethers={tethers}
        visibleIds={visibleIds}
        draftLine={draftLine}
        itemMap={itemMap}
        getItemPos={getItemPos}
        onEditTether={onEditTether}
        scopedItems={scopedItems}
        wsMap={wsMap}
        selectedItemId={selectedItemId}
        activeFocus={activeFocus}
        didDragRef={didDragRef}
        onSelectItem={onSelectItem}
        startCardDrag={startCardDrag}
        onUpdateItem={onUpdateItem}
        onStartFocus={onStartFocus}
        startTetherDrag={startTetherDrag}
      />

      {!controlsHidden && (
        <div className="desk-hud" onPointerDown={(e) => e.stopPropagation()}>
          <div style={{ display: "flex", gap: 4, padding: "4px 6px", borderRadius: 10, background: "var(--surface-1)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-float)", alignItems: "center", fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", fontVariantNumeric: "tabular-nums" }}>
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                const rect = viewportRef.current?.getBoundingClientRect();
                const cx = rect ? rect.width / 2 : 300;
                const cy = rect ? rect.height / 2 : 300;
                const x = Math.max(20, Math.min(3700, Math.round((cx - pan.x) / zoom - 134)));
                const y = Math.max(20, Math.min(2780, Math.round((cy - pan.y) / zoom - 60)));
                onCreateAtPoint(x, y, effectiveClusterFilter === "all" ? null : effectiveClusterFilter);
              }}
              title="Add Note Card on Desk"
            >
              + Card
            </button>
            <button type="button" className="pill-btn" onClick={() => zoomAt(0.86)}>−</button>
            <span style={{ minWidth: 38, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
            <button type="button" className="pill-btn" onClick={() => zoomAt(1.14)}>+</button>
            <button type="button" className="pill-btn" onClick={fitAll}>Fit</button>
          </div>
        </div>
      )}
    </div>
  );
}
