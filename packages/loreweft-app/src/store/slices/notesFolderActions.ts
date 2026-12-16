import { createDiskFolder, deleteDiskFolder, isDesktopRuntime, renameDiskFolder } from "../../lib/nativeVault.ts";
import type { NoteCheckpoint } from "../../types/vault.ts";
import {
  expandFolderAncestors,
  nextPostResetTimestamp,
  normalizeFolderPath,
  selectLiveNotes,
  uid,
} from "../vaultHelpers.ts";
import { flushAllPendingWrites, noteDiskPathMap, persistActiveWorkspaceSnapshot, scheduleDiskCheckpointsSave, scheduleDiskCollectionsSave } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { reportError } from "@atlas/shared";

export function createNotesFolderActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "createFolder" | "renameFolder" | "deleteFolder" | "moveNoteToFolder" | "saveCheckpoint" | "restoreCheckpoint" | "deleteCheckpoint"> {

  return {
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
            message: reportError(err, "Failed to create folder on disk."),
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
            message: reportError(err, "Failed to rename folder on disk."),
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
        scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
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
        scheduleDiskCollectionsSave(s.diskVaultPath, nextCollections, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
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
        scheduleDiskCheckpointsSave(s.diskVaultPath, next, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { checkpoints: next };
      });
      persistActiveWorkspaceSnapshot(get(), true);
    },

    restoreCheckpoint: (checkpointId) => {
      const cp = get().checkpoints.find((c) => c.id === checkpointId);
      if (!cp) return;
      get().updateNote(cp.noteId, { title: cp.title, body: cp.body }, { immediate: true });
    },

    deleteCheckpoint: (checkpointId) => {
      set((s) => {
        const next = s.checkpoints.filter((c) => c.id !== checkpointId);
        scheduleDiskCheckpointsSave(s.diskVaultPath, next, {
          workspaceId: s.activeWorkspaceId,
          immediate: true,
        });
        return { checkpoints: next };
      });
      persistActiveWorkspaceSnapshot(get(), true);
    },
  };
}
