import { useEffect, useMemo, useState } from "react";
import { Flame } from "lucide-react";
import type { FocusSession, TesseraItem, VitalityState, Workspace } from "@tessera/core";
import {
  detectFlowBlocks,
  formatTimeAgo,
  getQualifyingSessionIsoDate,
  getQualifyingSessionTimestamp,
  getSessionMinutesOnDate,
  normalizeIsoDate
} from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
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
  const dayKey = useLocalDayKey();
  const activeDateIso = normalizeIsoDate(selectedDateIso, dayKey);
  const [showAllSessions, setShowAllSessions] = useState(false);

  useEffect(() => {
    setShowAllSessions(false);
  }, [activeDateIso]);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const liveItemIds = useMemo(
    () => new Set((allItems ?? items).filter((i) => !i.deletedAt).map((i) => i.id)),
    [allItems, items]
  );
  const sortedSessions = useMemo(
    () =>
      [...sessions].sort(
        (a, b) =>
          (getQualifyingSessionTimestamp(b) ?? (b.endTime || b.startTime)) -
          (getQualifyingSessionTimestamp(a) ?? (a.endTime || a.startTime))
      ),
    [sessions]
  );
  const qualifyingSessions = useMemo(
    () => sortedSessions.filter((s) => getQualifyingSessionIsoDate(s) !== null),
    [sortedSessions]
  );
  const scopedSessions = useMemo(
    () =>
      activeDateIso
        ? qualifyingSessions.filter((s) => getSessionMinutesOnDate(s, activeDateIso) > 0)
        : qualifyingSessions,
    [qualifyingSessions, activeDateIso]
  );
  const flowSummary = useMemo(() => detectFlowBlocks(scopedSessions), [scopedSessions]);

  const totalFocusMin = scopedSessions.reduce(
    (acc, s) => acc + (activeDateIso ? getSessionMinutesOnDate(s, activeDateIso) : s.actualMinutes),
    0
  );
  const avgFqs = scopedSessions.length
    ? Math.round(scopedSessions.reduce((acc, s) => acc + s.fqs, 0) / scopedSessions.length)
    : null;

  const visibleSessions = showAllSessions ? scopedSessions : scopedSessions.slice(0, 6);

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
            <span className="key-badge">{scopedSessions.length} {scopedSessions.length === 1 ? "session" : "sessions"}</span>
            <span className="key-badge">{totalFocusMin}m deep work</span>
            <span className="vitality-pill crystallized">Avg FQS: {avgFqs !== null ? `${avgFqs}/100` : "—"}</span>
          </div>
        </div>

        {/* Phase 5 Focus Intelligence Pack (ported from FlexPomo) */}
        <FocusHeatmapCard
          sessions={sortedSessions}
          selectedDateIso={activeDateIso}
          onSelectDate={onSelectDate}
          onSelectItem={onSelectItem}
          liveItemIds={liveItemIds}
        />
        <FocusIntelligenceGrid sessions={scopedSessions} workspaces={workspaces} selectedDateIso={activeDateIso} />

        {scopedSessions.length > 0 && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "4px 0 10px" }}>
              <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-title)" }}>
                {activeDateIso
                  ? `Focus Sessions on ${activeDateIso} (${scopedSessions.length})`
                  : `Recent Focus Sessions (${scopedSessions.length})`}
              </h3>
              {scopedSessions.length > 6 && (
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setShowAllSessions((v) => !v)}
                >
                  {showAllSessions ? "Show recent 6" : `Show all (${scopedSessions.length})`}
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
                        {!canOpen && (
                          <span className="key-badge" title="Task was deleted; focus history is preserved">
                            Task deleted
                          </span>
                        )}
                        {isFlow && (
                          <span className="river-flow-pill" title="Part of a consecutive deep flow block">
                            <Flame size={11} /> Flow
                          </span>
                        )}
                      </div>
                      <span className="vitality-pill crystallized">FQS {s.fqs}</span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: "var(--fs-secondary)" }}>{s.itemTitle}</div>
                    <div style={{ fontSize: "var(--text-meta)", fontVariantNumeric: "tabular-nums", color: "var(--text-secondary)" }}>
                      {s.actualMinutes}m actual / {s.plannedMinutes}m planned · {s.interruptions.length} {s.interruptions.length === 1 ? "pause" : "pauses"} · {formatTimeAgo(s.endTime)}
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
                {grp.label} ({list.length}){list.length > 60 ? " · showing 60 most recent" : ""}
              </h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
                {list.slice(0, 60).map((item) => {
                  const ws = wsMap.get(item.workspaceId);
                  return (
                    <div key={item.id} className="kanban-card" style={{ cursor: "pointer" }} onClick={() => onSelectItem(item.id)}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--text-micro)" }}>
                        <span className="key-badge">{item.key} {ws?.icon}</span>
                        <span style={{ color: "var(--text-muted)" }}>{formatTimeAgo(item.updatedAt)}</span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: "var(--fs-secondary)" }}>{item.title}</div>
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

        {items.length === 0 && (
          <div className="river-intel-card" style={{ textAlign: "center", padding: "22px 18px", color: "var(--text-secondary)" }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              {activeDateIso
                ? scopedSessions.length > 0
                  ? `No active tasks matched ${activeDateIso}`
                  : `No tasks or notes matched ${activeDateIso}`
                : "No active tasks or notes in this workspace yet"}
            </div>
            <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)", marginBottom: activeDateIso && onSelectDate ? 12 : 0 }}>
              {activeDateIso
                ? scopedSessions.length > 0
                  ? "Historical focus sessions on this date are shown above (including any deleted tasks)."
                  : "No items were due, updated, or focused on this calendar date."
                : "Create a task or log a focus session to watch your Temporal River evolve."}
            </div>
            {activeDateIso && onSelectDate && (
              <button type="button" className="pill-btn" onClick={() => onSelectDate(null)}>
                Show All Dates
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
