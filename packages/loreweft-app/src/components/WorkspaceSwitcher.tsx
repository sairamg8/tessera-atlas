import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  Pin,
  Plus,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import {
  selectLiveNotes,
  useVaultStore,
  WORKSPACE_ACCENT_COLORS,
  WORKSPACE_ICONS,
} from "../store/useVaultStore";
import type { WorkspaceRecord, WorkspaceStorageKind } from "../types/vault";

interface WorkspaceSwitcherProps {
  onSwitched?: () => void;
}

export function WorkspaceSwitcher({ onSwitched }: WorkspaceSwitcherProps) {
  const {
    workspaces,
    activeWorkspaceId,
    notes,
    attachments,
    switchWorkspace,
    createWorkspace,
    openLocalFolderWorkspace,
    updateWorkspaceMeta,
    removeWorkspaceFromList,
    revealActiveWorkspaceInOs,
  } = useVaultStore();

  const [open, setOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"none" | "create" | "settings">("none");
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceRecord | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [iconInput, setIconInput] = useState("🚀");
  const [accentInput, setAccentInput] = useState(WORKSPACE_ACCENT_COLORS[1]);
  const [attachmentsDirInput, setAttachmentsDirInput] = useState("Assets");
  const [storageKind, setStorageKind] = useState<WorkspaceStorageKind>(
    isDesktopRuntime() ? "local-folder" : "browser-local"
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const desktop = isDesktopRuntime();
  const androidNative = isAndroidTauriRuntime();
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const liveCount = selectLiveNotes(notes).length;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (modalMode !== "none") {
        setModalMode("none");
      } else if (open) {
        setOpen(false);
      }
    };
    const onBack = (e: Event) => {
      if (deleteTarget) {
        setDeleteTarget(null);
        e.preventDefault();
      } else if (modalMode !== "none") {
        setModalMode("none");
        e.preventDefault();
      } else if (open) {
        setOpen(false);
        e.preventDefault();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("loreweft:back", onBack);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("loreweft:back", onBack);
    };
  }, [deleteTarget, modalMode, open]);

  const openCreateModal = () => {
    setOpen(false);
    setNameInput("");
    setIconInput("📚");
    setAccentInput(WORKSPACE_ACCENT_COLORS[Math.floor(Math.random() * WORKSPACE_ACCENT_COLORS.length)]);
    setAttachmentsDirInput("Assets");
    setStorageKind(desktop ? "local-folder" : "browser-local");
    setStatusMsg(null);
    setModalMode("create");
  };

  const openSettingsModal = () => {
    if (!activeWs) return;
    setOpen(false);
    setNameInput(activeWs.name);
    setIconInput(activeWs.icon);
    setAccentInput(activeWs.accentColor);
    setAttachmentsDirInput(activeWs.attachmentsDir || "Assets");
    setStatusMsg(null);
    setModalMode("settings");
  };

  const handleCreate = async () => {
    if (!nameInput.trim()) {
      setStatusMsg("Please enter a workspace name.");
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    const res = await createWorkspace({
      name: nameInput.trim(),
      icon: iconInput,
      accentColor: accentInput,
      storageKind,
      attachmentsDir: attachmentsDirInput.trim() || "Assets",
    });
    setBusy(false);
    if (res.ok) {
      setModalMode("none");
      onSwitched?.();
    } else {
      setStatusMsg(res.message);
    }
  };

  const handleSaveSettings = async () => {
    if (!activeWs) return;
    if (!nameInput.trim()) {
      setStatusMsg("Workspace name cannot be empty.");
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    await updateWorkspaceMeta(activeWs.id, {
      name: nameInput.trim(),
      icon: iconInput,
      accentColor: accentInput,
      attachmentsDir: attachmentsDirInput.trim() || "Assets",
    });
    setBusy(false);
    setModalMode("none");
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", minWidth: 0, flex: 1 }}>
      {/* Active Workspace Trigger */}
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 8,
          background: open ? "var(--bg-surface-hover)" : "transparent",
          border: "1px solid transparent",
          borderRadius: 8,
          padding: "4px 6px",
          cursor: "pointer",
          textAlign: "left",
          minWidth: 0,
        }}
        title="Switch or manage workspaces"
      >
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 7,
            background: `${activeWs?.accentColor ?? "var(--accent)"}24`,
            border: `1px solid ${activeWs?.accentColor ?? "var(--accent)"}55`,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "var(--text-secondary)",
            flexShrink: 0,
          }}
        >
          {activeWs?.icon ?? "🧭"}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontSize: "var(--text-secondary)",
              fontWeight: 650,
              display: "flex",
              alignItems: "center",
              gap: 4,
              color: "var(--text-primary)",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {activeWs?.name ?? "Personal Lore"}
            </span>
            <ChevronDown size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          </div>
          <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {activeWs?.storageKind === "local-folder" ? "Local Vault" : "Browser Vault"} · {liveCount} notes
            {attachments.length > 0 ? ` · ${attachments.length} files` : ""}
          </div>
        </div>
      </button>

      {/* Workspace Switcher Popover */}
      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            width: 276,
            zIndex: 80,
            borderRadius: 12,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
            boxShadow: "var(--shadow-lg)",
            padding: 8,
            display: "grid",
            gap: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "2px 6px 4px",
              fontSize: "var(--text-micro)",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: "var(--text-muted)",
            }}
          >
            <span>Workspaces ({workspaces.length})</span>
            <button
              onClick={openSettingsModal}
              title="Active Workspace Settings"
              style={{
                background: "none",
                border: "none",
                color: "var(--text-secondary)",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: "var(--text-micro)",
                textTransform: "none",
              }}
            >
              <Settings size={11} /> Settings
            </button>
          </div>

          <div style={{ maxHeight: 220, overflowY: "auto", display: "grid", gap: 3 }}>
            {workspaces.map((ws) => {
              const active = ws.id === activeWorkspaceId;
              return (
                <div
                  key={ws.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 7px",
                    borderRadius: 8,
                    background: active ? "var(--accent-soft)" : "transparent",
                    border: `1px solid ${active ? "var(--accent)" : "transparent"}`,
                  }}
                >
                  <button
                    onClick={async () => {
                      setOpen(false);
                      if (!active) {
                        await switchWorkspace(ws.id);
                        onSwitched?.();
                      }
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      background: "none",
                      border: "none",
                      padding: 0,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 6,
                        background: `${ws.accentColor}26`,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "var(--text-meta)",
                        flexShrink: 0,
                      }}
                    >
                      {ws.icon}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: "var(--text-secondary)",
                          fontWeight: active ? 600 : 500,
                          color: "var(--text-primary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {ws.name}
                      </div>
                      <div
                        style={{
                          fontSize: "var(--text-micro)",
                          color: "var(--text-muted)",
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {ws.storageKind === "local-folder" ? <HardDrive size={9} /> : <Globe size={9} />}
                        <span>
                          {ws.path
                            ? ws.path.split(/[\\/]/).slice(-2).join("/")
                            : "Browser IndexedDB"}
                        </span>
                      </div>
                    </div>
                    {active && <Check size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />}
                  </button>

                  <button
                    className="icon-btn"
                    onClick={() => void updateWorkspaceMeta(ws.id, { pinned: !ws.pinned })}
                    title={ws.pinned ? "Unpin workspace" : "Pin workspace"}
                    aria-label={ws.pinned ? "Unpin workspace" : "Pin workspace"}
                    style={{
                      color: ws.pinned ? "var(--accent)" : "var(--text-muted)",
                      padding: 4,
                    }}
                  >
                    <Pin size={13} />
                  </button>
                  {workspaces.length > 1 && (
                    <button
                      className="icon-btn"
                      onClick={() => {
                        setOpen(false);
                        setDeleteTarget(ws);
                      }}
                      title={
                        ws.storageKind === "local-folder"
                          ? "Detach folder from list"
                          : "Delete workspace"
                      }
                      aria-label={
                        ws.storageKind === "local-folder"
                          ? `Detach ${ws.name}`
                          : `Delete ${ws.name}`
                      }
                      style={{
                        color: "var(--text-muted)",
                        padding: 4,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div
            style={{
              borderTop: "1px solid var(--border-subtle)",
              paddingTop: 6,
              display: "grid",
              gap: 3,
            }}
          >
            <button
              className="icon-btn"
              style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
              onClick={openCreateModal}
            >
              <Plus size={13} style={{ color: "var(--accent)" }} /> New Workspace
            </button>
            {desktop && !androidNative && (
              <button
                className="icon-btn"
                style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
                onClick={async () => {
                  setOpen(false);
                  await openLocalFolderWorkspace();
                  onSwitched?.();
                }}
              >
                <FolderOpen size={13} style={{ color: "var(--accent)" }} /> Open Local Folder / Obsidian Vault
              </button>
            )}
            {desktop && !androidNative && activeWs?.path && (
              <button
                className="icon-btn"
                style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
                onClick={() => {
                  setOpen(false);
                  void revealActiveWorkspaceInOs();
                }}
              >
                <ExternalLink size={13} /> Reveal Folder in OS
              </button>
            )}
          </div>
        </div>
      )}

      {/* Create / Settings Modal (portaled to body so mobile sidebar transform never traps fixed positioning) */}
      {modalMode !== "none" &&
        createPortal(
          <div
            className="lw-modal-backdrop"
            onClick={() => setModalMode("none")}
          >
            <div
              className="lw-modal-card"
              role="dialog"
              aria-modal="true"
              aria-label={modalMode === "create" ? "Create New Workspace" : "Workspace Settings"}
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: 440,
                display: "grid",
                gap: 14,
              }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                  {modalMode === "create" ? "Create New Workspace" : "Workspace Settings"}
                </div>
                <button className="icon-btn" onClick={() => setModalMode("none")} aria-label="Close">
                  <X size={20} />
                </button>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
                  Workspace Name
                </label>
                <input
                  autoFocus
                  className="lw-input"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      void (modalMode === "create" ? handleCreate() : handleSaveSettings());
                    }
                  }}
                  placeholder="e.g. Engineering Wiki, Research Vault, Work..."
                  style={{
                    padding: "8px 11px",
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-surface)",
                    fontSize: "var(--text-secondary)",
                    outline: "none",
                  }}
                />
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
                  Icon &amp; Accent Color
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {WORKSPACE_ICONS.map((ic) => (
                    <button
                      key={ic}
                      type="button"
                      onClick={() => setIconInput(ic)}
                      style={{
                        minWidth: 36,
                        minHeight: 36,
                        borderRadius: 7,
                        border: `1px solid ${iconInput === ic ? "var(--accent)" : "var(--border-subtle)"}`,
                        background: iconInput === ic ? "var(--accent-soft)" : "var(--bg-surface)",
                        cursor: "pointer",
                        fontSize: "var(--text-body)",
                      }}
                    >
                      {ic}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                  {WORKSPACE_ACCENT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAccentInput(c)}
                      aria-label={`Accent ${c}`}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: "50%",
                        background: c,
                        border: accentInput === c ? "2px solid var(--text-primary)" : "2px solid transparent",
                        cursor: "pointer",
                      }}
                    />
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
                  Attachments Folder Name
                </label>
                <input
                  className="lw-input"
                  value={attachmentsDirInput}
                  onChange={(e) => setAttachmentsDirInput(e.target.value)}
                  placeholder="Assets"
                  style={{
                    padding: "7px 10px",
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-surface)",
                    fontSize: "var(--text-secondary)",
                    fontFamily: "var(--font-mono)",
                    outline: "none",
                  }}
                />
              </div>

              {statusMsg && (
                <div style={{ fontSize: "var(--text-meta)", color: "var(--status-warn)" }}>{statusMsg}</div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button className="icon-btn bordered" onClick={() => setModalMode("none")}>
                  Cancel
                </button>
                <button
                  className="icon-btn bordered active"
                  disabled={busy}
                  onClick={() => void (modalMode === "create" ? handleCreate() : handleSaveSettings())}
                  style={{ fontWeight: 600, padding: "0 14px" }}
                >
                  {busy
                    ? "Working..."
                    : modalMode === "create"
                    ? storageKind === "local-folder" && !androidNative
                      ? "Choose Folder & Create"
                      : "Create Workspace"
                    : "Save Changes"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* In-app Workspace Detach / Delete Confirmation Modal (replaces browser window.confirm) */}
      {deleteTarget &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setDeleteTarget(null)}>
            <div
              className="lw-modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Remove Workspace"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 400, display: "grid", gap: 12 }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                  {deleteTarget.storageKind === "local-folder"
                    ? `Detach “${deleteTarget.name}”?`
                    : `Delete “${deleteTarget.name}”?`}
                </div>
                <button className="icon-btn" onClick={() => setDeleteTarget(null)} aria-label="Close">
                  <X size={20} />
                </button>
              </div>
              <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                {deleteTarget.storageKind === "local-folder"
                  ? "This removes the workspace shortcut from Loreweft. Your local Markdown files and attachments on disk will NOT be deleted."
                  : "This permanently deletes this browser workspace and all of its stored notes and attachments."}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="icon-btn bordered" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </button>
                <button
                  className="icon-btn bordered"
                  style={{ color: "var(--status-warn)", fontWeight: 600, padding: "0 14px" }}
                  onClick={async () => {
                    const id = deleteTarget.id;
                    setDeleteTarget(null);
                    await removeWorkspaceFromList(id);
                  }}
                >
                  {deleteTarget.storageKind === "local-folder" ? "Detach" : "Delete"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
