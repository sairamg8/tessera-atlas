import { Plus } from "lucide-react";

interface SidebarEmptyStatesProps {
  liveNoteCount: number;
  filteredNoteCount: number;
  activeTagFilter: string | null;
  folders: string[];
  createNote: (folder: string, title: string) => unknown;
  setTagFilter: (tag: string | null) => void;
  closeOnMobile: () => void;
}

export function SidebarEmptyStates({
  liveNoteCount,
  filteredNoteCount,
  activeTagFilter,
  folders,
  createNote,
  setTagFilter,
  closeOnMobile
}: SidebarEmptyStatesProps) {
  return (
    <>
      {liveNoteCount === 0 && (
        <div
          style={{
            padding: "10px 8px",
            borderRadius: 8,
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-subtle)",
            display: "grid",
            gap: 6,
            fontSize: "var(--text-meta)",
            color: "var(--text-muted)",
          }}
        >
          <span>No active notes in this workspace.</span>
          <button
            type="button"
            className="icon-btn bordered active"
            style={{ justifyContent: "center" }}
            onClick={() => {
              createNote(folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox", "");
              closeOnMobile();
            }}
          >
            <Plus size={14} /> Create Note
          </button>
        </div>
      )}
      {liveNoteCount > 0 && activeTagFilter && filteredNoteCount === 0 && (
        <div
          style={{
            padding: "10px 8px",
            borderRadius: 8,
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-subtle)",
            display: "grid",
            gap: 6,
            fontSize: "var(--text-meta)",
            color: "var(--text-muted)",
          }}
        >
          <span>No notes tagged #{activeTagFilter}.</span>
          <button type="button" className="icon-btn bordered" onClick={() => setTagFilter(null)}>
            Clear filter
          </button>
        </div>
      )}
    </>
  );
}
