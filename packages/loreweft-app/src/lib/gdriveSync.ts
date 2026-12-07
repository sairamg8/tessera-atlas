/**
 * Google Drive Cross-Device Sync Engine with Optional Client-Side E2EE.
 *
 * - Isolated Tessera Atlas Drive folder: `"Tessera Atlas Sync"`
 * - Per-workspace snapshots: `atlas-knowledge-ws-<workspaceId>.enc.json`
 * - Cross-device workspace registry: `atlas-knowledge-registry.enc.json`
 * - Content-addressed binary blobs: `atlas-knowledge-blob-<sha256>.enc`
 * - ETag (`If-Match`) optimistic concurrency + hash-backed 3-way note merging.
 */

import {
  ATLAS_KNOWLEDGE_BLOB_PREFIX,
  ATLAS_KNOWLEDGE_REGISTRY_FILENAME,
  ATLAS_KNOWLEDGE_WS_PREFIX,
  GOOGLE_DRIVE_FILES_API,
  GOOGLE_DRIVE_UPLOAD_API,
  buildAppDataDriveNameQuery,
  buildDriveMultipartBody,
  buildParentedDriveNameQuery,
  createDriveAuthedFetch,
  ensureAtlasDriveFolderId,
  type DriveFetch,
} from "@atlas/shared";
import { base64ToBytes, bytesToBase64 } from "./nativeVault.ts";
import type { VaultNote } from "../types/vault.ts";

const DRIVE_FILES_API = GOOGLE_DRIVE_FILES_API;
const DRIVE_UPLOAD_API = GOOGLE_DRIVE_UPLOAD_API;
export const WORKSPACE_REGISTRY_FILENAME = ATLAS_KNOWLEDGE_REGISTRY_FILENAME;

export interface EncryptedEnvelope {
  version: 1;
  alg: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: number;
}

export interface PlainVaultEnvelope<T = unknown> {
  version: 1;
  alg: "NONE";
  payload: T;
  updatedAt: number;
}

export type VaultSyncEnvelope<T = unknown> = EncryptedEnvelope | PlainVaultEnvelope<T>;

export interface PlainBlobEnvelope {
  version: 1;
  alg: "NONE";
  dataB64: string;
  updatedAt: number;
}

export type BlobSyncEnvelope = EncryptedEnvelope | PlainBlobEnvelope;

export class PassphraseRequiredError extends Error {
  readonly code = "PASSPHRASE_REQUIRED";
  constructor(
    message = "This Google Drive workspace is protected with a password. Enter your vault password in Sync settings to unlock automatic sync."
  ) {
    super(message);
    this.name = "PassphraseRequiredError";
  }
}

export class WrongPassphraseError extends Error {
  readonly code = "WRONG_PASSPHRASE";
  constructor(message = "Wrong vault password or corrupted encrypted payload.") {
    super(message);
    this.name = "WrongPassphraseError";
  }
}

