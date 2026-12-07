import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { FileText, Plus } from "lucide-react";
import { useLoreweftPaneActive } from "../../lib/paneActiveContext";
import { useVaultStore } from "../../store/useVaultStore";

interface WikilinkMenuProps {
  editor: Editor;
  open: boolean;
  query: string;
  position: { top: number; left: number };
  range: { from: number; to: number } | null;
  onClose: () => void;
}

export function WikilinkMenu({
  editor,
  open,
  query,
  position,
  range,
  onClose,
}: WikilinkMenuProps) {
  const isPaneActive = useLoreweftPaneActive();
  const { notes, activeNoteId, folders, createNote } = useVaultStore();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const liveNotes = notes.filter((n) => !n.trashedAt);
  const matches = liveNotes.filter((n) => n.title.trim().length > 0 && (!q || n.title.toLowerCase().includes(q)));
  const exactMatch = liveNotes.some((n) => n.title.toLowerCase() === q);
  const showCreate = q.length > 0 && !exactMatch;
  const totalCount = matches.length + (showCreate ? 1 : 0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector(".affine-menu-item.selected");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, open]);

  const insertLink = (title: string, shouldCreate = false) => {
    if (shouldCreate) {
      const activeFolder =
        liveNotes.find((n) => n.id === activeNoteId)?.folder ??
        (folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox");
      // Create note silently without ripping focus away from the active document
      createNote(activeFolder, title, false);
    }
    if (range) {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent(`[[${title}]] `)
        .run();
    }
    onClose();
  };

  useEffect(() => {
    if (!isPaneActive || !open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => (totalCount ? (i + 1) % totalCount : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((i) => (totalCount ? (i - 1 + totalCount) % totalCount : 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (selectedIndex < matches.length) {
          insertLink(matches[selectedIndex].title);
        } else if (showCreate) {
          insertLink(query.trim(), true);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isPaneActive, open, matches, selectedIndex, showCreate, query, range]);

  if (!open) return null;

  const vvHeight = window.visualViewport?.height ?? window.innerHeight;
  const vvTop = window.visualViewport?.offsetTop ?? 0;
  const menuHeight = Math.min(260, Math.max(150, vvHeight - 80));
  const spaceBelow = vvTop + vvHeight - (position.top + 8) - 12;
  const clampedTop =
    spaceBelow < 160 && position.top - 28 - vvTop > spaceBelow
      ? Math.max(vvTop + 12, position.top - 28 - Math.min(menuHeight, position.top - 28 - vvTop - 12))
      : Math.max(vvTop + 12, Math.min(position.top + 8, vvTop + vvHeight - menuHeight - 12));
  const clampedLeft = Math.max(12, Math.min(position.left, window.innerWidth - 280));

  return (
    <div
      ref={menuRef}
      data-editor-popup="true"
      className="affine-floating-menu"
      style={{
        position: "fixed",
        top: clampedTop,
        left: clampedLeft,
        width: 264,
        maxWidth: "calc(100vw - 24px)",
        maxHeight: menuHeight,
        overflowY: "auto",
        zIndex: 82,
        padding: 6,
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        style={{
          padding: "4px 8px",
          fontSize: "var(--text-micro)",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          color: "var(--text-muted)",
        }}
      >
        Link to Vault Note
      </div>

      {matches.map((n, idx) => (
        <button
          key={n.id}
          onMouseEnter={() => setSelectedIndex(idx)}
          onClick={() => insertLink(n.title)}
          className={`affine-menu-item ${selectedIndex === idx ? "selected" : ""}`}
        >
          <span className="affine-menu-icon">
            <FileText size={14} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontWeight: 500,
                fontSize: "var(--text-secondary)",
                color: "var(--text-primary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {n.title}
            </div>
            <div
              style={{
                fontSize: "var(--text-micro)",
                color: "var(--text-muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {n.folder}
            </div>
          </div>
        </button>
      ))}

      {showCreate && (
        <button
          onMouseEnter={() => setSelectedIndex(matches.length)}
          onClick={() => insertLink(query.trim(), true)}
          className={`affine-menu-item ${selectedIndex === matches.length ? "selected" : ""}`}
        >
          <span className="affine-menu-icon">
            <Plus size={14} />
          </span>
          <div>
            <div style={{ fontWeight: 500, fontSize: "var(--text-secondary)", color: "var(--accent)" }}>
              Create “{query.trim()}”
            </div>
            <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>New vault note</div>
          </div>
        </button>
      )}
    </div>
  );
}
