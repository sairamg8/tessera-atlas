import { registerCachedBlobUrl, revokeAssetUrl } from "../../lib/assetResolver";
import {
  idbDeleteAttachment,
  idbGetAttachmentBlob,
  idbListAttachments,
  idbSaveAttachment,
} from "../../lib/indexedDbStorage";
import {
  deleteDiskAttachment,
  importDiskAttachmentFile,
  isDesktopRuntime,
  listDiskAttachments,
  openDiskAttachmentExternal,
  pickFilesForUpload,
  saveDiskAttachmentBytes,
} from "../../lib/nativeVault";
import type { VaultAttachment } from "../../types/vault";
import { persistActiveWorkspaceSnapshot } from "../vaultPersistence";
import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes";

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
  return {
    uploadAttachmentBytes: async (fileName, bytes, mimeType) => {
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const attachmentsDir = activeWs?.attachmentsDir || "Assets";

      let meta: VaultAttachment;
      if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
        meta = await saveDiskAttachmentBytes(state.diskVaultPath, attachmentsDir, fileName, bytes);
      } else {
        meta = await idbSaveAttachment(
          state.activeWorkspaceId,
          attachmentsDir,
          fileName,
          bytes,
          mimeType
        );
        registerCachedBlobUrl(
          state.activeWorkspaceId,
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
      const buf = await file.arrayBuffer();
      return get().uploadAttachmentBytes(file.name, new Uint8Array(buf), file.type);
    },

    importDesktopAttachments: async (acceptKind = "all") => {
      const state = get();
      if (!isDesktopRuntime() || !state.diskVaultPath) return [];
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const attachmentsDir = activeWs?.attachmentsDir || "Assets";
      const paths = await pickFilesForUpload(acceptKind);
      if (paths.length === 0) return [];

      const imported: VaultAttachment[] = [];
      for (const src of paths) {
        const meta = await importDiskAttachmentFile(state.diskVaultPath, attachmentsDir, src);
        imported.push(meta);
      }

      set((s) => {
        const byPath = new Map(s.attachments.map((a) => [a.relPath, a]));
        for (const item of imported) byPath.set(item.relPath, item);
        return {
          attachments: Array.from(byPath.values()).sort((a, b) => b.createdAt - a.createdAt),
        };
      });
      get().markDirty();
      return imported;
    },

    deleteAttachment: async (relPath) => {
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
        await deleteDiskAttachment(state.diskVaultPath, relPath);
      } else {
        await idbDeleteAttachment(state.activeWorkspaceId, relPath);
        revokeAssetUrl(state.activeWorkspaceId, relPath);
      }
      set((s) => ({
        attachments: s.attachments.filter((a) => a.relPath !== relPath),
      }));
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    togglePinAttachment: (relPath) => {
      set((s) => ({
        attachments: s.attachments.map((a) =>
          a.relPath === relPath ? { ...a, pinned: !a.pinned } : a
        ),
      }));
      persistActiveWorkspaceSnapshot(get());
      get().markDirty();
    },

    openAttachmentExternal: async (relPath) => {
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
        await openDiskAttachmentExternal(state.diskVaultPath, relPath);
        return;
      }
      const blob = await idbGetAttachmentBlob(state.activeWorkspaceId, relPath);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },

    refreshAttachments: async () => {
      const state = get();
      const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
      const dir = activeWs?.attachmentsDir || "Assets";
      const existingPins = new Map(
        state.attachments.filter((a) => a.pinned).map((a) => [a.relPath, true])
      );
      if (isDesktopRuntime() && state.diskVaultPath && activeWs?.storageKind === "local-folder") {
        const list = await listDiskAttachments(state.diskVaultPath, dir);
        set({
          attachments: list.map((a) => (existingPins.get(a.relPath) ? { ...a, pinned: true } : a)),
        });
      } else {
        const list = await idbListAttachments(state.activeWorkspaceId);
        set({
          attachments: list.map((a) => (existingPins.get(a.relPath) ? { ...a, pinned: true } : a)),
        });
      }
    },
  };
}