export function getWorkspaceSnapshotFilename(workspaceId: string): string {
  const safeId = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${ATLAS_KNOWLEDGE_WS_PREFIX}${safeId}.enc.json`;
}

export function getEncryptedBlobFilename(hash: string): string {
  return `${ATLAS_KNOWLEDGE_BLOB_PREFIX}${hash.toLowerCase()}.enc`;
}

export function computeNoteContentDigest(note: VaultNote): string {
  const payload = JSON.stringify({
    title: note.title,
    body: note.body,
    folder: note.folder,
    status: note.status,
    icon: note.icon ?? "",
    favorite: Boolean(note.favorite),
    pinned: Boolean(note.pinned),
    tags: [...note.tags],
    properties: note.properties ?? {},
    trashedAt: note.trashedAt ?? null,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch << 5) ^ (ch >>> 2);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = 250_000
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptBytesPayload(
  plaintext: Uint8Array,
  passphrase: string
): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 250_000;
  const key = await deriveKey(passphrase, salt, iterations);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext as BufferSource
  );

  return {
    version: 1,
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: Date.now(),
  };
}

export async function decryptBytesPayload(
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<Uint8Array> {
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const key = await deriveKey(passphrase, salt, envelope.iterations);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    return new Uint8Array(plainBuf);
  } catch (err) {
    if (err instanceof DOMException && err.name === "OperationError") {
      throw new WrongPassphraseError();
    }
    throw err;
  }
}

export async function encryptVaultPayload(
  payload: unknown,
  passphrase: string
): Promise<EncryptedEnvelope> {
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  return encryptBytesPayload(plaintext, passphrase);
}

export async function decryptVaultPayload<T>(
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<T> {
  const plainBytes = await decryptBytesPayload(envelope, passphrase);
  return JSON.parse(new TextDecoder().decode(plainBytes)) as T;
}

export async function packVaultEnvelope<T>(
  payload: T,
  passphrase: string
): Promise<VaultSyncEnvelope<T>> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length >= 6) {
    return encryptVaultPayload(payload, cleanPass);
  }
  if (cleanPass.length === 0) {
    return {
      version: 1,
      alg: "NONE",
      payload,
      updatedAt: Date.now(),
    };
  }
  throw new Error(
    "Passphrase must be at least 6 characters, or leave empty for automatic Drive sync."
  );
}

export async function unpackVaultEnvelope<T>(
  envelope: VaultSyncEnvelope<T>,
  passphrase: string
): Promise<{ payload: T; encrypted: boolean }> {
  if (envelope && envelope.alg === "NONE") {
    return { payload: envelope.payload, encrypted: false };
  }
  if (envelope && envelope.alg === "AES-256-GCM") {
    const cleanPass = passphrase.trim();
    if (cleanPass.length < 6) {
      throw new PassphraseRequiredError();
    }
    const payload = await decryptVaultPayload<T>(envelope, cleanPass);
    return { payload, encrypted: true };
  }
  throw new Error("Unsupported Google Drive snapshot format.");
}

async function findDriveFileLocation(
  authedFetch: DriveFetch,
  filename: string
): Promise<{
  fileId: string | null;
  useAppData: boolean;
  parentFolderId: string | null;
  modifiedTime: string | null;
  revId: string | null;
}> {
  let folderId: string | null = null;
  let forceAppData = false;

  try {
    folderId = await ensureAtlasDriveFolderId(authedFetch);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("(403)")) {
      forceAppData = true;
    } else {
      throw err;
    }
  }

  if (!forceAppData && folderId) {
    const qDrive = encodeURIComponent(buildParentedDriveNameQuery(filename, folderId));
    const driveRes = await authedFetch(
      `${DRIVE_FILES_API}?spaces=drive&q=${qDrive}&orderBy=modifiedTime desc&fields=files(id,headRevisionId,modifiedTime)`
    );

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
      // Check appDataFolder in case token previously wrote there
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

    if (driveRes.status !== 403) {
      throw new Error(`Drive lookup failed (${driveRes.status})`);
    }
  }

  // Fallback to appDataFolder only on 403 scope restriction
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

async function upsertDriveJsonFile(
  authedFetch: DriveFetch,
  filename: string,
  jsonBody: string,
  expectedEtag?: string | null,
  expectedRevId?: string | null
): Promise<{ fileId: string; modifiedTime: string | null; conflict?: boolean }> {
  let loc = await findDriveFileLocation(authedFetch, filename);

  // If the file currently only lives in legacy appDataFolder but we now have drive.file
  // ("Tessera Atlas Sync" folder) access, create a copy in Tessera Atlas Sync so Android & Desktop share it.
  if (loc.useAppData && loc.fileId) {
    try {
      const syncFolderId = await ensureAtlasDriveFolderId(authedFetch);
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
    // Compare live revision from findDriveFileLocation when WebView CORS withholds ETag headers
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
  if (!res.ok) throw new Error(`Drive create failed (${res.status})`);
  const created = (await res.json()) as { id: string; modifiedTime?: string };
  return { fileId: created.id, modifiedTime: created.modifiedTime ?? null };
}

export async function getRemoteWorkspaceSyncMeta(
  accessToken: string,
  workspaceId = "default",
  opts?: { refreshToken?: () => Promise<string | null> }
): Promise<{ fileId: string | null; modifiedTime: string | null }> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const primaryName = getWorkspaceSnapshotFilename(workspaceId);
  const loc = await findDriveFileLocation(authedFetch, primaryName);
  return { fileId: loc.fileId, modifiedTime: loc.modifiedTime };
}

/**
 * Pushes a workspace snapshot envelope (AES-256-GCM or unencrypted `alg: "NONE"`) to Google Drive.
 */
export async function pushEncryptedVaultToDrive<T = unknown>(
  accessToken: string,
  envelope: VaultSyncEnvelope<T>,
  workspaceId = "default",
  opts?: {
    expectedEtag?: string | null;
    expectedRevId?: string | null;
    refreshToken?: () => Promise<string | null>;
  }
): Promise<{ fileId: string; modifiedTime: string | null; conflict?: boolean }> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const filename = getWorkspaceSnapshotFilename(workspaceId);
  return upsertDriveJsonFile(
    authedFetch,
    filename,
    JSON.stringify(envelope),
    opts?.expectedEtag,
    opts?.expectedRevId
  );
}

export const pushVaultSnapshotToDrive = pushEncryptedVaultToDrive;

/**
 * Pulls and unpacks a workspace snapshot from Google Drive inside `"Tessera Atlas Sync"`,
 * preserving encryption metadata and `ETag` for optimistic concurrency control.
 */
export async function pullVaultFromDrive<T>(
  accessToken: string,
  passphrase: string,
  workspaceId = "default",
  opts?: { refreshToken?: () => Promise<string | null> }
): Promise<{
  payload: T;
  encrypted: boolean;
  modifiedTime: string | null;
  revId: string | null;
  etag: string | null;
  fileId: string;
} | null> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const primaryName = getWorkspaceSnapshotFilename(workspaceId);
  const loc = await findDriveFileLocation(authedFetch, primaryName);
  if (!loc.fileId) return null;

  const res = await authedFetch(`${DRIVE_FILES_API}/${loc.fileId}?alt=media`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  const etag = res.headers.get("etag");
  const envelope = (await res.json()) as VaultSyncEnvelope<T>;
  const unpacked = await unpackVaultEnvelope<T>(envelope, passphrase);
  return {
    payload: unpacked.payload,
    encrypted: unpacked.encrypted,
    modifiedTime: loc.modifiedTime,
    revId: loc.revId,
    etag,
    fileId: loc.fileId,
  };
}

/**
 * Pulls and unpacks a workspace snapshot payload from Google Drive.
 */
export async function pullEncryptedVaultFromDrive<T>(
  accessToken: string,
  passphrase: string,
  workspaceId = "default"
): Promise<T | null> {
  const res = await pullVaultFromDrive<T>(accessToken, passphrase, workspaceId);
  return res?.payload ?? null;
}

export async function pushWorkspaceRegistryToDrive<T = unknown>(
  accessToken: string,
  envelope: VaultSyncEnvelope<T>,
  opts?: { expectedEtag?: string | null; refreshToken?: () => Promise<string | null> }
): Promise<{ fileId: string; modifiedTime: string | null; conflict?: boolean }> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  return upsertDriveJsonFile(
    authedFetch,
    WORKSPACE_REGISTRY_FILENAME,
    JSON.stringify(envelope),
    opts?.expectedEtag
  );
}

export async function pullWorkspaceRegistryFromDrive<T>(
  accessToken: string,
  passphrase: string,
  opts?: { refreshToken?: () => Promise<string | null> }
): Promise<{ payload: T; encrypted: boolean; modifiedTime: string | null; etag: string | null } | null> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const loc = await findDriveFileLocation(authedFetch, WORKSPACE_REGISTRY_FILENAME);
  if (!loc.fileId) return null;
  const res = await authedFetch(`${DRIVE_FILES_API}/${loc.fileId}?alt=media`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Drive registry download failed (${res.status})`);
  const etag = res.headers.get("etag");
  const envelope = (await res.json()) as VaultSyncEnvelope<T>;
  const unpacked = await unpackVaultEnvelope<T>(envelope, passphrase);
  return {
    payload: unpacked.payload,
    encrypted: unpacked.encrypted,
    modifiedTime: loc.modifiedTime,
    etag,
  };
}

