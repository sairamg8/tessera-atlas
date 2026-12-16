import { ExternalLink, FolderOpen, Plus, Settings } from "lucide-react";
import type { WorkspaceRecord } from "../../types/vault";
import { WorkspaceMenuRow } from "./WorkspaceMenuRow";

interface Props {
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  activeWs: WorkspaceRecord | undefined;
  desktop: boolean;
  androidNative: boolean;
  onSelect: (ws: WorkspaceRecord) => void;
  onTogglePin: (ws: WorkspaceRecord) => void;
  onRequestDelete: (ws: WorkspaceRecord) => void;
  onOpenSettings: () => void;
  onOpenCreate: () => void;
  onOpenLocalFolder: () => void;
  onReveal: () => void;
}

export function WorkspaceMenu({
  workspaces, activeWorkspaceId, activeWs, desktop, androidNative,
  onSelect, onTogglePin, onRequestDelete, onOpenSettings, onOpenCreate, onOpenLocalFolder, onReveal
}: Props) {
  return (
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
          onClick={onOpenSettings}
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
        {workspaces.map((ws) => (
          <WorkspaceMenuRow
            key={ws.id}
            ws={ws}
            active={ws.id === activeWorkspaceId}
            canDelete={workspaces.length > 1}
            onSelect={() => onSelect(ws)}
            onTogglePin={() => onTogglePin(ws)}
            onRequestDelete={() => onRequestDelete(ws)}
          />
        ))}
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
          onClick={onOpenCreate}
        >
          <Plus size={13} style={{ color: "var(--accent)" }} /> New Workspace
        </button>
        {desktop && !androidNative && (
          <button
            type="button"
            className="icon-btn"
            style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
            onClick={onOpenLocalFolder}
          >
            <FolderOpen size={13} style={{ color: "var(--accent)" }} /> Open Local Folder / Obsidian Vault
          </button>
        )}
        {desktop && !androidNative && activeWs?.path && (
          <button
            type="button"
            className="icon-btn"
            style={{ width: "100%", justifyContent: "flex-start", fontSize: "var(--text-meta)" }}
            onClick={onReveal}
          >
            <ExternalLink size={13} /> Reveal Folder in OS
          </button>
        )}
      </div>
    </div>
  );
}
