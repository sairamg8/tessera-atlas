import { useEffect, useRef, useState } from "react";
import {
  FileText,
  GitFork,
  LayoutGrid,
  Menu,
  Network,
  PanelLeft,
  PanelRight,
  Paperclip,
  Search,
  Type,
} from "lucide-react";
import { FONT_PRESET_MAP, useVaultStore } from "../store/useVaultStore";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import type { FontPreset, UiScaleMode, WorkspaceMode } from "../types/vault";

const UI_SCALE_OPTIONS: Array<{ id: UiScaleMode; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "compact", label: "Compact" },
  { id: "default", label: "Default" },
  { id: "large", label: "Large" },
];

interface TopBarProps {
  onOpenPalette: () => void;
}

const MODES: Array<{ id: WorkspaceMode; label: string; icon: typeof FileText }> = [
  { id: "page", label: "Page", icon: FileText },
  { id: "canvas", label: "Canvas", icon: LayoutGrid },
  { id: "collections", label: "Collections", icon: GitFork },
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
    typography,
    setMode,
    setTypography,
    resetTypography,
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
        {openMenu === "typo" && (
          <div className="popover">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                paddingBottom: 8,
                marginBottom: 12,
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <span style={{ fontWeight: 600 }}>Typography &amp; Reading Comfort</span>
              <button
                onClick={resetTypography}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--link)",
                  cursor: "pointer",
                  fontSize: "var(--text-micro)",
                }}
              >
                Reset
              </button>
            </div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
                Font Family
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {(Object.keys(FONT_PRESET_MAP) as FontPreset[]).map((key) => {
                  const preset = FONT_PRESET_MAP[key];
                  const active = typography.fontPreset === key;
                  return (
                    <button
                      key={key}
                      onClick={() => setTypography({ fontPreset: key })}
                      style={{
                        padding: "7px 9px",
                        borderRadius: 8,
                        border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                        background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontWeight: 600, fontFamily: preset.cssVar }}>{preset.label}</div>
                      <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>{preset.sub}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span style={{ color: "var(--text-secondary)" }}>Prose Font Size</span>
                <span className="lw-tabular" style={{ fontFamily: "var(--font-mono)" }}>{typography.fontSize}px</span>
              </div>
              <input
                type="range"
                min={14}
                max={20}
                step={0.5}
                value={typography.fontSize}
                onChange={(e) => setTypography({ fontSize: Number(e.target.value) })}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span style={{ color: "var(--text-secondary)" }}>Line Spacing</span>
                <span className="lw-tabular" style={{ fontFamily: "var(--font-mono)" }}>{typography.lineHeight.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={1.45}
                max={2.0}
                step={0.02}
                value={typography.lineHeight}
                onChange={(e) => setTypography({ lineHeight: Number(e.target.value) })}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
                UI Chrome Scale
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                {UI_SCALE_OPTIONS.map((opt) => {
                  const active = (typography.uiScale ?? "auto") === opt.id;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => setTypography({ uiScale: opt.id })}
                      style={{
                        padding: "6px 0",
                        borderRadius: 7,
                        border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                        background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                        cursor: "pointer",
                        fontSize: "var(--text-micro)",
                        fontWeight: 500,
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div style={{ color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
                Reading Width
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {(["62ch", "70ch", "100%"] as const).map((w) => (
                  <button
                    key={w}
                    onClick={() => setTypography({ measure: w })}
                    style={{
                      padding: "5px 0",
                      borderRadius: 7,
                      border: `1px solid ${typography.measure === w ? "var(--accent)" : "var(--border-subtle)"}`,
                      background: typography.measure === w ? "var(--accent-soft)" : "var(--bg-surface)",
                      cursor: "pointer",
                      fontSize: "var(--text-micro)",
                      fontWeight: 500,
                    }}
                  >
                    {w === "62ch" ? "Focused" : w === "70ch" ? "Balanced" : "Wide"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
