import { useRef, useState } from "react";
import type { Attachment, MediaSettings, TesseraItem } from "@tessera/core";
import { Camera, Paperclip, Video } from "lucide-react";
import { isAndroidNative, resolveNativeMediaSrc } from "../services/storage";

interface Props {
  attachments: Attachment[];
  patchDraft: (patch: Partial<TesseraItem>) => void;
  mediaSettings: MediaSettings;
  mediaBusy: boolean;
  handleFilesSelected: (files: FileList | null, source?: "file" | "photo" | "video") => void;
  onCaptureMedia: (mode: "photo" | "video", fallbackInput: HTMLInputElement | null) => void;
  onPickFiles: (fallbackInput: HTMLInputElement | null) => void;
  onPreviewAttachment: (attachment: Attachment) => void;
  onRemoveAttachment?: (attachment: Attachment) => void;
}

function formatAttachmentSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "File";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ZenAttachmentsSection({
  attachments, patchDraft, mediaSettings, mediaBusy, handleFilesSelected,
  onCaptureMedia, onPickFiles, onPreviewAttachment, onRemoveAttachment
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const android = isAndroidNative();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-muted)" }}>FILES &amp; MEDIA</span>
        <button
          type="button"
          className="pill-btn zen-attach-add-btn"
          aria-expanded={mediaSettings.enableCameraCapture ? attachMenuOpen : undefined}
          disabled={mediaBusy}
          onClick={() => {
            if (mediaSettings.enableCameraCapture) {
              setAttachMenuOpen((open) => !open);
            } else {
              onPickFiles(fileInputRef.current);
            }
          }}
        >
          <Paperclip size={13} />
          <span>{mediaBusy ? "Saving…" : "+ Add File"}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="Attach files"
          style={{
            position: "fixed",
            left: -9999,
            top: 0,
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: "none"
          }}
          onChange={(e) => {
            handleFilesSelected(e.target.files, "file");
            e.target.value = "";
          }}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Take photo"
          style={{
            position: "fixed",
            left: -9999,
            top: 0,
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: "none"
          }}
          onChange={(e) => {
            handleFilesSelected(e.target.files, "photo");
            e.target.value = "";
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          capture="environment"
          aria-label="Record video"
          style={{
            position: "fixed",
            left: -9999,
            top: 0,
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: "none"
          }}
          onChange={(e) => {
            handleFilesSelected(e.target.files, "video");
            e.target.value = "";
          }}
        />
      </div>

      {mediaSettings.enableCameraCapture && attachMenuOpen && (
        <div className="zen-attach-menu" role="group" aria-label="Attachment source options">
          <button
            type="button"
            className="pill-btn zen-attach-menu-btn"
            disabled={mediaBusy}
            onClick={() => {
              setAttachMenuOpen(false);
              onCaptureMedia("photo", photoInputRef.current);
            }}
          >
            <Camera size={15} />
            <span>Take Photo</span>
          </button>
          <button
            type="button"
            className="pill-btn zen-attach-menu-btn"
            disabled={mediaBusy}
            onClick={() => {
              setAttachMenuOpen(false);
              onCaptureMedia("video", videoInputRef.current);
            }}
          >
            <Video size={15} />
            <span>Record Video</span>
          </button>
          <button
            type="button"
            className="pill-btn zen-attach-menu-btn"
            disabled={mediaBusy}
            onClick={() => {
              setAttachMenuOpen(false);
              onPickFiles(fileInputRef.current);
            }}
          >
            <Paperclip size={15} />
            <span>Choose File</span>
          </button>
        </div>
      )}

      {android && mediaSettings.useDedicatedStorage && (
        <div className="zen-attach-vault-note">
          Vault: {mediaSettings.storageFolderName} ·{" "}
          {mediaSettings.hideFromGallery ? "Hidden from Gallery (.nomedia)" : "Visible in Gallery"}
        </div>
      )}

      {attachments.length === 0 ? (
        <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
          {mediaSettings.enableCameraCapture
            ? "No files attached yet — tap + Add File to take a photo, record video, or attach docs."
            : "No files attached yet — tap + Add File to attach images, PDFs, or docs."}
        </div>
      ) : (
        attachments.map((att) => {
          const isVideo = att.type.startsWith("video/") || att.source === "video";
          const isImg = att.type.startsWith("image/") || att.source === "photo";
          const thumbSrc = att.thumbnailDataUrl || (isImg ? (att.dataUrl || resolveNativeMediaSrc(att.localPath)) : null);
          const sizeLabel = formatAttachmentSize(att.size);
          return (
            <div key={att.id} className="zen-attach-item" onClick={() => onPreviewAttachment(att)}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                {thumbSrc ? (
                  <span className="zen-attach-thumb-wrap">
                    <img className="zen-attach-thumb" src={thumbSrc} alt={att.name} />
                    {isVideo && (
                      <span className="zen-attach-video-badge" aria-hidden="true">
                        <Video size={10} />
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="key-badge">
                    {isVideo ? "VID" : /\.pdf$/i.test(att.name) ? "PDF" : "📎"}
                  </span>
                )}
                <span style={{ fontSize: "var(--text-meta)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {att.name}
                </span>
                <span className="key-badge">{sizeLabel}</span>
              </div>
              <button
                type="button"
                className="tab-del-x"
                title="Remove Attachment"
                aria-label={`Remove ${att.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (onRemoveAttachment) {
                    onRemoveAttachment(att);
                  } else {
                    patchDraft({ attachments: attachments.filter((a) => a.id !== att.id) });
                  }
                }}
              >
                ✕
              </button>
            </div>
          );
        })
      )}
    </div>
  );
}
