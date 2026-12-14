import { useEffect, useMemo, useRef, useState } from "react";
import type { ActiveFocusState, BoardTab, FocusSession, TaskStatus, TesseraItem, VitalityState, Workspace } from "@tessera/core";
import { formatFocusDisplay, getTimeBucketLabel } from "@tessera/core";
import { Check, ChevronDown, Columns3, Plus, Trash2 } from "lucide-react";
import { OverdueCarryoverBanner } from "./OverdueCarryoverBanner";
import { FocusHeatmapCard } from "./FocusHeatmapCard";

interface BoardViewProps {
  items: TesseraItem[];
  allItems?: TesseraItem[];
  sessions?: FocusSession[];
  overdueItems?: TesseraItem[];
  showOverdueBanner?: boolean;
  onRollOverOverdue?: () => void;
  onShowAllTime?: () => void;
  workspaces: Workspace[];
  boardTabs: BoardTab[];
  activeBoardTabId: string;
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  activeFocus: ActiveFocusState | null;
  androidUi?: boolean;
  showFocusActivity?: boolean;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onDeleteTab: (tabId: string) => void;
  onAddColumn: (tabId: string) => void;
  onDeleteColumn: (tabId: string, colKey: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
  onSelectItem: (id: string) => void;
  onStartFocus: (id: string) => void;
  onCreateInColumn: (mode: "status" | "vitality", columnValue: string) => void;
  onActiveAndroidColChange?: (colKey: string | null) => void;
}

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

  useEffect(() => {
    if (!androidUi || !gridRef.current || typeof IntersectionObserver === "undefined") return;
    const root = gridRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestKey: string | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestKey = (entry.target as HTMLElement).dataset.colKey ?? null;
          }
        }
        if (bestKey && bestRatio >= 0.55) {
          if (Date.now() < programmaticScrollUntilRef.current) {
            if (bestKey !== programmaticTargetColRef.current) return;
            programmaticScrollUntilRef.current = 0;
            programmaticTargetColRef.current = null;
          }
          setActiveAndroidCol(bestKey);
        }
      },
      { root, threshold: [0.55, 0.75] }
    );
    for (const col of columns) {
      const node = colRefs.current[col.key];
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [androidUi, activeBoardTabId, colKeysSig]);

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
                <div className="popover-menu ws-switch-popover">
                  <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 8px" }}>
                    BOARD VIEWS
                  </div>
                  {visibleTabs.map((tab) => (
                    <div key={tab.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <button
                        type="button"
                        className={`ws-switch-item ${tab.id === activeTab?.id ? "active" : ""}`}
                        onClick={() => {
                          onSelectTab(tab.id);
                          setMenuOpen(false);
                        }}
                      >
                        <span>{tab.label}</span>
                        {tab.id === activeTab?.id && <span className="ws-count">✓</span>}
                      </button>
                      {!tab.locked && (
                        <button
                          type="button"
                          className="tab-del-x"
                          title="Delete Board Tab"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteTab(tab.id);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  <hr style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "4px 0" }} />
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onAddTab();
                    }}
                  >
                    + New Board Tab
                  </button>
                </div>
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
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 6, borderBottom: "1px solid var(--border-subtle)" }}>
                  <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, textTransform: "uppercase", color: col.color }}>{col.label}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="key-badge">{colItems.length}</span>
                    {canRemove && activeTab && (
                      <button
                        type="button"
                        className="tab-del-x"
                        title="Remove Column"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteColumn(activeTab.id, col.key);
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {colItems.map((item) => {
                  const ws = wsMap.get(item.workspaceId);
                  const isFocusing = activeFocus?.itemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="kanban-card"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("application/x-tessera-item", item.id);
                        e.dataTransfer.setData("text/plain", item.id);
                      }}
                      onClick={() => onSelectItem(item.id)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-micro)" }}>
                        <span className="key-badge">{item.key} · {ws?.icon}</span>
                        <button
                          type="button"
                          className={`focus-btn ${isFocusing && activeFocus ? (activeFocus.isOvertime ? "overtime" : activeFocus.running ? "running" : "paused") : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onStartFocus(item.id);
                          }}
                        >
                          {isFocusing && activeFocus
                            ? `${activeFocus.running ? "⏱" : "⏸"} ${formatFocusDisplay(activeFocus)}`
                            : `▶ ${item.estimatedMin || 25}m`}
                        </button>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: "var(--fs-secondary)" }}>{item.title}</div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                        <span className={`vitality-pill ${item.vitality}`}>{item.vitality}</span>
                        <span>{getTimeBucketLabel(item.updatedAt || item.createdAt)}</span>
                      </div>
                      {boardAxis === "status" && item.status !== "done" && (
                        <button
                          type="button"
                          className="mobile-complete-btn board-mobile-complete"
                          aria-label={`Complete ${item.title || item.key}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateItem(item.id, { status: "done" });
                          }}
                        >
                          <Check size={15} /> Complete
                        </button>
                      )}
                    </div>
                  );
                })}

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
