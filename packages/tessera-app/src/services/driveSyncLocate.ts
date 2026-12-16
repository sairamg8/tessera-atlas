import {
  ATLAS_ACTION_SYNC_FILENAME,
  GOOGLE_DRIVE_FILES_API,
  buildAppDataDriveNameQuery,
  buildParentedDriveNameQuery,
  ensureAtlasDriveFolderId,
  type DriveFetch
} from "@atlas/shared";

export interface RemoteFileList {
  files?: Array<{ id: string; headRevisionId?: string; modifiedTime?: string }>;
}

/** Finds the Action sync file, preferring the shared Atlas Drive folder and falling back to appDataFolder. */
export async function locateRemoteSyncFile(
  authedFetch: DriveFetch
): Promise<{ useAppData: boolean; folderId: string | null; listData: RemoteFileList }> {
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

  return { useAppData, folderId, listData };
}
