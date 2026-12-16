import { useEffect, useRef, useState } from "react";
import {
  Columns3,
  FileText,
  LayoutGrid,
  Menu,
  Network,
  PanelLeft,
  PanelRight,
  Paperclip,
  Search,
  Type,
} from "lucide-react";
import { useVaultStore } from "../store/useVaultStore";
import { TypographyPopover } from "./TypographyPopover";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import type { WorkspaceMode } from "../types/vault";

interface TopBarProps {
  onOpenPalette: () => void;
}

const MODES: Array<{ id: WorkspaceMode; label: string; icon: typeof FileText }> = [
  { id: "page", label: "Page", icon: FileText },
  { id: "board", label: "Board", icon: Columns3 },
  { id: "canvas", label: "Canvas", icon: LayoutGrid },
  { id: "graph", label: "Graph", icon: Network },
  { id: "attachments", label: "Files", icon: Paperclip },
];

export function TopBar({ onOpenPalette }: TopBarProps) {
  const isPaneActive = useLoreweftPaneActive();
  const {
    workspaces,
    activeWorkspaceId,
    notes,
    activeNoteId,
    activeMode,
    setMode,
    toggleSidebar,
    toggleInspector,
  } = useVaultStore();

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const activeNote =
    notes.find((n) => n.id === activeNoteId && !n.trashedAt) ??
    notes.find((n) => !n.trashedAt) ??
    null;
  const [openMenu, setOpenMenu] = useState<"typo" | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const mobilePrimaryTitle =
    activeMode === "page"
      ? activeNote
        ? activeNote.title || "Untitled Note"
        : "No Active Notes"
      : MODES.find((m) => m.id === activeMode)?.label ?? "Loreweft";
  const mobileSubTitle =
    activeMode === "page"
      ? activeNote
        ? `${activeWs?.name ?? "Loreweft"} · ${activeNote.folder || "Inbox"}`
        : `${activeWs?.name ?? "Loreweft"} Workspace`
      : `${activeWs?.name ?? "Loreweft"} Workspace`;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openMenu !== null) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    if (isPaneActive) {
      window.addEventListener("keydown", onKeyDown);
    }
    const offBack = openMenu !== null
      ? registerLoreweftBackHandler(() => {
          setOpenMenu(null);
          return true;
        }, 20)
      : undefined;
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      if (isPaneActive) {
        window.removeEventListener("keydown", onKeyDown);
      }
      offBack?.();
    };
  }, [isPaneActive, openMenu]);

  return (
    <header className="topbar">
      {/* Left: Sidebar Toggle & Breadcrumb */}
      <div className="topbar-group">
        <button className="icon-btn" onClick={toggleSidebar} title="Toggle Vault Sidebar" aria-label="Toggle Vault Sidebar">
          <PanelLeft size={16} className="only-desktop" />
          <Menu size={20} className="only-mobile" />
        </button>

        {/* Desktop breadcrumb */}
        <span
          className="only-desktop"
          style={{
            fontWeight: 650,
            letterSpacing: "-0.02em",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            maxWidth: 150,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          <span>{activeWs?.icon ?? "🧭"}</span>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{activeWs?.name ?? "Loreweft"}</span>
        </span>
        {activeMode === "page" && activeNote ? (
          <>
            <span className="topbar-breadcrumb-sep only-desktop" style={{ color: "var(--text-muted)" }}>/</span>
            <span
              className="topbar-folder-crumb only-desktop"
              style={{
                color: "var(--text-secondary)",
                maxWidth: 130,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {activeNote.folder}
            </span>
            <span className="topbar-breadcrumb-sep only-desktop" style={{ color: "var(--text-muted)" }}>/</span>
            <span
              className="only-desktop"
              style={{
                fontWeight: 500,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                maxWidth: 180,
              }}
            >
              {activeNote.title || "Untitled Note"}
            </span>
          </>
        ) : (
          <>
            <span className="topbar-breadcrumb-sep only-desktop" style={{ color: "var(--text-muted)" }}>/</span>
            <span className="only-desktop" style={{ color: "var(--text-secondary)", fontWeight: 500 }}>
              {activeMode === "page" ? "Empty Vault" : MODES.find((m) => m.id === activeMode)?.label}
            </span>
          </>
        )}

        {/* Mobile stacked title */}
        <div className="topbar-title-stack only-mobile">
          <span className="topbar-title-primary">{mobilePrimaryTitle}</span>
          <span className="topbar-title-sub">{mobileSubTitle}</span>
        </div>
      </div>

      {/* Center: Obsidian + AFFiNE Hybrid Mode Switcher */}
      <nav className="mode-bar" aria-label="Workspace View Mode">
        {MODES.map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              className={`mode-btn ${activeMode === m.id ? "active" : ""}`}
              onClick={() => setMode(m.id)}
            >
              <Icon size={13} />
              <span>{m.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Search, 4-Theme Picker, Typography Studio, Inspector */}
      <div className="topbar-group" ref={menuRef} style={{ position: "relative" }}>
        <button className="icon-btn bordered" onClick={onOpenPalette} title="Quick Switcher (Ctrl/Cmd+K)" aria-label="Quick Switcher Search">
          <Search size={14} className="only-desktop" />
          <Search size={20} className="only-mobile" />
          <span className="topbar-search-label" style={{ fontSize: "var(--text-meta)" }}>Search</span>
          <kbd
            className="topbar-search-kbd"
            style={{
              fontSize: "var(--text-micro)",
              fontFamily: "var(--font-mono)",
              opacity: 0.7,
              marginLeft: 4,
            }}
          >
            ⌘K
          </kbd>
        </button>

        {/* Typography Studio Button */}
        <button
          className={`icon-btn bordered topbar-desktop-only ${openMenu === "typo" ? "active" : ""}`}
          onClick={() => setOpenMenu(openMenu === "typo" ? null : "typo")}
          title="Typography & Reading Comfort"
        >
          <Type size={14} />
          <span style={{ fontSize: "var(--text-meta)", fontWeight: 600 }}>Aa</span>
        </button>

        <button className="icon-btn" onClick={toggleInspector} title="Toggle Inspector" aria-label="Toggle Page Inspector">
          <PanelRight size={16} className="only-desktop" />
          <PanelRight size={20} className="only-mobile" />
        </button>

        {/* TYPOGRAPHY POPOVER */}
        {openMenu === "typo" && <TypographyPopover />}
      </div>
    </header>
  );
}
