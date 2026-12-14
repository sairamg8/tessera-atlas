import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  ExternalLink,
  FileAudio,
  FileText,
  FileVideo,
  Maximize2,
  Paperclip,
  Trash2,
  X,
} from "lucide-react";
import {
  getAttachmentKind,
  resolveAssetUrl,
  resolveAssetUrlSync,
} from "../../lib/assetResolver";
import { isAndroidTauriRuntime } from "../../lib/nativeVault";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import { useVaultStore } from "../../store/useVaultStore";

function isSafeMediaSrc(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  if (s.startsWith("javascript:") || s.startsWith("vbscript:")) return false;
  if (s.startsWith("data:text/html") || s.startsWith("data:image/svg+xml")) return false;
  return true;
}

function isSafePdfIframeUrl(url: string | null): boolean {
  if (!url) return false;
  const s = url.trim().toLowerCase();
  return (
    s.startsWith("blob:") ||
    s.startsWith("loreweft-asset:") ||
    s.startsWith("http://loreweft-asset.localhost/")
  );
}

function MediaAttachmentView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const alt = String(node.attrs.alt ?? "");
  const width = Number(node.attrs.width ?? 100);
  const explicitKind = String(node.attrs.kind ?? "");
  const kind = (explicitKind || getAttachmentKind(undefined, src)) as
    | "image"
    | "pdf"
    | "audio"
    | "video"
    | "file";

  const { activeWorkspaceId, workspaces, openAttachmentExternal } = useVaultStore();
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const isLocalDisk = activeWs?.storageKind === "local-folder";

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() =>
    resolveAssetUrlSync(src, activeWorkspaceId, isLocalDisk)
  );
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxOpen(false);
      }
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("loreweft:back", onBack);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("loreweft:back", onBack);
    };
  }, [lightboxOpen]);

  useEffect(() => {
    let alive = true;
    const sync = resolveAssetUrlSync(src, activeWorkspaceId, isLocalDisk);
    if (sync) {
      setResolvedUrl(sync);
      return;
    }
    void resolveAssetUrl(src, activeWorkspaceId, isLocalDisk).then((url) => {
      if (alive) setResolvedUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [src, activeWorkspaceId, isLocalDisk]);

  const fileName = alt || src.split("/").pop() || "Attachment";

  return (
    <NodeViewWrapper
      as="div"
      className={`lw-media-block ${selected ? "selected" : ""}`}
      style={{
        margin: "14px 0",
        position: "relative",
        borderRadius: 10,
        outline: selected ? "2px solid var(--accent)" : "none",
        outlineOffset: 2,
      }}
      contentEditable={false}
    >
      {kind === "image" ? (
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
      ) : kind === "audio" ? (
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
      ) : kind === "video" ? (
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
      ) : (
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
      )}

      {/* Fullscreen Lightbox for Images & PDFs */}
      {lightboxOpen &&
        resolvedUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setLightboxOpen(false)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 200,
              background: "rgba(0,0,0,0.78)",
              backdropFilter: "blur(6px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: "relative",
                maxWidth: "92vw",
                maxHeight: "calc(100dvh - 48px)",
                width: kind === "pdf" ? "min(960px, 92vw)" : "auto",
                height: kind === "pdf" ? "88dvh" : "auto",
                borderRadius: 12,
                overflow: "hidden",
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-subtle)",
                boxShadow: "var(--shadow-lg)",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <div
                style={{
                  padding: "8px 14px",
                  borderBottom: "1px solid var(--border-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  fontSize: "var(--fs-secondary)",
                }}
              >
                <span style={{ fontWeight: 500 }}>{fileName}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setLightboxOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
              {kind === "pdf" ? (
                isAndroidTauriRuntime() || !isSafePdfIframeUrl(resolvedUrl) ? (
                  <div style={{ padding: 28, display: "grid", gap: 12, placeItems: "center", textAlign: "center" }}>
                    <FileText size={32} style={{ color: "var(--accent)" }} />
                    <div style={{ fontSize: "var(--fs-secondary)", color: "var(--text-secondary)" }}>
                      {isAndroidTauriRuntime()
                        ? "Android WebView opens PDFs in your device PDF viewer."
                        : "External or untrusted PDF URL — open externally to view."}
                    </div>
                    <button
                      type="button"
                      className="icon-btn bordered active"
                      onClick={() => void openAttachmentExternal(src)}
                      style={{ padding: "0 16px" }}
                    >
                      <ExternalLink size={14} /> Open PDF
                    </button>
                  </div>
                ) : (
                  <iframe
                    src={resolvedUrl ?? undefined}
                    title={fileName}
                    sandbox=""
                    style={{ width: "100%", flex: 1, border: "none", background: "#fff" }}
                  />
                )
              ) : (
                <img
                  src={resolvedUrl}
                  alt={fileName}
                  style={{ maxWidth: "90vw", maxHeight: "82dvh", objectFit: "contain", display: "block" }}
                />
              )}
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}
    </NodeViewWrapper>
  );
}

export const MediaAttachment = Node.create({
  name: "mediaAttachment",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      alt: { default: "" },
      kind: { default: "image" },
      width: { default: 100 },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-media-attachment]",
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          const rawSrc = dom.getAttribute("data-src") || "";
          return {
            src: isSafeMediaSrc(rawSrc) ? rawSrc : "",
            alt: dom.getAttribute("data-alt") || "",
            kind: dom.getAttribute("data-kind") || "file",
            width: Number(dom.getAttribute("data-width") || 100),
          };
        },
      },
      {
        tag: "img[src]",
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            src: dom.getAttribute("src") || "",
            alt: dom.getAttribute("alt") || "",
            kind: "image",
            width: 100,
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-media-attachment": "true",
        "data-src": HTMLAttributes.src,
        "data-alt": HTMLAttributes.alt,
        "data-kind": HTMLAttributes.kind,
        "data-width": HTMLAttributes.width,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MediaAttachmentView);
  },
});
