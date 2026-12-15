import type { TesseraItem } from "@tessera/core";

export interface ZenDraftJournalEntry {
  itemId: string;
  isNew: boolean;
  draft: TesseraItem;
  tagInput: string;
  updatedAt: number;
}

const ZEN_DRAFT_JOURNAL_KEY = "tessera_zen_draft_journal_v1";

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function saveZenDraftJournal(
  entry: ZenDraftJournalEntry,
  explicitStorage?: Storage | null
): void {
  const storage = resolveStorage(explicitStorage);
  if (!storage) return;
  try {
    storage.setItem(ZEN_DRAFT_JOURNAL_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or serialization errors; caller still holds in-memory draft.
  }
}

export function loadZenDraftJournal(
  explicitStorage?: Storage | null
): ZenDraftJournalEntry | null {
  const storage = resolveStorage(explicitStorage);
  if (!storage) return null;
  try {
    const raw = storage.getItem(ZEN_DRAFT_JOURNAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ZenDraftJournalEntry>;
    if (
      !parsed ||
      typeof parsed.itemId !== "string" ||
      typeof parsed.updatedAt !== "number" ||
      !parsed.draft ||
      typeof parsed.draft.id !== "string"
    ) {
      return null;
    }
    return {
      itemId: parsed.itemId,
      isNew: Boolean(parsed.isNew),
      draft: parsed.draft,
      tagInput: typeof parsed.tagInput === "string" ? parsed.tagInput : "",
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export function clearZenDraftJournal(
  itemId?: string,
  explicitStorage?: Storage | null
): void {
  const storage = resolveStorage(explicitStorage);
  if (!storage) return;
  try {
    if (itemId) {
      const existing = loadZenDraftJournal(storage);
      if (existing && existing.itemId !== itemId) return;
    }
    storage.removeItem(ZEN_DRAFT_JOURNAL_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}
