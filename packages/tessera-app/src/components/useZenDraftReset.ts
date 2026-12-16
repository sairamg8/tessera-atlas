import { useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import type { TesseraItem } from "@tessera/core";
import { clearZenDraftJournal, loadZenDraftJournal } from "../services/zenDraftJournal";
import { DURATION_OPTIONS } from "./ZenSheetFields";

type Setter<T> = Dispatch<SetStateAction<T>>;

interface Args {
  isOpen: boolean;
  item: TesseraItem | null;
  isNewDraft: boolean;
  openToken?: number;
  cleanupAbortedSessionMedia: () => void;
  refs: {
    lastItemIdRef: MutableRefObject<string | null>;
    savingCloseRef: MutableRefObject<boolean>;
    lastOpenTokenRef: MutableRefObject<number | undefined>;
    baseItemRef: MutableRefObject<TesseraItem | null>;
    onDirtyChangeRef: MutableRefObject<(dirty: boolean) => void>;
    dirtyRef: MutableRefObject<boolean>;
    draftRef: MutableRefObject<TesseraItem | null>;
    titleInputRef: RefObject<HTMLTextAreaElement | null>;
  };
  setters: {
    setDraft: Setter<TesseraItem | null>;
    setDirty: Setter<boolean>;
    setAttachmentError: Setter<string | null>;
    setPendingTetherIds: Setter<string[]>;
    setCustomMinMode: Setter<boolean>;
    setTagInput: Setter<string>;
    setAutoStartOverride: Setter<boolean | null>;
    setShowDetails: Setter<boolean>;
  };
}

/** Resets/syncs the editable draft whenever the sheet opens, closes, or switches to another item. */
export function useZenDraftReset({ isOpen, item, isNewDraft, openToken, cleanupAbortedSessionMedia, refs, setters }: Args) {
  const { lastItemIdRef, savingCloseRef, lastOpenTokenRef, baseItemRef, onDirtyChangeRef, dirtyRef, draftRef, titleInputRef } = refs;
  const { setDraft, setDirty, setAttachmentError, setPendingTetherIds, setCustomMinMode, setTagInput, setAutoStartOverride, setShowDetails } = setters;

  useEffect(() => {
    if (!isOpen) {
      const prevId = lastItemIdRef.current;
      if (!savingCloseRef.current) cleanupAbortedSessionMedia();
      savingCloseRef.current = false;
      if (prevId) clearZenDraftJournal(prevId);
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
      const prevId = lastItemIdRef.current;
      if (!savingCloseRef.current) cleanupAbortedSessionMedia();
      savingCloseRef.current = false;
      if (prevId) clearZenDraftJournal(prevId);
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
    let recoveredJournal: ReturnType<typeof loadZenDraftJournal> = null;
    if (resetRequired && !isNewDraft) {
      const journal = loadZenDraftJournal();
      if (journal && !journal.isNew && journal.itemId === item.id && journal.updatedAt > item.updatedAt) {
        recoveredJournal = journal;
      }
    }
    // Sync external updates (e.g. timer loggedMin or table/board status change) when not actively editing
    if (resetRequired || !dirtyRef.current) {
      const nextDraft = recoveredJournal ? structuredClone(recoveredJournal.draft) : structuredClone(item);
      setDraft(nextDraft);
      baseItemRef.current = structuredClone(item);
      setCustomMinMode(!DURATION_OPTIONS.includes(nextDraft.estimatedMin));
    }
    if (resetRequired) {
      savingCloseRef.current = false;
      lastItemIdRef.current = item.id;
      setDirty(Boolean(recoveredJournal));
      setAttachmentError(null);
      setTagInput(recoveredJournal ? recoveredJournal.tagInput : "");
      setPendingTetherIds([]);
      setAutoStartOverride(null);
      const compactMobile = window.matchMedia?.("(max-width: 640px)").matches ?? false;
      const draftForDetails = recoveredJournal ? recoveredJournal.draft : item;
      setShowDetails(
        !compactMobile && !isNewDraft && ((draftForDetails.attachments?.length ?? 0) > 0 || draftForDetails.tags.length > 0)
      );
      onDirtyChangeRef.current(Boolean(recoveredJournal));
      if (isNewDraft) {
        window.setTimeout(() => titleInputRef.current?.focus(), 40);
      }
    }
  }, [isOpen, item, isNewDraft, openToken]);
}
