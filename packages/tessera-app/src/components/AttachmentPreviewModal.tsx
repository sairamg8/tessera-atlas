import { useEffect, useState } from "react";
import type { Attachment } from "@tessera/core";
import { isAndroidNative, openAndroidLocalMedia, resolveNativeMediaSrc } from "../services/storage";

export function AttachmentPreviewModal({
  attachment,
  onClose
}: {
  attachment: Attachment | null;
  onClose: () => void;
}) {
  const [openError, setOpenError] = useState<string | null>(null);
  useEffect(() => {
    setOpenError(null);
  }, [attachment?.id]);
  if (!attachment) return null;

  const mime = attachment.type || "";
  const mediaSrc = attachment.dataUrl || resolveNativeMediaSrc(attachment.localPath);
  const isImage = Boolean(mediaSrc && (mime.startsWith("image/") || attachment.source === "photo"));
  const isVideo = Boolean(mediaSrc && (mime.startsWith("video/") || attachment.source === "video"));
  const isAudio = Boolean(mediaSrc && mime.startsWith("audio/"));
  const isPdfDataUrl = Boolean(
    attachment.dataUrl &&
      attachment.dataUrl.startsWith("data:application/pdf;") &&
      (mime === "application/pdf" || /\.pdf$/i.test(attachment.name))
  );
  const isText = Boolean(
    attachment.dataUrl && (mime.startsWith("text/") || /\.(md|txt|json|js|ts|css|html|csv|log)$/i.test(attachment.name))
  );

  let decodedText: string | null = null;
  if (isText && attachment.dataUrl) {
    try {
      const b64 = attachment.dataUrl.split(",")[1] ?? "";
      decodedText = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    } catch {
      decodedText = null;
    }
  }

  const canOpenNative = isAndroidNative() && Boolean(attachment.localPath);
  const handleOpenExternal = async () => {
    if (!attachment.localPath) return;
    setOpenError(null);
    try {
      await openAndroidLocalMedia(attachment.localPath, mime || undefined);
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : "Unable to open file externally.");
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: "min(680px, 100%)", maxHeight: "86vh" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {attachment.name}
          </h3>
          <button type="button" className="pill-btn" onClick={onClose}>Close</button>
        </div>

        <div style={{ flex: 1, overflow: "auto", maxHeight: "64vh", borderRadius: 10, background: "var(--surface-2)", padding: 10 }}>
          {!mediaSrc ? (
            <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
              {attachment.localPath ? (
                <>
                  <strong>{attachment.name}</strong> ({Math.max(1, Math.round(attachment.size / 1024))} KB) is stored in your
                  dedicated device vault (<code>{attachment.localPath}</code>).
                </>
              ) : (
                <>
                  <strong>{attachment.name}</strong> ({Math.max(1, Math.round(attachment.size / 1024))} KB) exceeds the 1.5 MB browser
                  localStorage preview quota and is stored as a metadata reference.
                </>
              )}
            </p>
          ) : isImage ? (
            <img src={mediaSrc} alt={attachment.name} style={{ maxWidth: "100%", borderRadius: 8, display: "block", margin: "0 auto" }} />
          ) : isVideo ? (
            <video
              src={mediaSrc}
              controls
              playsInline
              style={{ width: "100%", maxHeight: "56vh", borderRadius: 8, display: "block", margin: "0 auto", background: "#000" }}
            />
          ) : isAudio ? (
            <audio src={mediaSrc} controls style={{ width: "100%" }} />
          ) : isPdfDataUrl ? (
            <iframe src={attachment.dataUrl!} title={attachment.name} style={{ width: "100%", height: "58vh", border: "none", borderRadius: 8 }} />
          ) : decodedText !== null ? (
            <pre style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)", whiteSpace: "pre-wrap" }}>{decodedText}</pre>
          ) : (
            <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
              {attachment.localPath
                ? `Stored in Tessera Flow private storage (${mime || "file"}). Tap Open Externally to view it in a device app.`
                : `Ready for local download (${mime || "binary file"}).`}
            </p>
          )}
        </div>

        {attachment.localPath && (
          <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", fontFamily: "var(--font-mono)", wordBreak: "break-all" }}>
            Stored at: {attachment.localPath}
          </div>
        )}

        {openError && (
          <div role="status" style={{ fontSize: "var(--text-meta)", color: "var(--danger)" }}>
            {openError}
          </div>
        )}

        {(attachment.dataUrl || canOpenNative) && (
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            {canOpenNative && (
              <button type="button" className="primary-btn" onClick={() => void handleOpenExternal()}>
                Open File
              </button>
            )}
            {attachment.dataUrl && (
              <a className="primary-btn" href={attachment.dataUrl} download={attachment.name} style={{ textDecoration: "none" }}>
                ↓ Download Attachment
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
