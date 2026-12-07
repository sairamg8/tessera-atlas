import { Copy, Eye, ExternalLink, LayoutGrid, Pin, Plus, Trash2, Zap } from "lucide-react";
import { formatFileSize, getAttachmentKind } from "../../lib/assetResolver";
import { formatRelativeTime } from "../../lib/markdown";
import { copyTextWithNativeFallback } from "../../lib/nativeVault";
import type { VaultAttachment } from "../../types/vault";
import {
  resolveActionMediaSrc,
  type ActionFileEntry,
  type AttachmentUsageMap,
} from "./actionAttachmentHelpers";
import { AttachmentKindFallback, AttachmentThumbnail } from "./AttachmentThumbnail";

interface AttachmentCardGridProps {
  filteredKnowledge: VaultAttachment[];
  filteredAction: ActionFileEntry[];
  totalCount: number;
  activeWorkspaceId: string;
  isLocalDisk: boolean;
  usageMap: AttachmentUsageMap;
  onSelectNote: (noteId: string) => void;
  onInsertIntoActiveNote: (att: VaultAttachment) => void;
  onAddToActiveCanvas: (att: VaultAttachment) => void;
  onTogglePinAttachment: (relPath: string) => void;
  onOpenAttachmentExternal: (relPath: string) => Promise<void>;
  onRequestDelete: (att: VaultAttachment) => void;
  onPreviewActionEntry: (entry: ActionFileEntry) => void;
  onJumpToActionTask: (itemId: string) => void;
  onShowToast: (msg: string) => void;
}

