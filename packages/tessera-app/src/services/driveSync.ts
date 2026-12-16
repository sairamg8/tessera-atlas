import {
  ATLAS_ACTION_SYNC_FILENAME,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildDriveMultipartBody,
  createDriveAuthedFetch,
} from "@atlas/shared";
import { isSnapshotEquivalent, sanitizeSnapshot } from "@tessera/core";
import type { ConflictPolicy, PersistedSyncState, SyncDirectionStats, TesseraSnapshot } from "@tessera/core";
import { syncActionBlobs } from "./driveSyncBlobs.ts";
import { locateRemoteSyncFile } from "./driveSyncLocate.ts";
import { selectMergeResult } from "./driveSyncMerge.ts";
import { retryConflict, type DriveSyncProgressEvent, type DriveSyncResult } from "./driveSyncTypes.ts";

export type { DriveSyncProgressEvent, DriveSyncResult } from "./driveSyncTypes.ts";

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

  const { useAppData, folderId, listData } = await locateRemoteSyncFile(authedFetch);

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
      return retryConflict(local, null, zeroStats);
    }
    if (!metaRes.ok) throw new Error(`Drive metadata read failed (${metaRes.status})`);
    const m = (await metaRes.json()) as { headRevisionId?: string; modifiedTime?: string; trashed?: boolean };
    if (m.trashed) {
      return retryConflict(local, null, zeroStats);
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
      return retryConflict(local, null, zeroStats);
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

  const { merged, conflicts, stats } = selectMergeResult(local, remoteSnapshot, syncState, policy);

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
      return retryConflict(merged, remoteSnapshot, stats);
    }
    if (!checkRes.ok) throw new Error(`Drive revision check failed (${checkRes.status})`);
    const liveMeta = (await checkRes.json()) as { headRevisionId?: string; modifiedTime?: string; trashed?: boolean };
    if (liveMeta.trashed) {
      return retryConflict(merged, remoteSnapshot, stats);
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

