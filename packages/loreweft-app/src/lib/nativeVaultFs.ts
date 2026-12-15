import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  NoteCheckpoint,
  SavedCollection,
  VaultAttachment,
  VaultNote,
  WorkspaceRecord,
} from "../types/vault.ts";
import { base64ToBytes, bytesToBase64, isAndroidTauriRuntime, type VaultSnapshotDto } from "./nativeVaultCore.ts";
import { getAndroidBridge } from "./nativeVaultAndroid.ts";

export async function pickFilesForUpload(
  acceptKind: "all" | "image" | "pdf" | "audio" = "all"
): Promise<string[]> {
  const filters =
    acceptKind === "image"
      ? [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif"] }]
      : acceptKind === "pdf"
      ? [{ name: "PDF Documents", extensions: ["pdf"] }]
      : acceptKind === "audio"
      ? [{ name: "Audio & Video", extensions: ["mp3", "wav", "ogg", "m4a", "flac", "mp4", "webm"] }]
      : undefined;

  const selected = await open({
    directory: false,
    multiple: true,
    title: "Select files to attach to workspace",
    filters,
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function listDesktopWorkspaces(): Promise<WorkspaceRecord[]> {
  return invoke<WorkspaceRecord[]>("workspace_list");
}

export async function upsertDesktopWorkspace(record: WorkspaceRecord): Promise<WorkspaceRecord[]> {
  return invoke<WorkspaceRecord[]>("workspace_upsert_registry", { record });
}

export async function removeDesktopWorkspace(id: string): Promise<WorkspaceRecord[]> {
  return invoke<WorkspaceRecord[]>("workspace_remove_registry", { id });
}

export async function revealPathInOs(path: string): Promise<void> {
  await invoke("workspace_reveal_in_os", { path });
}

export async function openDiskVault(
  vaultPath: string,
  attachmentsDir = "Assets"
): Promise<VaultSnapshotDto> {
  const snap = await invoke<VaultSnapshotDto>("vault_open", { vaultPath, attachmentsDir });
  // B-14: tell the user about notes that exist on disk but could not be loaded.
  if (snap.skippedFiles?.length && typeof window !== "undefined") {
    const n = snap.skippedFiles.length;
    window.dispatchEvent(
      new CustomEvent("loreweft:save-error", {
        detail: {
          kind: "data",
          message: `${n} note file${n === 1 ? "" : "s"} could not be read and ${n === 1 ? "was" : "were"} skipped (not valid UTF-8?): ${snap.skippedFiles.slice(0, 3).join("; ")}. They were not modified.`,
        },
      })
    );
  }
  return snap;
}

export async function saveDiskNote(
  vaultPath: string,
  note: VaultNote,
  previousRelPath?: string
): Promise<string> {
  return invoke<string>("vault_save_note", {
    vaultPath,
    previousRelPath: previousRelPath ?? null,
    note: {
      id: note.id,
      title: note.title,
      folder: note.folder,
      status: note.status,
      tags: note.tags,
      body: note.body,
      favorite: Boolean(note.favorite),
      pinned: Boolean(note.pinned),
      icon: note.icon ?? null,
      createdAt: note.createdAt ?? Date.now(),
      updatedAt: note.updatedAt ?? Date.now(),
      trashedAt: note.trashedAt ?? null,
      properties: note.properties ?? {},
    },
  });
}

export async function deleteDiskNote(vaultPath: string, relPath: string): Promise<void> {
  await invoke("vault_delete_note", { vaultPath, relPath });
}

export async function createDiskFolder(vaultPath: string, relPath: string): Promise<void> {
  await invoke("vault_create_folder", { vaultPath, relPath });
}

export async function renameDiskFolder(
  vaultPath: string,
  fromRel: string,
  toRel: string
): Promise<void> {
  await invoke("vault_rename_folder", { vaultPath, fromRel, toRel });
}

export async function deleteDiskFolder(
  vaultPath: string,
  relPath: string,
  recursive = false
): Promise<void> {
  await invoke("vault_delete_folder", { vaultPath, relPath, recursive });
}

export async function saveDiskWorkspaceMeta(
  vaultPath: string,
  meta: WorkspaceRecord
): Promise<void> {
  await invoke("vault_save_workspace_meta", {
    vaultPath,
    manifestJson: JSON.stringify(meta, null, 2),
  });
}

export async function saveDiskBoards(
  vaultPath: string,
  boards: CanvasBoard[]
): Promise<void> {
  await invoke("vault_save_boards", {
    vaultPath,
    boardsJson: JSON.stringify(boards, null, 2),
  });
}

export async function saveDiskCollections(
  vaultPath: string,
  collections: SavedCollection[]
): Promise<void> {
  await invoke("vault_save_collections", {
    vaultPath,
    collectionsJson: JSON.stringify(collections, null, 2),
  });
}

export async function saveDiskCanvas(
  vaultPath: string,
  canvasNodes: CanvasNode[],
  canvasEdges: CanvasEdge[]
): Promise<void> {
  await invoke("vault_save_canvas", {
    vaultPath,
    canvasJson: JSON.stringify({ nodes: canvasNodes, edges: canvasEdges }, null, 2),
  });
}

export async function saveDiskCheckpoints(
  vaultPath: string,
  checkpoints: NoteCheckpoint[]
): Promise<void> {
  await invoke("vault_save_checkpoints", {
    vaultPath,
    checkpointsJson: JSON.stringify(checkpoints, null, 2),
  });
}

export async function saveDiskAttachmentBytes(
  vaultPath: string,
  attachmentsDir: string,
  fileName: string,
  bytes: Uint8Array
): Promise<VaultAttachment> {
  return invoke<VaultAttachment>("vault_save_attachment_bytes", {
    vaultPath,
    attachmentsDir,
    fileName,
    bytesB64: bytesToBase64(bytes),
  });
}

export async function saveDiskAttachmentAtRelPath(
  vaultPath: string,
  relPath: string,
  bytes: Uint8Array
): Promise<VaultAttachment> {
  return invoke<VaultAttachment>("vault_save_attachment_at_rel_path", {
    vaultPath,
    relPath,
    bytesB64: bytesToBase64(bytes),
  });
}

export async function importDiskAttachmentFile(
  vaultPath: string,
  attachmentsDir: string,
  sourcePath: string
): Promise<VaultAttachment> {
  if (sourcePath.startsWith("content://")) {
    const bridge = getAndroidBridge();
    const stagedRaw = bridge?.copyContentUriToCacheJson?.(sourcePath);
    if (!stagedRaw) {
      throw new Error("Unable to read selected Android file (content:// URI staging failed).");
    }
    const staged = JSON.parse(stagedRaw) as { path: string; fileName?: string };
    try {
      return await invoke<VaultAttachment>("vault_import_attachment_file", {
        vaultPath,
        attachmentsDir,
        sourcePath: staged.path,
        fileName: staged.fileName ?? null,
      });
    } finally {
      bridge?.deleteCachedImportFile?.(staged.path);
    }
  }
  return invoke<VaultAttachment>("vault_import_attachment_file", {
    vaultPath,
    attachmentsDir,
    sourcePath,
    fileName: null,
  });
}

export async function readDiskAttachmentBytes(
  vaultPath: string,
  relPath: string
): Promise<Uint8Array> {
  const b64 = await invoke<string>("vault_read_attachment_b64", { vaultPath, relPath });
  return base64ToBytes(b64);
}

export async function listDiskAttachments(
  vaultPath: string,
  attachmentsDir: string
): Promise<VaultAttachment[]> {
  return invoke<VaultAttachment[]>("vault_list_attachments", { vaultPath, attachmentsDir });
}

export async function deleteDiskAttachment(vaultPath: string, relPath: string): Promise<void> {
  await invoke("vault_delete_attachment", { vaultPath, relPath });
}

export async function saveDiskAttachmentsMeta(
  vaultPath: string,
  attachments: VaultAttachment[]
): Promise<void> {
  const meta: Record<string, { pinned: boolean; pinUpdatedAt?: number }> = {};
  for (const att of attachments) {
    if (att.pinned || typeof att.pinUpdatedAt === "number") {
      meta[att.relPath] = {
        pinned: Boolean(att.pinned),
        ...(typeof att.pinUpdatedAt === "number" ? { pinUpdatedAt: att.pinUpdatedAt } : {}),
      };
    }
  }
  await invoke("vault_save_attachments_meta", {
    vaultPath,
    attachmentsJson: JSON.stringify(meta, null, 2),
  });
}

export async function openDiskAttachmentExternal(
  vaultPath: string,
  relPath: string
): Promise<void> {
  const absPath = await invoke<string>("vault_open_attachment_external", { vaultPath, relPath });
  if (isAndroidTauriRuntime()) {
    const ok = getAndroidBridge()?.openLocalFile?.(absPath);
    if (!ok) {
      throw new Error("No Android app available to open this file.");
    }
  }
}
