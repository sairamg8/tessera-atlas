import { createPortal } from "react-dom";
import { ExternalLink, FileText, X } from "lucide-react";
import { isAndroidTauriRuntime } from "../../lib/nativeVault";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import { isSafePdfIframeUrl } from "./mediaSafety";

interface Props {
  src: string;
  kind: string;
  fileName: string;
  resolvedUrl: string;
  onClose: () => void;
  openAttachmentExternal: (relPath: string) => Promise<void> | void;
}

export function MediaLightbox({ src, kind, fileName, resolvedUrl, onClose, openAttachmentExternal }: Props) {
  return (
    createPortal(
          <div
            onClick={() => onClose()}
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
                  onClick={() => onClose()}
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
    )
  );
}
