import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  GitFork,
  LayoutGrid,
  MoreVertical,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { formatLocalDate, getDailyTaskSummary } from "../lib/dailyTasks";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { MAX_FOLDER_DEPTH, normalizeFolderPath, useVaultStore } from "../store/useVaultStore";
import type { VaultNote } from "../types/vault";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

interface FolderTreeNode {
  name: string;
  path: string;
  depth: number;
  children: FolderTreeNode[];
  notes: VaultNote[];
}

function buildFolderTree(folderPaths: string[], liveNotes: VaultNote[]): FolderTreeNode[] {
  const allPaths = new Set<string>();
  const addWithAncestors = (raw: string) => {
    const clean = raw.split("/").filter(Boolean);
    let acc = "";
    for (const seg of clean) {
      acc = acc ? `${acc}/${seg}` : seg;
      allPaths.add(acc);
    }
  };

  for (const f of folderPaths) addWithAncestors(f);
  for (const n of liveNotes) addWithAncestors(n.folder || "Inbox");

  const nodeMap = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  const sortedPaths = Array.from(allPaths).sort((a, b) => a.localeCompare(b));
  for (const path of sortedPaths) {
    const parts = path.split("/");
    const name = parts[parts.length - 1];
    const node: FolderTreeNode = {
      name,
      path,
      depth: parts.length - 1,
      children: [],
      notes: [],
    };
    nodeMap.set(path, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join("/");
      const parent = nodeMap.get(parentPath);
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
  }

  for (const note of liveNotes) {
    const cleanFolder = normalizeFolderPath(note.folder || "Inbox") || "Inbox";
    const target = nodeMap.get(cleanFolder);
    if (target) target.notes.push(note);
  }

  return roots;
}

export function Sidebar() {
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
    setActiveNote,
    setMode,
    setTagFilter,
    createNote,
    duplicateNote,
    deleteNote,
    renameNoteAndLinks,
    toggleFavoriteNote,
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
  const [folderDialog, setFolderDialog] = useState<
    | { mode: "create"; parentPath: string }
    | { mode: "rename"; folderPath: string }
    | { mode: "delete"; folderPath: string }
    | null
  >(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [noteMenu, setNoteMenu] = useState<{
    note: VaultNote;
    view: "menu" | "rename" | "move";
  } | null>(null);
  const [noteRenameInput, setNoteRenameInput] = useState("");
  const [confirmTrash, setConfirmTrash] = useState<
    | { kind: "single"; note: VaultNote }
    | { kind: "empty" }
    | null
  >(null);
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
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("loreweft:back", onBack);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("loreweft:back", onBack);
    };
  }, [confirmTrash, noteMenu, folderDialog]);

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
    if (window.innerWidth <= 900) setSidebarOpen(false);
  };

  const liveNotes = useMemo(() => notes.filter((n) => !n.trashedAt), [notes]);
  const trashedNotes = useMemo(() => notes.filter((n) => Boolean(n.trashedAt)), [notes]);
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

  // Live Daily Carry-Forward & Urgency summary for the tiny Sidebar notification bubble
  const dailySummary = useMemo(() => getDailyTaskSummary(notes, todayKey), [notes, todayKey]);

  // Auto-expand ancestor folders whenever active note changes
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

  const collapseAllFolders = () => {
    setExpandedFolders({});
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

  const renderFolderNode = (node: FolderTreeNode) => {
    const isExpanded = Boolean(expandedFolders[node.path]);
    const visualDepth = Math.min(node.depth, 5);
    const canAddSubfolder = node.depth + 1 < MAX_FOLDER_DEPTH;
    const isDropTarget = dragOverFolder === node.path;

    return (
      <div key={node.path}>
        <div
          className={`lw-folder-row ${isDropTarget ? "drag-over" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData("application/x-loreweft-folder", node.path);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes("application/x-loreweft-note") ||
              e.dataTransfer.types.includes("application/x-loreweft-folder")
            ) {
              e.preventDefault();
              e.stopPropagation();
              setDragOverFolder(node.path);
            }
          }}
          onDragLeave={() => {
            if (dragOverFolder === node.path) setDragOverFolder(null);
          }}
          onDrop={(e) => void handleFolderDrop(e, node.path)}
          onClick={() => toggleFolder(node.path)}
          style={{ paddingLeft: 6 + visualDepth * 11 }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0, flex: 1 }}>
            {isExpanded ? (
              <ChevronDown size={11} style={{ flexShrink: 0, color: "var(--text-muted)" }} />
            ) : (
              <ChevronRight size={11} style={{ flexShrink: 0, color: "var(--text-muted)" }} />
            )}
            {isExpanded ? (
              <FolderOpen size={12.5} style={{ flexShrink: 0, color: "var(--accent)" }} />
            ) : (
              <Folder size={12.5} style={{ flexShrink: 0, color: "var(--text-muted)" }} />
            )}
            <span
              title={node.path}
              style={{
                fontWeight: 500,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {node.name}
            </span>
            {node.depth >= 5 && (
              <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", flexShrink: 0 }}>
                L{node.depth + 1}
              </span>
            )}
          </span>

          <span className="lw-folder-actions" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => {
                createNote(node.path, "Untitled Note");
                setExpandedFolders((prev) => ({ ...prev, [node.path]: true }));
                closeOnMobile();
              }}
              title={`New note in ${node.path}`}
              style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 2, display: "inline-flex" }}
            >
              <Plus size={11.5} />
            </button>
            {canAddSubfolder && (
              <button
                onClick={() => openCreateFolderDialog(node.path)}
                title={`New subfolder inside ${node.name}`}
                style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 2, display: "inline-flex" }}
              >
                <FolderPlus size={11.5} />
              </button>
            )}
            <button
              onClick={() => openRenameFolderDialog(node.path)}
              title={`Rename ${node.name}`}
              style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 2, display: "inline-flex" }}
            >
              <Pencil size={11} />
            </button>
            <button
              onClick={() => setFolderDialog({ mode: "delete", folderPath: node.path })}
              title={`Delete ${node.name}`}
              style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 2, display: "inline-flex" }}
            >
              <Trash2 size={11} />
            </button>
          </span>
        </div>

        {isExpanded && (
          <div
            style={{
              marginLeft: 11 + visualDepth * 11,
              borderLeft: "1px solid var(--border-subtle)",
              paddingLeft: 4,
              display: "grid",
              gap: 1,
            }}
          >
            {node.children.map((child) => renderFolderNode(child))}

            {node.notes.map((n) => {
              const isActive = n.id === activeNoteId && activeMode === "page";
              return (
                <div
                  key={n.id}
                  className={`lw-note-row ${isActive ? "active" : ""}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-loreweft-note", n.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openNoteActions(n);
                  }}
                >
                  <button
                    onClick={() => {
                      setActiveNote(n.id, true);
                      closeOnMobile();
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: "left",
                      padding: "5px 8px",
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
                  <span className="lw-note-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => openNoteActions(n)}
                      title={`Actions for ${n.title || "note"}`}
                      aria-label={`Actions for ${n.title || "note"}`}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-muted)",
                        cursor: "pointer",
                        padding: 3,
                        display: "inline-flex",
                      }}
                    >
                      <MoreVertical size={13} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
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
        {/* Workspace Switcher & New Note Header */}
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
          <button
            className="icon-btn bordered"
            onClick={() => {
              const defaultFolder = folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox";
              createNote(defaultFolder, "Untitled Note");
              closeOnMobile();
            }}
            title="New Note"
            aria-label="New Note"
            style={{ flexShrink: 0 }}
          >
            <Plus size={14} />
          </button>
        </div>

        {/* Quick Shortcuts (with Daily Carry-Forward Notification Bubble + Plan Tomorrow) */}
        <div style={{ padding: "8px", borderBottom: "1px solid var(--border-subtle)", display: "grid", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button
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
                  <span
                    className={`lw-daily-bubble tier-${dailySummary.urgency}`}
                    title={dailyTooltip}
                  >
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
            className={`icon-btn ${activeMode === "canvas" ? "active" : ""}`}
            style={{ justifyContent: "flex-start", width: "100%", fontSize: "var(--text-meta)", minWidth: 0 }}
            title={`Open ${activeBoardName}`}
            onClick={() => {
              setMode("canvas");
              closeOnMobile();
            }}
          >
            <LayoutGrid size={14} style={{ flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
              {canvasShortcutLabel}
            </span>
          </button>
          <button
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

        {/* Vault Tree, Favorites, Tags & Trash */}
        <div style={{ flex: 1, overflowY: "auto", padding: "10px 8px" }}>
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
                      <span className="lw-note-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => openNoteActions(n)}
                          title={`Actions for ${n.title || "note"}`}
                          aria-label={`Actions for ${n.title || "note"}`}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--text-muted)",
                            cursor: "pointer",
                            padding: 3,
                            display: "inline-flex",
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

          {/* Vault Files Header (also drop target to move a subfolder back to root!) */}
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
                onClick={collapseAllFolders}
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

          {/* Recursive Nested Folder Tree (up to 8 levels deep + Drag & Drop) */}
          <div style={{ display: "grid", gap: 2 }}>
            {folderTree.map((rootNode) => renderFolderNode(rootNode))}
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
                  className="icon-btn bordered active"
                  style={{ justifyContent: "center" }}
                  onClick={() => {
                    createNote(folders.includes("Inbox") ? "Inbox" : folders[0] || "Inbox", "Untitled Note");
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
                <button className="icon-btn bordered" onClick={() => setTagFilter(null)}>
                  Clear filter
                </button>
              </div>
            )}
          </div>

          {/* Trash & Recovery Drawer */}
          {trashedNotes.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <button
                  onClick={() => setTrashExpanded((v) => !v)}
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "5px 8px",
                    background: "none",
                    border: "none",
                    fontSize: "var(--text-micro)",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <Trash2 size={11} /> Trash ({trashedNotes.length})
                  </span>
                  <span>{trashExpanded ? "▾" : "▸"}</span>
                </button>
                <button
                  onClick={() => setConfirmTrash({ kind: "empty" })}
                  title="Empty Trash permanently"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--status-warn)",
                    fontSize: "var(--text-micro)",
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: "4px 6px",
                    flexShrink: 0,
                  }}
                >
                  Empty
                </button>
              </div>
              {trashExpanded && (
                <div style={{ display: "grid", gap: 4, padding: "4px 6px" }}>
                  {trashedNotes.map((tn) => (
                    <div
                      key={tn.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 4,
                        padding: "4px 7px",
                        borderRadius: 6,
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                        fontSize: "var(--text-meta)",
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          color: "var(--text-muted)",
                        }}
                      >
                        {tn.title || "Untitled Note"}
                      </span>
                      <span style={{ display: "flex", gap: 2, flexShrink: 0 }}>
                        <button
                          className="icon-btn"
                          onClick={() => restoreTrashedNote(tn.id)}
                          title="Restore note"
                          aria-label={`Restore ${tn.title || "note"}`}
                          style={{ color: "var(--status-ok)", padding: 4 }}
                        >
                          <RotateCcw size={13} />
                        </button>
                        <button
                          className="icon-btn"
                          onClick={() => setConfirmTrash({ kind: "single", note: tn })}
                          title="Delete permanently"
                          aria-label={`Delete ${tn.title || "note"} permanently`}
                          style={{ color: "var(--status-warn)", padding: 4 }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tags */}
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

        {/* Desktop Local Vault Picker */}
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

      {/* Drag handle to resize sidebar smoothly */}
      <div
        className="lw-sidebar-resizer"
        onPointerDown={startSidebarResize}
        title="Drag to resize sidebar"
      />

      {/* Folder Create / Rename / Delete Modal */}
      {folderDialog &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setFolderDialog(null)}>
            <div
              className="lw-modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Folder Action"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 400, display: "grid", gap: 12 }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              {folderDialog.mode === "delete" ? (
                <>
                  <div className="lw-modal-header">
                    <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                      Delete folder “{folderDialog.folderPath}”?
                    </div>
                    <button className="icon-btn" onClick={() => setFolderDialog(null)} aria-label="Close">
                      <X size={20} />
                    </button>
                  </div>
                  <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                    Choose what happens to notes inside this folder and its subfolders:
                  </div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {folderDialog.folderPath !== "Inbox" && (
                      <button
                        className="icon-btn bordered"
                        style={{ justifyContent: "flex-start", fontSize: "var(--text-secondary)" }}
                        onClick={async () => {
                          await deleteFolder(folderDialog.folderPath, "move-to-inbox");
                          setFolderDialog(null);
                        }}
                      >
                        Move notes to Inbox &amp; remove folder (Recommended)
                      </button>
                    )}
                    <button
                      className="icon-btn bordered"
                      style={{ justifyContent: "flex-start", fontSize: "var(--text-secondary)", color: "var(--status-warn)" }}
                      onClick={async () => {
                        await deleteFolder(folderDialog.folderPath, "trash-notes");
                        setFolderDialog(null);
                      }}
                    >
                      {folderDialog.folderPath === "Inbox"
                        ? "Move all notes in Inbox to Trash"
                        : "Move notes to Trash & delete folder"}
                    </button>
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button className="icon-btn bordered" onClick={() => setFolderDialog(null)}>
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="lw-modal-header">
                    <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                      {folderDialog.mode === "create"
                        ? folderDialog.parentPath
                          ? `New Subfolder in "${folderDialog.parentPath}"`
                          : "New Folder"
                        : `Rename "${folderDialog.folderPath}"`}
                    </div>
                    <button className="icon-btn" onClick={() => setFolderDialog(null)} aria-label="Close">
                      <X size={20} />
                    </button>
                  </div>
                  <input
                    autoFocus
                    className="lw-input"
                    value={folderNameInput}
                    onChange={(e) => setFolderNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submitFolderDialog();
                      if (e.key === "Escape") setFolderDialog(null);
                    }}
                    placeholder={
                      folderDialog.mode === "create"
                        ? "e.g. Architecture or Work/Q4 (up to 8 levels)"
                        : "New folder name"
                    }
                    style={{
                      padding: "8px 11px",
                      borderRadius: 8,
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-surface)",
                      fontSize: "var(--text-secondary)",
                      outline: "none",
                    }}
                  />
                  {folderError && (
                    <div style={{ fontSize: "var(--text-meta)", color: "var(--status-warn)" }}>{folderError}</div>
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button className="icon-btn bordered" onClick={() => setFolderDialog(null)}>
                      Cancel
                    </button>
                    <button
                      className="icon-btn bordered active"
                      style={{ fontWeight: 600, padding: "0 14px" }}
                      onClick={() => void submitFolderDialog()}
                    >
                      {folderDialog.mode === "create" ? "Create Folder" : "Rename"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Note Actions Sheet / Modal (Rename, Move to Folder, Duplicate, Favorite, Trash) */}
      {noteMenu &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setNoteMenu(null)}>
            <div
              className="lw-modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Note Actions"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 420, display: "grid", gap: 12 }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div
                  style={{
                    fontSize: "var(--text-title)",
                    fontWeight: 650,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    minWidth: 0,
                  }}
                >
                  {noteMenu.view === "rename"
                    ? "Rename Note"
                    : noteMenu.view === "move"
                    ? "Move Note to Folder"
                    : noteMenu.note.title || "Untitled Note"}
                </div>
                <button className="icon-btn" onClick={() => setNoteMenu(null)} aria-label="Close">
                  <X size={20} />
                </button>
              </div>

              {noteMenu.view === "menu" && (
                <div style={{ display: "grid", gap: 8 }}>
                  <button
                    type="button"
                    className="lw-action-row"
                    onClick={() => {
                      setNoteRenameInput(noteMenu.note.title);
                      setNoteMenu({ note: noteMenu.note, view: "rename" });
                    }}
                  >
                    <Pencil size={18} style={{ color: "var(--accent)", flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                      Rename Note
                    </span>
                  </button>
                  <button
                    type="button"
                    className="lw-action-row"
                    onClick={() => setNoteMenu({ note: noteMenu.note, view: "move" })}
                  >
                    <FolderInput size={18} style={{ color: "var(--status-info)", flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                      Move to Folder ({noteMenu.note.folder})
                    </span>
                  </button>
                  <button
                    type="button"
                    className="lw-action-row"
                    onClick={() => {
                      duplicateNote(noteMenu.note.id);
                      setNoteMenu(null);
                      closeOnMobile();
                    }}
                  >
                    <Copy size={18} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                      Duplicate Note
                    </span>
                  </button>
                  <button
                    type="button"
                    className="lw-action-row"
                    onClick={() => {
                      toggleFavoriteNote(noteMenu.note.id);
                      setNoteMenu(null);
                    }}
                  >
                    <Star
                      size={18}
                      fill={noteMenu.note.favorite ? "currentColor" : "none"}
                      style={{ color: "var(--status-warn)", flexShrink: 0 }}
                    />
                    <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 500 }}>
                      {noteMenu.note.favorite ? "Remove from Favorites" : "Pin to Favorites"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="lw-action-row"
                    style={{ borderColor: "var(--status-warn)" }}
                    onClick={() => {
                      deleteNote(noteMenu.note.id);
                      setNoteMenu(null);
                    }}
                  >
                    <Trash2 size={18} style={{ color: "var(--status-warn)", flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: 600, color: "var(--status-warn)" }}>
                      Move to Trash
                    </span>
                  </button>
                </div>
              )}

              {noteMenu.view === "rename" && (
                <>
                  <input
                    autoFocus
                    className="lw-input"
                    value={noteRenameInput}
                    onChange={(e) => setNoteRenameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        renameNoteAndLinks(noteMenu.note.id, noteRenameInput);
                        setNoteMenu(null);
                      }
                    }}
                    placeholder="Note title"
                    style={{
                      padding: "8px 11px",
                      borderRadius: 8,
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-surface)",
                      fontSize: "var(--text-secondary)",
                      outline: "none",
                    }}
                  />
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      className="icon-btn bordered"
                      onClick={() => setNoteMenu({ note: noteMenu.note, view: "menu" })}
                    >
                      Back
                    </button>
                    <button
                      className="icon-btn bordered active"
                      style={{ fontWeight: 600, padding: "0 14px" }}
                      onClick={() => {
                        renameNoteAndLinks(noteMenu.note.id, noteRenameInput);
                        setNoteMenu(null);
                      }}
                    >
                      Save Name
                    </button>
                  </div>
                </>
              )}

              {noteMenu.view === "move" && (
                <>
                  <div style={{ display: "grid", gap: 6, maxHeight: 280, overflowY: "auto" }}>
                    {Array.from(new Set(["Inbox", ...folders])).sort((a, b) => a.localeCompare(b)).map((f) => {
                      const isCurrent = noteMenu.note.folder === f;
                      return (
                        <button
                          key={f}
                          type="button"
                          className="lw-action-row"
                          style={{
                            borderColor: isCurrent ? "var(--accent)" : undefined,
                            background: isCurrent ? "var(--accent-soft)" : undefined,
                          }}
                          onClick={() => {
                            moveNoteToFolder(noteMenu.note.id, f);
                            setExpandedFolders((prev) => ({ ...prev, [f]: true }));
                            setNoteMenu(null);
                          }}
                        >
                          <Folder size={16} style={{ color: isCurrent ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }} />
                          <span style={{ flex: 1, fontSize: "var(--text-body)", fontWeight: isCurrent ? 600 : 450 }}>
                            {f}
                          </span>
                          {isCurrent && (
                            <span style={{ fontSize: "var(--text-micro)", color: "var(--accent)" }}>Current</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      className="icon-btn bordered"
                      onClick={() => setNoteMenu({ note: noteMenu.note, view: "menu" })}
                    >
                      Back
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Permanent Trash Deletion Confirmation Modal */}
      {confirmTrash &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={() => setConfirmTrash(null)}>
            <div
              className="lw-modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Confirm Permanent Delete"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 400, display: "grid", gap: 12 }}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
                  {confirmTrash.kind === "empty"
                    ? `Empty Trash (${trashedNotes.length})?`
                    : `Delete “${confirmTrash.note.title || "Untitled Note"}” permanently?`}
                </div>
                <button className="icon-btn" onClick={() => setConfirmTrash(null)} aria-label="Close">
                  <X size={20} />
                </button>
              </div>
              <div style={{ fontSize: "var(--text-secondary)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                {confirmTrash.kind === "empty"
                  ? "This permanently deletes all trashed notes from this workspace and removes their .md files from disk. This cannot be undone."
                  : "This permanently deletes the note and removes its .md file from disk. This cannot be undone."}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="icon-btn bordered" onClick={() => setConfirmTrash(null)}>
                  Cancel
                </button>
                <button
                  className="icon-btn bordered"
                  style={{ color: "var(--status-warn)", fontWeight: 600, padding: "0 14px" }}
                  onClick={async () => {
                    const target = confirmTrash;
                    setConfirmTrash(null);
                    if (target.kind === "empty") {
                      await emptyTrash();
                    } else {
                      permanentlyDeleteNote(target.note.id);
                    }
                  }}
                >
                  Delete Forever
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
