import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { sanitizeFilename } from "./markdown.ts";
import type {
  NoteStatus,
  VaultAttachment,
  VaultNote,
} from "../types/vault.ts";

export interface DiskNoteDto {
  id: string;
  title: string;
  folder: string;
  relPath: string;
  status: string;
  tags: string[];
  body: string;
  favorite: boolean;
  pinned?: boolean;
  icon: string | null;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
  properties: Record<string, string>;
}

export interface VaultSnapshotDto {
  vaultPath: string;
  manifestJson: string | null;
  notes: DiskNoteDto[];
  folders: string[];
  boardsJson: string | null;
  canvasJson: string | null;
  collectionsJson: string | null;
  checkpointsJson: string | null;
  attachments: VaultAttachment[];
  skippedFiles?: string[];
}

export function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isAndroidTauriRuntime(): boolean {
  if (!isDesktopRuntime()) return false;
  if (typeof window !== "undefined") {
    const w = window as unknown as { TesseraAndroid?: unknown; LoreweftAndroid?: unknown };
    if (w.TesseraAndroid || w.LoreweftAndroid) return true;
  }
  return typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
}

export async function createSandboxWorkspacePath(id: string): Promise<string> {
  return invoke<string>("workspace_create_sandbox_path", { id });
}

export function computeNoteRelPath(folder: string, title: string): string {
  const cleanFolder = folder
    .split("/")
    .map((seg) => sanitizeFilename(seg))
    .filter(Boolean)
    .join("/");
  const file = `${sanitizeFilename(title)}.md`;
  return cleanFolder ? `${cleanFolder}/${file}` : file;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function getDefaultVaultPath(): Promise<string> {
  return invoke<string>("default_vault_path");
}

export async function pickVaultFolder(title = "Select Loreweft Workspace Folder"): Promise<string | null> {
  if (isAndroidTauriRuntime()) {
    return null;
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export function dtoToVaultNote(dto: DiskNoteDto): VaultNote {
  const status: NoteStatus =
    dto.status === "in-progress" || dto.status === "done" ? dto.status : "backlog";
  return {
    id: dto.id,
    title: dto.title,
    folder: dto.folder || "Inbox",
    status,
    tags: dto.tags,
    body: dto.body,
    favorite: dto.favorite,
    pinned: Boolean(dto.pinned),
    icon: dto.icon ?? undefined,
    createdAt: dto.createdAt || dto.updatedAt || Date.now(),
    updatedAt: dto.updatedAt || Date.now(),
    trashedAt: dto.trashedAt ?? null,
    properties: Object.keys(dto.properties || {}).length > 0 ? dto.properties : undefined,
  };
}
