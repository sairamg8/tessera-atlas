import { revokeWorkspaceObjectUrls } from "../../lib/assetResolver.ts";
import { idbListWorkspaceRecords, idbPutWorkspace, idbPutWorkspaceRecord } from "../../lib/indexedDbStorage.ts";
import { createSandboxWorkspacePath, isAndroidTauriRuntime, isDesktopRuntime, openDiskVault, pickVaultFolder, saveDiskBoards, saveDiskCollections, saveDiskWorkspaceMeta, upsertDesktopWorkspace } from "../../lib/nativeVault.ts";
import type { VaultNote, WorkspaceRecord } from "../../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { uid } from "../vaultHelpers.ts";
import { flushAllPendingWrites } from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { canAutoSync } from "./syncHelpers.ts";
import { clearDeletedWorkspace, markWorkspaceRegistryDirty } from "./syncWorkspaceRegistry.ts";
import { reportError } from "@atlas/shared";

export function createWorkspaceCreateOpenActions(
  set: VaultSet,
  get: VaultGet
): Pick<VaultStore, "createWorkspace" | "openLocalFolderWorkspace" | "openLocalVault"> {

  return {
    createWorkspace: async (input) => {
      await flushAllPendingWrites();
      const prevWsId = get().activeWorkspaceId;
      const cleanName = input.name.trim() || "New Workspace";
      const wsId = uid("WS_");
      const ts = Date.now();
      const attachmentsDir = (input.attachmentsDir || "Assets").trim() || "Assets";

      let targetPath: string | null = null;
      if (input.storageKind === "local-folder") {
        if (!isDesktopRuntime()) {
          return {
            ok: false,
            message: "Local folder workspaces require the Loreweft Desktop or Android app.",
          };
        }
        if (input.folderPath) {
          targetPath = input.folderPath;
        } else {
          const activeWs = get().workspaces.find((w) => w.id === prevWsId);
          const currentVaultPath =
            get().diskVaultPath ||
            (activeWs?.storageKind === "local-folder" ? activeWs.path : null) ||
            get().workspaces.find((w) => w.storageKind === "local-folder" && Boolean(w.path))?.path ||
            null;

          if (isAndroidTauriRuntime()) {
            targetPath = await createSandboxWorkspacePath(wsId);
          } else if (currentVaultPath) {
            const sep = currentVaultPath.includes("\\") ? "\\" : "/";
            const trimmed = currentVaultPath.replace(/[\\/]+$/, "");
            const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
            const parentDir = lastSep > 0 ? trimmed.slice(0, lastSep) : null;
            if (parentDir) {
              const safeFolder =
                cleanName
                  .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
                  .replace(/\.+$/g, "")
                  .trim() || wsId;
              const usedPaths = new Set(get().workspaces.map((w) => w.path).filter(Boolean));
              let candidate = `${parentDir}${sep}${safeFolder}`;
              let suffix = 2;
              while (usedPaths.has(candidate)) {
                candidate = `${parentDir}${sep}${safeFolder}-${suffix++}`;
              }
              targetPath = candidate;
            } else {
              targetPath = await pickVaultFolder(`Choose folder for "${cleanName}"`);
            }
          } else {
            targetPath = await pickVaultFolder(`Choose folder for "${cleanName}"`);
          }
        }
        if (!targetPath) {
          return { ok: false, message: "Folder selection cancelled." };
        }
      }

      const record: WorkspaceRecord = {
        id: wsId,
        name: cleanName,
        icon: input.icon || "📚",
        accentColor: input.accentColor || "#4aa38b",
        storageKind: input.storageKind,
        path: targetPath,
        attachmentsDir,
        pinned: false,
        createdAt: ts,
        updatedAt: ts,
        lastOpenedAt: ts,
      };

      const starterNotes: VaultNote[] = [];
      const starterBoard = makeDefaultBoard("board_main");
      const starterCollections = makeDefaultCollections();

      try {
        if (record.storageKind === "local-folder" && record.path) {
          const snap = await openDiskVault(record.path, record.attachmentsDir);
          await saveDiskWorkspaceMeta(record.path, record);

          if (snap.notes.length === 0 && !snap.boardsJson) {
            await saveDiskBoards(record.path, [starterBoard]);
            await saveDiskCollections(record.path, starterCollections);
          }

          const updatedReg = await upsertDesktopWorkspace(record);
          set({ workspaces: updatedReg });
        } else {
          await idbPutWorkspaceRecord(record);
          await idbPutWorkspace({
            workspaceId: record.id,
            notes: starterNotes,
            checkpoints: [],
            activeNoteId: "",
            canvasBoards: [starterBoard],
            activeCanvasBoardId: starterBoard.id,
            savedCollections: starterCollections,
            attachments: [],
            updatedAt: ts,
          });
          const updatedReg = await idbListWorkspaceRecords();
          set({ workspaces: updatedReg });
        }

        clearDeletedWorkspace(record.id);
        markWorkspaceRegistryDirty();
        revokeWorkspaceObjectUrls(prevWsId);
        await get().switchWorkspace(record.id);
        if (canAutoSync(get())) {
          setTimeout(() => {
            if (canAutoSync(get())) void get().syncWithGoogleDrive("auto");
          }, 800);
        }
        return { ok: true, message: `Created workspace "${cleanName}"`, workspaceId: record.id };
      } catch (err) {
        return {
          ok: false,
          message: reportError(err, "Failed to create workspace."),
        };
      }
    },

    openLocalFolderWorkspace: async (explicitPath) => {
      if (!isDesktopRuntime()) {
        return { ok: false, message: "Local folder vaults require the Loreweft Desktop app." };
      }
      if (!explicitPath && isAndroidTauriRuntime()) {
        return {
          ok: false,
          message: "External folder picking is not supported on Android. Create a new local workspace instead.",
        };
      }
      try {
        const chosen =
          explicitPath ?? (await pickVaultFolder("Open Existing Markdown Folder / Obsidian Vault"));
        if (!chosen) return { ok: false, message: "Folder selection cancelled." };

        await flushAllPendingWrites();

        const existing = get().workspaces.find(
          (w) => w.storageKind === "local-folder" && w.path === chosen
        );
        if (existing) {
          return await get().switchWorkspace(existing.id);
        }

        const snap = await openDiskVault(chosen, "Assets");
        let record: WorkspaceRecord | null = null;
        if (snap.manifestJson) {
          try {
            const parsed = JSON.parse(snap.manifestJson) as Partial<WorkspaceRecord>;
            if (parsed.id && parsed.name) {
              record = {
                id: parsed.id,
                name: parsed.name,
                icon: parsed.icon || "📁",
                accentColor: parsed.accentColor || "#4aa38b",
                storageKind: "local-folder",
                path: chosen,
                attachmentsDir: parsed.attachmentsDir || "Assets",
                pinned: Boolean(parsed.pinned),
                createdAt: parsed.createdAt || Date.now(),
                updatedAt: parsed.updatedAt ?? parsed.createdAt ?? Date.now(),
                lastOpenedAt: Date.now(),
                ...(parsed.lastSyncedAt !== undefined ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
                ...(parsed.deletedNotes ? { deletedNotes: parsed.deletedNotes } : {}),
                ...(parsed.resetAt !== undefined ? { resetAt: parsed.resetAt } : {}),
              };
            }
          } catch {
            // Ignore malformed manifest
          }
        }

        if (!record) {
          const folderName = chosen.split(/[\\/]/).filter(Boolean).pop() || "Local Vault";
          record = {
            id: uid("WS_"),
            name: folderName,
            icon: "📁",
            accentColor: "#5b8def",
            storageKind: "local-folder",
            path: chosen,
            attachmentsDir: "Assets",
            pinned: false,
            createdAt: Date.now(),
            lastOpenedAt: Date.now(),
          };
          await saveDiskWorkspaceMeta(chosen, record);
        }

        const updatedReg = await upsertDesktopWorkspace(record);
        set({ workspaces: updatedReg });
        clearDeletedWorkspace(record.id);
        markWorkspaceRegistryDirty();
        return await get().switchWorkspace(record.id);
      } catch (err) {
        return {
          ok: false,
          message: reportError(err, "Failed to open local workspace."),
        };
      }
    },

    openLocalVault: async (explicitPath) => {
      return get().openLocalFolderWorkspace(explicitPath);
    },

  };
}
