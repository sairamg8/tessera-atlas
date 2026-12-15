import type { WorkspaceRecord, WorkspaceSnapshotData } from "../types/vault.ts";
import { STORE_BLOBS, STORE_REGISTRY, STORE_WORKSPACES, openDb, reqToPromise, txComplete } from "./idbCore.ts";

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
  } catch (err) {
    console.error("[idbPutWorkspaceRecord] Failed to persist workspace record:", err);
    throw err;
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
  } catch (err) {
    console.error("[idbDeleteWorkspaceRecord] Failed to delete workspace record:", err);
    throw err;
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
  } catch (err) {
    console.error("[idbGetWorkspace] Failed to read workspace snapshot:", err);
    throw err;
  }
}

export async function idbPutWorkspace(snapshot: WorkspaceSnapshotData): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_WORKSPACES, "readwrite");
    tx.objectStore(STORE_WORKSPACES).put(snapshot);
    await txComplete(tx);
  } catch (err) {
    console.error("[idbPutWorkspace] Failed to persist workspace snapshot:", err);
    throw err;
  }
}
