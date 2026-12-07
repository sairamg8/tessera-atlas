import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import { isAndroidTauriRuntime } from "../../lib/nativeVault";
import { MAX_FOLDER_DEPTH } from "../../store/useVaultStore";
import type { VaultNote, WorkspaceMode } from "../../types/vault";
import type { FolderTreeNode } from "./folderTree";

function detectTouchOrCoarseDevice(): boolean {
  if (isAndroidTauriRuntime()) return true;
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    if (
      window.matchMedia("(pointer: coarse)").matches ||
      window.matchMedia("(hover: none)").matches ||
      window.matchMedia("(max-width: 900px)").matches
    ) {
      return true;
    }
  }
  return window.innerWidth <= 900;
}

function useTouchDragDisabled(): boolean {
  const [disabled, setDisabled] = useState<boolean>(() => detectTouchOrCoarseDevice());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const queries = [
      window.matchMedia("(pointer: coarse)"),
      window.matchMedia("(hover: none)"),
      window.matchMedia("(max-width: 900px)"),
    ];
    const sync = () => setDisabled(detectTouchOrCoarseDevice());
    sync();
    for (const mq of queries) {
      mq.addEventListener("change", sync);
    }
    return () => {
      for (const mq of queries) {
        mq.removeEventListener("change", sync);
      }
    };
  }, []);

  return disabled;
}

interface SidebarFolderTreeProps {
  nodes: FolderTreeNode[];
  expandedFolders: Record<string, boolean>;
  dragOverFolder: string | null;
  activeNoteId: string;
  activeMode: WorkspaceMode;
  onToggleFolder: (path: string) => void;
  onSetDragOverFolder: (path: string | null) => void;
  onFolderDrop: (e: React.DragEvent, targetPath: string) => Promise<void>;
  onCreateNoteInFolder: (folderPath: string) => void;
  onOpenCreateFolder: (parentPath: string) => void;
  onOpenRenameFolder: (folderPath: string) => void;
  onOpenDeleteFolder: (folderPath: string) => void;
  onSelectNote: (noteId: string) => void;
  onOpenNoteActions: (note: VaultNote) => void;
}

export function SidebarFolderTree({
  nodes,
  expandedFolders,
  dragOverFolder,
  activeNoteId,
  activeMode,
  onToggleFolder,
  onSetDragOverFolder,
  onFolderDrop,
  onCreateNoteInFolder,
  onOpenCreateFolder,
  onOpenRenameFolder,
  onOpenDeleteFolder,
  onSelectNote,
  onOpenNoteActions,
}: SidebarFolderTreeProps) {
  const touchDragDisabled = useTouchDragDisabled();

  const renderNode = (node: FolderTreeNode) => {
    const isExpanded = Boolean(expandedFolders[node.path]);
    const visualDepth = Math.min(node.depth, 5);
    const canAddSubfolder = node.depth + 1 < MAX_FOLDER_DEPTH;
    const isDropTarget = dragOverFolder === node.path;

    return (
      <div key={node.path}>
        <div
          className={`lw-folder-row ${isDropTarget ? "drag-over" : ""}`}
          draggable={!touchDragDisabled}
          onDragStart={(e) => {
            if (touchDragDisabled) {
              e.preventDefault();
              return;
            }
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
              onSetDragOverFolder(node.path);
            }
          }}
          onDragLeave={() => {
            if (dragOverFolder === node.path) onSetDragOverFolder(null);
          }}
          onDrop={(e) => void onFolderDrop(e, node.path)}
          onClick={() => onToggleFolder(node.path)}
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

          <span
            className="lw-folder-actions"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onCreateNoteInFolder(node.path)}
              title={`New note in ${node.path}`}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
              }}
            >
              <Plus size={11.5} />
            </button>
            {canAddSubfolder && (
              <button
                type="button"
                onClick={() => onOpenCreateFolder(node.path)}
                title={`New subfolder inside ${node.name}`}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                }}
              >
                <FolderPlus size={11.5} />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenRenameFolder(node.path)}
              title={`Rename ${node.name}`}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
              }}
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              onClick={() => onOpenDeleteFolder(node.path)}
              title={`Delete ${node.name}`}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
              }}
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
            {node.children.map((child) => renderNode(child))}

            {node.notes.map((n) => {
              const isActive = n.id === activeNoteId && activeMode === "page";
              return (
                <div
                  key={n.id}
                  className={`lw-note-row ${isActive ? "active" : ""}`}
                  draggable={!touchDragDisabled}
                  onDragStart={(e) => {
                    if (touchDragDisabled) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.setData("application/x-loreweft-note", n.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onOpenNoteActions(n);
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNote(n.id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      textAlign: "left",
                      padding: "5px 8px",
                      border: "none",
                      background: "transparent",
                      color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                      fontWeight: isActive ? 500 : 400,
                      fontSize: "var(--text-meta)",
                      cursor: "pointer",
                      overflow: "hidden",
                    }}
                  >
                    {n.pinned && (
                      <Pin size={11} style={{ color: "var(--accent)", flexShrink: 0 }} />
                    )}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {n.icon ? `${n.icon} ` : ""}
                      {n.title || "Untitled Note"}
                    </span>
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
                        onOpenNoteActions(n);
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
        )}
      </div>
    );
  };

  return <>{nodes.map((rootNode) => renderNode(rootNode))}</>;
}
