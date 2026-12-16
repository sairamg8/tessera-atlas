import { decryptVaultPayload, encryptVaultPayload, type EncryptedEnvelope } from "../../lib/gdriveSync.ts";
import {
  computeNoteRelPath,
  deleteDiskNote,
  isDesktopRuntime,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
} from "../../lib/nativeVault.ts";
import { dedupeCanvasBoards, expandFolderAncestors, selectLiveNotes } from "../vaultHelpers.ts";
import {
  bumpWorkspaceGen,
  flushAllPendingWrites,
  getWorkspaceGen,
  noteDiskPathMap,
  persistActiveWorkspaceSnapshot,
  reportSaveError,
} from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import { cancelAutoPushTimer, clearAutoPushQueued } from "./syncHelpers.ts";
import { persistMergedAttachmentPins } from "./syncReconcile.ts";

export async function executeExportEncryptedBackup(
  get: VaultGet,
  passphrase: string
): Promise<EncryptedEnvelope> {
  const {
    activeWorkspaceId,
    notes,
    folders,
    deletedNotes,
    resetAt,
    canvasBoards,
    activeCanvasBoardId,
    canvasNodes,
    canvasEdges,
    savedCollections,
    attachments,
  } = get();
  const payload: SyncPayload = {
    workspaceId: activeWorkspaceId,
    notes,
    folders,
    deletedNotes,
    resetAt,
    canvasBoards,
    activeCanvasBoardId,
    canvasNodes,
    canvasEdges,
    savedCollections,
    attachments,
    exportedAt: Date.now(),
  };
  return encryptVaultPayload(payload, passphrase);
}

export async function executeImportEncryptedBackup(
  set: VaultSet,
  get: VaultGet,
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<void> {
  const payload = await decryptVaultPayload<SyncPayload>(envelope, passphrase);
  if (!payload || !Array.isArray(payload.notes) || payload.notes.length === 0) {
    throw new Error("Decrypted backup contains no valid notes.");
  }
  cancelAutoPushTimer();
  clearAutoPushQueued();
  await flushAllPendingWrites();
  bumpWorkspaceGen();
  const state = get();
  const expectedWsId = state.activeWorkspaceId;
  const expectedGen = getWorkspaceGen();
  const activeWs = state.workspaces.find((w) => w.id === expectedWsId);
  const nextBoards = dedupeCanvasBoards(
    payload.canvasBoards && payload.canvasBoards.length > 0
      ? payload.canvasBoards
      : state.canvasBoards
  );
  const activeBoard =
    nextBoards.find((b) => b.id === payload.activeCanvasBoardId) ?? nextBoards[0];
  const nextCollections = payload.savedCollections ?? state.savedCollections;
  const nextFolders = expandFolderAncestors([
    ...(payload.folders ?? []),
    ...payload.notes.map((n) => n.folder),
  ]);

  const backupByPath = new Map((payload.attachments ?? []).map((a) => [a.relPath, a]));
  const backupByHash = new Map((payload.attachments ?? []).map((a) => [a.hash, a]));
  const restoreTs = Date.now();
  const nextAttachments = state.attachments.map((att) => {
    const b = backupByPath.get(att.relPath) ?? (att.hash ? backupByHash.get(att.hash) : undefined);
    if (!b) return att;
    return {
      ...att,
      pinned: Boolean(b.pinned),
      pinUpdatedAt:
        typeof b.pinUpdatedAt === "number" && Number.isFinite(b.pinUpdatedAt)
          ? Math.max(b.pinUpdatedAt, restoreTs)
          : restoreTs,
    };
  });

  if (state.diskVaultPath && isDesktopRuntime() && activeWs?.storageKind === "local-folder") {
    for (const oldNote of state.notes) {
      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
      const rel = noteDiskPathMap.get(oldNote.id) ?? computeNoteRelPath(oldNote.folder, oldNote.title);
      noteDiskPathMap.delete(oldNote.id);
      await deleteDiskNote(state.diskVaultPath, rel).catch(() => {});
    }
    for (const importedNote of payload.notes) {
      if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
      const rel = await saveDiskNote(state.diskVaultPath, importedNote);
      noteDiskPathMap.set(importedNote.id, rel);
    }
    if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
    await saveDiskBoards(state.diskVaultPath, nextBoards).catch((err) => reportSaveError("boards", err));
    await saveDiskCollections(state.diskVaultPath, nextCollections).catch((err) => reportSaveError("collections", err));
  }

  if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
  set((s) => ({
    notes: payload.notes,
    deletedNotes: payload.deletedNotes ?? {},
    resetAt: payload.resetAt ?? null,
    folders: nextFolders,
    attachments: nextAttachments,
    canvasBoards: nextBoards,
    activeCanvasBoardId: activeBoard?.id ?? s.activeCanvasBoardId,
    canvasNodes: activeBoard?.nodes ?? payload.canvasNodes ?? s.canvasNodes,
    canvasEdges: activeBoard?.edges ?? payload.canvasEdges ?? s.canvasEdges,
    savedCollections: nextCollections,
    activeNoteId: selectLiveNotes(payload.notes)[0]?.id ?? payload.notes[0].id,
  }));
  await persistMergedAttachmentPins(
    expectedWsId,
    state.diskVaultPath,
    activeWs?.storageKind,
    nextAttachments
  );
  if (get().activeWorkspaceId !== expectedWsId || getWorkspaceGen() !== expectedGen) return;
  persistActiveWorkspaceSnapshot(get());
  get().markDirty();
}
