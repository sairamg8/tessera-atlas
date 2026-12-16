import { useMemo, useState, type DragEvent } from "react";
import { FileText, Plus } from "lucide-react";
import { useVaultStore } from "../store/useVaultStore";
import type { NoteStatus, VaultNote } from "../types/vault";
import { STATUS_LABELS, countTaskProgress, formatTaskProgress } from "../lib/noteTaskProgress";

const COLUMNS: NoteStatus[] = ["backlog", "in-progress", "done"];
const DRAG_TYPE = "application/x-loreweft-note-id";

interface BoardCard {
  note: VaultNote;
  done: number;
  total: number;
}

/**
 * Wiki status board (AFFiNE-style kanban): notes in Backlog / In progress / Done.
 * Drag a card to another column, or tap its status pill to move it along.
 * By default only notes that hold checkboxes are shown, so plain knowledge
 * pages do not pile up in Backlog.
 */
export function NotesBoardView() {
  const notes = useVaultStore((s) => s.notes);
  const updateNote = useVaultStore((s) => s.updateNote);
  const setActiveNote = useVaultStore((s) => s.setActiveNote);
  const createNote = useVaultStore((s) => s.createNote);
  const [onlyTasks, setOnlyTasks] = useState(true);
  const [dragOver, setDragOver] = useState<NoteStatus | null>(null);

  const { columns, hiddenCount } = useMemo(() => {
    const byStatus: Record<NoteStatus, BoardCard[]> = { backlog: [], "in-progress": [], done: [] };
    let hidden = 0;
    for (const note of notes) {
      if (note.trashedAt) continue;
      const p = countTaskProgress(note.body);
      if (onlyTasks && p.total === 0) {
        hidden += 1;
        continue;
      }
      (byStatus[note.status] ?? byStatus.backlog).push({ note, done: p.done, total: p.total });
    }
    for (const key of COLUMNS) byStatus[key].sort((a, b) => (b.note.updatedAt ?? 0) - (a.note.updatedAt ?? 0));
    return { columns: byStatus, hiddenCount: hidden };
  }, [notes, onlyTasks]);

  const total = COLUMNS.reduce((n, k) => n + columns[k].length, 0);

  const moveTo = (id: string, status: NoteStatus) => {
    const note = notes.find((n) => n.id === id);
    if (note && note.status !== status) updateNote(id, { status });
  };

  const onDrop = (e: DragEvent<HTMLElement>, status: NoteStatus) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (id) moveTo(id, status);
  };

  return (
    <div className="lw-board">
      <header className="lw-board-head">
        <div>
          <h2 className="lw-board-title">Board</h2>
          <p className="lw-board-sub">
            Ticking a note's checkboxes moves it here on its own. Drag a card, or use its menu, to set it by hand.
          </p>
        </div>
        <div className="lw-board-actions">
          <label className="lw-board-toggle">
            <input type="checkbox" checked={onlyTasks} onChange={(e) => setOnlyTasks(e.target.checked)} />
            <span>Only notes with checkboxes</span>
          </label>
          <button
            type="button"
            className="lw-primary-btn lw-board-new"
            onClick={() => {
              const id = createNote("Inbox", "New task list", false, "backlog");
              updateNote(id, { body: "- [ ] " });
              setActiveNote(id, true);
            }}
          >
            <Plus size={15} /> New task note
          </button>
        </div>
      </header>

      {total === 0 ? (
        <div className="lw-board-empty">
          <FileText size={20} aria-hidden="true" />
          <p>
            {onlyTasks
              ? `No notes with checkboxes yet${hiddenCount ? ` (${hiddenCount} other notes hidden)` : ""}. Type "[ ]" at the start of a line in any note to add one.`
              : "No notes yet."}
          </p>
        </div>
      ) : (
        <div className="lw-board-cols">
          {COLUMNS.map((status) => (
            <section
              key={status}
              className={`lw-board-col${dragOver === status ? " is-over" : ""}`}
              data-status={status}
              aria-label={`${STATUS_LABELS[status]}, ${columns[status].length} notes`}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                setDragOver(status);
              }}
              onDragLeave={() => setDragOver((cur) => (cur === status ? null : cur))}
              onDrop={(e) => onDrop(e, status)}
            >
              <div className="lw-board-col-head">
                <span className="note-status-dot" data-status={status} aria-hidden="true" />
                <span>{STATUS_LABELS[status]}</span>
                <span className="lw-board-count">{columns[status].length}</span>
              </div>
              {columns[status].length === 0 ? (
                <div className="lw-board-drop">Drop notes here</div>
              ) : (
                columns[status].map(({ note, done, total: boxes }) => (
                  <article
                    key={note.id}
                    className="lw-board-card"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, note.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setDragOver(null)}
                  >
                    <button type="button" className="lw-board-card-open" onClick={() => setActiveNote(note.id, true)}>
                      <span className="lw-board-card-title">
                        {note.icon ? `${note.icon} ` : ""}
                        {note.title || "Untitled"}
                      </span>
                      <span className="lw-board-card-meta">
                        {note.folder}
                        {note.tags.length > 0 ? ` · ${note.tags.map((t) => `#${t}`).join(" ")}` : ""}
                      </span>
                    </button>
                    <div className="lw-board-card-foot">
                      {boxes > 0 && (
                        <span className="lw-board-progress" title={formatTaskProgress({ done, total: boxes })}>
                          <span className="note-status-bar" aria-hidden="true">
                            <span style={{ width: `${Math.round((done / boxes) * 100)}%` }} data-status={status} />
                          </span>
                          {formatTaskProgress({ done, total: boxes })}
                        </span>
                      )}
                      <label className="lw-board-move">
                        <span className="sr-only">Move {note.title || "Untitled"} to</span>
                        <select value={note.status} onChange={(e) => moveTo(note.id, e.target.value as NoteStatus)}>
                          {COLUMNS.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </article>
                ))
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
