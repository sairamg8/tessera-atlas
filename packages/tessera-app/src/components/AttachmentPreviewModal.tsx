import { useEffect, useState } from "react";
import type { Attachment } from "@tessera/core";
import { idbGetBlob } from "../services/idbStore";
import {
  isAndroidNative,
  openAndroidLocalMedia,
  readNativeMediaDataUrl,
  resolveNativeMediaSrc,
} from "../services/storage";
import { reportError } from "@atlas/shared";

export function AttachmentPreviewModal({
  attachment,
  onClose
}: {
  attachment: Attachment | null;
  onClose: () => void;
}) {
  const [openError, setOpenError] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [protocolFailed, setProtocolFailed] = useState(false);

  useEffect(() => {
    setOpenError(null);
    setFallbackUrl(null);
    setProtocolFailed(false);
    if (!attachment || attachment.dataUrl) return;
    let cancelled = false;
    void (async () => {
      if (attachment.blobHash) {
        const blobDataUrl = await idbGetBlob(attachment.blobHash).catch(() => null);
        if (!cancelled && blobDataUrl) {
          setFallbackUrl(blobDataUrl);
          return;
        }
      }
      if (!resolveNativeMediaSrc(attachment.localPath) && attachment.localPath) {
        const nativeDataUrl = await readNativeMediaDataUrl(
          attachment.localPath,
          attachment.type || "application/octet-stream"
        );
        if (!cancelled && nativeDataUrl) {
          setFallbackUrl(nativeDataUrl);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attachment?.id, attachment?.dataUrl, attachment?.blobHash, attachment?.localPath, attachment?.type]);

  if (!attachment) return null;

  const mime = attachment.type || "";
  const nativeProtocolSrc = !protocolFailed ? resolveNativeMediaSrc(attachment.localPath) : null;
  const mediaSrc = attachment.dataUrl || fallbackUrl || nativeProtocolSrc;
  const isImage = Boolean(mediaSrc && (mime.startsWith("image/") || attachment.source === "photo"));
  const isVideo = Boolean(mediaSrc && (mime.startsWith("video/") || attachment.source === "video"));
  const isAudio = Boolean(mediaSrc && mime.startsWith("audio/"));
  const resolvedDataUrl =
    attachment.dataUrl || (fallbackUrl?.startsWith("data:") ? fallbackUrl : null);
  const isPdfDataUrl = Boolean(
    resolvedDataUrl &&
      resolvedDataUrl.startsWith("data:application/pdf;") &&
      (mime === "application/pdf" || /\.pdf$/i.test(attachment.name))
  );
  const isText = Boolean(
    resolvedDataUrl && (mime.startsWith("text/") || /\.(md|txt|json|js|ts|css|html|csv|log)$/i.test(attachment.name))
  );

  let decodedText: string | null = null;
  if (isText && resolvedDataUrl) {
    try {
      const b64 = resolvedDataUrl.split(",")[1] ?? "";
      decodedText = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    } catch {
      decodedText = null;
    }
  }

  const handleNativeMediaError = () => {
    if (protocolFailed || fallbackUrl || !attachment.localPath) return;
    setProtocolFailed(true);
    void readNativeMediaDataUrl(
      attachment.localPath,
      mime || "application/octet-stream"
    ).then((url) => {
      if (url) setFallbackUrl(url);
    });
  };

  const canOpenNative = isAndroidNative() && Boolean(attachment.localPath);
  const handleOpenExternal = async () => {
    if (!attachment.localPath) return;
    setOpenError(null);
    try {
      await openAndroidLocalMedia(attachment.localPath, mime || undefined);
    } catch (err) {
      setOpenError(reportError(err, "Unable to open file externally."));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: "min(680px, 100%)", maxHeight: "86dvh" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {attachment.name}
          </h3>
          <button type="button" className="pill-btn" onClick={onClose}>Close</button>
        </div>

        <div style={{ flex: 1, overflow: "auto", maxHeight: "64dvh", borderRadius: 10, background: "var(--surface-2)", padding: 10 }}>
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
            <img
              src={mediaSrc ?? undefined}
              alt={attachment.name}
              onError={handleNativeMediaError}
              style={{ maxWidth: "100%", borderRadius: 8, display: "block", margin: "0 auto" }}
            />
          ) : isVideo ? (
            <video
              src={mediaSrc ?? undefined}
              controls
              playsInline
              onError={handleNativeMediaError}
              style={{ width: "100%", maxHeight: "56dvh", borderRadius: 8, display: "block", margin: "0 auto", background: "#000" }}
            />
          ) : isAudio ? (
            <audio src={mediaSrc ?? undefined} controls onError={handleNativeMediaError} style={{ width: "100%" }} />
          ) : isPdfDataUrl ? (
            <iframe src={resolvedDataUrl!} title={attachment.name} style={{ width: "100%", height: "58dvh", border: "none", borderRadius: 8 }} />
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