/**
 * Uploads a content-addressed binary blob (`atlas-knowledge-blob-<sha256>.enc`)
 * if it does not already exist in Google Drive (or overwrites when `forceOverwrite` is set).
 * Encrypts with AES-256-GCM if a 6+ char passphrase is provided; otherwise uses `alg: "NONE"`.
 */
export async function pushEncryptedBlobToDrive(
  accessToken: string,
  hash: string,
  bytes: Uint8Array,
  passphrase: string,
  opts?: { forceOverwrite?: boolean; refreshToken?: () => Promise<string | null> }
): Promise<{ skipped: boolean }> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const filename = getEncryptedBlobFilename(hash);
  if (!opts?.forceOverwrite) {
    const existing = await findDriveFileLocation(authedFetch, filename);
    if (existing.fileId) {
      return { skipped: true };
    }
  }
  const cleanPass = passphrase.trim();
  let envelope: BlobSyncEnvelope;
  if (cleanPass.length >= 6) {
    envelope = await encryptBytesPayload(bytes, cleanPass);
  } else if (cleanPass.length === 0) {
    envelope = {
      version: 1,
      alg: "NONE",
      dataB64: bytesToBase64(bytes),
      updatedAt: Date.now(),
    };
  } else {
    throw new Error(
      "Passphrase must be at least 6 characters, or leave empty for automatic Drive sync."
    );
  }
  await upsertDriveJsonFile(authedFetch, filename, JSON.stringify(envelope));
  return { skipped: false };
}

export const pushBlobToDrive = pushEncryptedBlobToDrive;

/**
 * Downloads and decodes (or decrypts) a content-addressed binary blob from Google Drive.
 */
