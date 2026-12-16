import { useState } from "react";
import { isAndroidTauriRuntime, isDesktopRuntime } from "../lib/nativeVault";
import { useLoreweftPaneActive } from "../lib/paneActiveContext";
import { useVaultStore } from "../store/useVaultStore";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { useSidebarMobileActions } from "./sidebar/useSidebarMobileActions";
import { useSidebarDerived } from "./sidebar/useSidebarDerived";
import { SidebarEmptyStates } from "./sidebar/SidebarEmptyStates";
import { SidebarFavorites } from "./sidebar/SidebarFavorites";
import { SidebarVaultHeader } from "./sidebar/SidebarVaultHeader";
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

  const { closeOnMobile, openCanvasShortcut } = useSidebarMobileActions({
    canvasBoards,
    activeCanvasBoardId,
    createCanvasBoard,
    switchCanvasBoard,
    setMode,
    setSidebarOpen
  });

  const { liveNotes, trashedNotes, pinnedNotes, pinnedAttachments, favoriteNotes, filteredNotes, folderTree, allTags, dailySummary } =
    useSidebarDerived({ notes, attachments, folders, activeTagFilter, activeNoteId, activeWorkspaceId, todayKey, setExpandedFolders });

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
          onOpenAttachments={() => {
            setMode("attachments");
            closeOnMobile();
          }}
        />

        {/* Pinned, Favorites, Vault Tree, Tags & Trash */}
        <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "10px 8px" }}>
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

          <SidebarFavorites
            favoriteNotes={favoriteNotes}
            activeNoteId={activeNoteId}
            activeMode={activeMode}
            onSelectNote={(id) => {
              setActiveNote(id, true);
              closeOnMobile();
            }}
            onOpenNoteActions={openNoteActions}
          />

          <SidebarVaultHeader
            dragOverFolder={dragOverFolder}
            setDragOverFolder={setDragOverFolder}
            handleFolderDrop={handleFolderDrop}
            activeTagFilter={activeTagFilter}
            setTagFilter={setTagFilter}
            openCreateFolderDialog={openCreateFolderDialog}
            collapseAll={() => setExpandedFolders({})}
          />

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

            <SidebarEmptyStates
              liveNoteCount={liveNotes.length}
              filteredNoteCount={filteredNotes.length}
              activeTagFilter={activeTagFilter}
              folders={folders}
              createNote={createNote}
              setTagFilter={setTagFilter}
              closeOnMobile={closeOnMobile}
            />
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
