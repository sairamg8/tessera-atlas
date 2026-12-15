/**
 * Async IndexedDB persistence layer (`tessera_db_v1`) for snapshots & sync state,
 * removing the 5MB synchronous localStorage bottleneck while preserving instant localStorage fallback.
 */
const DB_NAME = "tessera_db_v1";
const DB_VERSION = 2;
const STORE_KV = "kv";
const STORE_BLOBS = "action_blobs";

let dbPromise: Promise<IDBDatabase | null> | null = null;
const writeQueues = new Map<string, Promise<boolean>>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS);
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
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, "readonly");
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function idbSet<T>(key: string, value: T): Promise<boolean> {
  const prev = writeQueues.get(key) ?? Promise.resolve(true);
  const next = prev.catch(() => false).then(async () => {
    const db = await openDb();
    if (!db) return false;
    return new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, "readwrite");
        tx.objectStore(STORE_KV).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  });
  writeQueues.set(key, next);
  void next.finally(() => {
    if (writeQueues.get(key) === next) {
      writeQueues.delete(key);
    }
  });
  return next;
}

export function getIdbWriteQueueSize(): number {
  return writeQueues.size;
}

export async function idbGetBlob(blobHash: string): Promise<string | null> {
  if (!blobHash) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_BLOBS, "readonly");
      const req = tx.objectStore(STORE_BLOBS).get(blobHash);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function idbSaveBlob(blobHash: string, dataUrl: string): Promise<boolean> {
  if (!blobHash || !dataUrl) return Promise.resolve(false);
  const queueKey = `blob:${blobHash}`;
  const prev = writeQueues.get(queueKey) ?? Promise.resolve(true);
  const next = prev.catch(() => false).then(async () => {
    const db = await openDb();
    if (!db) return false;
    return new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_BLOBS, "readwrite");
        tx.objectStore(STORE_BLOBS).put(dataUrl, blobHash);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  });
  writeQueues.set(queueKey, next);
  return next;
}
