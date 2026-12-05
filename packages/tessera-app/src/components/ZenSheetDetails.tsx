import { useEffect, useRef, useState, type RefObject } from "react";
import type { Attachment, CardAccent, ClusterZone, MediaSettings, TesseraItem, Tether } from "@tessera/core";
import { Camera, ChevronDown, ChevronRight, Paperclip, Plus, Video } from "lucide-react";
import { isAndroidNative, resolveNativeMediaSrc } from "../services/storage";

interface ZenSheetDetailsProps {
  draft: TesseraItem;
  isNewDraft: boolean;
  showDetails: boolean;
  attachments: Attachment[];
  linkedTethers: Tether[];
  pendingTetherIds?: string[];
  clusters: ClusterZone[];
  allItems: TesseraItem[];
  itemMap: Map<string, TesseraItem>;
  tagInput: string;
  setTagInput: (value: string) => void;
  tagInputRef: RefObject<HTMLInputElement | null>;
  suggestedTags: string[];
  addTag: (raw: string) => void;
  patchDraft: (patch: Partial<TesseraItem>) => void;
  mediaSettings: MediaSettings;
  mediaBusy?: boolean;
  handleFilesSelected: (files: FileList | null, source?: "file" | "photo" | "video") => void;
  onCaptureMedia: (mode: "photo" | "video", fallbackInput: HTMLInputElement | null) => void;
  onPickFiles: (fallbackInput: HTMLInputElement | null) => void;
  attachmentError: string | null;
  onToggleDetails: () => void;
  onPreviewAttachment: (attachment: Attachment) => void;
  onRemoveAttachment?: (attachment: Attachment) => void;
  onCreateTether: (fromId: string, toId: string) => void;
  onRemovePendingTether?: (targetId: string) => void;
  onEditTether: (tether: Tether) => void;
  onDeleteTether: (tetherId: string) => void;
  onSelectItem: (id: string) => void;
}

function formatAttachmentSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "File";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ZenSheetDetails({
  draft, isNewDraft, showDetails, attachments, linkedTethers, pendingTetherIds = [],
  clusters, allItems, itemMap, tagInput, setTagInput, tagInputRef, suggestedTags,
  addTag, patchDraft, mediaSettings, mediaBusy = false, handleFilesSelected,
  onCaptureMedia, onPickFiles, attachmentError, onToggleDetails,
  onPreviewAttachment, onRemoveAttachment, onCreateTether, onRemovePendingTether, onEditTether,
  onDeleteTether, onSelectItem
}: ZenSheetDetailsProps) {
  const detailsPanelRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const prevShowDetailsRef = useRef(showDetails);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const android = isAndroidNative();

  useEffect(() => {
    if (showDetails && !prevShowDetailsRef.current) {
      window.requestAnimationFrame(() => {
        detailsPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
    prevShowDetailsRef.current = showDetails;
  }, [showDetails]);

  const totalLinksCount = isNewDraft ? pendingTetherIds.length : linkedTethers.length;
  const linkedTargetIds = new Set(linkedTethers.map((t) => (t.from === draft.id ? t.to : t.from)));
  const availableLinkTargets = allItems.filter(
    (c) => !c.deletedAt && c.id !== draft.id && !pendingTetherIds.includes(c.id) && !linkedTargetIds.has(c.id)
  );

  return (
    <>
      {/* Collapsible Secondary Details (Declutters Creation Journey) */}
      <button
        type="button"
        className="zen-section-toggle"
        aria-expanded={showDetails}
        onClick={onToggleDetails}
      >
        <span>
          Details · #{draft.tags.length} tags · {attachments.length} files · {totalLinksCount} links
        </span>
        {showDetails ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>

      {showDetails && (
        <div ref={detailsPanelRef} className="zen-details-panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-meta)" }}>
            <span style={{ color: "var(--text-muted)" }}>{draft.loggedMin}m logged</span>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Cluster:
              <select
                className="select-pill"
                value={draft.clusterId || ""}
                onChange={(e) => patchDraft({ clusterId: e.target.value || null })}
              >
                <option value="">Unclustered</option>
                {clusters
                  .filter((c) => !c.deletedAt && c.workspaceId === draft.workspaceId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
            </label>
          </div>

          {attachmentError && <span role="status" style={{ color: "var(--danger)", fontSize: "var(--text-micro)" }}>{attachmentError}</span>}

          {/* Interactive Tag Pill Composer */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-secondary)" }}>Tags</span>
            <div className="zen-tag-composer" onClick={() => tagInputRef.current?.focus()}>
              {draft.tags.map((tag) => (
                <span key={tag} className="zen-tag-chip">
                  <span>#{tag}</span>
                  <button
                    type="button"
                    className="tab-del-x"
                    title="Remove tag"
                    aria-label={`Remove tag ${tag}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      patchDraft({ tags: draft.tags.filter((t) => t !== tag) });
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
              <input
                ref={tagInputRef}
                type="text"
                enterKeyHint="done"
                autoCapitalize="none"
                autoCorrect="off"
                className="zen-tag-input"
                placeholder={draft.tags.length ? "Add tag…" : "Type tag name…"}
                value={tagInput}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.includes(",")) {
                    const segments = val.split(",");
                    const trailing = segments.pop() ?? "";
                    const committed = segments.join(",");
                    if (committed.trim()) addTag(committed);
                    setTagInput(trailing);
                  } else {
                    setTagInput(val);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addTag(tagInput);
                  } else if (e.key === "Backspace" && !tagInput && draft.tags.length) {
                    patchDraft({ tags: draft.tags.slice(0, -1) });
                  }
                }}
                onBlur={() => {
                  if (tagInput.trim()) addTag(tagInput);
                }}
              />
              <button
                type="button"
                className="pill-btn zen-tag-add-btn"
                aria-label="Add tag"
                disabled={!tagInput.trim()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tagInput.trim()) addTag(tagInput);
                  tagInputRef.current?.focus();
                }}
              >
                <Plus size={13} />
                <span>Add</span>
              </button>
            </div>
            {suggestedTags.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {suggestedTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="ws-tab"
                    style={{ fontSize: "var(--text-micro)", padding: "3px 9px" }}
                    onClick={() => addTag(t)}
                  >
                    + #{t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* File & Camera Attachments */}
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

          <div className="zen-accent-row">
            <span className="zen-accent-label">Accent:</span>
            <div className="zen-accent-swatches" role="radiogroup" aria-label="Card accent color">
              {(["default", "amber", "emerald", "sky", "rose", "violet"] as CardAccent[]).map((acc) => {
                const selected = draft.accent === acc;
                const dotBg =
                  acc === "default"
                    ? "var(--text-muted)"
                    : `var(--${acc === "amber" ? "spark" : acc === "emerald" ? "crystal" : acc === "sky" ? "active" : acc})`;
                return (
                  <button
                    key={acc}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Set accent color to ${acc}`}
                    title={`Accent: ${acc}`}
                    className={`zen-accent-swatch${selected ? " active" : ""}`}
                    onClick={() => patchDraft({ accent: acc })}
                  >
                    <span className="zen-accent-dot" style={{ background: dotBg }} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tethers */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: "var(--text-meta)", fontWeight: 700, color: "var(--text-muted)" }}>SYNAPSE TETHERS</span>
              <select
                className="select-pill"
                aria-label="Connect related card"
                value=""
                onChange={(e) => {
                  if (e.target.value) onCreateTether(draft.id, e.target.value);
                }}
              >
                <option value="">+ Connect card…</option>
                {availableLinkTargets.map((c) => (
                  <option key={c.id} value={c.id}>{c.key} · {c.title}</option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {isNewDraft
                ? pendingTetherIds.map((targetId) => {
                    const other = itemMap.get(targetId);
                    if (!other) return null;
                    return (
                      <div key={targetId} className="zen-tether-row">
                        <span className="zen-tether-title" style={{ flex: 1, fontSize: "var(--text-meta)" }}>
                          → {other.key} · {other.title}
                        </span>
                        <span className="vitality-pill active">Linked on Save</span>
                        <button
                          type="button"
                          className="tab-del-x"
                          title="Remove pending link"
                          aria-label={`Remove link to ${other.key}`}
                          onClick={() => onRemovePendingTether?.(targetId)}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })
                : linkedTethers.map((t) => {
                    const other = itemMap.get(t.from === draft.id ? t.to : t.from);
                    if (!other) return null;
                    return (
                      <div key={t.id} className="zen-tether-row">
                        <button
                          type="button"
                          className="zen-tether-nav"
                          onClick={() => onSelectItem(other.id)}
                        >
                          <span className="zen-tether-title">
                            {t.from === draft.id ? "→" : "←"} {other.key} · {other.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="vitality-pill active zen-tether-label-btn"
                          title="Relabel tether"
                          onClick={() => onEditTether(t)}
                        >
                          {t.label}
                        </button>
                        <button
                          type="button"
                          className="tab-del-x"
                          title="Unlink tether"
                          aria-label={`Unlink tether to ${other.key}`}
                          onClick={() => onDeleteTether(t.id)}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
