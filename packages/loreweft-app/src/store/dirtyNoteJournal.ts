import type { VaultNote } from "../types/vault.ts";

const DIRTY_NOTE_JOURNAL_PREFIX = "loreweft_dirty_note_journal_v1:";

function getSafeStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return null;
}

function getJournalKey(workspaceId: string): string {
  return `${DIRTY_NOTE_JOURNAL_PREFIX}${workspaceId}`;
}

export function readDirtyNoteJournal(
  workspaceId: string,
  storage?: Storage | null
): Record<string, VaultNote> {
  const store = getSafeStorage(storage);
  if (!store || !workspaceId) return {};
  try {
    const raw = store.getItem(getJournalKey(workspaceId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, VaultNote> = {};
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        val &&
        typeof val === "object" &&
        typeof (val as VaultNote).id === "string" &&
        typeof (val as VaultNote).updatedAt === "number"
      ) {
        out[id] = val as VaultNote;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeDirtyNoteJournal(
  workspaceId: string,
  entries: Record<string, VaultNote>,
  storage?: Storage | null
): void {
  const store = getSafeStorage(storage);
  if (!store || !workspaceId) return;
  const key = getJournalKey(workspaceId);
  const values = Object.values(entries);
  if (values.length === 0) {
    try {
      store.removeItem(key);
    } catch {
      // Ignore storage removal errors
    }
    return;
  }
  try {
    store.setItem(key, JSON.stringify(entries));
  } catch {
    // Quota pressure: drop oldest entries one at a time until it fits, keeping as many as possible.
    const sorted = [...values].sort((a, b) => b.updatedAt - a.updatedAt);
    while (sorted.length > 0) {
      sorted.pop();
      if (sorted.length === 0) break;
      const trimmed: Record<string, VaultNote> = {};
      for (const n of sorted) trimmed[n.id] = n;
      try {
        store.setItem(key, JSON.stringify(trimmed));
        console.error("[dirtyNoteJournal] quota pressure: journal trimmed to", sorted.length, "entries");
        return;
      } catch {
        // keep trimming
      }
    }
    // Last resort: newest note alone
    const newest = values.reduce((best, cur) => (cur.updatedAt > best.updatedAt ? cur : best));
    try {
      store.setItem(key, JSON.stringify({ [newest.id]: newest }));
    } catch {
      console.error("[dirtyNoteJournal] unable to persist journal (storage unavailable)");
    }
  }
}

export function recordDirtyNote(
  workspaceId: string,
  note: VaultNote,
  storage?: Storage | null
): void {
  if (!workspaceId || !note?.id) return;
  const journal = readDirtyNoteJournal(workspaceId, storage);
  const existing = journal[note.id];
  if (existing && existing.updatedAt > note.updatedAt) return;
  journal[note.id] = note;
  writeDirtyNoteJournal(workspaceId, journal, storage);
}

export function clearDirtyNoteIfNotNewer(
  workspaceId: string,
  noteId: string,
  writtenUpdatedAt: number,
  storage?: Storage | null
): void {
  if (!workspaceId || !noteId) return;
  const journal = readDirtyNoteJournal(workspaceId, storage);
  const existing = journal[noteId];
  if (!existing || existing.updatedAt > writtenUpdatedAt) return;
  delete journal[noteId];
  writeDirtyNoteJournal(workspaceId, journal, storage);
}

function isSameNoteContent(a: VaultNote, b: VaultNote): boolean {
  return (
    a.updatedAt === b.updatedAt &&
    a.title === b.title &&
    a.body === b.body &&
    a.folder === b.folder &&
    a.status === b.status &&
    a.trashedAt === b.trashedAt &&
    Boolean(a.pinned) === Boolean(b.pinned) &&
    Boolean(a.favorite) === Boolean(b.favorite) &&
    JSON.stringify(a.tags) === JSON.stringify(b.tags)
  );
}

export function clearDirtyWorkspaceJournal(
  workspaceId: string,
  savedMaxUpdatedAt: number,
  storage?: Storage | null,
  savedNotes?: VaultNote[]
): void {
  if (!workspaceId) return;
  const journal = readDirtyNoteJournal(workspaceId, storage);
  const ids = Object.keys(journal);
  if (ids.length === 0) return;
  const savedById = savedNotes ? new Map(savedNotes.map((n) => [n.id, n])) : null;
  let changed = false;
  for (const id of ids) {
    const entry = journal[id];
    if (entry.updatedAt < savedMaxUpdatedAt) {
      delete journal[id];
      changed = true;
    } else if (entry.updatedAt === savedMaxUpdatedAt) {
      if (!savedById) {
        delete journal[id];
        changed = true;
      } else {
        const saved = savedById.get(id);
        if (saved && isSameNoteContent(entry, saved)) {
          delete journal[id];
          changed = true;
        }
      }
    }
  }
  if (changed) {
    writeDirtyNoteJournal(workspaceId, journal, storage);
  }
}

export function reconcileNotesWithDirtyJournal(
  workspaceId: string,
  loadedNotes: VaultNote[],
  resetAt: number | null = null,
  storage?: Storage | null
): { notes: VaultNote[]; recoveredNotes: VaultNote[] } {
  const journal = readDirtyNoteJournal(workspaceId, storage);
  const entries = Object.values(journal);
  if (entries.length === 0) {
    return { notes: loadedNotes, recoveredNotes: [] };
  }

  const byId = new Map<string, VaultNote>(loadedNotes.map((n) => [n.id, n]));
  const recoveredNotes: VaultNote[] = [];
  let journalChanged = false;

  for (const jNote of entries) {
    if (resetAt && jNote.updatedAt <= resetAt) {
      delete journal[jNote.id];
      journalChanged = true;
      continue;
    }
    const existing = byId.get(jNote.id);
    if (!existing || jNote.updatedAt > existing.updatedAt) {
      byId.set(jNote.id, jNote);
      recoveredNotes.push(jNote);
    } else {
      delete journal[jNote.id];
      journalChanged = true;
    }
  }

  if (journalChanged) {
    writeDirtyNoteJournal(workspaceId, journal, storage);
  }

  if (recoveredNotes.length === 0) {
    return { notes: loadedNotes, recoveredNotes: [] };
  }

  const recoveredIds = new Set(recoveredNotes.map((n) => n.id));
  const mergedNotes = [
    ...loadedNotes.map((n) => (recoveredIds.has(n.id) ? byId.get(n.id)! : n)),
    ...recoveredNotes.filter((rn) => !loadedNotes.some((ln) => ln.id === rn.id)),
  ];
  return { notes: mergedNotes, recoveredNotes };
}
