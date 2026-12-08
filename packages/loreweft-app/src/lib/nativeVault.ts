import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { sanitizeFilename } from "./markdown.ts";
import type {
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  NoteCheckpoint,
  NoteStatus,
  SavedCollection,
  VaultAttachment,
  VaultNote,
  WorkspaceRecord,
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
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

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
  return invoke<VaultSnapshotDto>("vault_open", { vaultPath, attachmentsDir });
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
  return invoke<VaultAttachment>("vault_import_attachment_file", {
    vaultPath,
    attachmentsDir,
    sourcePath,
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

export interface GoogleOAuthStatusDto {
  configured: boolean;
  connected: boolean;
  supportsLoopback?: boolean;
  configSource: string | null;
  clientIdHint: string | null;
  expiresAtMs: number | null;
  email?: string | null;
}

export async function getDesktopGoogleOAuthStatus(): Promise<GoogleOAuthStatusDto> {
  return invoke<GoogleOAuthStatusDto>("oauth_google_status");
}

export async function saveDesktopGoogleOAuthConfig(
  clientId: string,
  clientSecret: string
): Promise<void> {
  await invoke("oauth_google_save_config", { clientId, clientSecret });
}

export async function signInDesktopGoogleDrive(): Promise<string> {
  return invoke<string>("oauth_google_sign_in");
}

export async function getDesktopGoogleAccessToken(forceRefresh = false): Promise<string> {
  return invoke<string>("oauth_google_access_token", { forceRefresh });
}

export async function disconnectDesktopGoogleDrive(): Promise<void> {
  await invoke("oauth_google_disconnect");
}

export interface DeviceFlowStartDto {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export interface DeviceFlowPollDto {
  status: "pending" | "slow_down" | "authorized" | "error";
  accessToken: string | null;
  error: string | null;
}

export async function startDeviceGoogleSignIn(): Promise<DeviceFlowStartDto> {
  return invoke<DeviceFlowStartDto>("oauth_google_device_start");
}

export async function pollDeviceGoogleSignIn(deviceCode: string): Promise<DeviceFlowPollDto> {
  return invoke<DeviceFlowPollDto>("oauth_google_device_poll", { deviceCode });
}

interface AndroidNativeBridge {
  setSystemBarTheme?: (isLight: boolean, bgHex: string) => void;
  openExternalUrl?: (url: string) => void;
  openLocalFile?: (absPath: string) => boolean;
  copyText?: (text: string) => void;
  getClampedFontScale?: () => number;
  hapticTick?: (kind: "tick" | "confirm" | "context") => void;
  moveToBack?: () => void;
}

function getAndroidBridge(): AndroidNativeBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { LoreweftAndroid?: AndroidNativeBridge };
  return w.LoreweftAndroid ?? null;
}

export function getAndroidClampedFontScale(): number {
  const bridge = getAndroidBridge();
  const raw = bridge?.getClampedFontScale?.();
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(1.35, Math.max(0.85, raw));
  }
  return 1;
}

export function triggerAndroidHaptic(kind: "tick" | "confirm" | "context" = "tick"): void {
  const bridge = getAndroidBridge();
  if (bridge?.hapticTick) {
    bridge.hapticTick(kind);
    return;
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(kind === "confirm" ? 14 : 8);
  }
}

export function moveAndroidTaskToBack(): void {
  getAndroidBridge()?.moveToBack?.();
}

export function syncAndroidSystemBarTheme(theme: "light" | "warm-light" | "dark" | "comfort-dark"): void {
  const bridge = getAndroidBridge();
  if (!bridge?.setSystemBarTheme) return;
  const isLight = theme === "light" || theme === "warm-light";
  const bgMap: Record<typeof theme, string> = {
    light: "#FAF9F7",
    "warm-light": "#F6EFE4",
    dark: "#141517",
    "comfort-dark": "#1B1816",
  };
  bridge.setSystemBarTheme(isLight, bgMap[theme]);
}

export async function openExternalUrl(url: string): Promise<boolean> {
  const bridge = getAndroidBridge();
  if (bridge?.openExternalUrl) {
    bridge.openExternalUrl(url);
    return true;
  }
  if (isDesktopRuntime() && !isAndroidTauriRuntime()) {
    try {
      await invoke("open_external_url", { url });
      return true;
    } catch {
      // Fallback to window.open below
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

export function openAndroidExternalUrl(url: string): boolean {
  void openExternalUrl(url);
  return Boolean(getAndroidBridge()?.openExternalUrl);
}

export function copyTextWithNativeFallback(text: string): void {
  const bridge = getAndroidBridge();
  if (bridge?.copyText) {
    bridge.copyText(text);
  }
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
  }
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
