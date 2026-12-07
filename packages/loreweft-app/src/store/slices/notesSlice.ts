import {
  addDaysToDateStr,
  computePendingCarryForwards,
  formatLocalDate,
  mergeCarryForwardsIntoBody,
} from "../../lib/dailyTasks.ts";
import {
  computeNoteRelPath,
  createDiskFolder,
  deleteDiskFolder,
  deleteDiskNote,
  isDesktopRuntime,
  renameDiskFolder,
  saveDiskWorkspaceMeta,
} from "../../lib/nativeVault.ts";
import type { NoteCheckpoint, VaultNote } from "../../types/vault.ts";
import {
  expandFolderAncestors,
  nextPostResetTimestamp,
  normalizeFolderPath,
  selectLiveNotes,
  uid,
} from "../vaultHelpers.ts";
import {
  cancelPendingNoteWrite,
  flushAllPendingWrites,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  scheduleDiskBoardsSave,
  scheduleDiskCheckpointsSave,
  scheduleDiskCollectionsSave,
  scheduleDiskNoteSave,
} from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createNotesSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "createNote"
  | "updateNote"
  | "renameNoteAndLinks"
  | "duplicateNote"
  | "deleteNote"
  | "toggleFavoriteNote"
  | "togglePinNote"
  | "restoreTrashedNote"
  | "permanentlyDeleteNote"
  | "emptyTrash"
  | "openDailyNote"
  | "openTomorrowNote"
  | "createFolder"
  | "renameFolder"
  | "deleteFolder"
  | "moveNoteToFolder"
  | "saveCheckpoint"
  | "restoreCheckpoint"
  | "deleteCheckpoint"
