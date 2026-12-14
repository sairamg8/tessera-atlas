import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { FocusSession } from "@tessera/core";
import { getQualifyingSessionTimestamp, getSessionMinutesOnDate, shiftLocalIsoDate } from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

interface FocusDateViewBarProps {
  selectedDateIso: string;
  sessions: FocusSession[];
  onSelectDate: (isoDate: string | null) => void;
  onSelectItem?: (itemId: string) => void;
  liveItemIds?: ReadonlySet<string>;
  showTasksBelowNote?: boolean;
}

function formatDateHeading(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDurationMin(totalMin: number): string {
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function FocusDateViewBar({
  selectedDateIso,
  sessions,
  onSelectDate,
  onSelectItem,
  liveItemIds,
  showTasksBelowNote = true,
}: FocusDateViewBarProps) {
  const todayIso = useLocalDayKey();
  const daySessions = sessions
    .filter((s) => getSessionMinutesOnDate(s, selectedDateIso) > 0)
    .sort((a, b) => (getQualifyingSessionTimestamp(b) ?? 0) - (getQualifyingSessionTimestamp(a) ?? 0));

  const totalMin = daySessions.reduce((acc, s) => acc + getSessionMinutesOnDate(s, selectedDateIso), 0);
  const avgFqs = daySessions.length
    ? Math.round(daySessions.reduce((acc, s) => acc + s.fqs, 0) / daySessions.length)
    : null;
  const isToday = selectedDateIso === todayIso;
  const canGoNext = selectedDateIso < todayIso;

  return (
    <div className="river-date-view-bar" role="region" aria-label={`Focus Date View for ${selectedDateIso}`}>
      <div className="river-date-view-header">
        <div className="river-date-view-title-group">
          <Calendar size={14} color="var(--accent-primary)" />
          <strong className="river-date-view-title">{formatDateHeading(selectedDateIso)}</strong>
          <span className="key-badge">
            {formatDurationMin(totalMin)} · {daySessions.length} {daySessions.length === 1 ? "session" : "sessions"}
          </span>
          {avgFqs !== null && <span className="vitality-pill crystallized">FQS {avgFqs}/100</span>}
        </div>

        <div className="river-date-view-actions">
          <button
            type="button"
            className="pill-btn"
            aria-label="Previous day"
            title="Previous day"
            onClick={() => onSelectDate(shiftLocalIsoDate(selectedDateIso, -1))}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="pill-btn"
            aria-label="Next day"
            title={canGoNext ? "Next day" : "Cannot navigate past today"}
            disabled={!canGoNext}
            onClick={() => {
              if (canGoNext) onSelectDate(shiftLocalIsoDate(selectedDateIso, 1));
            }}
          >
            <ChevronRight size={14} />
          </button>
          {!isToday && (
            <button
              type="button"
              className="pill-btn"
              onClick={() => onSelectDate(todayIso)}
            >
              Today
            </button>
          )}
          <button
            type="button"
            className="pill-btn"
            aria-label="Clear date filter"
            onClick={() => onSelectDate(null)}
          >
            <X size={13} />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {daySessions.length > 0 ? (
        <div className="river-date-sessions-strip">
          {daySessions.map((s) => {
            const canOpen = Boolean(onSelectItem && (!liveItemIds || liveItemIds.has(s.itemId)));
            const isDeletedTask = Boolean(liveItemIds && !liveItemIds.has(s.itemId));
            const dayMin = getSessionMinutesOnDate(s, selectedDateIso);
            const splitNote = dayMin !== s.actualMinutes ? ` (${s.actualMinutes}m total, spans midnight)` : "";
            return (
              <button
                key={s.id}
                type="button"
                className="river-date-session-chip"
                disabled={!canOpen}
                onClick={canOpen ? () => onSelectItem?.(s.itemId) : undefined}
                title={
                  isDeletedTask
                    ? `${s.itemTitle} (Task deleted) — ${dayMin}m${splitNote} (FQS ${s.fqs})`
                    : `${s.itemTitle} — ${dayMin}m${splitNote} (FQS ${s.fqs})`
                }
              >
                <span className="river-date-session-key">{s.itemKey}</span>
                <span className="river-date-session-title">{s.itemTitle}</span>
                {isDeletedTask && <span className="river-date-session-deleted">(Deleted)</span>}
                <span className="river-date-session-meta">{dayMin}m · {s.fqs}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="river-date-view-empty">
          No focus sessions logged on {formatDateHeading(selectedDateIso)}.
          {showTasksBelowNote ? " Tasks due or updated on this day remain shown below." : ""}
        </p>
      )}
    </div>
  );
}
