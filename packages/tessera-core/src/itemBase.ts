import type { BoardTab, ConflictPolicy, DeskTab, SyncDirectionStats, TesseraItem, TesseraSnapshot } from "./types.ts";


export interface TimestampedEntity {
  id: string;
  updatedAt?: number;
}

export interface SyncConflict {
  itemId: string;
  itemKey: string;
  baseItem: TesseraItem | null;
  localItem: TesseraItem;
  remoteItem: TesseraItem;
}

/**
 * Merges two entity arrays using UUID deduplication and Last-Write-Wins (updatedAt).
 * Preserves deletedAt tombstones so deletions propagate across devices cleanly.
 */
export function mergeByLww<T extends TimestampedEntity>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) {
    map.set(item.id, item);
  }
  for (const item of remote) {
    const existing = map.get(item.id);
    const itemTs = item.updatedAt ?? 0;
    const existingTs = existing?.updatedAt ?? 0;
    const itemDeleted = Boolean((item as { deletedAt?: number }).deletedAt);
    const existingDeleted = Boolean((existing as { deletedAt?: number } | undefined)?.deletedAt);
    if (!existing || itemTs > existingTs || (itemTs === existingTs && itemDeleted && !existingDeleted)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export function hashStringFnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/** Canonical content fingerprint covering all editable item fields (excluding volatile timestamps). */
export function canonicalItemContent(item: TesseraItem | null | undefined): string {
  if (!item) return "null";
  return JSON.stringify({
    key: item.key,
    workspaceId: item.workspaceId,
    clusterId: item.clusterId ?? null,
    type: item.type,
    title: item.title,
    body: item.body,
    attribution: item.attribution ?? null,
    items: item.items ?? null,
    sketchDataUrl: item.sketchDataUrl ?? null,
    attachments: (item.attachments ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      size: a.size,
      type: a.type,
      localPath: a.localPath ?? null,
      blobHash: a.blobHash ?? null,
      source: a.source ?? "file",
      dataLen: a.dataUrl?.length ?? 0,
      dataHash: a.dataUrl ? hashStringFnv1a(a.dataUrl) : ""
    })),
    tags: [...(item.tags ?? [])].sort(),
    vitality: item.vitality,
    status: item.status,
    priority: item.priority,
    estimatedMin: item.estimatedMin,
    dueDate: item.dueDate ?? null,
    dueTime: item.dueTime ?? null,
    alertBeforeMin: item.alertBeforeMin ?? null,
    carriedFromDate: item.carriedFromDate ?? null,
    accent: item.accent,
    x: item.x,
    y: item.y,
    deletedAt: item.deletedAt ?? null
  });
}

export function fieldEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export const MERGEABLE_FIELDS: Array<keyof TesseraItem> = [
  "key",
  "workspaceId",
  "clusterId",
  "type",
  "title",
  "body",
  "attribution",
  "items",
  "sketchDataUrl",
  "attachments",
  "vitality",
  "status",
  "priority",
  "estimatedMin",
  "dueDate",
  "dueTime",
  "alertBeforeMin",
  "carriedFromDate",
  "accent",
  "x",
  "y",
  "deletedAt"
];
