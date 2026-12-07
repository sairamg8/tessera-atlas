import { registerCachedBlobUrl, revokeAssetUrl } from "../../lib/assetResolver.ts";
import {
  idbDeleteAttachment,
  idbGetAttachmentBlob,
  idbListAttachments,
  idbSaveAttachment,
  idbSetAttachmentPin,
} from "../../lib/indexedDbStorage.ts";
import {
  deleteDiskAttachment,
  importDiskAttachmentFile,
  isDesktopRuntime,
  listDiskAttachments,
  openDiskAttachmentExternal,
  pickFilesForUpload,
  saveDiskAttachmentBytes,
} from "../../lib/nativeVault.ts";
import type { VaultAttachment } from "../../types/vault.ts";
import { mergeAttachmentPins, nextPostResetTimestamp } from "../vaultHelpers.ts";
import {
  getWorkspaceGen,
  persistActiveWorkspaceSnapshot,
  scheduleDiskAttachmentsMetaSave,
} from "../vaultPersistence.ts";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

export function createAttachmentsSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "uploadAttachmentBytes"
  | "uploadAttachmentFile"
  | "importDesktopAttachments"
  | "deleteAttachment"
  | "togglePinAttachment"
  | "openAttachmentExternal"
  | "refreshAttachments"
> {
  const isStaleWorkspace = (expectedWsId: string, startGen: number): boolean => {
    return get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== startGen;
  };

  return {
    uploadAttachmentBytes: async (fileName, bytes, mimeType) => {
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const diskPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      const attachmentsDir = activeWs?.attachmentsDir || "Assets";

      const minCreatedAt = nextPostResetTimestamp(state.resetAt);
      let meta: VaultAttachment;
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        meta = await saveDiskAttachmentBytes(diskPath, attachmentsDir, fileName, bytes);
        if (meta.createdAt < minCreatedAt) {
          meta = { ...meta, createdAt: minCreatedAt };
        }
        if (isStaleWorkspace(expectedWsId, startGen)) {
          return meta;
        }
      } else {
        meta = await idbSaveAttachment(
          expectedWsId,
          attachmentsDir,
          fileName,
          bytes,
          mimeType,
          minCreatedAt
        );
        if (meta.createdAt < minCreatedAt) {
          meta = { ...meta, createdAt: minCreatedAt };
        }
        if (isStaleWorkspace(expectedWsId, startGen)) {
          return meta;
        }
        registerCachedBlobUrl(
          expectedWsId,
          meta.relPath,
          new Blob([bytes as BlobPart], { type: meta.mimeType })
        );
      }

      set((s) => {
        const exists = s.attachments.some((a) => a.relPath === meta.relPath);
        const next = exists ? s.attachments : [meta, ...s.attachments];
        return { attachments: next };
      });
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return meta;
    },

    uploadAttachmentFile: async (file) => {
      const expectedWsId = get().activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const buf = await file.arrayBuffer();
      if (isStaleWorkspace(expectedWsId, startGen)) {
        throw new Error("Workspace changed during attachment upload.");
      }
      return get().uploadAttachmentBytes(file.name, new Uint8Array(buf), file.type);
    },

    importDesktopAttachments: async (acceptKind = "all") => {
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const diskPath = state.diskVaultPath;
      if (!isDesktopRuntime() || !diskPath) return [];
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      const attachmentsDir = activeWs?.attachmentsDir || "Assets";
      const paths = await pickFilesForUpload(acceptKind);
      if (paths.length === 0 || isStaleWorkspace(expectedWsId, startGen)) return [];

      const imported: VaultAttachment[] = [];
      const minCreatedAt = nextPostResetTimestamp(get().resetAt);
      for (const src of paths) {
        if (isStaleWorkspace(expectedWsId, startGen)) return [];
        let meta = await importDiskAttachmentFile(diskPath, attachmentsDir, src);
        if (isStaleWorkspace(expectedWsId, startGen)) return [];
        if (meta.createdAt < minCreatedAt) {
          meta = { ...meta, createdAt: minCreatedAt };
        }
        imported.push(meta);
      }

      set((s) => {
        const byPath = new Map(s.attachments.map((a) => [a.relPath, a]));
        for (const item of imported) {
          const prev = byPath.get(item.relPath);
          byPath.set(
            item.relPath,
            prev
              ? {
                  ...item,
                  ...(prev.pinned !== undefined ? { pinned: prev.pinned } : {}),
                  ...(prev.pinUpdatedAt !== undefined ? { pinUpdatedAt: prev.pinUpdatedAt } : {}),
                }
              : item
          );
        }
        return {
          attachments: Array.from(byPath.values()).sort((a, b) => b.createdAt - a.createdAt),
        };
      });
      if (activeWs?.storageKind === "local-folder") {
        scheduleDiskAttachmentsMetaSave(diskPath, get().attachments, {
          workspaceId: expectedWsId,
          getContext: get,
        });
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
      return imported;
    },

    deleteAttachment: async (relPath) => {
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const diskPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        await deleteDiskAttachment(diskPath, relPath);
      } else {
        await idbDeleteAttachment(expectedWsId, relPath);
        revokeAssetUrl(expectedWsId, relPath);
      }
      if (isStaleWorkspace(expectedWsId, startGen)) return;
      set((s) => ({
        attachments: s.attachments.filter((a) => a.relPath !== relPath),
      }));
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        scheduleDiskAttachmentsMetaSave(diskPath, get().attachments, {
          workspaceId: expectedWsId,
          getContext: get,
        });
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    togglePinAttachment: (relPath) => {
      let updatedAtt: VaultAttachment | undefined;
      set((s) => ({
        attachments: s.attachments.map((a) => {
          if (a.relPath !== relPath) return a;
          updatedAtt = {
            ...a,
            pinned: !a.pinned,
            pinUpdatedAt: nextPostResetTimestamp(s.resetAt, (a.pinUpdatedAt ?? 0) + 1),
          };
          return updatedAtt;
        }),
      }));
      if (!updatedAtt) return;
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
        scheduleDiskAttachmentsMetaSave(state.diskVaultPath, state.attachments, {
          workspaceId: state.activeWorkspaceId,
          getContext: get,
        });
      } else {
        void idbSetAttachmentPin(
          state.activeWorkspaceId,
          relPath,
          Boolean(updatedAtt.pinned),
          updatedAtt.pinUpdatedAt!
        );
      }
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    openAttachmentExternal: async (relPath) => {
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const diskPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        await openDiskAttachmentExternal(diskPath, relPath);
        return;
      }
      const blob = await idbGetAttachmentBlob(expectedWsId, relPath);
      if (!blob || isStaleWorkspace(expectedWsId, startGen)) return;
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },

    refreshAttachments: async () => {
      const state = get();
      const expectedWsId = state.activeWorkspaceId;
      const startGen = getWorkspaceGen();
      const diskPath = state.diskVaultPath;
      const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
      const dir = activeWs?.attachmentsDir || "Assets";
      if (isDesktopRuntime() && diskPath && activeWs?.storageKind === "local-folder") {
        const list = await listDiskAttachments(diskPath, dir);
        if (isStaleWorkspace(expectedWsId, startGen)) return;
        set((s) => ({
          attachments: mergeAttachmentPins(list, s.attachments),
        }));
      } else {
        const list = await idbListAttachments(expectedWsId);
        if (isStaleWorkspace(expectedWsId, startGen)) return;
        set((s) => ({
          attachments: mergeAttachmentPins(list, s.attachments),
        }));
      }
    },
  };
}
