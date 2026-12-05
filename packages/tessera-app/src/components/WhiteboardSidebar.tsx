import type { ReactNode } from "react";
import type { TesseraItem, WhiteboardDoc, Workspace } from "@tessera/core";
import { X } from "lucide-react";
import { ALL_WORKSPACES_ID } from "@tessera/core";

interface WhiteboardSidebarProps {
  workspaces: Workspace[];
  activeBoards: WhiteboardDoc[];
  activeWorkspaceId: string;
  collapsedFolders: Record<string, boolean>;
  activeBoard: WhiteboardDoc | null;
  activeWs: Workspace | null | undefined;
  isMobile: boolean;
  mobileDrawerOpen: boolean;
  isSidebarHidden: boolean;
  itemById: Map<string, TesseraItem>;
  itemByKey: Map<string, TesseraItem>;
  onCloseMobileDrawer: () => void;
  onToggleFolder: (workspaceId: string) => void;
  onOpenNewBoardModal: (preset?: { wsId?: string; taskId?: string | null; taskKey?: string | null; defaultTitle?: string }) => void;
  renderBoardRow: (board: WhiteboardDoc) => ReactNode;
}

export function WhiteboardSidebar({
  workspaces,
  activeBoards,
  activeWorkspaceId,
  collapsedFolders,
  activeBoard,
  activeWs,
  isMobile,
  mobileDrawerOpen,
  isSidebarHidden,
  itemById,
  itemByKey,
  onCloseMobileDrawer,
  onToggleFolder,
  onOpenNewBoardModal,
  renderBoardRow
}: WhiteboardSidebarProps) {
  const liveWorkspaces = workspaces.filter((workspace) => !workspace.deletedAt);
  const liveWorkspaceIds = new Set(liveWorkspaces.map((workspace) => workspace.id));
  const orphanBoards = activeBoards.filter((board) => !liveWorkspaceIds.has(board.workspaceId));

  const renderWorkspaceGroup = (
    folderId: string,
    folderIcon: string,
    folderName: string,
    wsBoards: WhiteboardDoc[],
    allowNewTaskBoard: boolean
  ) => {
    const isCollapsed = !!collapsedFolders[folderId];
    const taskGroups = new Map<string, { task: TesseraItem | null; labelKey: string; list: WhiteboardDoc[] }>();
    const standalone: WhiteboardDoc[] = [];
    wsBoards.forEach((board) => {
      const task = (board.taskId ? itemById.get(board.taskId) : null) ?? (board.taskKey ? itemByKey.get(board.taskKey) : null) ?? null;
      if (!task) {
        standalone.push(board);
        return;
      }
      const group = taskGroups.get(task.id) ?? { task, labelKey: task.key, list: [] };
      group.list.push(board);
      taskGroups.set(task.id, group);
    });
    return (
      <div key={folderId} className="wb-ws-group">
        <button type="button" className="wb-ws-folder-btn" onClick={() => onToggleFolder(folderId)}>
          <span>{isCollapsed ? "▸" : "▾"} {folderIcon} {folderName}</span>
          <span className="ws-count">{wsBoards.length}</span>
        </button>
        {!isCollapsed && (
          <div className="wb-ws-folder-items">
            {Array.from(taskGroups.entries()).map(([groupId, group]) => (
              <div key={groupId} className="wb-task-folder">
                <div className="wb-task-head">
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={group.task?.title ?? group.labelKey}>
                    📁 <strong>{group.labelKey}</strong> {group.task ? group.task.title.slice(0, 16) : ""}
                  </span>
                  {allowNewTaskBoard && (
                    <button
                      type="button"
                      className="pill-btn"
                      style={{ padding: "1px 6px", fontSize: "var(--text-micro)" }}
                      title={`New Board for ${group.labelKey}`}
                      onClick={() => onOpenNewBoardModal({
                        wsId: folderId,
                        taskId: group.task?.id ?? null,
                        taskKey: group.labelKey,
                        defaultTitle: `${group.labelKey} Diagram`
                      })}
                    >
                      +
                    </button>
                  )}
                </div>
                {group.list.map(renderBoardRow)}
              </div>
            ))}
            {standalone.length > 0 && (
              <div className="wb-task-folder">
                <div className="wb-task-head"><span>🗂 Standalone Boards</span></div>
                {standalone.map(renderBoardRow)}
              </div>
            )}
            {wsBoards.length === 0 && <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", padding: "2px 8px" }}>No boards yet</div>}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {isMobile && mobileDrawerOpen && (
        <div className="wb-drawer-backdrop" onClick={onCloseMobileDrawer} aria-hidden="true" />
      )}
      <aside className={`wb-folder-sidebar ${isSidebarHidden ? "collapsed" : ""}`}>
        {isMobile && (
          <div className="wb-sidebar-head">
            <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-secondary)" }}>Whiteboard Folders</span>
            <button type="button" className="icon-btn" style={{ padding: 4 }} onClick={onCloseMobileDrawer} title="Close Folders">
              <X size={14} />
            </button>
          </div>
        )}
        {activeBoard && (
          <div className="wb-active-meta">
            <strong style={{ fontSize: "var(--text-meta)" }}>{activeBoard.name}</strong>
            <span className="key-badge" style={{ fontSize: "var(--text-micro)", alignSelf: "flex-start" }}>
              {activeBoard.taskKey ? `${activeWs?.name ?? "Workspace"} / ${activeBoard.taskKey}` : `${activeWs?.name ?? "Workspace"} · Standalone`}
            </span>
          </div>
        )}
        <div className="wb-folder-tree">
          {liveWorkspaces.map((workspace) => {
            const wsBoards = activeBoards.filter((board) => board.workspaceId === workspace.id);
            if (!wsBoards.length && activeWorkspaceId !== ALL_WORKSPACES_ID && activeWorkspaceId !== workspace.id) return null;
            return renderWorkspaceGroup(workspace.id, workspace.icon, workspace.name, wsBoards, true);
          })}
          {orphanBoards.length > 0 &&
            renderWorkspaceGroup("__archived_workspace__", "📦", "Archived Workspace", orphanBoards, false)}
        </div>
      </aside>
    </>
  );
}
