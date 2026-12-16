import {
  ATLAS_ACTION_BLOB_PREFIX,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  type DriveFetch
} from "@atlas/shared";
import type { TesseraSnapshot } from "@tessera/core";
import { idbGetBlob, idbSaveBlob } from "./idbStore.ts";
import type { DriveSyncProgressEvent } from "./driveSyncTypes.ts";

/** Uploads/downloads content-addressed Action attachment blobs referenced by the snapshot. */
export async function syncActionBlobs(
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