export async function pullEncryptedBlobFromDrive(
  accessToken: string,
  hash: string,
  passphrase: string,
  opts?: { refreshToken?: () => Promise<string | null> }
): Promise<Uint8Array | null> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const filename = getEncryptedBlobFilename(hash);
  const loc = await findDriveFileLocation(authedFetch, filename);
  if (!loc.fileId) return null;
  const res = await authedFetch(`${DRIVE_FILES_API}/${loc.fileId}?alt=media`);
  if (!res.ok) throw new Error(`Drive blob download failed (${res.status})`);
  const envelope = (await res.json()) as BlobSyncEnvelope;
  if (envelope && envelope.alg === "NONE") {
    return base64ToBytes(envelope.dataB64);
  }
  if (envelope && envelope.alg === "AES-256-GCM") {
    const cleanPass = passphrase.trim();
    if (cleanPass.length < 6) {
      throw new PassphraseRequiredError();
    }
    return decryptBytesPayload(envelope, cleanPass);
  }
  throw new Error("Unsupported Google Drive blob format.");
}

export const pullBlobFromDrive = pullEncryptedBlobFromDrive;

/**
 * Safe 3-way merge for notes: preserves offline edits on both sides, respects deletion tombstones,
 * uses base content hashes (when available) so mtime/clock-skew never causes false conflicts or lost edits,
 * and creates explicit conflict copies whenever both local and remote changed the same note since last sync.
 */
export function mergeNotesSafely(
  localNotes: VaultNote[],
  remoteNotes: VaultNote[],
  lastSyncedAt: number | null,
  deletedTombstones: Record<string, number> = {},
  resetAt: number | null = null,
  baseNoteHashes: Record<string, string> = {}
): { merged: VaultNote[]; conflictCount: number } {
  const byId = new Map<string, VaultNote>();
  const conflicts: VaultNote[] = [];
  const syncCutoff = lastSyncedAt ?? 0;
  const resetCutoff = resetAt ?? 0;

  for (const ln of localNotes) {
    byId.set(ln.id, ln);
  }

  for (const rn of remoteNotes) {
    const deletedAt = deletedTombstones[rn.id];
    const ln = byId.get(rn.id);
    if (!ln) {
      if ((deletedAt && rn.updatedAt <= deletedAt) || (resetCutoff > 0 && rn.updatedAt <= resetCutoff)) {
        continue;
      }
      byId.set(rn.id, rn);
      continue;
    }

    const sameContent =
      ln.title === rn.title &&
      ln.body === rn.body &&
      ln.folder === rn.folder &&
      ln.status === rn.status &&
      (ln.icon ?? "") === (rn.icon ?? "") &&
      Boolean(ln.favorite) === Boolean(rn.favorite) &&
      Boolean(ln.pinned) === Boolean(rn.pinned) &&
      JSON.stringify(ln.tags) === JSON.stringify(rn.tags) &&
      JSON.stringify(ln.properties ?? {}) === JSON.stringify(rn.properties ?? {}) &&
      Boolean(ln.trashedAt) === Boolean(rn.trashedAt);

    if (sameContent) {
      byId.set(rn.id, rn.updatedAt >= ln.updatedAt ? rn : ln);
      continue;
    }

    const baseHash = baseNoteHashes[rn.id];
    let localChanged: boolean;
    let remoteChanged: boolean;
    if (baseHash) {
      localChanged = computeNoteContentDigest(ln) !== baseHash;
      remoteChanged = computeNoteContentDigest(rn) !== baseHash;
    } else {
      localChanged = syncCutoff > 0 && ln.updatedAt > syncCutoff;
      remoteChanged = syncCutoff > 0 && rn.updatedAt > syncCutoff;
    }

    if (localChanged && remoteChanged) {
      const winner = rn.updatedAt >= ln.updatedAt ? rn : ln;
      const loser = rn.updatedAt >= ln.updatedAt ? ln : rn;
      byId.set(rn.id, winner);
      const stamp = new Date().toISOString().slice(0, 10);
      conflicts.push({
        ...loser,
        id: `${loser.id}_CONFLICT_${Date.now().toString(36).toUpperCase()}`,
        title: `${loser.title} (Conflict ${stamp})`,
        tags: Array.from(new Set([...loser.tags, "sync-conflict"])),
        updatedAt: Math.max(Date.now(), resetCutoff > 0 ? resetCutoff + 1 : 0),
      });
    } else if (remoteChanged && !localChanged) {
      byId.set(rn.id, rn);
    } else if (!localChanged && !remoteChanged && rn.updatedAt >= ln.updatedAt) {
      byId.set(rn.id, rn);
    }
  }

  return {
    merged: [...Array.from(byId.values()), ...conflicts],
    conflictCount: conflicts.length,
  };
}
