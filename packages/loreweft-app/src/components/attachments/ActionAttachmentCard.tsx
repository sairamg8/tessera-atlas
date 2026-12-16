import { Eye, ExternalLink, Zap } from "lucide-react";
import { formatFileSize, getAttachmentKind } from "../../lib/assetResolver";
import { formatRelativeTime } from "../../lib/markdown";
import { resolveActionMediaSrc, type ActionFileEntry } from "./actionAttachmentHelpers";
import { AttachmentKindFallback } from "./AttachmentThumbnail";

interface Props {
  entry: ActionFileEntry;
  onJumpToActionTask: (itemId: string) => void;
  onPreviewActionEntry: (entry: ActionFileEntry) => void;
}

export function ActionAttachmentCard({ entry, onJumpToActionTask, onPreviewActionEntry }: Props) {
    const att = entry.attachment;
    const kind = getAttachmentKind(att.type, att.name);
    const thumbSrc =
      att.thumbnailDataUrl ||
      (kind === "image" ? (att.dataUrl || resolveActionMediaSrc(att.localPath)) : null);

    return (
      <div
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
              fontSize: "var(--fs-secondary)",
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
}
