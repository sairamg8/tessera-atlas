import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { TesseraItem } from "@tessera/core";
import { clearZenDraftJournal } from "../services/zenDraftJournal";

export interface ZenCommitCtx {
  draft: TesseraItem | null;
  isNewDraft: boolean;
  effectiveAutoStartOnCreate: boolean;
  pendingTetherIds: string[];
  refs: {
    savingCloseRef: MutableRefObject<boolean>;
    baseItemRef: MutableRefObject<TesseraItem | null>;
    sessionCapturedPathsRef: MutableRefObject<Set<string>>;
    lastItemIdRef: MutableRefObject<string | null>;
    lastOpenTokenRef: MutableRefObject<number | undefined>;
  };
  normalizeDraft: (src: TesseraItem) => TesseraItem;
  saveDraft: (
    draftItem: TesseraItem,
    isNew: boolean,
    options?: { closeAfter?: boolean; autoStart?: boolean; skipAutoStart?: boolean; hasExplicitTitle?: boolean }
  ) => TesseraItem | null;
  cleanupUnreferencedLocalPaths: (paths: Iterable<string>, options?: { excludeItemId?: string; keepPaths?: Set<string> }) => void;
  setPendingTetherIds: Dispatch<SetStateAction<string[]>>;
  setTagInput: Dispatch<SetStateAction<string>>;
  setDraft: Dispatch<SetStateAction<TesseraItem | null>>;
  setDirty: Dispatch<SetStateAction<boolean>>;
  onDirtyChange: (dirty: boolean) => void;
  onCreateTether: (fromId: string, toId: string) => void | Promise<void>;
}

/** Saves the draft, cleans up unreferenced media, queues pending tethers, then closes or refreshes the sheet. */
export async function runZenCommitSave(
  ctx: ZenCommitCtx,
  closeAfter: boolean,
  saveOpts?: { skipAutoStart?: boolean }
): Promise<TesseraItem | null> {
  const { draft, isNewDraft, effectiveAutoStartOnCreate, pendingTetherIds, refs, normalizeDraft, saveDraft } = ctx;
  const { savingCloseRef, baseItemRef, sessionCapturedPathsRef, lastItemIdRef, lastOpenTokenRef } = refs;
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
    clearZenDraftJournal(draft.id);
    if (saved.id !== draft.id) clearZenDraftJournal(saved.id);
    if (!closeAfter) savingCloseRef.current = false;
    const keptPaths = new Set(
      (saved.attachments ?? []).map((att) => att.localPath).filter((p): p is string => Boolean(p))
    );
    const discardedPaths = [...priorBasePaths, ...sessionCapturedPathsRef.current].filter((p) => !keptPaths.has(p));
    sessionCapturedPathsRef.current.clear();
    if (discardedPaths.length > 0) {
      ctx.cleanupUnreferencedLocalPaths(discardedPaths, { excludeItemId: saved.id, keepPaths: keptPaths });
    }
    const queuedLinks = [...pendingTetherIds].filter((targetId) => Boolean(targetId) && targetId !== saved.id);
    ctx.setPendingTetherIds([]);
    ctx.setTagInput("");
    if (closeAfter) {
      ctx.setDraft(null);
      ctx.setDirty(false);
      lastItemIdRef.current = null;
      lastOpenTokenRef.current = undefined;
      baseItemRef.current = null;
      ctx.onDirtyChange(false);
    } else {
      ctx.setDraft(structuredClone(saved));
      ctx.setDirty(false);
    }
    for (const targetId of queuedLinks) {
      await ctx.onCreateTether(saved.id, targetId);
    }
    return saved;
  };
