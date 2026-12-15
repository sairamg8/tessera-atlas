import { useEffect, useState } from "react";
import type {
  Attachment,
  ConflictPolicy,
  DriveSyncMeta,
  SyncConflict,
  TaskPriority,
  TesseraItem,
  TonePreset,
  ToneSettings,
  TasksSubView,
  ViewLens,
  Workspace
} from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { Bell, Cloud, Pin, Search } from "lucide-react";
import {
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  copyTextToClipboard,
  isAndroidNative,
  isDesktopNative,
  openExternalUrl,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";
export function CommandPaletteModal({
  open,
  items,
  onClose,
  onSelectItem,
  onCreateDraft,
  onSetView,
  onToggleControls,
  onOpenSync,
  onOpenTones,
  onOpenGlobalSettings,
  expandedPlanning = false
}: {
  open: boolean;
  items: TesseraItem[];
  onClose: () => void;
  onSelectItem: (item: TesseraItem) => void;
  onCreateDraft: () => void;
  onSetView: (view: ViewLens, tasksMode?: TasksSubView) => void;
  onToggleControls: () => void;
  onOpenSync: () => void;
  onOpenTones: () => void;
  onOpenGlobalSettings?: () => void;
  expandedPlanning?: boolean;
}) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const actions: Array<{ label: string; sub: string; run: () => void }> = [
    { label: "+ Create New Draft Note", sub: "Editor", run: onCreateDraft },
    { label: "View: Tasks — Todos (Daily & Priorities)", sub: "Lens", run: () => onSetView("tasks", "todos") },
    { label: "View: Tasks — Table (Jira-style)", sub: "Lens", run: () => onSetView("tasks", "table") },
    { label: "View: Tasks — Board (Kanban)", sub: "Lens", run: () => onSetView("tasks", "board") },
    ...(expandedPlanning ? [{ label: "View: Today Desk (Spatial)", sub: "Lens", run: () => onSetView("desk") }] : []),
    { label: "View: Excalidraw Whiteboard", sub: "Planning", run: () => onSetView("whiteboard") },
    { label: "View: Constellation Graph", sub: "Lens", run: () => onSetView("constellation") },
    { label: "View: River & Focus Sessions", sub: "Review", run: () => onSetView("river") },
    { label: "🔔 Completion Tones & Overtime", sub: "Audio", run: onOpenTones },
    { label: "☁ Google Drive Sync", sub: "Sync", run: onOpenSync },
    { label: "Hide / Show Controls (H)", sub: "Zen", run: onToggleControls },
    ...(onOpenGlobalSettings ? [{ label: "⚙ Global Settings (Theme, Sync & Reset)", sub: "Settings", run: onOpenGlobalSettings }] : [])
  ];

  const matchedItems = items
    .filter((i) => !i.deletedAt && (!q || i.title.toLowerCase().includes(q) || i.key.toLowerCase().includes(q) || i.tags.some((t) => t.toLowerCase().includes(q))))
    .slice(0, 7);
  const matchedActions = actions.filter((a) => !q || a.label.toLowerCase().includes(q));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card cmd-palette-card" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-palette-header">
          <Search size={16} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <input
            autoFocus
            type="text"
            className="cmd-palette-input"
            placeholder="Jump to note, switch view, or open Whiteboard…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                onClose();
              }
            }}
          />
          <span className="key-badge">ESC</span>
        </div>
        <div className="cmd-palette-list">
          {matchedItems.map((it) => (
            <button
              key={it.id}
              type="button"
              className="cmd-palette-row"
              onClick={() => {
                onSelectItem(it);
                onClose();
              }}
            >
              <span className="cmd-palette-title"><strong>{it.key}</strong> · {it.title}</span>
              <span className="cmd-palette-sub">{it.status} · {it.vitality}</span>
            </button>
          ))}
          {matchedActions.map((act) => (
            <button
              key={act.label}
              type="button"
              className="cmd-palette-row"
              onClick={() => {
                act.run();
                onClose();
              }}
            >
              <span className="cmd-palette-title">{act.label}</span>
              <span className="cmd-palette-sub">{act.sub}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
