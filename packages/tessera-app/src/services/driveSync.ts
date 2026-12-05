import { isSnapshotEquivalent, mergeSnapshots3Way, sanitizeSnapshot } from "@tessera/core";
import type { ConflictPolicy, PersistedSyncState, SyncConflict, SyncDirectionStats, TesseraSnapshot } from "@tessera/core";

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

/**
 * Optimistic-concurrency 3-way Drive sync (`drive.file` primary with `appDataFolder` fallback):
 * - Checks `headRevisionId` & `ETag` (`If-Match`) to prevent concurrent multi-device overwrites.
 * - Uses `isSnapshotEquivalent` to skip redundant PATCH uploads on clean pulls.
 * - Never pushes conflicted items over remote when `conflicts.length > 0`.
 * - Retries once on 401 when `refreshToken` callback is supplied.
 */
export async function syncWithGoogleDrive(params: {
  local: TesseraSnapshot;
  syncState: PersistedSyncState;
  accessToken: string | null;
  refreshToken?: () => Promise<string | null>;
  policy?: ConflictPolicy;
  uploadIfClean?: boolean;
}): Promise<DriveSyncResult> {
  const { local, syncState, policy = "auto", refreshToken } = params;
  const zeroStats: SyncDirectionStats = { cloudToLocal: 0, localToCloud: 0, autoResolved: 0 };
  let token = params.accessToken;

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

  const authedFetch = async (url: string, init: RequestInit = {}, allowRetry = true): Promise<Response> => {
    const res = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`
      }
    });
    if (res.status === 401 && allowRetry && refreshToken) {
      const nextToken = await refreshToken();
      if (nextToken) {
        token = nextToken;
        return authedFetch(url, init, false);
      }
    }
    return res;
  };

  let useAppData = false;
  let listRes = await authedFetch(
    "https://www.googleapis.com/drive/v3/files?spaces=drive&q=name%3D'tessera_sync_v1.json'%20and%20trashed%3Dfalse&orderBy=modifiedTime%20desc&fields=files(id,name,headRevisionId,modifiedTime)"
  );
  if (listRes.status === 403) {
    useAppData = true;
    listRes = await authedFetch(
      "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name%3D'tessera_sync_v1.json'&fields=files(id,name,headRevisionId,modifiedTime)"
    );
  }
  if (!listRes.ok) throw new Error(`Drive list failed (${listRes.status})`);

  let listData = (await listRes.json()) as {
    files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
  };
  if (!useAppData && !listData.files?.length) {
    const appDataRes = await authedFetch(
      "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name%3D'tessera_sync_v1.json'&fields=files(id,name,headRevisionId,modifiedTime)"
    );
    if (!appDataRes.ok) throw new Error(`Drive appDataFolder list failed (${appDataRes.status})`);
    const appData = (await appDataRes.json()) as typeof listData;
    if (appData.files?.length) { useAppData = true; listData = appData; }
  }

  const fileMeta = listData.files?.[0];
  const existingFileId = fileMeta?.id ?? null;
  let remoteRevId = fileMeta?.headRevisionId ?? fileMeta?.modifiedTime ?? null;
  let etag: string | null = null;
  let remoteSnapshot: TesseraSnapshot | null = null;

  if (existingFileId) {
    const metaRes = await authedFetch(
      `https://www.googleapis.com/drive/v3/files/${existingFileId}?fields=id,headRevisionId,modifiedTime,trashed`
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

    const dlRes = await authedFetch(`https://www.googleapis.com/drive/v3/files/${existingFileId}?alt=media`);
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
  }

  const isUneditedFreshInstall = Boolean(remoteSnapshot) && syncState.localSeq === 0 && !syncState.baseSnapshot;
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

  // Verify live headRevisionId immediately before PATCH to guard against concurrent Android/Desktop uploads
  if (existingFileId) {
    const checkRes = await authedFetch(
      `https://www.googleapis.com/drive/v3/files/${existingFileId}?fields=id,headRevisionId,modifiedTime,trashed`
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

  const metadata = existingFileId
    ? { name: "tessera_sync_v1.json" }
    : useAppData
    ? { name: "tessera_sync_v1.json", parents: ["appDataFolder"] }
    : { name: "tessera_sync_v1.json" };
  const boundary = `tessera_${typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(merged)}\r\n--${boundary}--`;

  const uploadUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart&fields=id,headRevisionId,modifiedTime`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,headRevisionId,modifiedTime";

  const headers: Record<string, string> = {
    "Content-Type": `multipart/related; boundary=${boundary}`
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

