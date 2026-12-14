import { useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, BoardTab, ClusterZone, MediaSettings, TesseraItem, Tether, WhiteboardDoc, Workspace } from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { DURATION_OPTIONS, ZenSheetFields } from "./ZenSheetFields";
import { ZenSheetHeader } from "./ZenSheetHeader";
import { ZenSheetDetails } from "./ZenSheetDetails";
import { runDraftRecovery } from "./runDraftRecovery";
import { useZenMediaHandlers } from "./zen/useZenMediaHandlers";
import { canStatusAutoStart, getDefaultAutoStartOnCreate } from "../hooks/itemCreationPolicy";

const parseTagTokens = (raw: string): string[] =>
  raw
    .split(",")
    .map((part) => part.trim().replace(/^#+/, "").toLowerCase())
    .filter(Boolean);

interface ZenSheetProps {
  isOpen: boolean;
  item: TesseraItem | null;
  isNewDraft: boolean;
  openToken?: number;
  allItems: TesseraItem[];
  workspaces: Workspace[];
  clusters: ClusterZone[];
  tethers: Tether[];
  whiteboards: WhiteboardDoc[];
  boardTabs?: BoardTab[];
  mediaSettings?: MediaSettings;
  autoStartNewTasks: boolean;
  hasActiveFocus: boolean;
  saveSignal: number;
  onDirtyChange: (dirty: boolean) => void;
  onSaveDraft: (draft: TesseraItem, isNew: boolean, opts?: { closeAfter?: boolean; autoStart?: boolean; skipAutoStart?: boolean; baseItem?: TesseraItem | null; hasExplicitTitle?: boolean }) => TesseraItem | null;
  onClose: () => void;
  onDuplicate: (draft: TesseraItem) => void;
  onRecoverDraft: (draft: TesseraItem) => TesseraItem | null;
  onDelete: (id: string) => void;
  onCreateTether: (fromId: string, toId: string) => void | Promise<void>;
  onEditTether: (tether: Tether) => void;
  onDeleteTether: (tetherId: string) => void;
  onOpenLinkedWhiteboard: (savedItem: TesseraItem) => void;
  onPreviewAttachment: (att: Attachment) => void;
  onSelectItem: (id: string) => void;
}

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
  const titleInputRef = useRef<HTMLInputElement>(null);
  const lastSaveSignalRef = useRef(saveSignal);
  const lastItemIdRef = useRef<string | null>(null);
  const lastOpenTokenRef = useRef<number | undefined>(openToken);
  const baseItemRef = useRef<TesseraItem | null>(item ? structuredClone(item) : null);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const hasPendingTag = Boolean(parseTagTokens(tagInput).some((t) => !(draft?.tags ?? []).includes(t)));
  const effectiveDirty = dirty || hasPendingTag || pendingTetherIds.length > 0;
  const dirtyRef = useRef(effectiveDirty);
  dirtyRef.current = effectiveDirty;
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

  useEffect(() => {
    if (!isOpen) {
      if (!savingCloseRef.current) cleanupAbortedSessionMedia();
      savingCloseRef.current = false;
      setDraft(null);
      setDirty(false);
      setAttachmentError(null);
      setPendingTetherIds([]);
      lastItemIdRef.current = null;
      lastOpenTokenRef.current = undefined;
      baseItemRef.current = null;
      onDirtyChangeRef.current(false);
      return;
    }
    if (!item) {
      if (!isNewDraft && dirtyRef.current && draftRef.current) return;
      if (!savingCloseRef.current) cleanupAbortedSessionMedia();
      savingCloseRef.current = false;
      setDraft(null);
      setDirty(false);
      setPendingTetherIds([]);
      lastItemIdRef.current = null;
      lastOpenTokenRef.current = undefined;
      baseItemRef.current = null;
      onDirtyChangeRef.current(false);
      return;
    }
    const switchedItem = lastItemIdRef.current !== item.id;
    const reopenedSameItem = openToken !== undefined && openToken !== lastOpenTokenRef.current;
    lastOpenTokenRef.current = openToken;
    const resetRequired = switchedItem || reopenedSameItem;
    if (resetRequired && !savingCloseRef.current) {
      cleanupAbortedSessionMedia();
    }
    // Sync external updates (e.g. timer loggedMin or table/board status change) when not actively editing
    if (resetRequired || !dirtyRef.current) {
      setDraft(structuredClone(item));
      baseItemRef.current = structuredClone(item);
      setCustomMinMode(!DURATION_OPTIONS.includes(item.estimatedMin));
    }
    if (resetRequired) {
      savingCloseRef.current = false;
      lastItemIdRef.current = item.id;
      setDirty(false);
      setAttachmentError(null);
      setTagInput("");
      setPendingTetherIds([]);
      setAutoStartOverride(null);
      const compactMobile = window.matchMedia?.("(max-width: 640px)").matches ?? false;
      setShowDetails(!compactMobile && !isNewDraft && ((item.attachments?.length ?? 0) > 0 || item.tags.length > 0));
      onDirtyChangeRef.current(false);
      if (isNewDraft) {
        window.setTimeout(() => titleInputRef.current?.focus(), 40);
      }
    }
  }, [isOpen, item, isNewDraft, openToken]);

  useEffect(() => {
    onDirtyChangeRef.current(effectiveDirty);
  }, [effectiveDirty]);

  const normalizeDraft = (src: TesseraItem): TesseraItem => {
    const pendingTags = parseTagTokens(tagInput).filter((t) => !src.tags.includes(t));
    return {
      ...src,
      tags: pendingTags.length ? [...src.tags, ...pendingTags] : src.tags,
      title: src.title.trim() || src.body.trim().slice(0, 48) || "Untitled Note",
      updatedAt: Date.now()
    };
  };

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

  const commitSave = async (closeAfter = !pinned, saveOpts?: { skipAutoStart?: boolean }): Promise<TesseraItem | null> => {
    if (!draft || savingCloseRef.current) return null;
    savingCloseRef.current = true;
    const priorBasePaths = (baseItemRef.current?.attachments ?? [])
      .map((att) => att.localPath)
      .filter((p): p is string => Boolean(p));
    const hasExplicitTitle = Boolean(draft.title.trim());
    const normalized = normalizeDraft(draft);
    const saved = saveDraft(normalized, isNewDraft, {
      closeAfter,
      hasExplicitTitle,
      skipAutoStart: saveOpts?.skipAutoStart,
      autoStart: saveOpts?.skipAutoStart ? false : isNewDraft ? effectiveAutoStartOnCreate : undefined
    });
    if (!saved) {
      savingCloseRef.current = false;
      return null;
    }
    if (!closeAfter) savingCloseRef.current = false;
    const keptPaths = new Set(
      (saved.attachments ?? []).map((att) => att.localPath).filter((p): p is string => Boolean(p))
    );
    const discardedPaths = [...priorBasePaths, ...sessionCapturedPathsRef.current].filter((p) => !keptPaths.has(p));
    sessionCapturedPathsRef.current.clear();
    if (discardedPaths.length > 0) {
      cleanupUnreferencedLocalPaths(discardedPaths, { excludeItemId: saved.id, keepPaths: keptPaths });
    }
    const queuedLinks = [...pendingTetherIds].filter((targetId) => Boolean(targetId) && targetId !== saved.id);
    setPendingTetherIds([]);
    setTagInput("");
    if (closeAfter) {
      setDraft(null);
      setDirty(false);
      lastItemIdRef.current = null;
      lastOpenTokenRef.current = undefined;
      baseItemRef.current = null;
      onDirtyChange(false);
    } else {
      setDraft(structuredClone(saved));
      setDirty(false);
    }
    for (const targetId of queuedLinks) {
      await onCreateTether(saved.id, targetId);
    }
    return saved;
  };

  const commitSaveRef = useRef(commitSave);
  commitSaveRef.current = commitSave;
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;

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
  };

  const suggestedTags = useMemo(() => {
    const existing = new Set(draft?.tags ?? []);
    const counts = new Map<string, number>();
    allItems.forEach((it) => {
      if (it.deletedAt) return;
      it.tags.forEach((t) => {
        if (!existing.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
      });
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([t]) => t);
  }, [allItems, draft?.tags]);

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
      {itemWasDeleted && <div role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 12px", color: "var(--danger)", background: "var(--surface-card)" }}>
        <span style={{ flex: "1 1 240px" }}>This task was deleted elsewhere. Your draft is preserved here.</span>
        <button type="button" className="primary-btn" style={{ minHeight: 40, padding: "7px 12px" }} onClick={() => runDraftRecovery(normalizeDraft(draft), onRecoverDraft, () => {
          setDraft(null);
          setDirty(false);
          setTagInput("");
          lastItemIdRef.current = null;
          baseItemRef.current = null;
          onDirtyChange(false);
        })}>
          Recover as new task
        </button>
      </div>}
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

      <div className="zen-sheet-content" style={{ flex: 1, overflowY: "auto", padding: 15, display: "flex", flexDirection: "column", gap: 13 }}>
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
