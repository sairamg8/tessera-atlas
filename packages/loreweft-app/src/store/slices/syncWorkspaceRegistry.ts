import { atlasBus } from "@atlas/shared";
import {
  getRemoteRegistrySyncMeta,
  packVaultEnvelope,
  PassphraseRequiredError,
  pullVaultFromDrive,
  pullWorkspaceRegistryFromDrive,
  pushWorkspaceRegistryToDrive,
  WrongPassphraseError,
} from "../../lib/gdriveSync.ts";
import {
  idbDeleteWorkspaceRecord,
  idbGetWorkspace,
  idbListWorkspaceRecords,
  idbPutWorkspace,
  idbPutWorkspaceRecord,
} from "../../lib/indexedDbStorage.ts";
import {
  createSandboxWorkspacePath,
  getDefaultVaultPath,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  openDiskVault,
  removeDesktopWorkspace,
  saveDiskBoards,
  saveDiskCollections,
  saveDiskNote,
  saveDiskWorkspaceMeta,
  upsertDesktopWorkspace,
} from "../../lib/nativeVault.ts";
import type { WorkspaceRecord } from "../../types/vault.ts";
import { makeDefaultBoard, makeDefaultCollections } from "../vaultConstants.ts";
import { clearPendingIdbSnapshotForWorkspace } from "../vaultPersistence.ts";
import type { SyncPayload, VaultGet, VaultSet } from "../vaultTypes.ts";
import { runDriveOpWithRefresh } from "./syncHelpers.ts";

const DELETED_WORKSPACES_KEY = "loreweft-deleted-workspaces-v1";
const REGISTRY_DIRTY_KEY = "loreweft-registry-dirty-v1";

let lastRemoteRegistryModified: string | null = null;
let lastRegistryCheckAt = 0;

