import { useEffect } from "react";
import { FileText, PenTool } from "lucide-react";
import { useVaultStore } from "../store/useVaultStore";
import type { NoteMode } from "../types/vault";

/**
 * Page | Whiteboard switch for one note (AFFiNE's Page / Edgeless toggle).
 * Shown in the note header in page mode and in the banner over a note's
 * whiteboard. Alt+S flips it from anywhere (see useNoteModeShortcut).
 */
export function NoteModeSwitch({ noteId, mode, compact = false }: { noteId: string; mode: NoteMode; compact?: boolean }) {
  const openNoteWhiteboard = useVaultStore((s) => s.openNoteWhiteboard);
  const openNotePage = useVaultStore((s) => s.openNotePage);
  const pick = (next: NoteMode) => {
    if (next === mode) return;
    if (next === "whiteboard") openNoteWhiteboard(noteId);
    else openNotePage(noteId);
  };
  return (
    <div className={`lw-mode-switch${compact ? " is-compact" : ""}`} role="radiogroup" aria-label="Open note as">
      <button
        type="button"
        role="radio"
        aria-checked={mode === "page"}
        className={mode === "page" ? "is-on" : ""}
        title="Page (Alt+S)"
        onClick={() => pick("page")}
      >
        <FileText size={14} aria-hidden="true" />
        <span className="lw-mode-label">Page</span>
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "whiteboard"}
        className={mode === "whiteboard" ? "is-on" : ""}
        title="Whiteboard (Alt+S)"
        onClick={() => pick("whiteboard")}
      >
        <PenTool size={14} aria-hidden="true" />
        <span className="lw-mode-label">Whiteboard</span>
      </button>
    </div>
  );
}

/** Banner over the canvas while it shows a note's own whiteboard. */
export function NoteWhiteboardBanner() {
  const board = useVaultStore((s) => s.canvasBoards.find((b) => b.id === s.activeCanvasBoardId));
  const note = useVaultStore((s) => (board?.noteId ? s.notes.find((n) => n.id === board.noteId) : undefined));
  if (!board?.noteId || !note) return null;
  return (
    <div className="lw-wb-banner" role="region" aria-label={`Whiteboard of ${note.title || "Untitled"}`}>
      <span className="lw-wb-title" title={note.title}>
        <span aria-hidden="true">{note.icon ?? "📝"}</span> {note.title || "Untitled"}
      </span>
      <NoteModeSwitch noteId={note.id} mode="whiteboard" compact />
    </div>
  );
}

/** Alt+S switches the current note between page and whiteboard. */
export function useNoteModeShortcut(enabled = true) {
  const toggleNoteMode = useVaultStore((s) => s.toggleNoteMode);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.code !== "KeyS" && e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      toggleNoteMode();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, toggleNoteMode]);
}
