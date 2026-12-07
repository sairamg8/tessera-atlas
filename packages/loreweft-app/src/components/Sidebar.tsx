import { useEffect, useMemo, useState } from "react";
import {
  FolderMinus,
  FolderPlus,
  MoreVertical,
  Plus,
  Star,
} from "lucide-react";
import { getDailyTaskSummary } from "../lib/dailyTasks";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { useVaultStore } from "../store/useVaultStore";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { buildFolderTree } from "./sidebar/folderTree";
import { SidebarFolderTree } from "./sidebar/SidebarFolderTree";
import { SidebarModals } from "./sidebar/SidebarModals";
import { SidebarPinnedSection } from "./sidebar/SidebarPinnedSection";
import { SidebarQuickShortcuts } from "./sidebar/SidebarQuickShortcuts";
import { SidebarDesktopFooter, SidebarTagsSection } from "./sidebar/SidebarTagsAndFooter";
import { SidebarTrashSection } from "./sidebar/SidebarTrashSection";
import { useSidebarDialogs } from "./sidebar/useSidebarDialogs";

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
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    Projects: true,
    Knowledge: true,
    Daily: true,
    Inbox: true,
  });

  const {
    sidebarWidth,
    dragOverFolder,
    setDragOverFolder,
    folderDialog,
    setFolderDialog,
    folderNameInput,
    setFolderNameInput,
    folderError,
    noteMenu,
    setNoteMenu,
    noteRenameInput,
    setNoteRenameInput,
    confirmTrash,
    setConfirmTrash,
    sidebarNotice,
    todayKey,
    openNoteActions,
    openCreateFolderDialog,
    openRenameFolderDialog,
    submitFolderDialog,
    startSidebarResize,
    handleFolderDrop,
  } = useSidebarDialogs({
    isPaneActive,
    createFolder,
    renameFolder,
    moveNoteToFolder,
    setExpandedFolders,
  });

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
        <SidebarQuickShortcuts
          activeMode={activeMode}
          activeBoardName={activeBoardName}
          canvasShortcutLabel={canvasShortcutLabel}
          attachmentCount={attachments.length}
          dailySummary={dailySummary}
          onOpenDailyNote={() => {
            openDailyNote();
            closeOnMobile();
          }}
          onOpenTomorrowNote={() => {
            openTomorrowNote();
            closeOnMobile();
          }}
          onOpenCanvas={openCanvasShortcut}
          onOpenCollections={() => {
            setMode("collections");
            closeOnMobile();
          }}
          onOpenAttachments={() => {
            setMode("attachments");
            closeOnMobile();
          }}
        />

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

          <SidebarTagsSection
            allTags={allTags}
            activeTagFilter={activeTagFilter}
            onSelectTag={setTagFilter}
          />
        </div>

        {desktopMode && (
          <SidebarDesktopFooter
            diskVaultPath={diskVaultPath}
            vaultFolderName={vaultFolderName}
            onOpenLocalVault={() => void openLocalVault()}
          />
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
