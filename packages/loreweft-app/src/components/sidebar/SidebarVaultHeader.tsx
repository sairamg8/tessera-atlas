import { FolderMinus, FolderPlus } from "lucide-react";
import type { DragEvent } from "react";

interface SidebarVaultHeaderProps {
  dragOverFolder: string | null;
  setDragOverFolder: (v: string | null) => void;
  handleFolderDrop: (e: DragEvent, targetFolder: string) => Promise<void> | void;
  activeTagFilter: string | null;
  setTagFilter: (tag: string | null) => void;
  openCreateFolderDialog: (parent: string) => void;
  collapseAll: () => void;
}

export function SidebarVaultHeader({
  dragOverFolder,
  setDragOverFolder,
  handleFolderDrop,
  activeTagFilter,
  setTagFilter,
  openCreateFolderDialog,
  collapseAll
}: SidebarVaultHeaderProps) {
  return (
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
        className="icon-btn lw-sidebar-header-btn"
        onClick={() => openCreateFolderDialog("")}
        title="New Folder"
        aria-label="New Folder"
      >
        <FolderPlus size={14} />
      </button>
      <button
        type="button"
        className="icon-btn lw-sidebar-header-btn"
        onClick={() => collapseAll()}
        title="Collapse all folders"
        aria-label="Collapse all folders"
      >
        <FolderMinus size={13.5} />
      </button>
    </span>
  </div>
  );
}
