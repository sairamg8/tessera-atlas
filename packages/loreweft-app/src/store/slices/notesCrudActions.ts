import type { VaultNote } from "../../types/vault.ts";
import { expandFolderAncestors, nextPostResetTimestamp, normalizeFolderPath, uid } from "../vaultHelpers.ts";
import { recordDirtyNote } from "../dirtyNoteJournal.ts";
import { persistActiveWorkspaceSnapshot, scheduleDiskNoteSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { leaveTrashedNoteWhiteboard, syncNoteWhiteboardName } from "./noteWhiteboardLifecycle.ts";
import { autoStatusForBodyChange } from "../../lib/noteTaskProgress.ts";

export function createNotesCrudActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "createNote" | "updateNote" | "renameNoteAndLinks" | "duplicateNote" | "deleteNote" | "toggleFavoriteNote" | "togglePinNote"> {

  return {
    createNote: (folder = "Projects", title = "", switchToNew = true, status = "backlog") => {
      const id = uid("01LW");
      const ts = nextPostResetTimestamp(get().resetAt);
      const cleanFolder = normalizeFolderPath(folder) || "Inbox";
      const baseTitle = title.trim();
      let finalTitle = baseTitle;
      if (baseTitle) {
        const existingTitles = new Set(
          get()
            .notes.filter((n) => !n.trashedAt && n.folder.toLowerCase() === cleanFolder.toLowerCase())
            .map((n) => n.title.trim().toLowerCase())
            .filter(Boolean)
        );
        if (existingTitles.has(finalTitle.toLowerCase())) {
          let idx = 2;
          while (existingTitles.has(`${baseTitle} ${idx}`.toLowerCase())) {
            idx += 1;
          }
          finalTitle = `${baseTitle} ${idx}`;
        }
      }
      const note: VaultNote = {
        id,
        folder: cleanFolder,
        title: finalTitle,
        status,
        tags: ["draft"],
        body: "",
        createdAt: ts,
        updatedAt: ts,
      };
      set((s) => ({
        notes: [note, ...s.notes],
        folders: expandFolderAncestors([...s.folders, cleanFolder]),
        activeNoteId: switchToNew ? id : s.activeNoteId,
        lastActiveNoteByWorkspace: switchToNew
          ? { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: id }
          : s.lastActiveNoteByWorkspace,
        activeMode: switchToNew ? "page" : s.activeMode,
      }));
      const wsId = get().activeWorkspaceId;
      recordDirtyNote(wsId, note);
      scheduleDiskNoteSave(get().diskVaultPath, note, { workspaceId: wsId, immediate: true });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
      // "New note opens as: Whiteboard" (Settings) opens the fresh note on its own board.
      if (switchToNew && get().newNoteMode === "whiteboard") get().openNoteWhiteboard(id);
      return id;
    },

    updateNote: (id, patch, opts) => {
      const normalizedPatch = { ...patch };
      if (normalizedPatch.folder !== undefined) {
        normalizedPatch.folder = normalizeFolderPath(normalizedPatch.folder) || "Inbox";
      }
      let immediate =
        Boolean(opts?.immediate) ||
        Object.keys(normalizedPatch).some((k) => k !== "body" && k !== "title");
      let updated: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            // Status follows the checkboxes unless this patch sets it by hand.
            const autoStatus =
              normalizedPatch.body !== undefined && normalizedPatch.status === undefined
                ? autoStatusForBodyChange(n.body, normalizedPatch.body, n.status)
                : null;
            if (autoStatus) immediate = true;
            updated = {
              ...n,
              ...normalizedPatch,
              ...(autoStatus ? { status: autoStatus } : {}),
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            return updated;
          }
          return n;
        }),
        ...(normalizedPatch.folder
          ? { folders: expandFolderAncestors([...s.folders, normalizedPatch.folder]) }
          : {}),
      }));
      if (updated) {
        const wsId = get().activeWorkspaceId;
        recordDirtyNote(wsId, updated);
        scheduleDiskNoteSave(get().diskVaultPath, updated, { workspaceId: wsId, immediate });
      }
      persistActiveWorkspaceSnapshot(get(), immediate);
      get().markDirty();
    },

    renameNoteAndLinks: (id, nextTitleRaw) => {
      const current = get().notes.find((n) => n.id === id);
      if (!current) return;
      const nextTitle = nextTitleRaw.trim();
      syncNoteWhiteboardName(get, id, nextTitle);
      const oldTitle = current.title.trim();
      if (nextTitle === oldTitle) {
        if (current.title !== nextTitle) {
          get().updateNote(id, { title: nextTitle });
        }
        return;
      }
      get().updateNote(id, { title: nextTitle });
      if (!oldTitle || !nextTitle) return;

      const escapedOld = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const wikiRe = new RegExp(
        `(\\[\\[)${escapedOld}((?:#[^\\]|\\n]+)?(?:\\|[^\\]\\n]+)?\\]\\])`,
        "gi"
      );
      const rewriteOutsideCode = (body: string): string => {
        const parts = body.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
        let changed = false;
        const next = parts
          .map((part, idx) => {
            if (idx % 2 === 1) return part;
            return part.replace(wikiRe, (full, prefix, suffix, offset, whole) => {
              if (offset > 0 && whole[offset - 1] === "!") return full;
              changed = true;
              return `${prefix}${nextTitle}${suffix}`;
            });
          })
          .join("");
        return changed ? next : body;
      };

      const modifiedNotes: VaultNote[] = [];
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) return n;
          const nextBody = rewriteOutsideCode(n.body);
          if (nextBody !== n.body) {
            const updated = {
              ...n,
              body: nextBody,
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            modifiedNotes.push(updated);
            return updated;
          }
          return n;
        }),
      }));
      const vaultPath = get().diskVaultPath;
      const wsId = get().activeWorkspaceId;
      for (const mn of modifiedNotes) {
        recordDirtyNote(wsId, mn);
        scheduleDiskNoteSave(vaultPath, mn, { workspaceId: wsId, immediate: true });
      }
      if (modifiedNotes.length > 0) {
        persistActiveWorkspaceSnapshot(get(), true);
        get().markDirty();
      }
    },

    duplicateNote: (id) => {
      const source = get().notes.find((n) => n.id === id);
      if (!source) return null;
      const baseTitle = `${source.title} (Copy)`;
      const existingTitles = new Set(
        get()
          .notes.filter((n) => !n.trashedAt && n.folder.toLowerCase() === source.folder.toLowerCase())
          .map((n) => n.title.toLowerCase())
      );
      let finalTitle = baseTitle;
      if (existingTitles.has(finalTitle.toLowerCase())) {
        let idx = 2;
        while (existingTitles.has(`${baseTitle} ${idx}`.toLowerCase())) {
          idx += 1;
        }
        finalTitle = `${baseTitle} ${idx}`;
      }
      const ts = nextPostResetTimestamp(get().resetAt);
      const copyId = uid("01LW");
      const clone: VaultNote = {
        ...source,
        id: copyId,
        title: finalTitle,
        tags: [...source.tags],
        properties: source.properties ? { ...source.properties } : undefined,
        favorite: false,
        pinned: false,
        trashedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
      set((s) => ({
        notes: [clone, ...s.notes],
        activeNoteId: copyId,
        lastActiveNoteByWorkspace: { ...(s.lastActiveNoteByWorkspace ?? {}), [s.activeWorkspaceId]: copyId },
        activeMode: "page",
      }));
      const wsId = get().activeWorkspaceId;
      recordDirtyNote(wsId, clone);
      scheduleDiskNoteSave(get().diskVaultPath, clone, { workspaceId: wsId, immediate: true });
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
      return copyId;
    },

    deleteNote: (id) => {
      let trashedNote: VaultNote | null = null;
      set((s) => {
        const activeNonTrashed = s.notes.filter((n) => !n.trashedAt && n.id !== id);
        const nextActiveId = s.activeNoteId === id ? activeNonTrashed[0]?.id ?? "" : s.activeNoteId;
        const nextLastActive = { ...(s.lastActiveNoteByWorkspace ?? {}) };
        if (s.activeNoteId === id) {
          if (nextActiveId) nextLastActive[s.activeWorkspaceId] = nextActiveId;
          else delete nextLastActive[s.activeWorkspaceId];
        }
        return {
          notes: s.notes.map((n) => {
            if (n.id === id) {
              const ts = nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1);
              trashedNote = { ...n, trashedAt: ts, updatedAt: ts };
              return trashedNote;
            }
            return n;
          }),
          activeNoteId: nextActiveId,
          lastActiveNoteByWorkspace: nextLastActive,
        };
      });
      if (trashedNote) {
        const wsId = get().activeWorkspaceId;
        recordDirtyNote(wsId, trashedNote);
        scheduleDiskNoteSave(get().diskVaultPath, trashedNote, { workspaceId: wsId, immediate: true });
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
      leaveTrashedNoteWhiteboard(get, id);
    },

    toggleFavoriteNote: (id) => {
      let updated: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            updated = {
              ...n,
              favorite: !n.favorite,
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            return updated;
          }
          return n;
        }),
      }));
      if (updated) {
        const wsId = get().activeWorkspaceId;
        recordDirtyNote(wsId, updated);
        scheduleDiskNoteSave(get().diskVaultPath, updated, { workspaceId: wsId, immediate: true });
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

    togglePinNote: (id) => {
      let updated: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            updated = {
              ...n,
              pinned: !n.pinned,
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            return updated;
          }
          return n;
        }),
      }));
      if (updated) {
        const wsId = get().activeWorkspaceId;
        recordDirtyNote(wsId, updated);
        scheduleDiskNoteSave(get().diskVaultPath, updated, { workspaceId: wsId, immediate: true });
      }
      persistActiveWorkspaceSnapshot(get(), true);
      get().markDirty();
    },

  };
}
