import { useEffect, useRef, useState } from "react";
import type { DeskTab, TimeFilter, VitalityState } from "@tessera/core";
import { ChevronDown, LayoutGrid, Trash2 } from "lucide-react";

interface DeskScopeControlsProps {
  controlsHidden: boolean;
  visibleTabs: DeskTab[];
  activeTab: DeskTab | undefined;
  deskTimeFilter: TimeFilter;
  vitalityFilter: VitalityState | "all";
  onSelectDeskTab: (tabId: string) => void;
  onAddDeskTab: () => void;
  onDeleteDeskTab: (tabId: string) => void;
  onChangeDeskTimeFilter: (filter: TimeFilter) => void;
  onChangeVitalityFilter: (filter: VitalityState | "all") => void;
}

export function DeskScopeControls({
  controlsHidden, visibleTabs, activeTab, deskTimeFilter, vitalityFilter,
  onSelectDeskTab, onAddDeskTab, onDeleteDeskTab,
  onChangeDeskTimeFilter, onChangeVitalityFilter
}: DeskScopeControlsProps) {
  const deskMenuRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [deskMenuOpen, setDeskMenuOpen] = useState(false);
  useEffect(() => {
    if (controlsHidden) {
      setDeskMenuOpen(false);
      setShowFilters(false);
      return;
    }
    if (!deskMenuOpen && !showFilters) return;
    const onDoc = (event: MouseEvent) => {
      if (deskMenuRef.current && !deskMenuRef.current.contains(event.target as Node)) setDeskMenuOpen(false);
      if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) setShowFilters(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [controlsHidden, deskMenuOpen, showFilters]);
  const scopeLabel: Record<TimeFilter, string> = {
    today: "Today Only", this_week: "This Week", last_week: "Last Week",
    this_month: "This Month", this_year: "This Year", all: "All Time"
  };
  return (
    <>
      {/* Compact Unified Desk Dropdown + Time/Vitality Scope */}
      {!controlsHidden && (
        <div
          className="desk-tabs-bar"
          style={{ gap: 8 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="ws-switcher-wrap" ref={deskMenuRef}>
            <button
              type="button"
              className="ws-switch-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowFilters(false);
                setDeskMenuOpen((o) => !o);
              }}
            >
              <LayoutGrid size={13} color="var(--accent-primary)" />
              <span>{activeTab?.label ?? "All Clusters"}</span>
              <ChevronDown size={13} />
            </button>

            {deskMenuOpen && (
              <div className="popover-menu ws-switch-popover">
                <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 8px" }}>
                  DESK CANVAS TABS
                </div>
                {visibleTabs.map((tab) => (
                  <div key={tab.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <button
                      type="button"
                      className={`ws-switch-item ${activeTab?.id === tab.id ? "active" : ""}`}
                      onClick={() => {
                        onSelectDeskTab(tab.id);
                        setDeskMenuOpen(false);
                      }}
                    >
                      <span>{tab.label}</span>
                      {activeTab?.id === tab.id && <span className="ws-count">✓</span>}
                    </button>
                    {!tab.locked && (
                      <button
                        type="button"
                        className="tab-del-x"
                        title="Remove Desk Tab"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteDeskTab(tab.id);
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
                    setDeskMenuOpen(false);
                    onAddDeskTab();
                  }}
                >
                  + New Desk Tab
                </button>
              </div>
            )}
          </div>

          <div ref={filterMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              className="pill-btn"
              aria-expanded={showFilters}
              onClick={(e) => {
                e.stopPropagation();
                setDeskMenuOpen(false);
                setShowFilters((s) => !s);
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--crystal)" }} />
              <span>{scopeLabel[deskTimeFilter]} · Filters ▾</span>
            </button>
            {showFilters && (
              <div className="popover-menu ws-switch-popover desk-filter-popover">
                <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 6px" }}>
                  DESK TIME SCOPE
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "2px 4px" }}>
                  {(["today", "this_week", "last_week", "this_month", "this_year", "all"] as TimeFilter[]).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      className={`ws-tab ${deskTimeFilter === tf ? "active" : ""}`}
                      onClick={() => onChangeDeskTimeFilter(tf)}
                    >
                      {scopeLabel[tf]}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "6px 6px 2px" }}>
                  VITALITY FILTER
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "2px 4px" }}>
                  {(["all", "spark", "active", "crystallized", "patina"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`ws-tab ${vitalityFilter === v ? "active" : ""}`}
                      onClick={() => onChangeVitalityFilter(v)}
                    >
                      {v === "all" ? "All" : v}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

    </>
  );
}
