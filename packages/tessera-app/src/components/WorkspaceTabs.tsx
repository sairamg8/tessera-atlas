import { useEffect, useRef, useState } from "react";
import type { TesseraItem, TimeFilter, Workspace } from "@tessera/core";
import { ALL_WORKSPACES_ID, matchesTimeFilter, normalizeIsoDate } from "@tessera/core";
import { Calendar, ChevronDown, Layers } from "lucide-react";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

interface WorkspaceTabsProps {
  workspaces: Workspace[];
  items: TesseraItem[];
  activeWorkspaceId: string;
  timeFilter: TimeFilter;
  selectedDateIso?: string | null;
  showTimeRibbon: boolean;
  filteredCount: number;
  totalInWorkspace: number;
  singleWipMode: boolean;
  onToggleSingleWip: () => void;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: () => void;
  onSelectTimeFilter: (tf: TimeFilter) => void;
  onClearDateFilter?: () => void;
}

const TIME_OPTIONS: Array<{ key: TimeFilter; label: string }> = [
  { key: "today", label: "Today" },
  { key: "this_week", label: "This Week" },
  { key: "last_week", label: "Last Week" },
  { key: "this_month", label: "This Month" },
  { key: "this_year", label: "This Year" },
  { key: "all", label: "All Time" }
];

