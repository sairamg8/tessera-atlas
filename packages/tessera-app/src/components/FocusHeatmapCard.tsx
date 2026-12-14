import { useEffect, useMemo, useRef, useState } from "react";
import { Flame } from "lucide-react";
import type { FocusSession } from "@tessera/core";
import { buildFocusHeatmap, normalizeIsoDate } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";
import { FocusDateViewBar } from "./FocusDateViewBar";

interface FocusHeatmapCardProps {
  sessions: FocusSession[];
  compact?: boolean;
  showTasksBelowNote?: boolean;
  selectedDateIso?: string | null;
  onSelectDate?: (isoDate: string | null) => void;
  onSelectItem?: (itemId: string) => void;
  liveItemIds?: ReadonlySet<string>;
}

function formatHoursMinutes(totalMin: number): string {
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

const DAY_LABELS = ["M", "", "W", "", "F", "", "S"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function FocusHeatmapCard({
  sessions,
  compact = false,
  showTasksBelowNote = true,
  selectedDateIso,
  onSelectDate,
  onSelectItem,
  liveItemIds,
}: FocusHeatmapCardProps) {
  const dayKey = useLocalDayKey();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [uncontrolledDateIso, setUncontrolledDateIso] = useState<string | null>(null);
  const isControlled = selectedDateIso !== undefined;
  const activeDateIso = normalizeIsoDate(isControlled ? selectedDateIso : uncontrolledDateIso, dayKey);
  const setDateIso = (next: string | null) => {
    const normalized = next === null ? null : normalizeIsoDate(next, dayKey);
    if (!isControlled) setUncontrolledDateIso(normalized);
    onSelectDate?.(normalized);
  };
  const grid = useMemo(() => buildFocusHeatmap(sessions, { yearToDate: true }), [sessions, dayKey]);
  const todayMin = grid.days[grid.days.length - 1]?.minutes ?? 0;

  const monthMarkers = useMemo(() => {
    const markers: Array<{ colIndex: number; label: string }> = [];
    let prevMonth = -1;
    let lastMarkerCol = -4;

    grid.weeks.forEach((week, wIdx) => {
      const firstDay = week[0];
      if (!firstDay) return;
      const monthIdx = Number(firstDay.isoDate.slice(5, 7)) - 1;
      const dayOfMonth = Number(firstDay.isoDate.slice(8, 10));
      if (monthIdx !== prevMonth) {
        prevMonth = monthIdx;
        // Skip a trailing partial month at column 0 so the next full month label doesn't crowd it
        if (wIdx === 0 && dayOfMonth > 15) return;
        if (wIdx - lastMarkerCol >= 3) {
          markers.push({ colIndex: wIdx, label: MONTH_NAMES[monthIdx] ?? "" });
          lastMarkerCol = wIdx;
        }
      }
    });
    return markers;
  }, [grid.weeks]);

  const didAutoScrollRef = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const scrollRightIfVisible = () => {
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth && !didAutoScrollRef.current) {
        el.scrollLeft = el.scrollWidth;
        didAutoScrollRef.current = true;
      }
    };
    scrollRightIfVisible();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(scrollRightIfVisible);
    ro.observe(el);
    return () => ro.disconnect();
  }, [grid.weeks.length]);

  return (
    <section
      className={`river-intel-card river-heatmap-card${compact ? " is-compact" : ""}`}
      aria-label="Focus Activity Heatmap"
      style={{ ["--heatmap-weeks" as string]: String(grid.weeks.length) }}
    >
      <div className="river-card-header">
        <div className="river-card-title-wrap">
          <h3 className="river-card-title">Focus Activity · {dayKey.slice(0, 4)}</h3>
          <p className="river-card-sub">
            Today: {formatHoursMinutes(todayMin)} · {formatHoursMinutes(grid.totalMinutes)} logged across {grid.activeDays}{" "}
            {grid.activeDays === 1 ? "day" : "days"}
          </p>
        </div>
        <div className="river-heatmap-badges">
          <span className="key-badge river-streak-badge" title={`Longest streak: ${grid.longestStreakDays}d`}>
            <Flame size={12} />
            <span>{grid.currentStreakDays}d streak</span>
          </span>
          {grid.longestStreakDays > grid.currentStreakDays && (
            <span className="key-badge">Best {grid.longestStreakDays}d</span>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="river-heatmap-scroll">
        <div className="river-heatmap-body">
          <div className="river-heatmap-days-col" aria-hidden="true">
            <div className="river-heatmap-days-spacer" />
            <div className="river-heatmap-days">
              {DAY_LABELS.map((label, idx) => (
                <span key={idx} className="river-heatmap-day-lbl">{label}</span>
              ))}
            </div>
          </div>

          <div className="river-heatmap-main">
            <div className="river-heatmap-months" aria-hidden="true">
              {monthMarkers.map((m) => (
                <span
                  key={`${m.colIndex}_${m.label}`}
                  className="river-heatmap-month-lbl"
                  style={{ gridColumnStart: m.colIndex + 1 }}
                >
                  {m.label}
                </span>
              ))}
            </div>

            <div className="river-heatmap-weeks">
              {grid.weeks.map((week, wIdx) => (
                <div key={wIdx} className="river-heatmap-col">
                  {wIdx === 0 &&
                    Array.from({ length: grid.leadingBlankDays }, (_, i) => (
                      <span key={`blank_${i}`} className="river-heatmap-cell is-blank" aria-hidden="true" />
                    ))}
                  {week.map((day) => {
                    const isSelected = activeDateIso === day.isoDate;
                    return (
                      <button
                        key={day.isoDate}
                        type="button"
                        className={`river-heatmap-cell level-${day.level}${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        onClick={() => setDateIso(isSelected ? null : day.isoDate)}
                        title={`${day.label}: ${day.minutes}m (${day.sessions} ${day.sessions === 1 ? "session" : "sessions"}) — Click to view day`}
                        aria-label={`${day.label}: ${day.minutes} minutes`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {activeDateIso && (
        <FocusDateViewBar
          selectedDateIso={activeDateIso}
          sessions={sessions}
          onSelectDate={setDateIso}
          onSelectItem={onSelectItem}
          liveItemIds={liveItemIds}
          showTasksBelowNote={showTasksBelowNote}
        />
      )}

      <div className="river-heatmap-legend" aria-hidden="true">
        <span>Less</span>
        <span className="river-heatmap-cell level-0" />
        <span className="river-heatmap-cell level-1" />
        <span className="river-heatmap-cell level-2" />
        <span className="river-heatmap-cell level-3" />
        <span className="river-heatmap-cell level-4" />
        <span>More</span>
      </div>
    </section>
  );
}
