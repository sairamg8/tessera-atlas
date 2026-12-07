/**
 * Zero-dependency IndexedDB storage backend for Web/PWA multi-workspace snapshots
 * and content-addressed binary attachments (eliminates localStorage 5-10 MiB limits).
 */

import type {
  VaultAttachment,
  WorkspaceRecord,
  WorkspaceSnapshotData,
} from "../types/vault.ts";

const DB_NAME = "loreweft-storage-v2";
const DB_VERSION = 1;
const STORE_WORKSPACES = "workspaces";
const STORE_REGISTRY = "registry";
const STORE_BLOBS = "blobs";

interface StoredBlobRecord {
  key: string; // `${workspaceId}::${relPath}`
  workspaceId: string;
  relPath: string;
  hash: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
  pinned?: boolean;
  pinUpdatedAt?: number;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is unavailable in this environment."));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
          db.createObjectStore(STORE_WORKSPACES, { keyPath: "workspaceId" });
        }
        if (!db.objectStoreNames.contains(STORE_REGISTRY)) {
          db.createObjectStore(STORE_REGISTRY, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: "key" });
          blobStore.createIndex("by_workspace", "workspaceId", { unique: false });
          blobStore.createIndex("by_ws_hash", ["workspaceId", "hash"], { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("IndexedDB open failed"));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error("IndexedDB upgrade blocked by another open tab."));
      };
    });
  }
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "file";
}

export function inferMimeType(fileName: string, providedMime?: string): string {
  if (providedMime && providedMime.trim() && providedMime !== "application/octet-stream") {
    return providedMime;
  }
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    avif: "image/avif",
    bmp: "image/bmp",
    pdf: "application/pdf",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    json: "application/json",
    zip: "application/zip",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  };
  return map[ext] ?? "application/octet-stream";
}

export async function idbListWorkspaceRecords(): Promise<WorkspaceRecord[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_REGISTRY, "readonly");
  const all = await reqToPromise(tx.objectStore(STORE_REGISTRY).getAll());
  return (all as WorkspaceRecord[]).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastOpenedAt - a.lastOpenedAt;
  });
}

export async function idbPutWorkspaceRecord(record: WorkspaceRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_REGISTRY, "readwrite");
    tx.objectStore(STORE_REGISTRY).put(record);
    await txComplete(tx);
  } catch {
    // Non-fatal fallback
  }
}

export async function idbDeleteWorkspaceRecord(workspaceId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_REGISTRY, STORE_WORKSPACES, STORE_BLOBS], "readwrite");
    tx.objectStore(STORE_REGISTRY).delete(workspaceId);
    tx.objectStore(STORE_WORKSPACES).delete(workspaceId);

    const blobStore = tx.objectStore(STORE_BLOBS);
    const idx = blobStore.index("by_workspace");
    const keys = await reqToPromise(idx.getAllKeys(workspaceId));
    for (const k of keys) {
      blobStore.delete(k);
    }
    await txComplete(tx);
  } catch {
    // Non-fatal fallback
  }
}

export async function idbGetWorkspace(
  workspaceId: string
): Promise<WorkspaceSnapshotData | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_WORKSPACES, "readonly");
    const res = await reqToPromise(tx.objectStore(STORE_WORKSPACES).get(workspaceId));
    return (res as WorkspaceSnapshotData | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function idbPutWorkspace(snapshot: WorkspaceSnapshotData): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_WORKSPACES, "readwrite");
    tx.objectStore(STORE_WORKSPACES).put(snapshot);
    await txComplete(tx);
  } catch {
    // Non-fatal fallback
  }
}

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
