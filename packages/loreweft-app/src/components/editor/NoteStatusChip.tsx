import { useMemo } from "react";
import type { NoteStatus } from "../../types/vault";
import { STATUS_LABELS, countTaskProgress, formatTaskProgress } from "../../lib/noteTaskProgress";

const NEXT: Record<NoteStatus, NoteStatus> = {
  backlog: "in-progress",
  "in-progress": "done",
  done: "backlog",
};

const DOT: Record<NoteStatus, string> = {
  backlog: "var(--text-muted)",
  "in-progress": "var(--spark, var(--accent))",
  done: "var(--status-ok)",
};

interface NoteStatusChipProps {
  status: NoteStatus;
  body: string;
  onChange: (next: NoteStatus) => void;
}

/**
 * Status + checkbox progress for the note header, e.g. "● In progress · 3/6 done".
 * Click cycles Backlog → In progress → Done. Ticking boxes moves it on its own.
 */
export function NoteStatusChip({ status, body, onChange }: NoteStatusChipProps) {
  const progress = useMemo(() => countTaskProgress(body), [body]);
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const hint =
    progress.total > 0
      ? `Status follows your checkboxes (${formatTaskProgress(progress)}). Click to set it by hand: ${STATUS_LABELS[NEXT[status]]} next.`
      : `Click to change status: ${STATUS_LABELS[NEXT[status]]} next. Add checkboxes and it updates on its own.`;

  return (
    <button
      type="button"
      className="note-status-chip"
      data-status={status}
      onClick={() => onChange(NEXT[status])}
      title={hint}
      aria-label={`Status: ${STATUS_LABELS[status]}${progress.total > 0 ? `, ${formatTaskProgress(progress)}` : ""}. Change status`}
    >
      <span className="note-status-dot" style={{ background: DOT[status] }} aria-hidden="true" />
      <span className="note-status-label">{STATUS_LABELS[status]}</span>
      {progress.total > 0 && (
        <>
          <span className="note-status-progress">{formatTaskProgress(progress)}</span>
          <span className="note-status-bar" aria-hidden="true">
            <span style={{ width: `${pct}%`, background: DOT[status] }} />
          </span>
        </>
      )}
    </button>
  );
}
