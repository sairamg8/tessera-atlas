import type { VaultAttachment } from "../types/vault.ts";
import { STORE_BLOBS, openDb, reqToPromise, txComplete, sha256HexBytes, type StoredBlobRecord } from "./idbCore.ts";
import { inferMimeType, sanitizeSlug } from "./idbMime.ts";

export async function idbSaveAttachment(
  workspaceId: string,
  attachmentsDir: string,
  originalName: string,
  bytes: Uint8Array,
  providedMime?: string,
  minCreatedAt = 0
): Promise<VaultAttachment> {
  const dirName = attachmentsDir.trim() || "Assets";
  const hash = await sha256HexBytes(bytes);
  const mimeType = inferMimeType(originalName, providedMime);
  const db = await openDb();

  const dotIdx = originalName.lastIndexOf(".");
  const stem = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const ext =
    dotIdx > 0
      ? originalName
          .slice(dotIdx + 1)
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 12)
          .toLowerCase()
      : "";

  // Deduplicate by (workspaceId, hash) ONLY when the normalized file extension also matches
  const checkTx = db.transaction(STORE_BLOBS, "readonly");
  const idx = checkTx.objectStore(STORE_BLOBS).index("by_ws_hash");
  const matches = (await reqToPromise(idx.getAll([workspaceId, hash]))) as StoredBlobRecord[];
  const existing = matches.find((m) => {
    const mDot = m.fileName.lastIndexOf(".");
    const mExt = mDot > 0 ? m.fileName.slice(mDot + 1).toLowerCase() : "";
    return mExt === ext;
  });
  if (existing) {
    return {
      hash: existing.hash,
      relPath: existing.relPath,
      fileName: existing.fileName,
      mimeType: existing.mimeType,
      sizeBytes: existing.sizeBytes,
      createdAt: existing.createdAt,
      ...(existing.pinned !== undefined ? { pinned: existing.pinned } : {}),
      ...(existing.pinUpdatedAt !== undefined ? { pinUpdatedAt: existing.pinUpdatedAt } : {}),
    };
  }
  const slug = sanitizeSlug(stem);
  const fileName = ext ? `${slug}-${hash.slice(0, 8)}.${ext}` : `${slug}-${hash.slice(0, 8)}`;
  const relPath = `${dirName}/${fileName}`;
  const createdAt = Math.max(Date.now(), Number.isFinite(minCreatedAt) ? minCreatedAt : 0);
  const blob = new Blob([bytes as BlobPart], { type: mimeType });

  const record: StoredBlobRecord = {
    key: `${workspaceId}::${relPath}`,
    workspaceId,
    relPath,
    hash,
    fileName,
    mimeType,
    sizeBytes: bytes.byteLength,
    createdAt,
    blob,
  };

  const writeTx = db.transaction(STORE_BLOBS, "readwrite");
  writeTx.objectStore(STORE_BLOBS).put(record);
  await txComplete(writeTx);

  return {
    hash,
    relPath,
    fileName,
    mimeType,
    sizeBytes: bytes.byteLength,
    createdAt,
  };
}

export async function idbSaveAttachmentAtExactPath(
  workspaceId: string,
  meta: VaultAttachment,
  bytes: Uint8Array
): Promise<void> {
  const db = await openDb();
  const blob = new Blob([bytes as BlobPart], { type: meta.mimeType });
  const record: StoredBlobRecord = {
    key: `${workspaceId}::${meta.relPath}`,
    workspaceId,
    relPath: meta.relPath,
    hash: meta.hash,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    sizeBytes: bytes.byteLength,
    createdAt: meta.createdAt,
    ...(meta.pinned !== undefined ? { pinned: meta.pinned } : {}),
    ...(meta.pinUpdatedAt !== undefined ? { pinUpdatedAt: meta.pinUpdatedAt } : {}),
    blob,
  };
  const tx = db.transaction(STORE_BLOBS, "readwrite");
  tx.objectStore(STORE_BLOBS).put(record);
  await txComplete(tx);
}

export async function idbSetAttachmentPin(
  workspaceId: string,
  relPath: string,
  pinned: boolean,
  pinUpdatedAt?: number
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    const store = tx.objectStore(STORE_BLOBS);
    const key = `${workspaceId}::${relPath}`;
    const existing = (await reqToPromise(store.get(key))) as StoredBlobRecord | undefined;
    if (existing) {
      const next: StoredBlobRecord = {
        ...existing,
        pinned,
      };
      if (typeof pinUpdatedAt === "number" && Number.isFinite(pinUpdatedAt)) {
        next.pinUpdatedAt = pinUpdatedAt;
      } else {
        delete next.pinUpdatedAt;
      }
      store.put(next);
    }
    await txComplete(tx);
  } catch {
    // Non-fatal fallback
  }
}

export async function idbGetAttachmentBlob(
  workspaceId: string,
  relPath: string
): Promise<Blob | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const rec = (await reqToPromise(
      tx.objectStore(STORE_BLOBS).get(`${workspaceId}::${relPath}`)
    )) as StoredBlobRecord | undefined;
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}

export async function idbListAttachments(workspaceId: string): Promise<VaultAttachment[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const idx = tx.objectStore(STORE_BLOBS).index("by_workspace");
    const records = (await reqToPromise(idx.getAll(workspaceId))) as StoredBlobRecord[];
    return records
      .map((r) => ({
        hash: r.hash,
        relPath: r.relPath,
        fileName: r.fileName,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        createdAt: r.createdAt,
        ...(r.pinned !== undefined ? { pinned: r.pinned } : {}),
        ...(r.pinUpdatedAt !== undefined ? { pinUpdatedAt: r.pinUpdatedAt } : {}),
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function idbDeleteAttachment(workspaceId: string, relPath: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    tx.objectStore(STORE_BLOBS).delete(`${workspaceId}::${relPath}`);
    await txComplete(tx);
  } catch {
    // Ignore
  }
}
