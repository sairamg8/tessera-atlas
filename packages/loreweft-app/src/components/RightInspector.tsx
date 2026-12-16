import { useState } from "react";
import { InspectorHistoryTab } from "./inspector/InspectorHistoryTab";
import { InspectorInfoTab } from "./inspector/InspectorInfoTab";
import { InspectorOutlineTab } from "./inspector/InspectorOutlineTab";
import { History, Info, ListTree, X } from "lucide-react";
import { useVaultStore } from "../store/useVaultStore";

type InspectorTab = "info" | "outline" | "history";

export function RightInspector() {
  const {
    notes,
    checkpoints,
    activeNoteId,
    setActiveNote,
    setInspectorOpen,
    saveCheckpoint,
    restoreCheckpoint,
    deleteCheckpoint,
    createNote,
  } = useVaultStore();

  const [tab, setTab] = useState<InspectorTab>("info");

  const closeOnMobile = () => {
    if (window.innerWidth <= 900) setInspectorOpen(false);
  };

  const activeNotes = notes.filter((n) => !n.trashedAt);
  const note = activeNotes.find((n) => n.id === activeNoteId) ?? activeNotes[0];
  if (!note) return null;

  return (
    <aside className="inspector">
      {/* Tabbed Inspector Header (W9) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "8px 10px",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        {(
          [
            { id: "info", label: "Info", Icon: Info },
            { id: "outline", label: "Outline", Icon: ListTree },
            { id: "history", label: "History", Icon: History },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`icon-btn ${tab === id ? "active" : ""}`}
            style={{ flex: 1, height: 28, fontSize: "var(--text-meta)" }}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          className="icon-btn inspector-close-btn"
          onClick={() => setInspectorOpen(false)}
          aria-label="Close Page Inspector"
          title="Close Inspector"
        >
          <X size={16} />
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: 14,
          display: "grid",
          gap: 20,
          alignContent: "start",
          fontSize: "var(--text-meta)",
        }}
      >
        {tab === "info" && (
          <InspectorInfoTab note={note} activeNotes={activeNotes} setActiveNote={setActiveNote} createNote={createNote} closeOnMobile={closeOnMobile} />
        )}
        {tab === "outline" && <InspectorOutlineTab note={note} closeOnMobile={closeOnMobile} />}
        {tab === "history" && (
          <InspectorHistoryTab note={note} checkpoints={checkpoints} saveCheckpoint={saveCheckpoint} restoreCheckpoint={restoreCheckpoint} deleteCheckpoint={deleteCheckpoint} />
        )}
      </div>
    </aside>
  );
}
