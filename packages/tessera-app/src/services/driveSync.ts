import {
  ATLAS_ACTION_BLOB_PREFIX,
  ATLAS_ACTION_SYNC_FILENAME,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  createDriveAuthedFetch,
  ensureAtlasDriveFolderId,
  type DriveFetch
} from "@atlas/shared";
import { createInitialSnapshot, isSnapshotEquivalent, mergeSnapshots3Way, sanitizeSnapshot } from "@tessera/core";
import type { ConflictPolicy, PersistedSyncState, SyncConflict, SyncDirectionStats, TesseraSnapshot } from "@tessera/core";
import { idbGetBlob, idbSaveBlob } from "./idbStore.ts";

export interface DriveSyncProgressEvent {
  level?: "info" | "item" | "success" | "warn" | "error";
  phase: string;
  currentItem?: string | null;
  message?: string;
  detail?: string;
  processed?: number;
  total?: number;
}

export interface DriveSyncResult {
  status: "synced" | "conflicts" | "retry_conflict" | "local_preview";
  merged: TesseraSnapshot;
  remoteSnapshot: TesseraSnapshot | null;
  remoteFileId: string | null;
  remoteRevId: string | null;
  conflicts: SyncConflict[];
  stats: SyncDirectionStats;
  uploaded: boolean;
}

async function syncActionBlobs(
  authedFetch: DriveFetch,
  snapshot: TesseraSnapshot,
  useAppData: boolean,
  folderId: string | null,
  onProgress?: (ev: DriveSyncProgressEvent) => void
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const blobHashes = new Set<string>();
  for (const item of snapshot.items) {
    if (item.deletedAt) continue;
    for (const att of item.attachments ?? []) {
      if (att.blobHash && typeof att.blobHash === "string") {
        blobHashes.add(att.blobHash);
      }
    }
  }
  if (blobHashes.size === 0) return;

  const hashes = Array.from(blobHashes);
  for (let i = 0; i < hashes.length; i++) {
    const hash = hashes[i];
    if (!hash) continue;
    const shortHash = hash.slice(0, 8);
    const fileName = `${ATLAS_ACTION_BLOB_PREFIX}${hash}.json`;
    onProgress?.({
      phase: "Syncing Action attachments",
      currentItem: `Blob ${shortHash}`,
      processed: i + 1,
      total: hashes.length
    });
    const query = useAppData || !folderId
      ? buildAppDataDriveNameQuery(fileName)
      : buildParentedDriveNameQuery(fileName, folderId);
    const spaces = useAppData ? "appDataFolder" : "drive";

    const listRes = await authedFetch(
      `${GOOGLE_DRIVE_FILES_API}?spaces=${spaces}&q=${encodeURIComponent(query)}&fields=files(id)`
    );
    if (!listRes.ok) {
      onProgress?.({
        level: "warn",
        phase: "Syncing Action attachments",
        currentItem: `Blob ${shortHash}`,
        message: `Attachment probe skipped for blob ${shortHash} (HTTP ${listRes.status})`
      });
      continue;
    }
    const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
    const existingBlobId = listData.files?.[0]?.id ?? null;
    const localDataUrl = await idbGetBlob(hash);

    if (localDataUrl && !existingBlobId) {
      const metadata = useAppData || !folderId
        ? { name: fileName, parents: ["appDataFolder"] }
        : { name: fileName, parents: [folderId] };
      const { contentTypeHeader, body } = buildDriveMultipartBody(
        metadata,
        JSON.stringify({ hash, dataUrl: localDataUrl }),
        { boundaryPrefix: "tessera_blob" }
      );
      const upBlobRes = await authedFetch(
        `${GOOGLE_DRIVE_UPLOAD_API}?uploadType=multipart&fields=id`,
        {
          method: "POST",
          headers: { "Content-Type": contentTypeHeader },
          body
        }
      );
      if (upBlobRes.ok) {
        onProgress?.({
          level: "item",
          phase: "Syncing Action attachments",
          currentItem: `Blob ${shortHash}`,
          message: `↑ Uploaded Action attachment blob ${shortHash}`
        });
      } else {
        onProgress?.({
          level: "error",
          phase: "Syncing Action attachments",
          currentItem: `Blob ${shortHash}`,
          message: `Failed uploading Action attachment blob ${shortHash} (HTTP ${upBlobRes.status})`
        });
      }
    } else if (!localDataUrl && existingBlobId) {
      const dlRes = await authedFetch(`${GOOGLE_DRIVE_FILES_API}/${existingBlobId}?alt=media`);
      if (!dlRes.ok) {
        onProgress?.({
          level: "error",
          phase: "Syncing Action attachments",
          currentItem: `Blob ${shortHash}`,
          message: `Failed downloading Action attachment blob ${shortHash} (HTTP ${dlRes.status})`
        });
        continue;
      }
      const parsed = (await dlRes.json().catch(() => null)) as { dataUrl?: unknown } | null;
      if (parsed && typeof parsed.dataUrl === "string" && parsed.dataUrl) {
        await idbSaveBlob(hash, parsed.dataUrl);
        onProgress?.({
          level: "item",
          phase: "Syncing Action attachments",
          currentItem: `Blob ${shortHash}`,
          message: `↓ Downloaded Action attachment blob ${shortHash}`
        });
      }
    }
  }
}

