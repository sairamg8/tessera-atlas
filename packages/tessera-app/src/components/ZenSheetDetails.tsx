import { useEffect, useRef, type RefObject } from "react";
import type { Attachment, ClusterZone, MediaSettings, TesseraItem, Tether } from "@tessera/core";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ZenAccentRow } from "./ZenAccentRow";
import { ZenAttachmentsSection } from "./ZenAttachmentsSection";
import { ZenTagsSection } from "./ZenTagsSection";
import { ZenTethersSection } from "./ZenTethersSection";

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

export function ZenSheetDetails({
  draft, isNewDraft, showDetails, attachments, linkedTethers, pendingTetherIds = [],
  clusters, allItems, itemMap, tagInput, setTagInput, tagInputRef, suggestedTags,
  addTag, patchDraft, mediaSettings, mediaBusy = false, handleFilesSelected,
  onCaptureMedia, onPickFiles, attachmentError, onToggleDetails,
  onPreviewAttachment, onRemoveAttachment, onCreateTether, onRemovePendingTether, onEditTether,
  onDeleteTether, onSelectItem
}: ZenSheetDetailsProps) {
  const detailsPanelRef = useRef<HTMLDivElement>(null);
  const prevShowDetailsRef = useRef(showDetails);

  useEffect(() => {
    if (showDetails && !prevShowDetailsRef.current) {
      window.requestAnimationFrame(() => {
        detailsPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
    prevShowDetailsRef.current = showDetails;
  }, [showDetails]);

  const totalLinksCount = isNewDraft ? pendingTetherIds.length : linkedTethers.length;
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

          <ZenTagsSection
            draft={draft}
            tagInput={tagInput}
            setTagInput={setTagInput}
            tagInputRef={tagInputRef}
            suggestedTags={suggestedTags}
            addTag={addTag}
            patchDraft={patchDraft}
          />

          <ZenAttachmentsSection
            attachments={attachments}
            patchDraft={patchDraft}
            mediaSettings={mediaSettings}
            mediaBusy={mediaBusy}
            handleFilesSelected={handleFilesSelected}
            onCaptureMedia={onCaptureMedia}
            onPickFiles={onPickFiles}
            onPreviewAttachment={onPreviewAttachment}
            onRemoveAttachment={onRemoveAttachment}
          />

          <ZenAccentRow draft={draft} patchDraft={patchDraft} />

          <ZenTethersSection
            draft={draft}
            isNewDraft={isNewDraft}
            linkedTethers={linkedTethers}
            pendingTetherIds={pendingTetherIds}
            itemMap={itemMap}
            allItems={allItems}
            onCreateTether={onCreateTether}
            onRemovePendingTether={onRemovePendingTether}
            onEditTether={onEditTether}
            onDeleteTether={onDeleteTether}
            onSelectItem={onSelectItem}
          />
        </div>
      )}
    </>
  );
}
