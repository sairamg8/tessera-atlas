import { createPortal } from "react-dom";
import { X, Zap } from "lucide-react";
import { formatFileSize, getAttachmentKind } from "../../lib/assetResolver";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import type { VaultAttachment } from "../../types/vault";
import {
  resolveActionMediaSrc,
  type ActionFileEntry,
  type AttachmentUsageMap,
} from "./actionAttachmentHelpers";

interface AttachmentModalsProps {
  previewActionEntry: ActionFileEntry | null;
  confirmDelete: VaultAttachment | null;
  confirmCleanOrphans: boolean;
  orphanCount: number;
  workspaceName?: string;
  usageMap: AttachmentUsageMap;
  onClosePreview: () => void;
  onJumpToActionTask: (itemId: string) => void;
  onCancelConfirm: () => void;
  onExecuteDeleteSingle: () => Promise<void>;
  onExecuteCleanOrphans: () => Promise<void>;
}

export function AttachmentModals({
  previewActionEntry,
  confirmDelete,
  confirmCleanOrphans,
  orphanCount,
  workspaceName,
  usageMap,
  onClosePreview,
  onJumpToActionTask,
  onCancelConfirm,
  onExecuteDeleteSingle,
  onExecuteCleanOrphans,
}: AttachmentModalsProps) {
  if (typeof document === "undefined") return null;

  return (
    <>
      {previewActionEntry &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={onClosePreview}>
            <div
              className="lw-modal-card"
              style={{ maxWidth: 640 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="lw-sheet-handle" aria-hidden="true" />
              <div className="lw-modal-header">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 650, fontSize: "var(--text-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {previewActionEntry.attachment.name}
                  </div>
                  <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
                    Action · {previewActionEntry.itemKey} — {previewActionEntry.itemTitle}
                  </div>
                </div>
                <button className="icon-btn" onClick={onClosePreview} aria-label="Close Preview">
                  <X size={20} />
                </button>
              </div>
              {(() => {
                const att = previewActionEntry.attachment;
                const src = att.dataUrl || resolveActionMediaSrc(att.localPath) || att.thumbnailDataUrl;
                const kind = getAttachmentKind(att.type, att.name);
                if (kind === "image" && src) {
                  return <img src={src} alt={att.name} style={{ maxWidth: "100%", maxHeight: "65dvh", objectFit: "contain", borderRadius: 10 }} />;
                }
                if (kind === "video" && src) {
                  return <video src={src} controls style={{ maxWidth: "100%", maxHeight: "65dvh", borderRadius: 10 }} />;
                }
                if (kind === "audio" && src) {
                  return <audio src={src} controls style={{ width: "100%" }} />;
                }
                if (kind === "pdf" && src) {
                  return <iframe src={src} title={att.name} style={{ width: "100%", height: "60dvh", border: "none", borderRadius: 10 }} />;
                }
                return (
                  <div style={{ padding: 20, textAlign: "center", color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>
                    Stored on Action task {previewActionEntry.itemKey} ({formatFileSize(att.size || 0)}). Open the task to inspect or download.
                  </div>
                );
              })()}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  className="lw-primary-btn"
                  style={{ padding: "0 14px" }}
                  onClick={() => {
                    const id = previewActionEntry.itemId;
                    onClosePreview();
                    onJumpToActionTask(id);
                  }}
                >
                  <Zap size={14} /> Open in Action
                </button>
              </div>
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}

      {(confirmDelete || confirmCleanOrphans) &&
        createPortal(
          <div className="lw-modal-backdrop" onClick={onCancelConfirm}>
            <div
              className="lw-modal-card"
              style={{ maxWidth: 420 }}
              onClick={(e) => e.stopPropagation()}
            >
              {confirmDelete ? (
                <>
                  <div className="lw-sheet-handle" aria-hidden="true" />
                  {(() => {
                    const refUsage = usageMap.get(confirmDelete.relPath);
                    const noteCount = refUsage?.noteRefs.length ?? 0;
                    const canvasCount = refUsage?.canvasCount ?? 0;
                    const totalRefs = noteCount + canvasCount;
                    return (
                      <>
                        <div className="lw-modal-title">Delete Attachment?</div>
                        <p className="lw-modal-copy">
                          Delete <strong>{confirmDelete.fileName}</strong> from "{workspaceName}"?
                          {totalRefs > 0
                            ? ` It is still referenced in ${noteCount} note(s) and ${canvasCount} canvas card(s).`
                            : " This cannot be undone."}
                        </p>
                      </>
                    );
                  })()}
                  <div className="lw-modal-actions">
                    <button
                      type="button"
                      className="icon-btn bordered"
                      onClick={onCancelConfirm}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                      onClick={() => void onExecuteDeleteSingle()}
                    >
                      Delete File
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="lw-sheet-handle" aria-hidden="true" />
                  <div className="lw-modal-title">Clean Orphaned Attachments?</div>
                  <p className="lw-modal-copy">
                    Delete {orphanCount} unreferenced attachment(s) from "{workspaceName}"? This cannot be undone.
                  </p>
                  <div className="lw-modal-actions">
                    <button
                      type="button"
                      className="icon-btn bordered"
                      onClick={onCancelConfirm}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: "var(--status-warn)", borderColor: "var(--status-warn)" }}
                      onClick={() => void onExecuteCleanOrphans()}
                    >
                      Delete {orphanCount} File{orphanCount > 1 ? "s" : ""}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          getLoreweftPortalTarget()
        )}
    </>
  );
}
