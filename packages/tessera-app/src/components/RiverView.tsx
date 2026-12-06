import { useMemo, useState } from "react";
import { Flame } from "lucide-react";
import type { FocusSession, TesseraItem, VitalityState, Workspace } from "@tessera/core";
import { detectFlowBlocks, formatTimeAgo } from "@tessera/core";
import { FocusHeatmapCard } from "./FocusHeatmapCard";
import { FocusIntelligenceGrid } from "./FocusIntelligenceGrid";

interface RiverViewProps {
  items: TesseraItem[];
  allItems?: TesseraItem[];
  sessions: FocusSession[];
  workspaces: Workspace[];
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  onSelectItem: (id: string) => void;
  onUpdateItem: (id: string, patch: Partial<TesseraItem>) => void;
}

export function RiverView({
  items,
  allItems,
  sessions,
  workspaces,
  selectedDateIso = null,
  onSelectDate,
  onSelectItem,
  onUpdateItem,
}: RiverViewProps) {
  const [showAllSessions, setShowAllSessions] = useState(false);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );
  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => (b.endTime || b.startTime) - (a.endTime || a.startTime)),
    [sessions]
  );
  const flowSummary = useMemo(() => detectFlowBlocks(sortedSessions), [sortedSessions]);

  const totalFocusMin = sortedSessions.reduce((acc, s) => acc + s.actualMinutes, 0);
  const avgFqs = sortedSessions.length
    ? Math.round(sortedSessions.reduce((acc, s) => acc + s.fqs, 0) / sortedSessions.length)
    : 100;

  const visibleSessions = showAllSessions ? sortedSessions : sortedSessions.slice(0, 6);

  const groups: Array<{ key: VitalityState; label: string }> = [
    { key: "spark", label: "✦ Fresh Sparks" },
    { key: "active", label: "● Active Thoughts" },
    { key: "crystallized", label: "◆ Crystallized Insights" },
    { key: "patina", label: "◌ Aged Patina" }
  ];

  return (
    <div className="scroll-view">
      <div className="view-shell" style={{ maxWidth: 1040 }}>
        {/* FlexPomo Focus Telemetry Summary */}
        <div className="pagination-bar" style={{ padding: "14px 18px" }}>
          <div>
            <h2 className="view-title" style={{ fontSize: "var(--text-headline)" }}>Temporal River &amp; Focus Telemetry</h2>
            <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
              Review how thoughts evolve alongside honest single-task FlexPomo session logs
            </span>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", fontVariantNumeric: "tabular-nums" }}>
            <span className="key-badge">{sortedSessions.length} sessions</span>
            <span className="key-badge">{totalFocusMin}m deep work</span>
            <span className="vitality-pill crystallized">Avg FQS: {avgFqs}/100</span>
          </div>
        </div>

        {/* Phase 5 Focus Intelligence Pack (ported from FlexPomo) */}
        <FocusHeatmapCard
          sessions={sortedSessions}
          selectedDateIso={selectedDateIso}
          onSelectDate={onSelectDate}
          onSelectItem={onSelectItem}
          liveItemIds={liveItemIds}
        />
        <FocusIntelligenceGrid sessions={sortedSessions} workspaces={workspaces} />

        {sortedSessions.length > 0 && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "4px 0 10px" }}>
              <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-title)" }}>
                Recent Focus Sessions ({sortedSessions.length})
              </h3>
              {sortedSessions.length > 6 && (
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setShowAllSessions((v) => !v)}
                >
                  {showAllSessions ? "Show recent 6" : `Show all (${sortedSessions.length})`}
                </button>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
              {visibleSessions.map((s) => {
                const canOpen = liveItemIds.has(s.itemId);
                const isFlow = flowSummary.flowSessionIds.has(s.id);
                return (
                  <div
                    key={s.id}
                    className={`kanban-card ${canOpen ? "river-session-clickable" : ""}`}
                    style={{ cursor: canOpen ? "pointer" : "default" }}
                    role={canOpen ? "button" : undefined}
                    tabIndex={canOpen ? 0 : undefined}
                    onClick={canOpen ? () => onSelectItem(s.itemId) : undefined}
                    onKeyDown={
                      canOpen
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectItem(s.itemId);
                            }
                          }
                        : undefined
                    }
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: "var(--text-micro)", flexWrap: "wrap" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="key-badge">{s.itemKey}</span>
                        {isFlow && (
                          <span className="river-flow-pill" title="Part of a consecutive deep flow block">
                            <Flame size={11} /> Flow
                          </span>
                        )}
                      </div>
                      <span className="vitality-pill crystallized">FQS {s.fqs}</span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: "var(--text-secondary)" }}>{s.itemTitle}</div>
                    <div style={{ fontSize: "var(--text-meta)", fontVariantNumeric: "tabular-nums", color: "var(--text-secondary)" }}>
                      {s.actualMinutes}m actual / {s.plannedMinutes}m planned · {s.interruptions.length} pauses · {formatTimeAgo(s.endTime)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {groups.map((grp) => {
          const list = [...items.filter((i) => i.vitality === grp.key)].sort((a, b) => b.updatedAt - a.updatedAt);
          if (!list.length) return null;
          return (
            <div key={grp.key}>
              <h3 style={{ margin: "6px 0 10px", fontFamily: "var(--font-display)", fontSize: "var(--text-title)" }}>
                {grp.label} ({list.length})
              </h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
                {list.map((item) => {
                  const ws = wsMap.get(item.workspaceId);
                  return (
                    <div key={item.id} className="kanban-card" style={{ cursor: "pointer" }} onClick={() => onSelectItem(item.id)}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--text-micro)" }}>
                        <span className="key-badge">{item.key} {ws?.icon}</span>
                        <span style={{ color: "var(--text-muted)" }}>{formatTimeAgo(item.updatedAt)}</span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: "var(--text-secondary)" }}>{item.title}</div>
                      <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>{item.body.slice(0, 120)}</div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "auto" }}>
                        <span style={{ fontSize: "var(--text-micro)", fontVariantNumeric: "tabular-nums", color: "var(--text-muted)" }}>{item.loggedMin}m logged</span>
                        <button
                          type="button"
                          className="pill-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateItem(item.id, {
                              vitality: item.vitality === "patina" ? "active" : "crystallized"
                            });
                          }}
                        >
                          {item.vitality === "patina" ? "Revive" : "Crystallize"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
