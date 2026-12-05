import { Calendar, ChevronRight, FileText, X } from "lucide-react";
import { triggerAndroidHaptic } from "../lib/nativeVault";
import { useVaultStore } from "../store/useVaultStore";

interface QuickCreateSheetProps {
  open: boolean;
  onClose: () => void;
}

export function QuickCreateSheet({ open, onClose }: QuickCreateSheetProps) {
  const { folders, createNote, openDailyNote, setMode } = useVaultStore();

  if (!open) return null;

  const projectFolder = folders.includes("Projects")
    ? "Projects"
    : folders.includes("Inbox")
    ? "Inbox"
    : folders[0] || "Inbox";

  const actions = [
    {
      id: "blank-note",
      title: "New Blank Note",
      subtitle: "Markdown document in Inbox",
      icon: FileText,
      color: "var(--accent)",
      onRun: () => {
        createNote("Inbox", "Untitled Note", true);
        setMode("page");
      },
    },
    {
      id: "daily-note",
      title: "Today's Daily Note",
      subtitle: "Open today's checklist & journal",
      icon: Calendar,
      color: "var(--status-ok)",
      onRun: () => {
        openDailyNote();
        setMode("page");
      },
    },
    {
      id: "project-note",
      title: `New Note in ${projectFolder}`,
      subtitle: "Structured spec or roadmap page",
      icon: FileText,
      color: "var(--status-warn)",
      onRun: () => {
        createNote(projectFolder, "Untitled Project Note", true);
        setMode("page");
      },
    },
  ];

  return (
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card"
        style={{ maxWidth: 440 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Create"
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <span style={{ fontWeight: 650, fontSize: "var(--text-title)" }}>Quick Create</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close Quick Create">
            <X size={20} />
          </button>
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          {actions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="lw-action-row"
                onClick={() => {
                  triggerAndroidHaptic("tick");
                  item.onRun();
                  onClose();
                }}
              >
                <Icon size={20} style={{ color: item.color, flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, display: "grid", gap: 2 }}>
                  <span style={{ fontSize: "var(--text-body)", fontWeight: 600, color: "var(--text-primary)" }}>
                    {item.title}
                  </span>
                  <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                    {item.subtitle}
                  </span>
                </span>
                <ChevronRight size={20} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