export interface RemoteWorkspaceEntry {
  id: string;
  name: string;
  icon: string;
  accentColor: string;
  attachmentsDir: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface RemoteWorkspaceRegistryPayload {
  schemaVersion: 1;
  workspaces: RemoteWorkspaceEntry[];
  updatedAt: number;
}

export function loadDeletedWorkspacesMap(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(DELETED_WORKSPACES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDeletedWorkspacesMap(map: Record<string, number>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(DELETED_WORKSPACES_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordDeletedWorkspace(workspaceId: string, deletedAt = Date.now()): void {
  const map = loadDeletedWorkspacesMap();
  map[workspaceId] = Math.max(map[workspaceId] ?? 0, deletedAt);
  saveDeletedWorkspacesMap(map);
  markWorkspaceRegistryDirty();
}

export function clearDeletedWorkspace(workspaceId: string): void {
  const map = loadDeletedWorkspacesMap();
  if (workspaceId in map) {
    delete map[workspaceId];
    saveDeletedWorkspacesMap(map);
  }
}

export function isWorkspaceRegistryDirty(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(REGISTRY_DIRTY_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWorkspaceRegistryDirty(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(REGISTRY_DIRTY_KEY, "1");
  } catch {
    // Ignore
  }
}

export function clearWorkspaceRegistryDirty(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(REGISTRY_DIRTY_KEY);
  } catch {
    // Ignore
  }
}

export function resetRegistrySyncCache(): void {
  lastRemoteRegistryModified = null;
  lastRegistryCheckAt = 0;
}

export interface MergeWorkspaceRegistriesResult {
  toMaterialize: RemoteWorkspaceEntry[];
  toUpdateLocal: Array<{ id: string; patch: Partial<WorkspaceRecord> }>;
  toRemoveLocal: string[];
  mergedRemoteEntries: RemoteWorkspaceEntry[];
  mergedDeleted: Record<string, number>;
  needsPush: boolean;
}

function toRemoteEntry(w: WorkspaceRecord): RemoteWorkspaceEntry {
  return {
    id: w.id,
    name: w.name,
    icon: w.icon,
    accentColor: w.accentColor,
    attachmentsDir: w.attachmentsDir || "Assets",
    pinned: Boolean(w.pinned),
    createdAt: w.createdAt || 0,
    updatedAt: w.updatedAt ?? 0,
    deletedAt: null,
  };
}

function entriesEqual(a: RemoteWorkspaceEntry, b: RemoteWorkspaceEntry): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.icon === b.icon &&
    a.accentColor === b.accentColor &&
    a.attachmentsDir === b.attachmentsDir &&
    Boolean(a.pinned) === Boolean(b.pinned) &&
    (a.updatedAt ?? 0) === (b.updatedAt ?? 0) &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null)
  );
}

/**
 * Pure 2-way LWW + tombstone merger for Knowledge workspaces across devices.
 * Preserves device-local `storageKind` and `path` while syncing metadata, creations, and deletions.
 */
export function mergeWorkspaceRegistries(
  localWorkspaces: WorkspaceRecord[],
  localDeleted: Record<string, number>,
  remoteEntries: RemoteWorkspaceEntry[]
): MergeWorkspaceRegistriesResult {
  const localById = new Map<string, WorkspaceRecord>();
  for (const w of localWorkspaces) {
    localById.set(w.id, w);
  }
  const remoteById = new Map<string, RemoteWorkspaceEntry>();
  for (const r of remoteEntries) {
    if (r && typeof r.id === "string" && r.id.length > 0) {
      remoteById.set(r.id, r);
    }
  }

  const allIds = new Set<string>([
    ...localById.keys(),
    ...Object.keys(localDeleted),
    ...remoteById.keys(),
  ]);

  const toMaterialize: RemoteWorkspaceEntry[] = [];
  const toUpdateLocal: Array<{ id: string; patch: Partial<WorkspaceRecord> }> = [];
  const candidateRemovals: string[] = [];
  const mergedRemoteEntries: RemoteWorkspaceEntry[] = [];
  const mergedDeleted: Record<string, number> = { ...localDeleted };
  let needsPush = false;

  for (const id of allIds) {
    const localAlive = localById.get(id);
    const localDelAt = localDeleted[id] ?? 0;
    const remote = remoteById.get(id);

    const localHasExplicitUpdate = (localAlive?.updatedAt ?? 0) > 0;
    const remoteHasExplicitUpdate = (remote?.updatedAt ?? 0) > 0;

    const remoteDelAt = remote?.deletedAt ?? 0;
    const remoteIsDeleted = Boolean(
      remote && remoteDelAt > 0 && remoteDelAt >= (remote.updatedAt ?? remote.createdAt ?? 0)
    );
    const localIsDeleted = !localAlive && localDelAt > 0;

    // Case 1: Only local alive
    if (localAlive && !remote) {
      mergedRemoteEntries.push(toRemoteEntry(localAlive));
      needsPush = true;
      continue;
    }

    // Case 2: Only local tombstone
    if (localIsDeleted && !remote) {
      mergedDeleted[id] = localDelAt;
      continue;
    }

    // Case 3: Only remote
    if (!localAlive && !localIsDeleted && remote) {
      if (remoteIsDeleted) {
        mergedDeleted[id] = remoteDelAt;
        mergedRemoteEntries.push(remote);
      } else {
        toMaterialize.push(remote);
        mergedRemoteEntries.push(remote);
      }
      continue;
    }

    // Case 4: Both local (alive or deleted) and remote exist
    if (remote && (localAlive || localIsDeleted)) {
      const localEffTs = localIsDeleted
        ? localDelAt
        : localAlive!.updatedAt ?? localAlive!.createdAt ?? 0;
      const remoteEffTs = remoteIsDeleted
        ? remoteDelAt
        : remote.updatedAt ?? remote.createdAt ?? 0;

      if (remoteIsDeleted && (!localIsDeleted ? remoteDelAt >= localEffTs : true)) {
        if (localAlive) {
          candidateRemovals.push(id);
        }
        mergedDeleted[id] = Math.max(localDelAt, remoteDelAt);
        const tomb: RemoteWorkspaceEntry = {
          ...remote,
          deletedAt: mergedDeleted[id],
          updatedAt: Math.max(remote.updatedAt ?? 0, mergedDeleted[id]),
        };
        mergedRemoteEntries.push(tomb);
        if (!entriesEqual(tomb, remote)) needsPush = true;
        continue;
      }

      if (localIsDeleted && localDelAt > remoteEffTs) {
        mergedDeleted[id] = localDelAt;
        const tomb: RemoteWorkspaceEntry = {
          ...remote,
          deletedAt: localDelAt,
          updatedAt: Math.max(remote.updatedAt ?? 0, localDelAt),
        };
        mergedRemoteEntries.push(tomb);
        if (!entriesEqual(tomb, remote)) needsPush = true;
        continue;
      }

      if (localAlive) {
        // Both alive (or alive side is newer than tombstone)
        delete mergedDeleted[id];

        let remoteWins = false;
        if (remoteHasExplicitUpdate && !localHasExplicitUpdate) {
          remoteWins = true;
        } else if (!remoteHasExplicitUpdate && localHasExplicitUpdate) {
          remoteWins = false;
        } else if (remoteHasExplicitUpdate && localHasExplicitUpdate) {
          remoteWins = (remote.updatedAt ?? 0) > (localAlive.updatedAt ?? 0);
        } else {
          remoteWins = (remote.createdAt ?? 0) < (localAlive.createdAt ?? 0);
        }

        if (remoteWins) {
          const patch: Partial<WorkspaceRecord> = {
            name: remote.name,
            icon: remote.icon,
            accentColor: remote.accentColor,
            attachmentsDir: remote.attachmentsDir || localAlive.attachmentsDir || "Assets",
            pinned: Boolean(remote.pinned),
            updatedAt: remote.updatedAt,
          };
          const localDiffers =
            localAlive.name !== patch.name ||
            localAlive.icon !== patch.icon ||
            localAlive.accentColor !== patch.accentColor ||
            localAlive.attachmentsDir !== patch.attachmentsDir ||
            Boolean(localAlive.pinned) !== Boolean(patch.pinned) ||
            (localAlive.updatedAt ?? 0) !== (patch.updatedAt ?? 0);
          if (localDiffers) {
            toUpdateLocal.push({ id, patch });
          }
          mergedRemoteEntries.push(remote);
        } else {
          const entry = toRemoteEntry(localAlive);
          mergedRemoteEntries.push(entry);
          if (!entriesEqual(entry, remote)) {
            needsPush = true;
          }
        }
      }
    }
  }

  // Never remove the last surviving workspace on a device
  const aliveCountAfter =
    localWorkspaces.length + toMaterialize.length - candidateRemovals.length;
  const toRemoveLocal =
    aliveCountAfter >= 1 ? candidateRemovals : candidateRemovals.slice(0, Math.max(0, localWorkspaces.length + toMaterialize.length - 1));

  return {
    toMaterialize,
    toUpdateLocal,
    toRemoveLocal,
    mergedRemoteEntries,
    mergedDeleted,
    needsPush,
  };
}

async function resolveTargetFolderForRemoteWorkspace(
  entry: RemoteWorkspaceEntry,
  existingWorkspaces: WorkspaceRecord[],
  diskVaultPath: string | null
): Promise<string | null> {
  if (isAndroidTauriRuntime()) {
    return createSandboxWorkspacePath(entry.id);
  }
  const baseVaultPath =
    diskVaultPath ||
    existingWorkspaces.find((w) => w.storageKind === "local-folder" && Boolean(w.path))?.path ||
    (await getDefaultVaultPath().catch(() => null));
  if (!baseVaultPath) return null;

  const sep = baseVaultPath.includes("\\") ? "\\" : "/";
  const trimmed = baseVaultPath.replace(/[\\/]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const parentDir = lastSep > 0 ? trimmed.slice(0, lastSep) : null;
  if (!parentDir) return null;

  const safeFolder =
    entry.name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
      .replace(/\.+$/g, "")
      .trim() || entry.id;
  const usedPaths = new Set(existingWorkspaces.map((w) => w.path).filter(Boolean));
  let candidate = `${parentDir}${sep}${safeFolder}`;
  let suffix = 2;
  while (usedPaths.has(candidate)) {
    candidate = `${parentDir}${sep}${safeFolder}-${suffix++}`;
  }
  return candidate;
}

async function materializeRemoteWorkspace(
  entry: RemoteWorkspaceEntry,
  existingWorkspaces: WorkspaceRecord[],
  diskVaultPath: string | null,
  initialPayload: SyncPayload | null
): Promise<WorkspaceRecord> {
  const desktop = isDesktopRuntime();
  const targetPath = desktop
    ? await resolveTargetFolderForRemoteWorkspace(entry, existingWorkspaces, diskVaultPath)
    : null;

  const record: WorkspaceRecord = {
    id: entry.id,
    name: entry.name,
    icon: entry.icon || "📚",
    accentColor: entry.accentColor || "#4aa38b",
    storageKind: desktop && targetPath ? "local-folder" : "browser-local",
    path: targetPath,
    attachmentsDir: entry.attachmentsDir || "Assets",
    pinned: Boolean(entry.pinned),
    createdAt: entry.createdAt || Date.now(),
    updatedAt: entry.updatedAt || entry.createdAt || Date.now(),
    lastOpenedAt: Date.now(),
    ...(initialPayload ? { lastSyncedAt: Date.now() } : {}),
  };

  const notes = initialPayload?.notes ?? [];
  const boards =
    initialPayload?.canvasBoards && initialPayload.canvasBoards.length > 0
      ? initialPayload.canvasBoards
      : [makeDefaultBoard("board_main")];
  const activeBoardId = initialPayload?.activeCanvasBoardId ?? boards[0].id;
  const collections =
    initialPayload?.savedCollections && initialPayload.savedCollections.length > 0
      ? initialPayload.savedCollections
      : makeDefaultCollections();

  if (record.storageKind === "local-folder" && record.path) {
    const snap = await openDiskVault(record.path, record.attachmentsDir);
    await saveDiskWorkspaceMeta(record.path, record);
    if (initialPayload) {
      for (const note of notes) {
        await saveDiskNote(record.path, note).catch(() => {});
      }
      await saveDiskBoards(record.path, boards).catch(() => {});
      await saveDiskCollections(record.path, collections).catch(() => {});
    } else if (snap.notes.length === 0 && !snap.boardsJson) {
      await saveDiskBoards(record.path, boards).catch(() => {});
      await saveDiskCollections(record.path, collections).catch(() => {});
    }
    await upsertDesktopWorkspace(record);
  } else {
    await idbPutWorkspaceRecord(record);
    const existingSnap = await idbGetWorkspace(record.id).catch(() => null);
    if (!existingSnap || initialPayload) {
      await idbPutWorkspace({
        workspaceId: record.id,
        notes,
        checkpoints: existingSnap?.checkpoints ?? [],
        activeNoteId: notes[0]?.id ?? "",
        canvasBoards: boards,
        activeCanvasBoardId: activeBoardId,
        savedCollections: collections,
        attachments: initialPayload?.attachments ?? existingSnap?.attachments ?? [],
        updatedAt: Date.now(),
      });
    }
  }

  return record;
}

/**
 * Syncs the Knowledge workspace registry with Google Drive (`WORKSPACE_REGISTRY_FILENAME`).
 * Discovers workspaces created on other devices, propagates renames/icons/pins/deletions,
 * and pushes local registry changes back to Drive.
 */
export async function syncWorkspaceRegistryWithDrive(
  set: VaultSet,
  get: VaultGet,
  opts?: { reason?: string }
): Promise<{ changed: boolean }> {
  const state = get();
  if (state.sync.offline) return { changed: false };
  const connected = state.sync.googleConnected || state.gdriveAccessToken.trim().length > 10;
  if (!connected) return { changed: false };

  const cleanPass = state.vaultPassphrase.trim();
  if (cleanPass.length > 0 && cleanPass.length < 6) return { changed: false };
  const hasPass = cleanPass.length >= 6;

  const isBg = opts?.reason === "poll" || opts?.reason === "resume";
  const dirty = isWorkspaceRegistryDirty();
  if (isBg && !dirty && Date.now() - lastRegistryCheckAt < 15_000) {
    return { changed: false };
  }

  try {
    if (isBg && !dirty) {
      const meta = await runDriveOpWithRefresh(set, get, (tk) =>
        getRemoteRegistrySyncMeta(tk)
      );
      lastRegistryCheckAt = Date.now();
      if (meta.fileId && meta.modifiedTime && meta.modifiedTime === lastRemoteRegistryModified) {
        return { changed: false };
      }
    }

    const remote = await runDriveOpWithRefresh(set, get, (tk) =>
      pullWorkspaceRegistryFromDrive<RemoteWorkspaceRegistryPayload>(tk, cleanPass)
    );
    lastRegistryCheckAt = Date.now();
    if (remote?.modifiedTime) {
      lastRemoteRegistryModified = remote.modifiedTime;
    }

    const current = get();
    const localDeleted = loadDeletedWorkspacesMap();
    const remoteEntries = Array.isArray(remote?.payload?.workspaces)
      ? remote!.payload.workspaces
      : [];

    const merged = mergeWorkspaceRegistries(
      current.workspaces,
      localDeleted,
      remoteEntries
    );
    saveDeletedWorkspacesMap(merged.mergedDeleted);

    let changed = false;
    let nextWorkspaces = [...current.workspaces];

    // 1. Update existing local workspaces with newer remote metadata
    for (const upd of merged.toUpdateLocal) {
      const target = nextWorkspaces.find((w) => w.id === upd.id);
      if (!target) continue;
      const updatedRecord: WorkspaceRecord = { ...target, ...upd.patch };
      nextWorkspaces = nextWorkspaces.map((w) => (w.id === upd.id ? updatedRecord : w));
      if (isDesktopRuntime()) {
        if (updatedRecord.storageKind === "local-folder" && updatedRecord.path) {
          await saveDiskWorkspaceMeta(updatedRecord.path, updatedRecord).catch(() => {});
        }
        await upsertDesktopWorkspace(updatedRecord).catch(() => {});
      } else {
        await idbPutWorkspaceRecord(updatedRecord).catch(() => {});
      }
      changed = true;
    }

    // 2. Materialize newly discovered remote workspaces
    for (const entry of merged.toMaterialize) {
      let initialPayload: SyncPayload | null = null;
      try {
        const pulled = await runDriveOpWithRefresh(set, get, (tk) =>
          pullVaultFromDrive<SyncPayload>(tk, cleanPass, entry.id)
        );
        initialPayload = pulled?.payload ?? null;
      } catch (err) {
        if (err instanceof PassphraseRequiredError || err instanceof WrongPassphraseError) {
          throw err;
        }
        // Snapshot may not exist yet on Drive; materialize empty workspace
      }
      const createdRecord = await materializeRemoteWorkspace(
        entry,
        nextWorkspaces,
        current.diskVaultPath,
        initialPayload
      );
      nextWorkspaces = [...nextWorkspaces, createdRecord];
      atlasBus.appendSyncLog({
        source: "knowledge",
        level: "info",
        message: `Synced new workspace "${createdRecord.name}" from Google Drive`,
      });
      changed = true;
    }

    // 3. Remove workspaces deleted on another device
    for (const delId of merged.toRemoveLocal) {
      const target = nextWorkspaces.find((w) => w.id === delId);
      if (!target || nextWorkspaces.length <= 1) continue;
      clearPendingIdbSnapshotForWorkspace(delId);
      if (isDesktopRuntime()) {
        nextWorkspaces = await removeDesktopWorkspace(delId).catch(() =>
          nextWorkspaces.filter((w) => w.id !== delId)
        );
        if (target.storageKind === "browser-local") {
          await idbDeleteWorkspaceRecord(delId).catch(() => {});
        }
      } else {
        await idbDeleteWorkspaceRecord(delId).catch(() => {});
        nextWorkspaces = await idbListWorkspaceRecords().catch(() =>
          nextWorkspaces.filter((w) => w.id !== delId)
        );
      }
      atlasBus.appendSyncLog({
        source: "knowledge",
        level: "info",
        message: `Removed workspace "${target.name}" (deleted on another device)`,
      });
      changed = true;
    }

    if (changed) {
      set({ workspaces: nextWorkspaces });
      if (!nextWorkspaces.some((w) => w.id === get().activeWorkspaceId) && nextWorkspaces[0]) {
        await get().switchWorkspace(nextWorkspaces[0].id);
      }
    }

    // 4. Push merged registry back to Drive if local had additions/updates/tombstones
    if (merged.needsPush || dirty || !remote) {
      const payload: RemoteWorkspaceRegistryPayload = {
        schemaVersion: 1,
        workspaces: merged.mergedRemoteEntries,
        updatedAt: Date.now(),
      };
      const envelope = await packVaultEnvelope(payload, hasPass ? cleanPass : "");
      const pushRes = await runDriveOpWithRefresh(set, get, (tk) =>
        pushWorkspaceRegistryToDrive(tk, envelope, {
          expectedEtag: remote?.etag ?? null,
        })
      );
      if (pushRes.modifiedTime) {
        lastRemoteRegistryModified = pushRes.modifiedTime;
      }
      clearWorkspaceRegistryDirty();
    } else {
      clearWorkspaceRegistryDirty();
    }

    return { changed };
  } catch (err) {
    if (err instanceof PassphraseRequiredError || err instanceof WrongPassphraseError) {
      throw err;
    }
    atlasBus.appendSyncLog({
      source: "knowledge",
      level: "warn",
      message: "Workspace registry sync skipped",
      detail: err instanceof Error ? err.message : String(err),
    });
    return { changed: false };
  }
}
