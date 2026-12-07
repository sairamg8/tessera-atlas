import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { getLoreweftPortalTarget } from "../lib/portalHost";
import { THEME_OPTIONS, useVaultStore } from "../store/useVaultStore";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenSync: () => void;
  onOpenSettings: () => void;
}

export function CommandPalette({ open, onClose, onOpenSync, onOpenSettings }: CommandPaletteProps) {
  const {
    workspaces,
    activeWorkspaceId,
    notes,
    folders,
    canvasBoards,
    activeCanvasBoardId,
    switchWorkspace,
    setActiveNote,
    setMode,
    createCanvasBoard,
    switchCanvasBoard,
    setTheme,
    openDailyNote,
    openTomorrowNote,
    createNote,
  } = useVaultStore();
  const isPaneActive = useLoreweftPaneActive();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !isPaneActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isPaneActive]);

  const q = query.trim().toLowerCase();
  const liveNotes = notes.filter((n) => !n.trashedAt);
  const items = [
    ...liveNotes
      .map((n) => {
        const inTitle = n.title.toLowerCase().includes(q);
        const inTags = n.tags.some((t) => t.toLowerCase().includes(q));
        const bodyIdx = q ? n.body.toLowerCase().indexOf(q) : -1;
        if (q && !inTitle && !inTags && bodyIdx === -1 && !n.folder.toLowerCase().includes(q)) {
          return null;
        }
        let sub = `${n.folder} · ${n.status}`;
        if (q && !inTitle && bodyIdx !== -1) {
          const start = Math.max(0, bodyIdx - 20);
          sub = `…${n.body.slice(start, start + 56).replace(/\n/g, " ")}…`;
        }
        return {
          id: `note-${n.id}`,
          label: n.title || "Untitled Note",
          sub,
          run: () => setActiveNote(n.id, true),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    ...[
      { id: "cmd-daily", label: "Open Today's Daily Note", sub: "Command · Auto carry-forward", run: () => openDailyNote() },
      { id: "cmd-tomorrow", label: "Plan Tomorrow's Daily Note", sub: "Command · Schedule ahead", run: () => openTomorrowNote() },
      { id: "cmd-new", label: "Create New Note", sub: "Command", run: () => createNote(folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox", "") },
      { id: "cmd-files", label: "Open Files & Attachment Manager", sub: "View · Upload / Orphans", run: () => setMode("attachments") },
      {
        id: "cmd-settings",
        label: "Open Global Settings",
        sub: "Settings",
        run: () => onOpenSettings(),
      },
      { id: "cmd-sync", label: "Google Drive Sync & Backups", sub: "Sync", run: () => onOpenSync() },
      {
        id: "cmd-canvas",
        label: "Switch to Infinite Canvas",
        sub: "View",
        run: () => {
          if (canvasBoards.length === 0) {
            createCanvasBoard("Main Canvas");
          } else if (!canvasBoards.some((b) => b.id === activeCanvasBoardId)) {
            switchCanvasBoard(canvasBoards[0].id);
          }
          setMode("canvas");
        },
      },
      { id: "cmd-col", label: "Switch to Collections (Table / Kanban)", sub: "View", run: () => setMode("collections") },
      { id: "cmd-graph", label: "Switch to Knowledge Graph", sub: "View", run: () => setMode("graph") },
      ...workspaces
        .filter((w) => w.id !== activeWorkspaceId)
        .map((w) => ({
          id: `ws-${w.id}`,
          label: `Switch Workspace: ${w.icon} ${w.name}`,
          sub: w.storageKind === "local-folder" ? "Local Folder Vault" : "Browser Workspace",
          run: () => void switchWorkspace(w.id),
        })),
      ...THEME_OPTIONS.map((t) => ({
        id: `theme-${t.id}`,
        label: `Theme: ${t.label}`,
        sub: t.desc,
        run: () => setTheme(t.id),
      })),
    ].filter((item) => !q || item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q)),
  ];

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-pal-idx="${selectedIndex}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, open]);

  if (!open) return null;

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter" && items[selectedIndex]) {
      e.preventDefault();
      items[selectedIndex].run();
      onClose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <div
      className="cmd-backdrop"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0, 0, 0, 0.45)",
        backdropFilter: "blur(3px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "min(84px, 6dvh)",
        paddingLeft: 12,
        paddingRight: 12,
        paddingBottom: 12,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 540,
          maxHeight: "calc(100dvh - 24px)",
          display: "flex",
          flexDirection: "column",
          borderRadius: 14,
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-lg)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 12px",
            borderBottom: "1px solid var(--border-subtle)",
          }}
        >
          <Search size={16} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search notes, tags, themes, or commands..."
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              background: "transparent",
              fontSize: "var(--text-secondary)",
              outline: "none",
            }}
          />
          <kbd className="only-desktop" style={{ fontSize: "var(--text-micro)", padding: "2px 6px", borderRadius: 5, border: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
            ESC
          </kbd>
          <button className="icon-btn only-mobile" onClick={onClose} aria-label="Close Search">
            <X size={20} />
          </button>
        </div>

        <div ref={listRef} style={{ flex: 1, minHeight: 0, maxHeight: "min(340px, 55dvh)", overflowY: "auto", padding: 6, display: "grid", gap: 2 }}>
          {items.length === 0 ? (
            <div style={{ padding: "14px 12px", fontSize: "var(--text-secondary)", color: "var(--text-muted)" }}>
              No results for “{query}”
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                data-pal-idx={idx}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 44,
                  padding: "9px 12px",
                  borderRadius: 8,
                  border: "none",
                  background: idx === selectedIndex ? "var(--bg-surface-hover)" : "transparent",
                  cursor: "pointer",
                  textAlign: "left",
                  fontSize: "var(--text-secondary)",
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontWeight: 500,
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.label}
                </span>
                <span
                  style={{
                    fontSize: "var(--text-micro)",
                    color: "var(--text-muted)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    maxWidth: "42%",
                    flexShrink: 0,
                  }}
                >
                  {item.sub}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    getLoreweftPortalTarget()
  );
}
