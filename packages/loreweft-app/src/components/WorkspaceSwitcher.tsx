import { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { registerLoreweftBackHandler } from "../lib/backStack";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import {
  selectLiveNotes,
  useVaultStore,
  WORKSPACE_ACCENT_COLORS,
} from "../store/useVaultStore";
import type { WorkspaceRecord, WorkspaceStorageKind } from "../types/vault";
import { WorkspaceDeleteModal } from "./workspace/WorkspaceDeleteModal";
import { WorkspaceFormModal } from "./workspace/WorkspaceFormModal";

interface WorkspaceSwitcherProps {
  onSwitched?: () => void;
}

export function WorkspaceSwitcher({ onSwitched }: WorkspaceSwitcherProps) {
  const isPaneActive = useLoreweftPaneActive();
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
    document.addEventListener("mousedown", onDocClick);
    if (isPaneActive) {
      window.addEventListener("keydown", onKeyDown);
    }
    const offModalBack = deleteTarget || modalMode !== "none"
      ? registerLoreweftBackHandler(() => {
          if (deleteTarget) {
            setDeleteTarget(null);
            return true;
          }
          if (modalMode !== "none") {
            setModalMode("none");
            return true;
          }
          return false;
        }, 30)
      : undefined;
    const offMenuBack = open
      ? registerLoreweftBackHandler(() => {
          setOpen(false);
          return true;
        }, 20)
      : undefined;
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      if (isPaneActive) {
        window.removeEventListener("keydown", onKeyDown);
      }
      offModalBack?.();
      offMenuBack?.();
    };
  }, [isPaneActive, deleteTarget, modalMode, open]);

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
      <button
        type="button"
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
            fontSize: "var(--fs-secondary)",
            flexShrink: 0,
          }}
        >
          {activeWs?.icon ?? "🧭"}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontSize: "var(--fs-secondary)",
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
          <div
            style={{
              fontSize: "var(--text-micro)",
              color: "var(--text-muted)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {activeWs?.storageKind === "local-folder" ? "Local Vault" : "Browser Vault"} · {liveCount} notes
            {attachments.length > 0 ? ` · ${attachments.length} files` : ""}
          </div>
        </div>
      </button>

      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            width: "min(276px, calc(100vw - 24px))",
            zIndex: 90,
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
              type="button"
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
                    type="button"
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
                          fontSize: "var(--fs-secondary)",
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
                    type="button"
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
                      type="button"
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
              type="button"
              className="icon-btn"
              style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
              onClick={openCreateModal}
            >
              <Plus size={13} style={{ color: "var(--accent)" }} /> New Workspace
            </button>
            {desktop && !androidNative && (
              <button
                type="button"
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
                type="button"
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

      {modalMode !== "none" && (
        <WorkspaceFormModal
          mode={modalMode}
          nameInput={nameInput}
          setNameInput={setNameInput}
          iconInput={iconInput}
          setIconInput={setIconInput}
          accentInput={accentInput}
          setAccentInput={setAccentInput}
          attachmentsDirInput={attachmentsDirInput}
          setAttachmentsDirInput={setAttachmentsDirInput}
          storageKind={storageKind}
          androidNative={androidNative}
          statusMsg={statusMsg}
          busy={busy}
          onClose={() => setModalMode("none")}
          onSubmit={modalMode === "create" ? handleCreate : handleSaveSettings}
        />
      )}

      {deleteTarget && (
        <WorkspaceDeleteModal
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={async (id) => {
            setDeleteTarget(null);
            await removeWorkspaceFromList(id);
          }}
        />
      )}
    </div>
  );
}
