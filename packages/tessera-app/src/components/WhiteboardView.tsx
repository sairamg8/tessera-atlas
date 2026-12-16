import { useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { WhiteboardDoc } from "@tessera/core";
import { ALL_WORKSPACES_ID, formatTimeAgo } from "@tessera/core";
import { Folder, Plus, X } from "lucide-react";
import { WhiteboardSidebar } from "./WhiteboardSidebar";
import type { WhiteboardViewProps } from "./whiteboardViewTypes";
import { parseWhiteboardScene, semanticDigest } from "./whiteboardScene";

export function WhiteboardView({
  boards,
  workspaces,
  items,
  activeWorkspaceId,
  activeBoardId,
  sidebarCollapsed,
  collapsedFolders,
  theme,
  onSelectBoard,
  onToggleSidebar,
  onToggleFolder,
  onSaveBoardScene,
  onOpenNewBoardModal,
  onDeleteBoard
}: WhiteboardViewProps) {
  const activeBoards = useMemo(() => boards.filter((b) => !b.deletedAt), [boards]);
  const activeBoard =
    activeBoards.find((b) => b.id === activeBoardId) ??
    activeBoards.find((b) => activeWorkspaceId === ALL_WORKSPACES_ID || b.workspaceId === activeWorkspaceId) ??
    activeBoards[0] ??
    null;

  const saveTimerRef = useRef<number | null>(null);
  const pendingPayloadRef = useRef<{ boardId: string; json: string } | null>(null);
  const lastSemanticDigestRef = useRef<string>("");
  const lastLocalSceneRef = useRef<string | null>(null);
  const lastObservedSceneRef = useRef<{ id: string; json: string } | null>(null);
  const [sceneEpoch, setSceneEpoch] = useState(0);

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 768px)").matches : false
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 768px)");
    const onChange = () => {
      setIsMobile(mq.matches);
      if (!mq.matches) setMobileDrawerOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onViewBack = (e: Event) => {
      if (isMobile && mobileDrawerOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener("tessera:view-back", onViewBack);
    return () => window.removeEventListener("tessera:view-back", onViewBack);
  }, [isMobile, mobileDrawerOpen]);

  const isSidebarHidden = isMobile ? !mobileDrawerOpen : sidebarCollapsed;

  const onSaveBoardSceneRef = useRef(onSaveBoardScene);
  onSaveBoardSceneRef.current = onSaveBoardScene;

  const flushPendingSave = () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingPayloadRef.current) {
      lastLocalSceneRef.current = `${pendingPayloadRef.current.boardId}\u0000${pendingPayloadRef.current.json}`;
      onSaveBoardSceneRef.current(pendingPayloadRef.current.boardId, pendingPayloadRef.current.json);
      pendingPayloadRef.current = null;
    }
  };

  useEffect(() => {
    return () => flushPendingSave();
  }, [activeBoard?.id]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const getPendingScene = () =>
      pendingPayloadRef.current ? { ...pendingPayloadRef.current } : null;
    const w = window as unknown as {
      __tesseraGetPendingWhiteboardScene?: () => { boardId: string; json: string } | null;
      __tesseraFlushWhiteboard?: () => void;
    };
    w.__tesseraGetPendingWhiteboardScene = getPendingScene;
    w.__tesseraFlushWhiteboard = flushPendingSave;
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushPendingSave();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("blur", flushPendingSave);
    window.addEventListener("pagehide", flushPendingSave);
    window.addEventListener("beforeunload", flushPendingSave);
    return () => {
      flushPendingSave();
      if (w.__tesseraGetPendingWhiteboardScene === getPendingScene) {
        delete w.__tesseraGetPendingWhiteboardScene;
      }
      if (w.__tesseraFlushWhiteboard === flushPendingSave) {
        delete w.__tesseraFlushWhiteboard;
      }
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("blur", flushPendingSave);
      window.removeEventListener("pagehide", flushPendingSave);
      window.removeEventListener("beforeunload", flushPendingSave);
    };
  }, []);

  const initialData = useMemo(() => {
    const scene = parseWhiteboardScene(activeBoard?.sceneJson);
    lastSemanticDigestRef.current = semanticDigest(scene.elements, scene.appState.viewBackgroundColor, scene.files);
    return scene;
  }, [activeBoard?.id, activeBoard?.sceneJson]);

  useEffect(() => {
    if (!activeBoard) {
      lastObservedSceneRef.current = null;
      return;
    }
    const current = { id: activeBoard.id, json: activeBoard.sceneJson };
    const previous = lastObservedSceneRef.current;
    lastObservedSceneRef.current = current;
    if (!previous || previous.id !== current.id || previous.json === current.json) return;
    if (lastLocalSceneRef.current === `${current.id}\u0000${current.json}`) return;
    if (pendingPayloadRef.current?.boardId === current.id) {
      flushPendingSave();
      return;
    }
    setSceneEpoch((epoch) => epoch + 1);
  }, [activeBoard?.id, activeBoard?.sceneJson]);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);
  const liveItems = useMemo(() => items.filter((i) => !i.deletedAt), [items]);
  const itemById = useMemo(() => new Map(liveItems.map((i) => [i.id, i])), [liveItems]);
  const itemByKey = useMemo(() => new Map(liveItems.map((i) => [i.key, i])), [liveItems]);
  const activeWs = activeBoard ? wsMap.get(activeBoard.workspaceId) : null;

  const renderBoardRow = (b: WhiteboardDoc) => (
    <div key={b.id} className="wb-board-row">
      <button
        type="button"
        className={`wb-board-btn ${activeBoard?.id === b.id ? "active" : ""}`}
        onClick={() => {
          flushPendingSave();
          onSelectBoard(b.id);
          if (isMobile) setMobileDrawerOpen(false);
        }}
        title={b.name}
      >
        📐 {b.name}
      </button>
      {activeBoards.length > 1 && (
        <button
          type="button"
          className="tab-del-x"
          title="Delete Board"
          onClick={(e) => {
            e.stopPropagation();
            onDeleteBoard(b.id);
          }}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );

  return (
    <div className="whiteboard-shell">
      {/* Compact Whiteboard Selector Dropdown Bar */}
      <div className="whiteboard-toolbar">
        <div className="wb-toolbar-controls">
          <button
            type="button"
            className="pill-btn wb-folders-btn"
            onClick={() => {
              if (isMobile) {
                setMobileDrawerOpen((o) => !o);
              } else {
                onToggleSidebar();
              }
              window.setTimeout(() => window.dispatchEvent(new Event("resize")), 180);
            }}
            title={isSidebarHidden ? "Show Folder Sidebar" : "Collapse Folder Sidebar"}
          >
            <Folder size={13} />
            <span className="wb-folders-label-full">{isSidebarHidden ? "Show Folders" : "Hide Folders"}</span>
            <span className="wb-folders-label-short">Folders</span>
          </button>

          <select
            className="select-pill wb-board-select"
            aria-label="Select Active Whiteboard"
            disabled={activeBoards.length === 0}
            value={activeBoard?.id ?? ""}
            onChange={(e) => {
              flushPendingSave();
              onSelectBoard(e.target.value);
            }}
          >
            {activeBoards.length === 0 && <option value="">No boards</option>}
            {activeBoards.map((b) => {
              const ws = wsMap.get(b.workspaceId);
              const linked = b.taskId ? itemById.get(b.taskId) : b.taskKey ? itemByKey.get(b.taskKey) : null;
              return (
                <option key={b.id} value={b.id}>
                  {ws ? `${ws.icon} ` : ""}{linked ? `${linked.key} · ` : ""}{b.name}
                </option>
              );
            })}
          </select>

          <button type="button" className="pill-btn wb-new-board-btn" onClick={() => onOpenNewBoardModal()}>
            <Plus size={13} />
            <span className="wb-new-label-full">New Board</span>
            <span className="wb-new-label-short">New</span>
          </button>
        </div>

        <div className="wb-toolbar-meta">
          {activeBoard
            ? `${activeWs?.name ?? "Workspace"}${activeBoard.taskKey ? ` / ${activeBoard.taskKey}` : ""} · ${formatTimeAgo(activeBoard.updatedAt)}`
            : "Create a board to start diagramming"}
        </div>
      </div>

      <div className="wb-layout" style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <WhiteboardSidebar
          workspaces={workspaces}
          activeBoards={activeBoards}
          activeWorkspaceId={activeWorkspaceId}
          collapsedFolders={collapsedFolders}
          activeBoard={activeBoard}
          activeWs={activeWs}
          isMobile={isMobile}
          mobileDrawerOpen={mobileDrawerOpen}
          isSidebarHidden={isSidebarHidden}
          itemById={itemById}
          itemByKey={itemByKey}
          onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
          onToggleFolder={onToggleFolder}
          onOpenNewBoardModal={onOpenNewBoardModal}
          renderBoardRow={renderBoardRow}
        />

        <div className="wb-main-area">
          {activeBoard ? (
            <Excalidraw
              key={`${activeBoard.id}_${sceneEpoch}`}
              theme={theme === "warm" ? "light" : "dark"}
              initialData={initialData as never}
              onChange={(elements, appState, files) => {
                const digest = semanticDigest(
                  elements as unknown as Record<string, unknown>[],
                  appState.viewBackgroundColor,
                  files as Record<string, unknown>
                );
                if (digest === lastSemanticDigestRef.current) return;
                lastSemanticDigestRef.current = digest;
                const payload = JSON.stringify({
                  elements,
                  appState: { viewBackgroundColor: appState.viewBackgroundColor },
                  files
                });
                pendingPayloadRef.current = { boardId: activeBoard.id, json: payload };
                if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = window.setTimeout(() => {
                  flushPendingSave();
                }, 350);
              }}
            />
          ) : (
            <div style={{ display: "grid", placeItems: "center", height: "100%" }}>
              <button type="button" className="primary-btn" onClick={() => onOpenNewBoardModal()}>
                <Plus size={14} /> Create First Planning Board
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
