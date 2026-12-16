import { useEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "../hooks/useLatest";
import type { TesseraItem } from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { ZenSheetFields } from "./ZenSheetFields";
import { ZenSheetHeader } from "./ZenSheetHeader";
import { ZenSheetDetails } from "./ZenSheetDetails";
import { runDraftRecovery } from "./runDraftRecovery";
import { useZenMediaHandlers } from "./zen/useZenMediaHandlers";
import { canStatusAutoStart, getDefaultAutoStartOnCreate } from "../hooks/itemCreationPolicy";
import { runZenCommitSave } from "./zenCommitSave";
import { useZenDraftReset } from "./useZenDraftReset";
import { ZenDeletedBanner } from "./ZenDeletedBanner";
import type { ZenSheetProps } from "./zenSheetTypes";
import { normalizeZenDraft, parseTagTokens, suggestTags } from "./zenTagUtils";
import { useZenDraftPersistence } from "./useZenDraftPersistence";

export function ZenSheet({
  isOpen,
  item,
  isNewDraft,
  openToken,
  allItems,
  workspaces,
  clusters,
  tethers,
  whiteboards,
  boardTabs,
  mediaSettings,
  autoStartNewTasks,
  onPersistAutoStart,
  hasActiveFocus,
  saveSignal,
  onDirtyChange,
  onSaveDraft,
  onClose,
  onDuplicate,
  onRecoverDraft,
  onDelete,
  onCreateTether,
  onEditTether,
  onDeleteTether,
  onOpenLinkedWhiteboard,
  onPreviewAttachment,
  onSelectItem
}: ZenSheetProps) {
  const [draft, setDraft] = useState<TesseraItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [customMinMode, setCustomMinMode] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [pendingTetherIds, setPendingTetherIds] = useState<string[]>([]);
  const [autoStartOverride, setAutoStartOverride] = useState<boolean | null>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const lastSaveSignalRef = useRef(saveSignal);
  const lastItemIdRef = useRef<string | null>(null);
  const lastOpenTokenRef = useRef<number | undefined>(openToken);
  const baseItemRef = useRef<TesseraItem | null>(item ? structuredClone(item) : null);
  const onDirtyChangeRef = useLatest(onDirtyChange);
  const draftRef = useLatest(draft);
  const isOpenRef = useLatest(isOpen);
  const hasPendingTag = Boolean(parseTagTokens(tagInput).some((t) => !(draft?.tags ?? []).includes(t)));
  const effectiveDirty = dirty || hasPendingTag || pendingTetherIds.length > 0;
  const dirtyRef = useLatest(effectiveDirty);
  const tagInputValueRef = useLatest(tagInput);
  const isNewDraftRef = useLatest(isNewDraft);
  const savingCloseRef = useRef(false);
  const {
    activeMediaSettings,
    attachmentError,
    setAttachmentError,
    mediaBusy,
    sessionCapturedPathsRef,
    cleanupUnreferencedLocalPaths,
    cleanupAbortedSessionMedia,
    handleFilesSelected,
    handleCaptureMedia,
    handlePickFiles,
    handleRemoveAttachment
  } = useZenMediaHandlers({
    allItems,
    mediaSettings,
    draftRef,
    isOpenRef,
    baseItemRef,
    setDraft,
    setDirty
  });

  useZenDraftReset({
    isOpen,
    item,
    isNewDraft,
    openToken,
    cleanupAbortedSessionMedia,
    refs: { lastItemIdRef, savingCloseRef, lastOpenTokenRef, baseItemRef, onDirtyChangeRef, dirtyRef, draftRef, titleInputRef },
    setters: { setDraft, setDirty, setAttachmentError, setPendingTetherIds, setCustomMinMode, setTagInput, setAutoStartOverride, setShowDetails }
  });

  useEffect(() => {
    onDirtyChangeRef.current(effectiveDirty);
  }, [effectiveDirty]);

  useZenDraftPersistence({
    isOpen,
    draft,
    tagInput,
    isNewDraft,
    effectiveDirty,
    refs: { isOpenRef, dirtyRef, draftRef, isNewDraftRef, tagInputValueRef }
  });

  const normalizeDraft = (src: TesseraItem) => normalizeZenDraft(src, tagInput);

  const effectiveAutoStartOnCreate =
    autoStartOverride !== null
      ? autoStartOverride
      : getDefaultAutoStartOnCreate({
          autoStartPref: autoStartNewTasks,
          hasActiveFocus,
          status: draft?.status
        });

  const saveDraft = (draftItem: TesseraItem, isNew: boolean, options?: { closeAfter?: boolean; autoStart?: boolean; skipAutoStart?: boolean; hasExplicitTitle?: boolean }) => {
    const saved = onSaveDraft(draftItem, isNew, { ...options, baseItem: baseItemRef.current });
    if (saved) baseItemRef.current = structuredClone(saved);
    return saved;
  };

  const commitSave = (closeAfter = !pinned, saveOpts?: { skipAutoStart?: boolean }): Promise<TesseraItem | null> =>
    runZenCommitSave(
      {
        draft,
        isNewDraft,
        effectiveAutoStartOnCreate,
        pendingTetherIds,
        refs: { savingCloseRef, baseItemRef, sessionCapturedPathsRef, lastItemIdRef, lastOpenTokenRef },
        normalizeDraft,
        saveDraft,
        cleanupUnreferencedLocalPaths,
        setPendingTetherIds,
        setTagInput,
        setDraft,
        setDirty,
        onDirtyChange,
        onCreateTether
      },
      closeAfter,
      saveOpts
    );

  const commitSaveRef = useLatest(commitSave);
  const pinnedRef = useLatest(pinned);

  useEffect(() => {
    if (saveSignal !== lastSaveSignalRef.current) {
      lastSaveSignalRef.current = saveSignal;
      if (draftRef.current) void commitSaveRef.current(!pinnedRef.current);
    }
  }, [saveSignal]);

  const patchDraft = (patch: Partial<TesseraItem>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    if (isNewDraft && patch.status !== undefined && !canStatusAutoStart(patch.status)) {
      setAutoStartOverride(false);
    }
    setDirty(true);
  };

  const handleToggleAutoStartOnCreate = () => {
    const next = !effectiveAutoStartOnCreate;
    if (next && draft && !canStatusAutoStart(draft.status)) {
      patchDraft({ status: "inprogress" });
    }
    setAutoStartOverride(next);
    onPersistAutoStart?.(next);
  };

  const suggestedTags = useMemo(() => suggestTags(allItems, draft?.tags ?? []), [allItems, draft?.tags]);

  if (!isOpen || !draft) return null;

  const itemWasDeleted = isOpen && !isNewDraft && !item;
  const linkedTethers = isNewDraft ? [] : tethers.filter((t) => !t.deletedAt && (t.from === draft.id || t.to === draft.id));
  const linkedBoards = whiteboards.filter(
    (b) => !b.deletedAt && ((b.taskId && b.taskId === draft.id) || (b.taskKey && b.taskKey === draft.key))
  );
  const itemMap = new Map(allItems.map((i) => [i.id, i]));
  const attachments = draft.attachments ?? [];

  const addTag = (raw: string) => {
    const tokens = parseTagTokens(raw).filter((clean) => !draft.tags.includes(clean));
    if (tokens.length > 0) {
      patchDraft({ tags: [...draft.tags, ...tokens] });
    }
    setTagInput("");
  };

  return (
    <aside className="zen-sheet" aria-label="Zen Editor">
      {itemWasDeleted && (
        <ZenDeletedBanner
          onRecover={() =>
            runDraftRecovery(normalizeDraft(draft), onRecoverDraft, () => {
              setDraft(null);
              setDirty(false);
              setTagInput("");
              lastItemIdRef.current = null;
              baseItemRef.current = null;
              onDirtyChange(false);
            })
          }
        />
      )}
      <ZenSheetHeader
        draft={draft}
        workspaces={workspaces}
        isNewDraft={isNewDraft}
        autoStartOnCreate={effectiveAutoStartOnCreate}
        hasActiveFocus={hasActiveFocus}
        onToggleAutoStartOnCreate={handleToggleAutoStartOnCreate}
        dirty={effectiveDirty}
        pinned={pinned}
        setPinned={setPinned}
        patchDraft={patchDraft}
        commitSave={commitSave}
        onClose={onClose}
        onDuplicate={(currentDraft) => onDuplicate(normalizeDraft(currentDraft))}
        onDelete={onDelete}
      />

      <div className="zen-sheet-content">
        <ZenSheetFields
          draft={draft}
          isNewDraft={isNewDraft}
          dirty={effectiveDirty}
          customMinMode={customMinMode}
          setCustomMinMode={setCustomMinMode}
          linkedBoards={linkedBoards}
          boardTabs={boardTabs}
          titleInputRef={titleInputRef}
          patchDraft={patchDraft}
          onCommitForWhiteboard={() => commitSave(false, { skipAutoStart: true })}
          onOpenLinkedWhiteboard={onOpenLinkedWhiteboard}
        />

        <ZenSheetDetails
          draft={draft}
          isNewDraft={isNewDraft}
          showDetails={showDetails}
          attachments={attachments}
          linkedTethers={linkedTethers}
          pendingTetherIds={pendingTetherIds}
          clusters={clusters}
          allItems={allItems}
          itemMap={itemMap}
          tagInput={tagInput}
          setTagInput={setTagInput}
          tagInputRef={tagInputRef}
          suggestedTags={suggestedTags}
          addTag={addTag}
          patchDraft={patchDraft}
          mediaSettings={activeMediaSettings}
          mediaBusy={mediaBusy}
          handleFilesSelected={handleFilesSelected}
          onCaptureMedia={(mode, fallbackInput) => void handleCaptureMedia(mode, fallbackInput)}
          onPickFiles={(fallbackInput) => void handlePickFiles(fallbackInput)}
          attachmentError={attachmentError}
          onToggleDetails={() => setShowDetails((value) => !value)}
          onPreviewAttachment={onPreviewAttachment}
          onRemoveAttachment={(att) => handleRemoveAttachment(att, attachments, patchDraft)}
          onCreateTether={(fromId, toId) => {
            if (isNewDraft) {
              setPendingTetherIds((prev) => (prev.includes(toId) ? prev : [...prev, toId]));
              setDirty(true);
            } else {
              void onCreateTether(fromId, toId);
            }
          }}
          onRemovePendingTether={(targetId) => {
            setPendingTetherIds((prev) => prev.filter((id) => id !== targetId));
            setDirty(true);
          }}
          onEditTether={onEditTether}
          onDeleteTether={onDeleteTether}
          onSelectItem={onSelectItem}
        />

        <div className="zen-draft-meta" style={{ fontSize: "var(--text-micro)", fontFamily: "var(--font-mono)", color: "var(--text-muted)", marginTop: "auto" }}>
          {isNewDraft
            ? `Draft ${draft.key} · Save auto-closes unless 📌 pinned (right-click header)`
            : `${draft.key} · Created ${formatTimeAgo(draft.createdAt)} · Updated ${formatTimeAgo(draft.updatedAt)}`}
        </div>
      </div>
    </aside>
  );
}
