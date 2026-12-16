import { useEffect, useMemo, useRef, useState } from "react";
import type { TaskStatus, VitalityState } from "@tessera/core";
import { ChevronDown, Columns3, Plus } from "lucide-react";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { FocusHeatmapCard } from "./FocusHeatmapCard";
import { BoardTabMenu } from "./BoardTabMenu";
import { KanbanCard } from "./KanbanCard";
import { KanbanColumnHeader } from "./KanbanColumnHeader";
import type { BoardViewProps } from "./boardViewTypes";
import { useAndroidColumnObserver } from "./useAndroidColumnObserver";

export function BoardView({
  items,
  allItems,
  sessions = [],
  overdueItems = [],
  showOverdueBanner = false,
  onRollOverOverdue,
  onShowAllTime,
  workspaces,
  boardTabs,
  activeBoardTabId,
  selectedDateIso = null,
  onSelectDate,
  activeFocus,
  androidUi = false,
  showFocusActivity = true,
  onSelectTab,
  onAddTab,
  onDeleteTab,
  onAddColumn,
  onDeleteColumn,
  onUpdateItem,
  onSelectItem,
  onStartFocus,
  onCreateInColumn,
  onActiveAndroidColChange
}: BoardViewProps) {
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Cap cards per column: thousands of cards cost ~1 s per render at 5k tasks.
  const [colLimits, setColLimits] = useState<Record<string, number>>({});
  const [activeAndroidCol, setActiveAndroidCol] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const colRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const programmaticScrollUntilRef = useRef(0);
  const programmaticTargetColRef = useRef<string | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [menuOpen]);

  const wsMap = new Map(workspaces.map((w) => [w.id, w]));
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );
  const visibleTabs = boardTabs.filter((t) => !t.deletedAt);
  const activeTab = visibleTabs.find((t) => t.id === activeBoardTabId) ?? visibleTabs[0];
  const boardAxis = activeTab?.field ?? "status";
  const columns = activeTab?.columns ?? [];
  const colKeysSig = columns.map((c) => c.key).join("|");
  const selectedColKey =
    activeAndroidCol && columns.some((c) => c.key === activeAndroidCol)
      ? activeAndroidCol
      : columns[0]?.key ?? null;

  useEffect(() => {
    if (!androidUi) return;
    programmaticScrollUntilRef.current = 0;
    programmaticTargetColRef.current = null;
    setActiveAndroidCol(columns[0]?.key ?? null);
    if (gridRef.current) gridRef.current.scrollLeft = 0;
  }, [androidUi, activeBoardTabId]);

  useEffect(() => {
    onActiveAndroidColChange?.(selectedColKey);
  }, [onActiveAndroidColChange, selectedColKey]);

  useAndroidColumnObserver({
    androidUi,
    gridRef,
    colRefs,
    columnKeys: columns.map((c) => c.key),
    programmaticScrollUntilRef,
    programmaticTargetColRef,
    setActiveAndroidCol,
    resetKey: `${activeBoardTabId}|${colKeysSig}`
  });

  useEffect(() => {
    if (!androidUi || !selectedColKey) return;
    pillRefs.current[selectedColKey]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [androidUi, selectedColKey]);

  return (
    <div className="scroll-view">
      <div className="view-shell">
        <div className="view-toolbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0, flex: "1 1 auto" }}>
            <h2 className="view-title">Workflow Board</h2>

            {/* Unified Board Selector Dropdown */}
            <div className="ws-switcher-wrap" ref={menuRef}>
              <button
                type="button"
                className="ws-switch-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((o) => !o);
                }}
              >
                <Columns3 size={13} color="var(--accent-primary)" />
                <span className="ws-switch-name">{activeTab?.label ?? "Workflow"}</span>
                <ChevronDown size={13} />
              </button>

              {menuOpen && (
                <BoardTabMenu
                  tabs={visibleTabs}
                  activeTabId={activeTab?.id}
                  onSelectTab={(id) => {
                    onSelectTab(id);
                    setMenuOpen(false);
                  }}
                  onDeleteTab={onDeleteTab}
                  onAddTab={() => {
                    setMenuOpen(false);
                    onAddTab();
                  }}
                />
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {activeTab && activeTab.field === "status" && (
              <button type="button" className="pill-btn" onClick={() => onAddColumn(activeTab.id)}>
                + Add Column
              </button>
            )}
            <button type="button" className="primary-btn board-toolbar-create-btn" onClick={() => onCreateInColumn(boardAxis, columns[0]?.key ?? "todo")}>
              <Plus size={14} /> Create Card
            </button>
          </div>
        </div>

        {showOverdueBanner && onRollOverOverdue && onShowAllTime && (
          <OverdueCarryoverBanner
            overdueItems={overdueItems}
            onRollOverAll={onRollOverOverdue}
            onShowAllTime={onShowAllTime}
          />
        )}

        {showFocusActivity && !androidUi && (
          <FocusHeatmapCard
            sessions={sessions}
            compact
            selectedDateIso={selectedDateIso}
            onSelectDate={onSelectDate}
            onSelectItem={onSelectItem}
            liveItemIds={liveItemIds}
          />
        )}

        {androidUi && columns.length > 0 && (
          <div className="android-board-col-strip" role="tablist" aria-label="Board Columns">
            {columns.map((col) => {
              const count = items.filter((item) =>
                boardAxis === "status" ? (item.status || "todo") === col.key : (item.vitality || "spark") === col.key
              ).length;
              const isActive = selectedColKey === col.key;
              return (
                <button
                  key={col.key}
                  ref={(el) => {
                    pillRefs.current[col.key] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`android-board-col-pill ${isActive ? "active" : ""}`}
                  onClick={() => {
                    programmaticTargetColRef.current = col.key;
                    programmaticScrollUntilRef.current = Date.now() + 600;
                    setActiveAndroidCol(col.key);
                    colRefs.current[col.key]?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" });
                  }}
                >
                  <span>{col.label}</span>
                  <span className="android-board-col-count">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        <div ref={gridRef} className="kanban-grid">
          {columns.map((col) => {
            const colItems = items.filter((item) =>
              boardAxis === "status" ? (item.status || "todo") === col.key : (item.vitality || "spark") === col.key
            );
            const canRemove =
              activeTab &&
              activeTab.field === "status" &&
              columns.length > 1 &&
              !["todo", "inprogress", "on_hold", "blocked", "done"].includes(col.key);

            return (
              <div
                key={col.key}
                data-col-key={col.key}
                ref={(el) => {
                  colRefs.current[col.key] = el;
                }}
                className={`kanban-col ${dragOverCol === col.key ? "drag-over" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.key);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDragOverCol(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  const id = e.dataTransfer.getData("application/x-tessera-item");
                  if (!id) return;
                  if (boardAxis === "status") {
                    onUpdateItem(id, { status: col.key as TaskStatus });
                  } else {
                    onUpdateItem(id, { vitality: col.key as VitalityState });
                  }
                }}
              >
                <KanbanColumnHeader
                  label={col.label}
                  color={col.color}
                  count={colItems.length}
                  onRemove={canRemove && activeTab ? () => onDeleteColumn(activeTab.id, col.key) : undefined}
                />

                {colItems.slice(0, colLimits[col.key] ?? 40).map((item) => (
                  <KanbanCard
                    key={item.id}
                    item={item}
                    workspace={wsMap.get(item.workspaceId)}
                    activeFocus={activeFocus}
                    showComplete={boardAxis === "status"}
                    onSelectItem={onSelectItem}
                    onStartFocus={onStartFocus}
                    onUpdateItem={onUpdateItem}
                  />
                ))}

                {colItems.length > (colLimits[col.key] ?? 40) && (
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ justifyContent: "center" }}
                    onClick={() => setColLimits((l) => ({ ...l, [col.key]: (l[col.key] ?? 40) + 80 }))}
                  >
                    Show more ({colItems.length - (colLimits[col.key] ?? 40)} hidden)
                  </button>
                )}

                <button
                  type="button"
                  className="pill-btn"
                  style={{ justifyContent: "center", borderStyle: "dashed" }}
                  onClick={() => onCreateInColumn(boardAxis, col.key)}
                >
                  <Plus size={13} /> Add to {col.label}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
