import { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  CalendarPlus,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  GitFork,
  LayoutGrid,
  MoreVertical,
  Paperclip,
  Plus,
  Star,
} from "lucide-react";
import { formatLocalDate, getDailyTaskSummary } from "../lib/dailyTasks";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { useVaultStore } from "../store/useVaultStore";
import type { VaultNote } from "../types/vault";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { buildFolderTree } from "./sidebar/folderTree";
import { SidebarFolderTree } from "./sidebar/SidebarFolderTree";
import {
  SidebarModals,
  type ConfirmTrashState,
  type FolderDialogState,
  type NoteMenuState,
} from "./sidebar/SidebarModals";
import { SidebarPinnedSection } from "./sidebar/SidebarPinnedSection";
import { SidebarTrashSection } from "./sidebar/SidebarTrashSection";

export function Sidebar() {
  const isPaneActive = useLoreweftPaneActive();
  const {
    notes,
    folders,
    attachments,
    activeNoteId,
    activeMode,
    activeTagFilter,
    activeWorkspaceId,
    diskVaultPath,
    canvasBoards,
    activeCanvasBoardId,
    createCanvasBoard,
    switchCanvasBoard,
    setActiveNote,
    setMode,
    setTagFilter,
    createNote,
    duplicateNote,
    deleteNote,
    renameNoteAndLinks,
    toggleFavoriteNote,
    togglePinNote,
    togglePinAttachment,
    openDailyNote,
    openTomorrowNote,
    createFolder,
    renameFolder,
    deleteFolder,
    moveNoteToFolder,
    openLocalVault,
    restoreTrashedNote,
    permanentlyDeleteNote,
    emptyTrash,
    setSidebarOpen,
  } = useVaultStore();

  const [trashExpanded, setTrashExpanded] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(258);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    Projects: true,
    Knowledge: true,
    Daily: true,
    Inbox: true,
  });
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [noteMenu, setNoteMenu] = useState<NoteMenuState>(null);
  const [noteRenameInput, setNoteRenameInput] = useState("");
  const [confirmTrash, setConfirmTrash] = useState<ConfirmTrashState>(null);
  const [sidebarNotice, setSidebarNotice] = useState<string | null>(null);
  const [todayKey, setTodayKey] = useState(() => formatLocalDate());
  const resizingRef = useRef(false);

  useEffect(() => {
    const refreshDate = () => setTodayKey(formatLocalDate());
    const interval = setInterval(refreshDate, 60_000);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmTrash) setConfirmTrash(null);
      else if (noteMenu) setNoteMenu(null);
      else if (folderDialog) setFolderDialog(null);
    };
    const onBack = (e: Event) => {
      if (confirmTrash) {
        setConfirmTrash(null);
        e.preventDefault();
      } else if (noteMenu) {
        setNoteMenu(null);
        e.preventDefault();
      } else if (folderDialog) {
        setFolderDialog(null);
        e.preventDefault();
      }
    };
    if (isPaneActive) {
      window.addEventListener("keydown", onKeyDown);
    }
    window.addEventListener("loreweft:back", onBack);
    return () => {
      if (isPaneActive) {
        window.removeEventListener("keydown", onKeyDown);
      }
      window.removeEventListener("loreweft:back", onBack);
    };
  }, [isPaneActive, confirmTrash, noteMenu, folderDialog]);

  const openNoteActions = (note: VaultNote) => {
    setNoteRenameInput(note.title);
    setNoteMenu({ note, view: "menu" });
  };

  const desktopMode = isDesktopRuntime() && !isAndroidTauriRuntime();
  const activeBoardName =
    canvasBoards.find((b) => b.id === activeCanvasBoardId)?.name ?? "Main Canvas";
  const canvasShortcutLabel =
    activeBoardName === "Main Canvas" ? "Canvas" : `Canvas · ${activeBoardName}`;
  const vaultFolderName = diskVaultPath
    ? diskVaultPath.split(/[\\/]/).filter(Boolean).pop() ?? diskVaultPath
    : "Open Local Vault";

  const closeOnMobile = () => {
    const scopeEl = document.querySelector<HTMLElement>(".atlas-scope-loreweft");
    const containerWidth = scopeEl?.clientWidth ?? 0;
    const effectiveWidth =
      containerWidth > 0 ? Math.min(window.innerWidth, containerWidth) : window.innerWidth;
    if (effectiveWidth <= 900) setSidebarOpen(false);
  };

  const openCanvasShortcut = () => {
    if (canvasBoards.length === 0) {
      createCanvasBoard("Main Canvas");
    } else if (!canvasBoards.some((b) => b.id === activeCanvasBoardId)) {
      switchCanvasBoard(canvasBoards[0].id);
    }
    setMode("canvas");
    closeOnMobile();
  };

  const liveNotes = useMemo(() => notes.filter((n) => !n.trashedAt), [notes]);
  const trashedNotes = useMemo(() => notes.filter((n) => Boolean(n.trashedAt)), [notes]);
  const pinnedNotes = useMemo(() => liveNotes.filter((n) => Boolean(n.pinned)), [liveNotes]);
  const pinnedAttachments = useMemo(
    () => attachments.filter((a) => Boolean(a.pinned)),
    [attachments]
  );
  const favoriteNotes = useMemo(() => liveNotes.filter((n) => n.favorite), [liveNotes]);

  const filteredNotes = useMemo(
    () => (activeTagFilter ? liveNotes.filter((n) => n.tags.includes(activeTagFilter)) : liveNotes),
    [liveNotes, activeTagFilter]
  );

  const folderTree = useMemo(
    () => buildFolderTree(activeTagFilter ? [] : folders, filteredNotes),
    [folders, filteredNotes, activeTagFilter]
  );

  const allTags = useMemo(
    () => Array.from(new Set(liveNotes.flatMap((n) => n.tags))).sort(),
    [liveNotes]
  );

  const dailySummary = useMemo(() => getDailyTaskSummary(notes, todayKey), [notes, todayKey]);

  useEffect(() => {
    const active = liveNotes.find((n) => n.id === activeNoteId);
    if (!active?.folder) return;
    const parts = active.folder.split("/").filter(Boolean);
    setExpandedFolders((prev) => {
      const next = { ...prev };
      let acc = "";
      let changed = false;
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        if (!next[acc]) {
          next[acc] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeNoteId, activeWorkspaceId, liveNotes]);

  const toggleFolder = (path: string) => {
    setExpandedFolders((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const openCreateFolderDialog = (parentPath = "") => {
    setFolderNameInput("");
    setFolderError(null);
    setFolderDialog({ mode: "create", parentPath });
  };

  const openRenameFolderDialog = (folderPath: string) => {
    const leaf = folderPath.split("/").pop() ?? folderPath;
    setFolderNameInput(leaf);
    setFolderError(null);
    setFolderDialog({ mode: "rename", folderPath });
  };

  const submitFolderDialog = async () => {
    if (!folderDialog) return;
    const trimmed = folderNameInput.trim();
    if (!trimmed) {
      setFolderError("Folder name cannot be empty.");
      return;
    }

    if (folderDialog.mode === "create") {
      const fullPath = folderDialog.parentPath
        ? `${folderDialog.parentPath}/${trimmed}`
        : trimmed;
      const res = await createFolder(fullPath);
      if (!res.ok) {
        setFolderError(res.message ?? "Could not create folder.");
        return;
      }
      setExpandedFolders((prev) => ({
        ...prev,
        ...(folderDialog.parentPath ? { [folderDialog.parentPath]: true } : {}),
        [fullPath]: true,
      }));
      setFolderDialog(null);
    } else if (folderDialog.mode === "rename") {
      const parent = folderDialog.folderPath.split("/").slice(0, -1).join("/");
      const nextPath = parent ? `${parent}/${trimmed}` : trimmed;
      const res = await renameFolder(folderDialog.folderPath, nextPath);
      if (!res.ok) {
        setFolderError(res.message ?? "Could not rename folder.");
        return;
      }
      setExpandedFolders((prev) => ({ ...prev, [nextPath]: true }));
      setFolderDialog(null);
    }
  };

  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(420, Math.max(220, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = () => {
      resizingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleFolderDrop = async (e: React.DragEvent, targetFolderPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolder(null);

    const draggedNoteId = e.dataTransfer.getData("application/x-loreweft-note");
    if (draggedNoteId) {
      moveNoteToFolder(draggedNoteId, targetFolderPath);
      setExpandedFolders((prev) => ({ ...prev, [targetFolderPath]: true }));
      return;
    }

    const draggedFolder = e.dataTransfer.getData("application/x-loreweft-folder");
    if (draggedFolder && draggedFolder !== targetFolderPath) {
      const leaf = draggedFolder.split("/").pop() ?? draggedFolder;
      const nextPath = targetFolderPath ? `${targetFolderPath}/${leaf}` : leaf;
      if (nextPath !== draggedFolder) {
        const res = await renameFolder(draggedFolder, nextPath);
        if (!res.ok) {
          setSidebarNotice(res.message ?? "Could not move folder.");
          setTimeout(() => setSidebarNotice(null), 3500);
          return;
        }
        if (targetFolderPath) {
          setExpandedFolders((prev) => ({ ...prev, [targetFolderPath]: true }));
        }
      }
    }
  };

  const dailyTooltip =
    dailySummary.totalPendingCount === 0
      ? "Open Today's Daily Note (⌘D)"
      : `${dailySummary.totalPendingCount} open task${dailySummary.totalPendingCount === 1 ? "" : "s"}${
          dailySummary.carryForwardCount > 0
            ? ` · ${dailySummary.carryForwardCount} carried forward (oldest ${dailySummary.maxAgeDays}d)`
            : ""
        }`;

  return (
    <>
      <aside
        className="sidebar"
        style={{ "--sidebar-w": `${sidebarWidth}px` } as React.CSSProperties}
      >
        {/* Workspace Switcher Header (no top + New Note button) */}
        <div
          style={{
            padding: "8px 10px",
            borderBottom: "1px solid var(--border-subtle)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
          }}
        >
          <WorkspaceSwitcher onSwitched={closeOnMobile} />
        </div>

        {/* Quick Shortcuts */}
        <div style={{ padding: "8px", borderBottom: "1px solid var(--border-subtle)", display: "grid", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              style={{ justifyContent: "space-between", flex: 1, fontSize: "var(--text-meta)", minWidth: 0 }}
              aria-label="Open Today's Daily Note"
              title={dailyTooltip}
              onClick={() => {
                openDailyNote();
                closeOnMobile();
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <Calendar size={14} style={{ flexShrink: 0 }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  Today's Note
                </span>
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                {dailySummary.totalPendingCount > 0 && (
                  <span className={`lw-daily-bubble tier-${dailySummary.urgency}`} title={dailyTooltip}>
                    {dailySummary.totalPendingCount}
                  </span>
                )}
                <span
                  className="only-desktop"
                  style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}
                >
                  ⌘D
                </span>
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ padding: "0 8px", gap: 4, flexShrink: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}
              aria-label="Plan Tomorrow's Daily Note"
              title="Plan Tomorrow's Daily Note"
              onClick={() => {
                openTomorrowNote();
                closeOnMobile();
              }}
            >
              <CalendarPlus size={14} style={{ flexShrink: 0 }} />
              <span>Tomorrow</span>
            </button>
          </div>

          <button
            type="button"
            className={`icon-btn ${activeMode === "canvas" ? "active" : ""}`}
            style={{ justifyContent: "flex-start", width: "100%", fontSize: "var(--text-meta)", minWidth: 0 }}
            title={`Open ${activeBoardName}`}
            onClick={openCanvasShortcut}
          >
            <LayoutGrid size={14} style={{ flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
              {canvasShortcutLabel}
            </span>
          </button>
          <button
            type="button"
            className={`icon-btn ${activeMode === "collections" ? "active" : ""}`}
            style={{ justifyContent: "flex-start", width: "100%", fontSize: "var(--text-meta)" }}
            onClick={() => {
              setMode("collections");
              closeOnMobile();
            }}
          >
            <GitFork size={14} /> Collections
          </button>
          <button
            type="button"
            className={`icon-btn ${activeMode === "attachments" ? "active" : ""}`}
            style={{ justifyContent: "space-between", width: "100%", fontSize: "var(--text-meta)" }}
            onClick={() => {
              setMode("attachments");
              closeOnMobile();
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Paperclip size={14} /> Files &amp; Media
            </span>
            {attachments.length > 0 && (
              <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                {attachments.length}
              </span>
            )}
          </button>
        </div>

        {/* Pinned, Favorites, Vault Tree, Tags & Trash */}
        <div style={{ flex: 1, overflowY: "auto", padding: "10px 8px" }}>
          <SidebarPinnedSection
            pinnedNotes={pinnedNotes}
            pinnedAttachments={pinnedAttachments}
            activeNoteId={activeNoteId}
            activeMode={activeMode}
            onSelectNote={(id) => {
              setActiveNote(id, true);
              closeOnMobile();
            }}
            onOpenNoteActions={openNoteActions}
            onOpenFiles={() => {
              setMode("attachments");
              closeOnMobile();
            }}
            onUnpinAttachment={togglePinAttachment}
          />

          {favoriteNotes.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div
                style={{
                  padding: "0 8px 6px",
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--status-warn)",
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <Star size={11} fill="currentColor" />
                <span>Favorites</span>
              </div>
              <div style={{ display: "grid", gap: 2 }}>
                {favoriteNotes.map((n) => {
                  const isActive = n.id === activeNoteId && activeMode === "page";
                  return (
                    <div
                      key={`fav-${n.id}`}
                      className={`lw-note-row ${isActive ? "active" : ""}`}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openNoteActions(n);
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNote(n.id, true);
                          closeOnMobile();
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: "left",
                          padding: "5px 9px",
                          border: "none",
                          background: "transparent",
                          color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                          fontWeight: isActive ? 500 : 400,
                          fontSize: "var(--text-meta)",
                          cursor: "pointer",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {n.icon ? `${n.icon} ` : ""}
                        {n.title || "Untitled Note"}
                      </button>
                      <span
                        className="lw-note-actions"
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="lw-note-more"
                          onClick={(e) => {
                            e.stopPropagation();
                            openNoteActions(n);
                          }}
                          title={`Actions for ${n.title || "note"}`}
                          aria-label={`Actions for ${n.title || "note"}`}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--text-muted)",
                            cursor: "pointer",
                          }}
                        >
                          <MoreVertical size={13} />
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Vault Files Header */}
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-loreweft-folder")) {
                e.preventDefault();
                setDragOverFolder("__root__");
              }
            }}
            onDragLeave={() => {
              if (dragOverFolder === "__root__") setDragOverFolder(null);
            }}
            onDrop={(e) => void handleFolderDrop(e, "")}
            style={{
              padding: "3px 8px 6px",
              fontSize: "var(--text-micro)",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: dragOverFolder === "__root__" ? "var(--accent)" : "var(--text-muted)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderRadius: 6,
              background: dragOverFolder === "__root__" ? "var(--accent-soft)" : "transparent",
            }}
          >
            <span>Vault Files</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {activeTagFilter && (
                <button
                  type="button"
                  onClick={() => setTagFilter(null)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--link)",
                    cursor: "pointer",
                    fontSize: "var(--text-micro)",
                    textTransform: "none",
                  }}
                >
                  Clear #{activeTagFilter}
                </button>
              )}
              <button
                type="button"
                onClick={() => openCreateFolderDialog("")}
                title="New Folder"
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: 2,
                  display: "inline-flex",
                }}
              >
                <FolderPlus size={13} />
              </button>
              <button
                type="button"
                onClick={() => setExpandedFolders({})}
                title="Collapse all folders"
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: 2,
                  display: "inline-flex",
                }}
              >
                <FolderMinus size={12.5} />
              </button>
            </span>
          </div>

          {sidebarNotice && (
            <div
              style={{
                margin: "4px 6px 8px",
                padding: "6px 8px",
                borderRadius: 7,
                background: "var(--bg-surface)",
                border: "1px solid var(--status-warn)",
                color: "var(--status-warn)",
                fontSize: "var(--text-meta)",
              }}
            >
              {sidebarNotice}
            </div>
          )}

          {/* Folder Tree */}
          <div style={{ display: "grid", gap: 2 }}>
            <SidebarFolderTree
              nodes={folderTree}
              expandedFolders={expandedFolders}
              dragOverFolder={dragOverFolder}
              activeNoteId={activeNoteId}
              activeMode={activeMode}
              onToggleFolder={toggleFolder}
              onSetDragOverFolder={setDragOverFolder}
              onFolderDrop={handleFolderDrop}
              onCreateNoteInFolder={(folderPath) => {
                createNote(folderPath, "");
                setExpandedFolders((prev) => ({ ...prev, [folderPath]: true }));
                closeOnMobile();
              }}
              onOpenCreateFolder={openCreateFolderDialog}
              onOpenRenameFolder={openRenameFolderDialog}
              onOpenDeleteFolder={(folderPath) =>
                setFolderDialog({ mode: "delete", folderPath })
              }
              onSelectNote={(id) => {
                setActiveNote(id, true);
                closeOnMobile();
              }}
              onOpenNoteActions={openNoteActions}
            />

            {liveNotes.length === 0 && (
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
            {liveNotes.length > 0 && activeTagFilter && filteredNotes.length === 0 && (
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
          </div>

          <SidebarTrashSection
            trashedNotes={trashedNotes}
            expanded={trashExpanded}
            onToggleExpanded={() => setTrashExpanded((v) => !v)}
            onRequestEmptyTrash={() => setConfirmTrash({ kind: "empty" })}
            onRestoreNote={restoreTrashedNote}
            onRequestDeleteSingle={(note) => setConfirmTrash({ kind: "single", note })}
          />

          {allTags.length > 0 && (
            <>
              <div
                style={{
                  padding: "10px 8px 6px",
                  fontSize: "var(--text-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--text-muted)",
                }}
              >
                Tags
              </div>
              <div style={{ padding: "0 8px", display: "flex", flexWrap: "wrap", gap: 5 }}>
                {allTags.map((tag) => {
                  const active = activeTagFilter === tag;
                  return (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => setTagFilter(active ? null : tag)}
                      style={{
                        padding: "3px 9px",
                        borderRadius: 999,
                        border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                        background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                        color: active ? "var(--accent)" : "var(--text-secondary)",
                        fontSize: "var(--text-micro)",
                        cursor: "pointer",
                      }}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {desktopMode && (
          <div
            style={{
              padding: "8px 12px",
              borderTop: "1px solid var(--border-subtle)",
              background: "var(--bg-sidebar)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              fontSize: "var(--text-meta)",
            }}
          >
            <span
              title={diskVaultPath ?? "Select a local Markdown vault folder"}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                minWidth: 0,
                color: "var(--text-secondary)",
                fontFamily: "var(--font-mono)",
              }}
            >
              <FolderOpen size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {vaultFolderName}
              </span>
            </span>
            <button
              type="button"
              className="icon-btn bordered"
              style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
              onClick={() => void openLocalVault()}
              title="Open another local Markdown vault folder"
            >
              Open
            </button>
          </div>
        )}
      </aside>

      <div
        className="lw-sidebar-resizer"
        onPointerDown={startSidebarResize}
        title="Drag to resize sidebar"
      />

      <SidebarModals
        folderDialog={folderDialog}
        folderNameInput={folderNameInput}
        folderError={folderError}
        setFolderNameInput={setFolderNameInput}
        setFolderDialog={setFolderDialog}
        submitFolderDialog={submitFolderDialog}
        deleteFolder={deleteFolder}
        noteMenu={noteMenu}
        noteRenameInput={noteRenameInput}
        setNoteRenameInput={setNoteRenameInput}
        setNoteMenu={setNoteMenu}
        folders={folders}
        renameNoteAndLinks={renameNoteAndLinks}
        moveNoteToFolder={moveNoteToFolder}
        duplicateNote={duplicateNote}
        togglePinNote={togglePinNote}
        toggleFavoriteNote={toggleFavoriteNote}
        deleteNote={deleteNote}
        onExpandFolder={(f) => setExpandedFolders((prev) => ({ ...prev, [f]: true }))}
        onCloseMobile={closeOnMobile}
        confirmTrash={confirmTrash}
        trashedCount={trashedNotes.length}
        setConfirmTrash={setConfirmTrash}
        emptyTrash={emptyTrash}
        permanentlyDeleteNote={permanentlyDeleteNote}
      />
    </>
  );
}
