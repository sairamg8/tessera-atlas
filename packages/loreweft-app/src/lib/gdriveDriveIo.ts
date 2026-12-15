import {
  ATLAS_KNOWLEDGE_BLOB_PREFIX,
  ATLAS_KNOWLEDGE_REGISTRY_FILENAME,
  ATLAS_KNOWLEDGE_WS_PREFIX,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  invalidateAtlasDriveFolderCache,
  resolveAtlasDriveFolderId,
  type DriveFetch,
} from "@atlas/shared";

export const DRIVE_FILES_API = GOOGLE_DRIVE_FILES_API;
export const DRIVE_UPLOAD_API = GOOGLE_DRIVE_UPLOAD_API;
export const WORKSPACE_REGISTRY_FILENAME = ATLAS_KNOWLEDGE_REGISTRY_FILENAME;

export function getWorkspaceSnapshotFilename(workspaceId: string): string {
  const safeId = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${ATLAS_KNOWLEDGE_WS_PREFIX}${safeId}.enc.json`;
}

export function getEncryptedBlobFilename(hash: string): string {
  return `${ATLAS_KNOWLEDGE_BLOB_PREFIX}${hash.toLowerCase()}.enc`;
}

export interface DriveFileLocation {
  fileId: string | null;
  useAppData: boolean;
  parentFolderId: string | null;
  modifiedTime: string | null;
  revId: string | null;
}

async function queryDriveFolderFile(
  authedFetch: DriveFetch,
  filename: string,
  folderId: string
): Promise<Response> {
  const qDrive = encodeURIComponent(buildParentedDriveNameQuery(filename, folderId));
  return authedFetch(
    `${DRIVE_FILES_API}?spaces=drive&q=${qDrive}&orderBy=createdTime&fields=files(id,headRevisionId,modifiedTime)`
  );
}

export async function findDriveFileLocation(
  authedFetch: DriveFetch,
  filename: string
): Promise<DriveFileLocation> {
  let folderId: string | null = null;
  let forceAppData = false;

  try {
    folderId = await resolveAtlasDriveFolderId(authedFetch);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("(403)")) {
      invalidateAtlasDriveFolderCache();
      forceAppData = true;
    } else {
      throw err;
    }
  }

  if (!forceAppData && folderId) {
    let driveRes = await queryDriveFolderFile(authedFetch, filename, folderId);

    if (driveRes.status === 404) {
      invalidateAtlasDriveFolderCache();
      const refreshedFolderId = await resolveAtlasDriveFolderId(authedFetch).catch(() => null);
      if (refreshedFolderId) {
        folderId = refreshedFolderId;
        driveRes = await queryDriveFolderFile(authedFetch, filename, refreshedFolderId);
      }
    }

    if (driveRes.ok) {
      const data = (await driveRes.json()) as {
        files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
      };
      if (data.files?.[0]?.id) {
        return {
          fileId: data.files[0].id,
          useAppData: false,
          parentFolderId: folderId,
          modifiedTime: data.files[0].modifiedTime ?? null,
          revId: data.files[0].headRevisionId ?? data.files[0].modifiedTime ?? null,
        };
      }
      const qApp = encodeURIComponent(buildAppDataDriveNameQuery(filename));
      const appRes = await authedFetch(
        `${DRIVE_FILES_API}?spaces=appDataFolder&q=${qApp}&fields=files(id,headRevisionId,modifiedTime)`
      );
      if (appRes.ok) {
        const appData = (await appRes.json()) as {
          files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
        };
        if (appData.files?.[0]?.id) {
          return {
            fileId: appData.files[0].id,
            useAppData: true,
            parentFolderId: "appDataFolder",
            modifiedTime: appData.files[0].modifiedTime ?? null,
            revId: appData.files[0].headRevisionId ?? appData.files[0].modifiedTime ?? null,
          };
        }
      }
      return {
        fileId: null,
        useAppData: false,
        parentFolderId: folderId,
        modifiedTime: null,
        revId: null,
      };
    }

    if (driveRes.status === 403) {
      invalidateAtlasDriveFolderCache();
    } else {
      throw new Error(`Drive lookup failed (${driveRes.status})`);
    }
  }

  const qApp = encodeURIComponent(buildAppDataDriveNameQuery(filename));
  const appRes = await authedFetch(
    `${DRIVE_FILES_API}?spaces=appDataFolder&q=${qApp}&fields=files(id,headRevisionId,modifiedTime)`
  );
  if (!appRes.ok) throw new Error(`Drive lookup failed (${appRes.status})`);
  const appData = (await appRes.json()) as {
    files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
  };
  return {
    fileId: appData.files?.[0]?.id ?? null,
    useAppData: true,
    parentFolderId: "appDataFolder",
    modifiedTime: appData.files?.[0]?.modifiedTime ?? null,
    revId: appData.files?.[0]?.headRevisionId ?? appData.files?.[0]?.modifiedTime ?? null,
  };
}

export async function upsertDriveJsonFile(
  authedFetch: DriveFetch,
  filename: string,
  jsonBody: string,
  expectedEtag?: string | null,
  expectedRevId?: string | null,
  retriedAfter404 = false
): Promise<{ fileId: string; modifiedTime: string | null; conflict?: boolean }> {
  let loc = await findDriveFileLocation(authedFetch, filename);

  if (loc.useAppData && loc.fileId) {
    try {
      const syncFolderId = await resolveAtlasDriveFolderId(authedFetch);
      if (syncFolderId) {
        loc = {
          fileId: null,
          useAppData: false,
          parentFolderId: syncFolderId,
          modifiedTime: null,
          revId: null,
        };
      }
    } catch {
      // Keep appDataFolder if drive.file folder creation is forbidden
    }
  }

  if (loc.fileId) {
    if (!expectedEtag && expectedRevId && loc.revId && loc.revId !== expectedRevId) {
      return {
        fileId: loc.fileId,
        modifiedTime: loc.modifiedTime,
        conflict: true,
      };
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (expectedEtag) {
      headers["If-Match"] = expectedEtag;
    }
    const res = await authedFetch(
      `${DRIVE_UPLOAD_API}/${loc.fileId}?uploadType=media&fields=id,modifiedTime`,
      {
        method: "PATCH",
        headers,
        body: jsonBody,
      }
    );
    if (res.status === 404) {
      invalidateAtlasDriveFolderCache();
      // B-22: the file vanished (deleted elsewhere); recreate it once instead of reporting a bogus conflict.
      if (!retriedAfter404) {
        return upsertDriveJsonFile(authedFetch, filename, jsonBody, null, null, true);
      }
    }
    if (res.status === 412 || res.status === 409 || res.status === 404) {
      return {
        fileId: loc.fileId,
        modifiedTime: loc.modifiedTime,
        conflict: true,
      };
    }
    if (!res.ok) throw new Error(`Drive update failed (${res.status})`);
    const updated = (await res.json().catch(() => ({}))) as {
      id?: string;
      modifiedTime?: string;
    };
    return {
      fileId: updated.id ?? loc.fileId,
      modifiedTime: updated.modifiedTime ?? null,
    };
  }

  const parents = loc.useAppData
    ? ["appDataFolder"]
    : loc.parentFolderId
    ? [loc.parentFolderId]
    : undefined;
  const { contentTypeHeader, body: multipart } = buildDriveMultipartBody(
    {
      name: filename,
      ...(parents ? { parents } : {}),
    },
    jsonBody,
    { boundaryPrefix: "loreweft_e2ee" }
  );

  const res = await authedFetch(`${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,modifiedTime`, {
    method: "POST",
    headers: {
      "Content-Type": contentTypeHeader,
    },
    body: multipart,
  });
  if (res.status === 404) {
    invalidateAtlasDriveFolderCache();
  }
  if (!res.ok) throw new Error(`Drive create failed (${res.status})`);
  const created = (await res.json()) as { id: string; modifiedTime?: string };
  return { fileId: created.id, modifiedTime: created.modifiedTime ?? null };
}
