import { invoke } from "@tauri-apps/api/core";
import { isDesktopRuntime } from "./nativeVaultCore.ts";

/** One Wiki workspace inside a factory-reset backup. */
export interface FactoryBackupWorkspace {
  id: string;
  name: string;
  path: string | null;
  notes: number;
  files: number;
}

/** A dated backup taken right before a factory reset (desktop / Android app only). */
export interface FactoryBackup {
  id: string;
  createdAtMs: number;
  workspaces: FactoryBackupWorkspace[];
  hasTessera: boolean;
  bytes: number;
}

export interface FactoryRestoreResult {
  workspaceIds: string[];
  tesseraSnapshot: string | null;
}

/** Factory-reset backups need the native app (they copy whole vault folders). */
export function factoryBackupsSupported(): boolean {
  return isDesktopRuntime();
}

export function createFactoryBackup(): Promise<FactoryBackup> {
  return invoke<FactoryBackup>("atlas_factory_backup_create");
}

export function listFactoryBackups(): Promise<FactoryBackup[]> {
  return invoke<FactoryBackup[]>("atlas_factory_backup_list");
}

export function deleteFactoryBackup(id: string): Promise<void> {
  return invoke<void>("atlas_factory_backup_delete", { id });
}

export function restoreFactoryBackupFiles(id: string): Promise<FactoryRestoreResult> {
  return invoke<FactoryRestoreResult>("atlas_factory_backup_restore", { id });
}

/** "16 Dec 2026, 19:40 · 3 workspaces, 42 notes · Todos · 1.2 MB" */
export function describeFactoryBackup(b: FactoryBackup, locale?: string): string {
  const when = new Date(b.createdAtMs).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const notes = b.workspaces.reduce((n, w) => n + w.notes, 0);
  const ws = `${b.workspaces.length} workspace${b.workspaces.length === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"}`;
  const parts = [when, ws];
  if (b.hasTessera) parts.push("Todos");
  parts.push(formatBytes(b.bytes));
  return parts.join(" · ");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
