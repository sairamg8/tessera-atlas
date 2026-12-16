import { useEffect, type MutableRefObject } from "react";
import type { TesseraItem } from "@tessera/core";
import { saveZenDraftJournal } from "../services/zenDraftJournal";

interface Args {
  isOpen: boolean;
  draft: TesseraItem | null;
  tagInput: string;
  isNewDraft: boolean;
  effectiveDirty: boolean;
  refs: {
    isOpenRef: MutableRefObject<boolean>;
    dirtyRef: MutableRefObject<boolean>;
    draftRef: MutableRefObject<TesseraItem | null>;
    isNewDraftRef: MutableRefObject<boolean>;
    tagInputValueRef: MutableRefObject<string>;
  };
}

/** Journals dirty drafts continuously and on page hide/unload so edits survive crashes and tab closes. */
export function useZenDraftPersistence({ isOpen, draft, tagInput, isNewDraft, effectiveDirty, refs }: Args) {
  const { isOpenRef, dirtyRef, draftRef, isNewDraftRef, tagInputValueRef } = refs;

  useEffect(() => {
    if (!isOpen || !draft || !effectiveDirty) return;
    saveZenDraftJournal({
      itemId: draft.id,
      isNew: isNewDraft,
      draft: structuredClone(draft),
      tagInput,
      updatedAt: Date.now(),
    });
  }, [isOpen, draft, tagInput, isNewDraft, effectiveDirty]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const persistDirtyDraft = () => {
      if (!isOpenRef.current || !dirtyRef.current || !draftRef.current) return;
      saveZenDraftJournal({
        itemId: draftRef.current.id,
        isNew: isNewDraftRef.current,
        draft: structuredClone(draftRef.current),
        tagInput: tagInputValueRef.current,
        updatedAt: Date.now(),
      });
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") persistDirtyDraft();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      persistDirtyDraft();
      const isTauri = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
      if (!isTauri && isOpenRef.current && dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", persistDirtyDraft);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", persistDirtyDraft);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [isOpenRef, dirtyRef, draftRef, isNewDraftRef, tagInputValueRef]);
}