> {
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
        activeMode: switchToNew ? "page" : s.activeMode,
      }));
      scheduleDiskNoteSave(get().diskVaultPath, note);
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return id;
    },

    updateNote: (id, patch) => {
      const normalizedPatch = { ...patch };
      if (normalizedPatch.folder !== undefined) {
        normalizedPatch.folder = normalizeFolderPath(normalizedPatch.folder) || "Inbox";
      }
      let updated: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            updated = {
              ...n,
              ...normalizedPatch,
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
        scheduleDiskNoteSave(get().diskVaultPath, updated);
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    renameNoteAndLinks: (id, nextTitleRaw) => {
      const current = get().notes.find((n) => n.id === id);
      if (!current) return;
      const nextTitle = nextTitleRaw.trim();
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
      for (const mn of modifiedNotes) {
        scheduleDiskNoteSave(vaultPath, mn);
      }
      if (modifiedNotes.length > 0) {
        persistActiveWorkspaceSnapshot(get());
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
        activeMode: "page",
      }));
      scheduleDiskNoteSave(get().diskVaultPath, clone);
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return copyId;
    },

    deleteNote: (id) => {
      let trashedNote: VaultNote | null = null;
      set((s) => {
        const activeNonTrashed = s.notes.filter((n) => !n.trashedAt && n.id !== id);
        return {
          notes: s.notes.map((n) => {
            if (n.id === id) {
              const ts = nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1);
              trashedNote = { ...n, trashedAt: ts, updatedAt: ts };
              return trashedNote;
            }
            return n;
          }),
          activeNoteId: s.activeNoteId === id ? activeNonTrashed[0]?.id ?? "" : s.activeNoteId,
        };
      });
      if (trashedNote) {
        scheduleDiskNoteSave(get().diskVaultPath, trashedNote);
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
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
        scheduleDiskNoteSave(get().diskVaultPath, updated);
      }
      persistActiveWorkspaceSnapshot(get());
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
        scheduleDiskNoteSave(get().diskVaultPath, updated);
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    restoreTrashedNote: (id) => {
      let restored: VaultNote | null = null;
      set((s) => ({
        notes: s.notes.map((n) => {
          if (n.id === id) {
            restored = {
              ...n,
              trashedAt: null,
              updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
            };
            return restored;
          }
          return n;
        }),
        activeNoteId: id,
        activeMode: "page",
      }));
      if (restored) {
        scheduleDiskNoteSave(get().diskVaultPath, restored);
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    permanentlyDeleteNote: (id) => {
      const target = get().notes.find((n) => n.id === id);
      if (!target) return;
      const vaultPath = get().diskVaultPath;
      cancelPendingNoteWrite(id);

      set((s) => {
        const remaining = s.notes.filter((n) => n.id !== id);
        const nextBoards = s.canvasBoards.map((b) => {
          const removedNodeIds = new Set(
            b.nodes.filter((cn) => cn.type === "note" && cn.noteId === id).map((cn) => cn.id)
          );
          if (removedNodeIds.size === 0) return b;
          return {
            ...b,
            nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
            edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
            updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
          };
        });
        const activeBoard =
          nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
        const firstLive = selectLiveNotes(remaining)[0];
        const nextCheckpoints = s.checkpoints.filter((cp) => cp.noteId !== id);
        const nextDeleted = {
          ...s.deletedNotes,
          [id]: Math.max(
            s.deletedNotes[id] ?? 0,
            nextPostResetTimestamp(s.resetAt, (target.updatedAt ?? 0) + 1)
          ),
        };
        scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints);
        return {
          notes: remaining,
          deletedNotes: nextDeleted,
          activeNoteId: s.activeNoteId === id ? firstLive?.id ?? "" : s.activeNoteId,
          canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
          canvasEdges: activeBoard?.edges ?? s.canvasEdges,
          canvasBoards: nextBoards,
          checkpoints: nextCheckpoints,
        };
      });
      if (vaultPath && isDesktopRuntime()) {
        const rel = noteDiskPathMap.get(id) ?? computeNoteRelPath(target.folder, target.title);
        noteDiskPathMap.delete(id);
        deleteDiskNote(vaultPath, rel).catch(() => {});
        scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId);
        const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
        if (ws) {
          void saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(
            () => {}
          );
        }
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    emptyTrash: async () => {
      const state = get();
      const trashed = state.notes.filter((n) => Boolean(n.trashedAt));
      if (trashed.length === 0) return;
      const trashedIds = new Set(trashed.map((n) => n.id));
      const vaultPath = state.diskVaultPath;

      for (const t of trashed) {
        cancelPendingNoteWrite(t.id);
      }

      const trashedMaxUpdatedAt = trashed.reduce((m, t) => Math.max(m, t.updatedAt ?? 0), 0);
      const deletedAt = nextPostResetTimestamp(state.resetAt, trashedMaxUpdatedAt + 1);
      set((s) => {
        const remaining = s.notes.filter((n) => !trashedIds.has(n.id));
        const nextBoards = s.canvasBoards.map((b) => {
          const removedNodeIds = new Set(
            b.nodes
              .filter((cn) => cn.type === "note" && cn.noteId && trashedIds.has(cn.noteId))
              .map((cn) => cn.id)
          );
          if (removedNodeIds.size === 0) return b;
          return {
            ...b,
            nodes: b.nodes.filter((cn) => !removedNodeIds.has(cn.id)),
            edges: b.edges.filter((ce) => !removedNodeIds.has(ce.from) && !removedNodeIds.has(ce.to)),
            updatedAt: nextPostResetTimestamp(s.resetAt, (b.updatedAt ?? 0) + 1),
          };
        });
        const activeBoard =
          nextBoards.find((b) => b.id === s.activeCanvasBoardId) ?? nextBoards[0];
        const firstLive = selectLiveNotes(remaining)[0];
        const nextCheckpoints = s.checkpoints.filter((cp) => !trashedIds.has(cp.noteId));
        const nextDeleted = { ...s.deletedNotes };
        const effectiveDeletedAt = nextPostResetTimestamp(s.resetAt, deletedAt);
        for (const tid of trashedIds) {
          nextDeleted[tid] = Math.max(nextDeleted[tid] ?? 0, effectiveDeletedAt);
        }
        scheduleDiskCheckpointsSave(s.diskVaultPath, nextCheckpoints);
        return {
          notes: remaining,
          deletedNotes: nextDeleted,
          activeNoteId: trashedIds.has(s.activeNoteId) ? firstLive?.id ?? "" : s.activeNoteId,
          canvasNodes: activeBoard?.nodes ?? s.canvasNodes,
          canvasEdges: activeBoard?.edges ?? s.canvasEdges,
          canvasBoards: nextBoards,
          checkpoints: nextCheckpoints,
        };
      });

      if (vaultPath && isDesktopRuntime()) {
        for (const t of trashed) {
          const rel = noteDiskPathMap.get(t.id) ?? computeNoteRelPath(t.folder, t.title);
          noteDiskPathMap.delete(t.id);
          await deleteDiskNote(vaultPath, rel).catch(() => {});
        }
        scheduleDiskBoardsSave(vaultPath, get().canvasBoards, get().activeCanvasBoardId);
        const ws = get().workspaces.find((w) => w.id === get().activeWorkspaceId);
        if (ws) {
          await saveDiskWorkspaceMeta(vaultPath, { ...ws, deletedNotes: get().deletedNotes }).catch(
            () => {}
          );
        }
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    openDailyNote: () => {
      const today = formatLocalDate();
      const state = get();
      const rollovers = computePendingCarryForwards(state.notes, today);
      const existing = state.notes.find(
        (n) =>
          !n.trashedAt &&
          (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
          n.title.trim() === today
      );
      if (existing) {
        if (rollovers.length > 0) {
          const mergedBody = mergeCarryForwardsIntoBody(existing.body, rollovers);
          get().updateNote(existing.id, { body: mergedBody });
        }
        set({ activeNoteId: existing.id, activeMode: "page" });
        return;
      }
      const id = get().createNote("Daily", today, true, "in-progress");
      const finalBody =
        rollovers.length > 0 ? mergeCarryForwardsIntoBody("", rollovers) : "";
      get().updateNote(id, {
        tags: ["daily"],
        body: finalBody,
      });
    },

    openTomorrowNote: () => {
      const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
      const existing = get().notes.find(
        (n) =>
          !n.trashedAt &&
          (n.folder === "Daily" || n.folder.startsWith("Daily/")) &&
          n.title.trim() === tomorrow
      );
      if (existing) {
        set({ activeNoteId: existing.id, activeMode: "page" });
        return;
      }
      const id = get().createNote("Daily", tomorrow, true, "backlog");
      get().updateNote(id, {
        tags: ["daily"],
        body: "",
      });
    },

    createFolder: async (rawPath) => {
      const rawParts = rawPath.split(/[\\/]+/).filter(Boolean);
      if (rawParts.length > 8) {
        return { ok: false, message: "Maximum nesting depth is 8 levels." };
      }
      const clean = normalizeFolderPath(rawPath);
      if (!clean) {
        return { ok: false, message: "Please enter a valid folder name." };
      }
      const exists = get().folders.some((f) => f.toLowerCase() === clean.toLowerCase());
      if (exists) {
        return { ok: false, message: `Folder "${clean}" already exists.` };
      }
      const vaultPath = get().diskVaultPath;
      if (vaultPath && isDesktopRuntime()) {
        try {
          await createDiskFolder(vaultPath, clean);
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Failed to create folder on disk.",
          };
        }
      }
      set((s) => ({
        folders: expandFolderAncestors([...s.folders, clean]),
      }));
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return { ok: true };
    },

    renameFolder: async (oldRaw, newRaw) => {
      const oldPath = normalizeFolderPath(oldRaw);
      const newPath = normalizeFolderPath(newRaw);
      if (!oldPath || !newPath || oldPath === newPath) {
        return { ok: false, message: "Invalid folder name." };
      }
      const newParts = newPath.split("/");
      const oldParts = oldPath.split("/");
      const prefix = `${oldPath}/`;
      let maxExtraDepth = 0;
      for (const f of get().folders) {
        if (f.startsWith(prefix)) {
          maxExtraDepth = Math.max(maxExtraDepth, f.split("/").length - oldParts.length);
        }
      }
      if (newParts.length + maxExtraDepth > 8) {
        return { ok: false, message: "Maximum nesting depth is 8 levels." };
      }
      if (newPath.toLowerCase().startsWith(`${oldPath.toLowerCase()}/`)) {
        return { ok: false, message: "Cannot move a folder inside itself." };
      }
      const collision = get().folders.some(
        (f) => f.toLowerCase() === newPath.toLowerCase() && f.toLowerCase() !== oldPath.toLowerCase()
      );
      if (collision) {
        return { ok: false, message: `Folder "${newPath}" already exists.` };
      }

      const vaultPath = get().diskVaultPath;
      if (vaultPath && isDesktopRuntime()) {
        await flushAllPendingWrites();
        try {
          await renameDiskFolder(vaultPath, oldPath, newPath);
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Failed to rename folder on disk.",
          };
        }
      }

      const remap = (p: string) =>
        p === oldPath ? newPath : p.startsWith(prefix) ? `${newPath}/${p.slice(prefix.length)}` : p;

      for (const [noteId, rel] of noteDiskPathMap.entries()) {
        if (rel.startsWith(prefix)) {
          noteDiskPathMap.set(noteId, `${newPath}/${rel.slice(prefix.length)}`);
        }
      }

      set((s) => {
        const nextCollections = s.savedCollections.map((c) =>
          c.filterFolder ? { ...c, filterFolder: remap(c.filterFolder) } : c
        );
        scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections);
        return {
          folders: expandFolderAncestors(s.folders.map(remap)),
          notes: s.notes.map((n) => {
            const nextFolder = remap(n.folder);
            return nextFolder === n.folder
              ? n
              : {
                  ...n,
                  folder: nextFolder,
                  updatedAt: nextPostResetTimestamp(s.resetAt, (n.updatedAt ?? 0) + 1),
                };
          }),
          savedCollections: nextCollections,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return { ok: true };
    },

    deleteFolder: async (rawPath, mode = "move-to-inbox") => {
      const target = normalizeFolderPath(rawPath);
      if (!target) return;
      if (target === "Inbox" && mode === "move-to-inbox") return;

      const prefix = `${target}/`;
      const inFolder = (f: string) => f === target || f.startsWith(prefix);
      const allAffected = get().notes.filter((n) => inFolder(n.folder));
      const liveAffected = allAffected.filter((n) => !n.trashedAt);

      if (mode === "move-to-inbox") {
        for (const n of allAffected) {
          get().updateNote(n.id, { folder: "Inbox" });
        }
      } else {
        for (const n of allAffected) {
          const nextFolder = "Inbox";
          if (n.trashedAt) {
            if (n.folder !== nextFolder) {
              get().updateNote(n.id, { folder: nextFolder });
            }
          } else {
            get().updateNote(n.id, {
              folder: nextFolder,
              trashedAt: nextPostResetTimestamp(get().resetAt, (n.updatedAt ?? 0) + 1),
            });
          }
        }
        const activeId = get().activeNoteId;
        if (liveAffected.some((n) => n.id === activeId)) {
          const nextLive = selectLiveNotes(get().notes)[0];
          set({ activeNoteId: nextLive?.id ?? "" });
        }
      }

      await flushAllPendingWrites();
      const vaultPath = get().diskVaultPath;
      if (vaultPath && isDesktopRuntime()) {
        if (target !== "Inbox") {
          await deleteDiskFolder(vaultPath, target, true).catch(() => {});
        } else {
          const subRoots = get().folders.filter(
            (f) => f.startsWith("Inbox/") && f.split("/").length === 2
          );
          for (const sub of subRoots) {
            await deleteDiskFolder(vaultPath, sub, true).catch(() => {});
          }
        }
      }

      set((s) => {
        const nextCollections = s.savedCollections.map((c) =>
          c.filterFolder && inFolder(c.filterFolder) ? { ...c, filterFolder: undefined } : c
        );
        scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections);
        return {
          folders: expandFolderAncestors([
            ...s.folders.filter((f) => (target === "Inbox" ? f === "Inbox" : !inFolder(f))),
            ...(allAffected.length > 0 ? ["Inbox"] : []),
          ]),
          savedCollections: nextCollections,
        };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    moveNoteToFolder: (noteId, rawTarget) => {
      const clean = normalizeFolderPath(rawTarget) || "Inbox";
      const note = get().notes.find((n) => n.id === noteId);
      if (!note || note.folder === clean) return;
      set((s) => ({
        folders: expandFolderAncestors([...s.folders, clean]),
      }));
      get().updateNote(noteId, { folder: clean });
    },

    saveCheckpoint: (noteId, label) => {
      const note = get().notes.find((n) => n.id === noteId);
      if (!note) return;
      const cp: NoteCheckpoint = {
        id: uid("CP"),
        noteId,
        label: label || `Snapshot #${get().checkpoints.filter((c) => c.noteId === noteId).length + 1}`,
        title: note.title,
        body: note.body,
        createdAt: nextPostResetTimestamp(get().resetAt),
      };
      set((s) => {
        const next = [cp, ...s.checkpoints].slice(0, 50);
        scheduleDiskCheckpointsSave(s.diskVaultPath, next);
        return { checkpoints: next };
      });
      persistActiveWorkspaceSnapshot(get());
    },

    restoreCheckpoint: (checkpointId) => {
      const cp = get().checkpoints.find((c) => c.id === checkpointId);
      if (!cp) return;
      get().updateNote(cp.noteId, { title: cp.title, body: cp.body });
    },

    deleteCheckpoint: (checkpointId) => {
      set((s) => {
        const next = s.checkpoints.filter((c) => c.id !== checkpointId);
        scheduleDiskCheckpointsSave(s.diskVaultPath, next);
        return { checkpoints: next };
      });
      persistActiveWorkspaceSnapshot(get());
    },
  };
}
