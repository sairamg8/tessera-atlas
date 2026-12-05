import { useMemo } from "react";
import { Flame } from "lucide-react";
import type { FocusSession } from "@tessera/core";
import { buildFocusHeatmap } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

interface FocusHeatmapCardProps {
  sessions: FocusSession[];
  compact?: boolean;
}

function formatHoursMinutes(totalMin: number): string {
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

const DAY_LABELS = ["M", "", "W", "", "F", "", "S"];

export function FocusHeatmapCard({ sessions, compact = false }: FocusHeatmapCardProps) {
  const dayKey = useLocalDayKey();
  const grid = useMemo(() => buildFocusHeatmap(sessions, { weeks: 12 }), [sessions, dayKey]);
  const todayMin = grid.days[grid.days.length - 1]?.minutes ?? 0;

  return (
    <section
      className={`river-intel-card river-heatmap-card${compact ? " is-compact" : ""}`}
      aria-label="Focus Activity Heatmap"
    >
      <div className="river-card-header">
        <div>
          <h3 className="river-card-title">Focus Activity (12 Weeks)</h3>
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

      <div className="river-heatmap-scroll">
        <div className="river-heatmap-body">
          <div className="river-heatmap-days" aria-hidden="true">
            {DAY_LABELS.map((label, idx) => (
              <span key={idx} className="river-heatmap-day-lbl">{label}</span>
            ))}
          </div>
          <div className="river-heatmap-weeks">
            {grid.weeks.map((week, wIdx) => (
              <div key={wIdx} className="river-heatmap-col">
                {week.map((day) => (
                  <div
                    key={day.isoDate}
                    className={`river-heatmap-cell level-${day.level}`}
                    title={`${day.label}: ${day.minutes}m (${day.sessions} ${day.sessions === 1 ? "session" : "sessions"})`}
                    aria-label={`${day.label}: ${day.minutes} minutes`}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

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