export function WorkspaceTabs({
  workspaces,
  items,
  activeWorkspaceId,
  timeFilter,
  selectedDateIso = null,
  showTimeRibbon,
  filteredCount,
  totalInWorkspace,
  singleWipMode,
  onToggleSingleWip,
  onSelectWorkspace,
  onCreateWorkspace,
  onSelectTimeFilter,
  onClearDateFilter
}: WorkspaceTabsProps) {
  const [wsOpen, setWsOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const wsRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!wsOpen && !timeOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (wsRef.current && !wsRef.current.contains(e.target as Node)) setWsOpen(false);
      if (timeRef.current && !timeRef.current.contains(e.target as Node)) setTimeOpen(false);
    };
    const onClosePopovers = () => {
      setWsOpen(false);
      setTimeOpen(false);
    };
    document.addEventListener("click", onDocClick);
    window.addEventListener("tessera:close-popovers", onClosePopovers);
    return () => {
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("tessera:close-popovers", onClosePopovers);
    };
  }, [wsOpen, timeOpen]);

  const activeItems = items.filter((i) => !i.deletedAt);
  const sortedWorkspaces = [...workspaces].filter((w) => !w.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder);
  const currentWs =
    activeWorkspaceId === ALL_WORKSPACES_ID
      ? { id: ALL_WORKSPACES_ID, icon: "🌐", name: "All Workspaces", count: activeItems.length }
      : (() => {
          const found = sortedWorkspaces.find((w) => w.id === activeWorkspaceId);
          return found
            ? {
                id: found.id,
                icon: found.icon,
                name: found.name,
                count: activeItems.filter((i) => i.workspaceId === found.id).length
              }
            : { id: ALL_WORKSPACES_ID, icon: "🌐", name: "All Workspaces", count: activeItems.length };
        })();

  const dayKey = useLocalDayKey();
  const activeDateIso = normalizeIsoDate(selectedDateIso, dayKey);
  const currentTimeLabel = activeDateIso
    ? activeDateIso
    : (TIME_OPTIONS.find((t) => t.key === timeFilter)?.label ?? "Today");
  const scopedItems =
    activeWorkspaceId === ALL_WORKSPACES_ID
      ? activeItems
      : activeItems.filter((i) => i.workspaceId === activeWorkspaceId);

  return (
    <div className="workspace-tabs-row">
      <div className="ws-controls-left">
        {/* Compact Workspace Dropdown */}
        <div className="ws-switcher-wrap" ref={wsRef}>
          <button
            type="button"
            className="ws-switch-btn"
            onClick={(e) => {
              e.stopPropagation();
              setTimeOpen(false);
              setWsOpen((o) => !o);
            }}
            title="Switch Workspace"
          >
            <span>{currentWs.icon}</span>
            <span className="ws-switch-name">{currentWs.name}</span>
            <span className="ws-count">({currentWs.count})</span>
            <ChevronDown size={13} />
          </button>

          {wsOpen && (
            <div className="popover-menu ws-switch-popover">
              <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 8px" }}>
                WORKSPACES
              </div>
              <button
                type="button"
                className={`ws-switch-item ${activeWorkspaceId === ALL_WORKSPACES_ID ? "active" : ""}`}
                onClick={() => {
                  onSelectWorkspace(ALL_WORKSPACES_ID);
                  setWsOpen(false);
                }}
              >
                <span>🌐 All Workspaces</span>
                <span className="ws-count">{activeItems.length}</span>
              </button>
              {sortedWorkspaces.map((ws) => {
                const count = activeItems.filter((i) => i.workspaceId === ws.id).length;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    className={`ws-switch-item ${activeWorkspaceId === ws.id ? "active" : ""}`}
                    onClick={() => {
                      onSelectWorkspace(ws.id);
                      setWsOpen(false);
                    }}
                  >
                    <span>{ws.icon} {ws.name}</span>
                    <span className="ws-count">{count}</span>
                  </button>
                );
              })}
              <hr style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "4px 0" }} />
              <button
                type="button"
                className="ws-switch-item"
                onClick={() => {
                  onToggleSingleWip();
                  setWsOpen(false);
                }}
              >
                <span>{singleWipMode ? "✓ Single-WIP Auto-Hold" : "Multi-WIP Mode"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setWsOpen(false);
                  onCreateWorkspace();
                }}
              >
                + New Workspace
              </button>
            </div>
          )}
        </div>

        {/* Compact Timeframe Dropdown */}
        {showTimeRibbon && (
          <div className="ws-switcher-wrap" ref={timeRef}>
            <button
              type="button"
              className="ws-switch-btn"
              onClick={(e) => {
                e.stopPropagation();
                setWsOpen(false);
                setTimeOpen((o) => !o);
              }}
              title="Filter by Timeframe"
            >
              <Calendar size={13} color="var(--accent-primary)" />
              <span>{currentTimeLabel}</span>
              <span className="ws-count">({filteredCount})</span>
              <ChevronDown size={13} />
            </button>

            {timeOpen && (
              <div className="popover-menu ws-switch-popover">
                <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 8px" }}>
                  TIMEFRAME SCOPE
                </div>
                {TIME_OPTIONS.map((opt) => {
                  const optCount = scopedItems.filter((i) => matchesTimeFilter(i, opt.key)).length;
                  const isActiveOption = !activeDateIso && timeFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className={`ws-switch-item ${isActiveOption ? "active" : ""}`}
                      onClick={() => {
                        onSelectTimeFilter(opt.key);
                        setTimeOpen(false);
                      }}
                    >
                      <span>{opt.label}</span>
                      <span className="ws-count">{optCount}{isActiveOption ? " ✓" : ""}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {showTimeRibbon && activeDateIso && onClearDateFilter && (
          <button
            type="button"
            className="ws-tab ws-date-clear-btn"
            onClick={onClearDateFilter}
            aria-label={`Clear date filter ${activeDateIso}`}
            title={`Clear selected Focus Activity date (${activeDateIso})`}
          >
            <span className="ws-date-clear-label">Clear</span>
            <span aria-hidden="true">×</span>
          </button>
        )}

        {showTimeRibbon && (
          <span className="count-badge">
            <span className="count-full">{filteredCount} of {totalInWorkspace} notes</span>
            <span className="count-short">{filteredCount}/{totalInWorkspace}</span>
          </span>
        )}
      </div>

      {/* Single-WIP Policy Indicator */}
      <button
        type="button"
        className={`ws-tab wip-indicator-btn ${singleWipMode ? "active" : ""}`}
        onClick={onToggleSingleWip}
        title={
          singleWipMode
            ? "Single WIP Active: starting a new task automatically puts previous In Progress task On Hold"
            : "Multi-WIP Mode: multiple tasks can stay In Progress simultaneously"
        }
      >
        <Layers size={12} />
        <span className="wip-label-full">{singleWipMode ? "1 Active WIP (Auto-Hold)" : "Multi-WIP"}</span>
        <span className="wip-label-short">{singleWipMode ? "1 WIP" : "Multi"}</span>
      </button>
    </div>
  );
}
