import { ExternalLink, FileAudio, FileText, FileVideo, Maximize2, Paperclip, Trash2 } from "lucide-react";

export interface MediaBlockProps {
  src: string;
  alt?: string;
  width: number;
  kind: string;
  fileName: string;
  resolvedUrl: string | null;
  deleteNode: () => void;
  openAttachmentExternal: (relPath: string) => Promise<void> | void;
  setLightboxOpen: (open: boolean) => void;
  updateAttributes: (attrs: Record<string, unknown>) => void;
}

export function MediaImageBlock({ src, width, fileName, resolvedUrl, setLightboxOpen, updateAttributes, deleteNode }: MediaBlockProps) {
  return (
    <figure style={{ margin: 0, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
      <div
        style={{
          position: "relative",
          width: `${Math.min(100, Math.max(25, width))}%`,
          maxWidth: "100%",
          borderRadius: 10,
          overflow: "hidden",
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-surface)",
        }}
      >
        {resolvedUrl ? (
          <img
            src={resolvedUrl}
            alt={fileName}
            onClick={() => setLightboxOpen(true)}
            style={{
              display: "block",
              width: "100%",
              height: "auto",
              maxHeight: 540,
              objectFit: "contain",
              cursor: "zoom-in",
            }}
          />
        ) : (
          <div style={{ padding: 24, fontSize: "var(--fs-secondary)", color: "var(--text-muted)" }}>
            Missing image: {src}
          </div>
        )}

        {/* Subtle top-right action overlay */}
        <div
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            display: "flex",
            gap: 4,
            padding: 4,
            borderRadius: 8,
            background: "rgba(18, 18, 20, 0.72)",
            backdropFilter: "blur(6px)",
          }}
        >
          {[50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => updateAttributes({ width: pct })}
              title={`Width ${pct}%`}
              style={{
                border: "none",
                borderRadius: 5,
                padding: "2px 6px",
                fontSize: "var(--text-micro)",
                cursor: "pointer",
                background: width === pct ? "var(--accent)" : "transparent",
                color: "#fff",
              }}
            >
              {pct}%
            </button>
          ))}
          {resolvedUrl && (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              title="Preview full size"
              style={{
                border: "none",
                background: "transparent",
                color: "#fff",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                padding: 3,
              }}
            >
              <Maximize2 size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={deleteNode}
            title="Remove from note"
            style={{
              border: "none",
              background: "transparent",
              color: "#f87171",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              padding: 3,
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      <figcaption style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
        {fileName}
      </figcaption>
    </figure>
  );
}

export function MediaAudioBlock({ src, fileName, resolvedUrl, deleteNode, openAttachmentExternal }: MediaBlockProps) {
  return (
    <div
      style={{
        padding: "10px 14px",
        borderRadius: 10,
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-surface)",
        display: "grid",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-secondary)", fontWeight: 500 }}>
          <FileAudio size={15} style={{ color: "var(--accent)" }} />
          <span>{fileName}</span>
        </span>
        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" className="icon-btn" onClick={() => void openAttachmentExternal(src)} title="Open externally">
            <ExternalLink size={13} />
          </button>
          <button type="button" className="icon-btn" onClick={deleteNode} title="Remove block">
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      {resolvedUrl ? (
        <audio controls src={resolvedUrl} style={{ width: "100%", height: 36 }} />
      ) : (
        <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>Audio file unavailable: {src}</div>
      )}
    </div>
  );
}

export function MediaVideoBlock({ src, fileName, resolvedUrl, deleteNode }: MediaBlockProps) {
  return (
    <div
      style={{
        borderRadius: 10,
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-surface)",
        overflow: "hidden",
      }}
    >
      {resolvedUrl ? (
        <video controls src={resolvedUrl} style={{ width: "100%", maxHeight: 440, display: "block" }} />
      ) : (
        <div style={{ padding: 18, fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>Video unavailable: {src}</div>
      )}
      <div style={{ padding: "8px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "var(--text-meta)" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
          <FileVideo size={14} style={{ color: "var(--accent)" }} /> {fileName}
        </span>
        <button type="button" className="icon-btn" onClick={deleteNode} title="Remove block">
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

export function MediaFileBlock({ src, kind, fileName, resolvedUrl, setLightboxOpen, deleteNode, openAttachmentExternal }: MediaBlockProps) {
  return (
    <div
      style={{
        padding: "10px 14px",
        borderRadius: 10,
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-surface)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
        <span
          style={{
            width: 34,
            height: 34,
            borderRadius: 8,
            background: "var(--accent-soft)",
            color: "var(--accent)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {kind === "pdf" ? <FileText size={16} /> : <Paperclip size={16} />}
        </span>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: "var(--fs-secondary)",
              fontWeight: 550,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {fileName}
          </div>
          <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
            {src}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        {kind === "pdf" && resolvedUrl && (
          <button
            type="button"
            className="icon-btn bordered"
            style={{ fontSize: "var(--text-meta)" }}
            onClick={() => setLightboxOpen(true)}
          >
            Preview
          </button>
        )}
        <button
          type="button"
          className="icon-btn bordered"
          style={{ fontSize: "var(--text-meta)" }}
          onClick={() => void openAttachmentExternal(src)}
          title="Open file"
        >
          <ExternalLink size={12} /> Open
        </button>
        <button type="button" className="icon-btn" onClick={deleteNode} title="Remove from note">
          <Trash2 size={13} />
        </button>
      </div>
    </div>
    
  );
}