export function AttachmentCardGrid({
  filteredKnowledge,
  filteredAction,
  totalCount,
  activeWorkspaceId,
  isLocalDisk,
  usageMap,
  onSelectNote,
  onInsertIntoActiveNote,
  onAddToActiveCanvas,
  onTogglePinAttachment,
  onOpenAttachmentExternal,
  onRequestDelete,
  onPreviewActionEntry,
  onJumpToActionTask,
  onShowToast,
}: AttachmentCardGridProps) {
  if (filteredKnowledge.length === 0 && filteredAction.length === 0) {
    return (
      <div
        style={{
          padding: 40,
          textAlign: "center",
          color: "var(--text-muted)",
          fontSize: "var(--text-secondary)",
          borderRadius: 12,
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-surface)",
        }}
      >
        {totalCount === 0
          ? "No files uploaded across Knowledge or Action yet. Drop any file above or attach media to a task."
          : "No attachments match your current filter."}
      </div>
    );
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
        gap: 14,
      }}
    >
      {filteredKnowledge.map((att) => {
        const usage = usageMap.get(att.relPath);
        const noteRefs = usage?.noteRefs ?? [];
        const canvasCount = usage?.canvasCount ?? 0;
        const isOrphan = noteRefs.length === 0 && canvasCount === 0;
        const kind = getAttachmentKind(att.mimeType, att.relPath);

        return (
          <div
            key={att.relPath}
            style={{
              borderRadius: 11,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <AttachmentThumbnail
              att={att}
              workspaceId={activeWorkspaceId}
              isLocalDisk={isLocalDisk}
            />

            <div style={{ padding: "10px 12px", display: "grid", gap: 6, flex: 1 }}>
              <div
                title={att.fileName}
                style={{
                  fontSize: "var(--text-secondary)",
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {att.fileName}
              </div>
              <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", display: "flex", justifyContent: "space-between" }}>
                <span>{formatFileSize(att.sizeBytes)}</span>
                <span>{att.createdAt ? formatRelativeTime(att.createdAt) : "local"}</span>
              </div>

              {/* Usage Backlinks */}
              <div style={{ fontSize: "var(--text-micro)", color: isOrphan ? "var(--status-warn)" : "var(--text-secondary)" }}>
                {isOrphan ? (
                  <span>Unused orphan</span>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                    {noteRefs.slice(0, 2).map((nr) => (
                      <button
                        key={nr.id}
                        onClick={() => onSelectNote(nr.id)}
                        style={{
                          background: "var(--accent-soft)",
                          color: "var(--accent)",
                          border: "none",
                          borderRadius: 5,
                          padding: "1px 6px",
                          fontSize: "var(--text-micro)",
                          cursor: "pointer",
                          maxWidth: 140,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {nr.title}
                      </button>
                    ))}
                    {noteRefs.length > 2 && <span>+{noteRefs.length - 2} notes</span>}
                    {canvasCount > 0 && <span>· {canvasCount} canvas</span>}
                  </div>
                )}
              </div>

              {/* Action Row */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 6,
                  paddingTop: 6,
                  marginTop: "auto",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  <button
                    className="icon-btn"
                    style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                    onClick={() => onInsertIntoActiveNote(att)}
                    title="Insert into active note"
                  >
                    <Plus size={12} /> Note
                  </button>
                  <button
                    className="icon-btn"
                    style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                    onClick={() => onAddToActiveCanvas(att)}
                    title="Place on active canvas"
                  >
                    <LayoutGrid size={12} />
                  </button>
                  <button
                    className="icon-btn"
                    style={{ padding: "0 8px" }}
                    onClick={() => {
                      const md =
                        kind === "image"
                          ? `![${att.fileName}](${att.relPath})`
                          : `[${att.fileName}](${att.relPath})`;
                      copyTextWithNativeFallback(md);
                      onShowToast("Copied Markdown link!");
                    }}
                    title="Copy Markdown link"
                  >
                    <Copy size={12} />
                  </button>
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{
                      padding: "0 8px",
                      color: att.pinned ? "var(--accent)" : undefined,
                    }}
                    onClick={() => onTogglePinAttachment(att.relPath)}
                    title={att.pinned ? "Unpin file from vault" : "Pin file to vault"}
                    aria-label={att.pinned ? `Unpin ${att.fileName}` : `Pin ${att.fileName}`}
                  >
                    <Pin size={12} />
                  </button>
                  <button
                    className="icon-btn"
                    style={{ padding: "0 8px" }}
                    onClick={() =>
                      void onOpenAttachmentExternal(att.relPath).catch((err) =>
                        onShowToast(err instanceof Error ? err.message : "Failed to open file")
                      )
                    }
                    title="Open file"
                  >
                    <ExternalLink size={12} />
                  </button>
                  <button
                    className="icon-btn"
                    style={{ padding: "0 8px", color: "var(--status-warn)" }}
                    onClick={() => onRequestDelete(att)}
                    title="Delete file"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {filteredAction.map((entry) => {
        const att = entry.attachment;
        const kind = getAttachmentKind(att.type, att.name);
        const thumbSrc =
          att.thumbnailDataUrl ||
          (kind === "image" ? (att.dataUrl || resolveActionMediaSrc(att.localPath)) : null);

        return (
          <div
            key={entry.id}
            style={{
              borderRadius: 11,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            {thumbSrc ? (
              <img
                src={thumbSrc}
                alt={att.name}
                style={{ width: "100%", height: 132, objectFit: "cover", display: "block" }}
              />
            ) : (
              <AttachmentKindFallback kind={kind} fileName={att.name} />
            )}

            <div style={{ padding: "10px 12px", display: "grid", gap: 6, flex: 1 }}>
              <div
                title={att.name}
                style={{
                  fontSize: "var(--text-secondary)",
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {att.name}
              </div>
              <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", display: "flex", justifyContent: "space-between" }}>
                <span>{formatFileSize(att.size || 0)}</span>
                <span>{entry.updatedAt ? formatRelativeTime(entry.updatedAt) : "Action"}</span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => onJumpToActionTask(entry.itemId)}
                  title={`Open Action task ${entry.itemKey}: ${entry.itemTitle}`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                    border: "none",
                    borderRadius: 5,
                    padding: "2px 7px",
                    fontSize: "var(--text-micro)",
                    fontWeight: 600,
                    cursor: "pointer",
                    maxWidth: "100%",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  <Zap size={11} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                    Action · {entry.itemKey} — {entry.itemTitle}
                  </span>
                </button>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 6,
                  paddingTop: 6,
                  marginTop: "auto",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                  onClick={() => onPreviewActionEntry(entry)}
                >
                  <Eye size={12} /> Preview
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
                  onClick={() => onJumpToActionTask(entry.itemId)}
                >
                  <ExternalLink size={12} /> Open Task
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