function isUneditedSeedOrBlankSnapshot(local: TesseraSnapshot): boolean {
  const hasRealContent =
    local.items.length > 0 ||
    local.sessions.length > 0 ||
    local.workspaces.filter((w) => !w.deletedAt).length > 1 ||
    (local.clusters ?? []).some((c) => !c.deletedAt) ||
    (local.whiteboards ?? []).some((wb) => !wb.deletedAt && Boolean(wb.sceneJson && wb.sceneJson !== "{}" && wb.sceneJson !== "[]"));
  if (!hasRealContent) return true;
  const seedEpoch = createInitialSnapshot().updatedAt;
  return (
    local.updatedAt === seedEpoch &&
    local.items.every((it) => it.updatedAt <= seedEpoch) &&
    local.sessions.every((s) => s.updatedAt <= seedEpoch)
  );
}

/**
 * Optimistic-concurrency 3-way Drive sync inside `"Tessera Atlas Sync"` (`drive.file` primary with `appDataFolder` fallback):
 * - Checks `headRevisionId` & `ETag` (`If-Match`) to prevent concurrent multi-device overwrites.
 * - Uses `isSnapshotEquivalent` to skip redundant PATCH uploads on clean pulls.
 * - Never pushes conflicted items over remote when `conflicts.length > 0`.
 * - Retries once on 401 when `refreshToken` callback is supplied.
 * - Syncs large content-addressed Action attachment blobs (`atlas-action-blob-<hash>.json`) into IndexedDB.
 */
export async function syncWithGoogleDrive(params: {
  local: TesseraSnapshot;
  syncState: PersistedSyncState;
  accessToken: string | null;
  refreshToken?: () => Promise<string | null>;
  policy?: ConflictPolicy;
  uploadIfClean?: boolean;
  metadataOnlyCheck?: boolean;
  onProgress?: (ev: DriveSyncProgressEvent) => void;
}): Promise<DriveSyncResult> {
  const { local, syncState, policy = "auto", refreshToken, onProgress } = params;
  const zeroStats: SyncDirectionStats = { cloudToLocal: 0, localToCloud: 0, autoResolved: 0 };
  const token = params.accessToken;

  if (!token) {
    return {
      status: "local_preview",
      merged: { ...local, updatedAt: Date.now() },
      remoteSnapshot: null,
      remoteFileId: syncState.lastSyncedFileId,
      remoteRevId: syncState.lastSyncedRevId,
      conflicts: [],
      stats: zeroStats,
      uploaded: false
    };
  }

  const authedFetch = createDriveAuthedFetch(token, refreshToken);
  onProgress?.({
    level: "info",
    phase: "Locating Drive folder",
    currentItem: ATLAS_ACTION_SYNC_FILENAME,
    message: `Checking remote Action file (${ATLAS_ACTION_SYNC_FILENAME})`
  });

  const listAppDataActionFiles = () => {
    const appDataQuery = buildAppDataDriveNameQuery(ATLAS_ACTION_SYNC_FILENAME);
    return authedFetch(
      `${GOOGLE_DRIVE_FILES_API}?spaces=appDataFolder&q=${encodeURIComponent(appDataQuery)}&fields=files(id,name,headRevisionId,modifiedTime)`
    );
  };

  let useAppData = false;
  let folderId: string | null = null;
  let listRes: Response;
  try {
    const ensuredId = await ensureAtlasDriveFolderId(authedFetch);
    if (ensuredId) {
      folderId = ensuredId;
      const parentedQuery = buildParentedDriveNameQuery(ATLAS_ACTION_SYNC_FILENAME, ensuredId);
      listRes = await authedFetch(
        `${GOOGLE_DRIVE_FILES_API}?spaces=drive&q=${encodeURIComponent(parentedQuery)}&orderBy=modifiedTime%20desc&fields=files(id,name,headRevisionId,modifiedTime)`
      );
    } else {
      useAppData = true;
      folderId = null;
      listRes = await listAppDataActionFiles();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("(403)")) {
      throw err;
    }
    useAppData = true;
    folderId = null;
    listRes = await listAppDataActionFiles();
  }

  if (listRes.status === 403 && !useAppData) {
    useAppData = true;
    folderId = null;
    listRes = await listAppDataActionFiles();
  }
  if (!listRes.ok) throw new Error(`Drive list failed (${listRes.status})`);

  let listData = (await listRes.json()) as {
    files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
  };
  if (!useAppData && !listData.files?.length) {
    const appDataRes = await listAppDataActionFiles();
    // Android Device Flow uses `drive.file` without `drive.appdata`; 403 on legacy probe is expected.
    if (appDataRes.ok) {
      const appData = (await appDataRes.json()) as typeof listData;
      if (appData.files?.length) { useAppData = true; folderId = null; listData = appData; }
    } else if (appDataRes.status !== 403) {
      throw new Error(`Drive appDataFolder list failed (${appDataRes.status})`);
    }
  }

  const fileMeta = listData.files?.[0];
  const existingFileId = fileMeta?.id ?? null;
  let remoteRevId = fileMeta?.headRevisionId ?? fileMeta?.modifiedTime ?? null;
  let etag: string | null = null;
  let remoteSnapshot: TesseraSnapshot | null = null;

  if (existingFileId) {
    const metaRes = await authedFetch(
      `${GOOGLE_DRIVE_FILES_API}/${existingFileId}?fields=id,headRevisionId,modifiedTime,trashed`
    );
    if (metaRes.status === 404) {
      return {
        status: "retry_conflict",
        merged: local,
        remoteSnapshot: null,
        remoteFileId: null,
        remoteRevId: null,
        conflicts: [],
        stats: zeroStats,
        uploaded: false
      };
    }
    if (!metaRes.ok) throw new Error(`Drive metadata read failed (${metaRes.status})`);
    const m = (await metaRes.json()) as { headRevisionId?: string; modifiedTime?: string; trashed?: boolean };
    if (m.trashed) {
      return {
        status: "retry_conflict",
        merged: local,
        remoteSnapshot: null,
        remoteFileId: null,
        remoteRevId: null,
        conflicts: [],
        stats: zeroStats,
        uploaded: false
      };
    }
    remoteRevId = m.headRevisionId ?? m.modifiedTime ?? remoteRevId;

    if (
      params.metadataOnlyCheck &&
      syncState.localSeq === syncState.lastSyncedSeq &&
      existingFileId === syncState.lastSyncedFileId &&
      remoteRevId &&
      remoteRevId === syncState.lastSyncedRevId
    ) {
      return {
        status: "synced",
        merged: local,
        remoteSnapshot: null,
        remoteFileId: existingFileId,
        remoteRevId,
        conflicts: [],
        stats: zeroStats,
        uploaded: false
      };
    }

    const dlRes = await authedFetch(`${GOOGLE_DRIVE_FILES_API}/${existingFileId}?alt=media`);
    if (dlRes.status === 404) {
      return {
        status: "retry_conflict",
        merged: local,
        remoteSnapshot: null,
        remoteFileId: null,
        remoteRevId: null,
        conflicts: [],
        stats: zeroStats,
        uploaded: false
      };
    }
    if (!dlRes.ok) throw new Error(`Drive download failed (${dlRes.status})`);
    etag = dlRes.headers.get("etag");
    let rawRemote: unknown;
    try {
      rawRemote = await dlRes.json();
    } catch {
      throw new Error("Drive file contains invalid JSON");
    }
    remoteSnapshot = sanitizeSnapshot(rawRemote);
    onProgress?.({
      level: "item",
      phase: "Merging Action snapshot",
      currentItem: `${remoteSnapshot.items.filter((i) => !i.deletedAt).length} tasks · ${remoteSnapshot.sessions.length} sessions`,
      message: `↓ Downloaded Action snapshot (${remoteSnapshot.items.filter((i) => !i.deletedAt).length} tasks, ${remoteSnapshot.sessions.length} focus sessions)`
    });
  }

  const isUneditedFreshInstall =
    Boolean(remoteSnapshot) &&
    syncState.localSeq === 0 &&
    !syncState.baseSnapshot &&
    isUneditedSeedOrBlankSnapshot(local);
  const { merged, conflicts, stats } = isUneditedFreshInstall && remoteSnapshot
    ? {
        merged: remoteSnapshot,
        conflicts: [] as SyncConflict[],
        stats: {
          cloudToLocal: remoteSnapshot.items.filter((it) => !it.deletedAt).length,
          localToCloud: 0,
          autoResolved: 0
        }
      }
    : remoteSnapshot
      ? mergeSnapshots3Way(syncState.baseSnapshot, local, remoteSnapshot, policy)
      : {
          merged: local,
          conflicts: [] as SyncConflict[],
          stats: { cloudToLocal: 0, localToCloud: local.items.length, autoResolved: 0 }
        };

  // Never push over remote if user-prompted unresolved conflicts exist
  if (conflicts.length > 0) {
    return {
      status: "conflicts",
      merged,
      remoteSnapshot,
      remoteFileId: existingFileId,
      remoteRevId,
      conflicts,
      stats,
      uploaded: false
    };
  }

  // Skip upload if Drive already holds an equivalent snapshot (clean Cloud -> Local pull or idle check)
  if (existingFileId && remoteSnapshot && isSnapshotEquivalent(remoteSnapshot, merged)) {
    await syncActionBlobs(authedFetch, merged, useAppData, folderId, onProgress);
    return {
      status: "synced",
      merged,
      remoteSnapshot,
      remoteFileId: existingFileId,
      remoteRevId,
      conflicts: [],
      stats,
      uploaded: false
    };
  }

  // Respect uploadIfClean=false on fresh cloud when local has zero edits relative to synced seq
  if (!existingFileId && params.uploadIfClean === false && syncState.localSeq === syncState.lastSyncedSeq) {
    return {
      status: "synced",
      merged,
      remoteSnapshot: null,
      remoteFileId: null,
      remoteRevId: null,
      conflicts: [],
      stats,
      uploaded: false
    };
  }

  // Verify live headRevisionId immediately before PATCH to guard against concurrent Android/Desktop uploads
  if (existingFileId) {
    const checkRes = await authedFetch(
      `${GOOGLE_DRIVE_FILES_API}/${existingFileId}?fields=id,headRevisionId,modifiedTime,trashed`
    );
    if (checkRes.status === 404) {
      return {
        status: "retry_conflict",
        merged,
        remoteSnapshot,
        remoteFileId: null,
        remoteRevId: null,
        conflicts: [],
        stats,
        uploaded: false
      };
    }
    if (!checkRes.ok) throw new Error(`Drive revision check failed (${checkRes.status})`);
    const liveMeta = (await checkRes.json()) as { headRevisionId?: string; modifiedTime?: string; trashed?: boolean };
    if (liveMeta.trashed) {
      return {
        status: "retry_conflict",
        merged,
        remoteSnapshot,
        remoteFileId: null,
        remoteRevId: null,
        conflicts: [],
        stats,
        uploaded: false
      };
    }
    const liveRev = liveMeta.headRevisionId ?? liveMeta.modifiedTime ?? null;
    if (!liveRev) throw new Error("Drive revision check returned no revision identifier");
    if (remoteRevId && liveRev !== remoteRevId) {
      return {
        status: "retry_conflict",
        merged,
        remoteSnapshot,
        remoteFileId: existingFileId,
        remoteRevId: liveRev,
        conflicts: [],
        stats,
        uploaded: false
      };
    }
  }

  await syncActionBlobs(authedFetch, merged, useAppData, folderId, onProgress);

  onProgress?.({
    level: "item",
    phase: "Uploading Action snapshot",
    currentItem: `${merged.items.filter((i) => !i.deletedAt).length} tasks · ${merged.sessions.length} sessions`,
    message: `↑ Uploading Action snapshot (${merged.items.filter((i) => !i.deletedAt).length} tasks, ${merged.sessions.length} focus sessions)`
  });

  const metadata = existingFileId
    ? { name: ATLAS_ACTION_SYNC_FILENAME }
    : useAppData || !folderId
    ? { name: ATLAS_ACTION_SYNC_FILENAME, parents: ["appDataFolder"] }
    : { name: ATLAS_ACTION_SYNC_FILENAME, parents: [folderId] };
  const { contentTypeHeader, body } = buildDriveMultipartBody(metadata, JSON.stringify(merged), {
    boundaryPrefix: "tessera"
  });

  const uploadUrl = existingFileId
    ? `${GOOGLE_DRIVE_UPLOAD_API}/${existingFileId}?uploadType=multipart&fields=id,headRevisionId,modifiedTime`
    : `${GOOGLE_DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,headRevisionId,modifiedTime`;

  const headers: Record<string, string> = {
    "Content-Type": contentTypeHeader
  };
  if (existingFileId && etag) {
    headers["If-Match"] = etag;
  }

  const upRes = await authedFetch(uploadUrl, {
    method: existingFileId ? "PATCH" : "POST",
    headers,
    body
  });
  if (upRes.status === 412 || upRes.status === 409 || upRes.status === 404) {
    return {
      status: "retry_conflict",
      merged,
      remoteSnapshot,
      remoteFileId: existingFileId,
      remoteRevId,
      conflicts: [],
      stats,
      uploaded: false
    };
  }
  if (!upRes.ok) throw new Error(`Drive upload failed (${upRes.status})`);

  const upMeta = (await upRes.json()) as { id?: string; headRevisionId?: string; modifiedTime?: string };
  return {
    status: "synced",
    merged,
    remoteSnapshot: merged,
    remoteFileId: upMeta.id ?? existingFileId,
    remoteRevId: upMeta.headRevisionId ?? upMeta.modifiedTime ?? remoteRevId,
    conflicts: [],
    stats,
    uploaded: true
  };
}

