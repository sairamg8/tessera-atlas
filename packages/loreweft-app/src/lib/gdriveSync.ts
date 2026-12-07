/**
 * Google Drive Cross-Device Sync Engine with Optional Client-Side E2EE.
 *
 * - Default (no password set): Automatic sync & push using `alg: "NONE"` envelopes.
 * - Optional password set (6+ chars): PBKDF2-SHA256 + AES-256-GCM (`alg: "AES-256-GCM"`).
 * - Per-workspace snapshots: `loreweft-ws-<workspaceId>.enc.json`
 * - Content-addressed binary blobs: `loreweft-blob-<sha256>.enc`
 * - Safe 3-way note merging with conflict copy preservation (never blindly overwrites offline edits).
 */

import { base64ToBytes, bytesToBase64 } from "./nativeVault.ts";
import type { VaultNote } from "../types/vault.ts";

const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
const LEGACY_SNAPSHOT_FILENAME = "loreweft-vault-e2ee.enc.json";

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
  return `loreweft-ws-${safeId}.enc.json`;
}

export function getEncryptedBlobFilename(hash: string): string {
  return `loreweft-blob-${hash.toLowerCase()}.enc`;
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

async function ensureDriveSyncFolderId(accessToken: string): Promise<string | null> {
  const q = encodeURIComponent(
    "name='Loreweft Sync' and mimeType='application/vnd.google-apps.folder' and trashed=false"
  );
  const res = await fetch(`${DRIVE_FILES_API}?spaces=drive&q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 403 || res.status === 401) return null;
  if (!res.ok) throw new Error(`Drive folder lookup failed (${res.status})`);
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  if (data.files?.[0]?.id) return data.files[0].id;

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Loreweft Sync",
      mimeType: "application/vnd.google-apps.folder",
    }),
  });
  if (!createRes.ok) return null;
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function findDriveFileLocation(
  accessToken: string,
  filename: string
): Promise<{
  fileId: string | null;
  useAppData: boolean;
  parentFolderId: string | null;
  modifiedTime: string | null;
}> {
  const qDrive = encodeURIComponent(`name='${filename}' and trashed=false`);
  const driveRes = await fetch(
    `${DRIVE_FILES_API}?spaces=drive&q=${qDrive}&orderBy=modifiedTime desc&fields=files(id,modifiedTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (driveRes.ok) {
    const data = (await driveRes.json()) as {
      files?: Array<{ id: string; modifiedTime?: string }>;
    };
    if (data.files?.[0]?.id) {
      return {
        fileId: data.files[0].id,
        useAppData: false,
        parentFolderId: null,
        modifiedTime: data.files[0].modifiedTime ?? null,
      };
    }
    // Check legacy appDataFolder in case an earlier Desktop snapshot exists there
    const qApp = encodeURIComponent(
      `name='${filename}' and 'appDataFolder' in parents and trashed=false`
    );
    const appRes = await fetch(
      `${DRIVE_FILES_API}?spaces=appDataFolder&q=${qApp}&fields=files(id,modifiedTime)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (appRes.ok) {
      const appData = (await appRes.json()) as {
        files?: Array<{ id: string; modifiedTime?: string }>;
      };
      if (appData.files?.[0]?.id) {
        return {
          fileId: appData.files[0].id,
          useAppData: true,
          parentFolderId: "appDataFolder",
          modifiedTime: appData.files[0].modifiedTime ?? null,
        };
      }
    }
    const folderId = await ensureDriveSyncFolderId(accessToken);
    return {
      fileId: null,
      useAppData: !folderId,
      parentFolderId: folderId,
      modifiedTime: null,
    };
  }

  // Fallback to appDataFolder if token only carries drive.appdata
  const qApp = encodeURIComponent(
    `name='${filename}' and 'appDataFolder' in parents and trashed=false`
  );
  const appRes = await fetch(
    `${DRIVE_FILES_API}?spaces=appDataFolder&q=${qApp}&fields=files(id,modifiedTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!appRes.ok) throw new Error(`Drive lookup failed (${appRes.status})`);
  const appData = (await appRes.json()) as {
    files?: Array<{ id: string; modifiedTime?: string }>;
  };
  return {
    fileId: appData.files?.[0]?.id ?? null,
    useAppData: true,
    parentFolderId: "appDataFolder",
    modifiedTime: appData.files?.[0]?.modifiedTime ?? null,
  };
}

async function upsertDriveJsonFile(
  accessToken: string,
  filename: string,
  jsonBody: string
): Promise<{ fileId: string; modifiedTime: string | null }> {
  let loc = await findDriveFileLocation(accessToken, filename);

  // If the file currently only lives in legacy appDataFolder but we now have drive.file
  // ("Loreweft Sync" folder) access, create a copy in Loreweft Sync so Android & Desktop share it.
  if (loc.useAppData && loc.fileId) {
    const syncFolderId = await ensureDriveSyncFolderId(accessToken).catch(() => null);
    if (syncFolderId) {
      loc = { fileId: null, useAppData: false, parentFolderId: syncFolderId, modifiedTime: null };
    }
  }

  if (loc.fileId) {
    const res = await fetch(
      `${DRIVE_UPLOAD_API}/${loc.fileId}?uploadType=media&fields=id,modifiedTime`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: jsonBody,
      }
    );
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

  const boundary = "loreweft_e2ee_boundary";
  const parents = loc.useAppData
    ? ["appDataFolder"]
    : loc.parentFolderId
    ? [loc.parentFolderId]
    : undefined;
  const metadata = JSON.stringify({
    name: filename,
    ...(parents ? { parents } : {}),
  });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${jsonBody}\r\n` +
    `--${boundary}--`;

  const res = await fetch(`${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,modifiedTime`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: multipart,
  });
  if (!res.ok) throw new Error(`Drive create failed (${res.status})`);
  const created = (await res.json()) as { id: string; modifiedTime?: string };
  return { fileId: created.id, modifiedTime: created.modifiedTime ?? null };
}

export async function getRemoteWorkspaceSyncMeta(
  accessToken: string,
  workspaceId = "default"
): Promise<{ fileId: string | null; modifiedTime: string | null }> {
  const primaryName = getWorkspaceSnapshotFilename(workspaceId);
  let loc = await findDriveFileLocation(accessToken, primaryName);
  if (!loc.fileId && workspaceId === "ws_default") {
    loc = await findDriveFileLocation(accessToken, LEGACY_SNAPSHOT_FILENAME);
  }
  return { fileId: loc.fileId, modifiedTime: loc.modifiedTime };
}

/**
 * Pushes a workspace snapshot envelope (AES-256-GCM or unencrypted `alg: "NONE"`) to Google Drive.
 */
export async function pushEncryptedVaultToDrive<T = unknown>(
  accessToken: string,
  envelope: VaultSyncEnvelope<T>,
  workspaceId = "default"
): Promise<{ fileId: string; modifiedTime: string | null }> {
  const filename = getWorkspaceSnapshotFilename(workspaceId);
  return upsertDriveJsonFile(accessToken, filename, JSON.stringify(envelope));
}

export const pushVaultSnapshotToDrive = pushEncryptedVaultToDrive;

/**
 * Pulls and unpacks a workspace snapshot from Google Drive, preserving encryption metadata
 * (with automatic fallback to legacy single-vault filename for smooth upgrades).
 */
export async function pullVaultFromDrive<T>(
  accessToken: string,
  passphrase: string,
  workspaceId = "default"
): Promise<{ payload: T; encrypted: boolean; modifiedTime: string | null } | null> {
  const primaryName = getWorkspaceSnapshotFilename(workspaceId);
  let loc = await findDriveFileLocation(accessToken, primaryName);
  if (!loc.fileId && workspaceId === "ws_default") {
    loc = await findDriveFileLocation(accessToken, LEGACY_SNAPSHOT_FILENAME);
  }
  if (!loc.fileId) return null;

  const res = await fetch(`${DRIVE_FILES_API}/${loc.fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  const envelope = (await res.json()) as VaultSyncEnvelope<T>;
  const unpacked = await unpackVaultEnvelope<T>(envelope, passphrase);
  return {
    payload: unpacked.payload,
    encrypted: unpacked.encrypted,
    modifiedTime: loc.modifiedTime,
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

/**
 * Uploads a content-addressed binary blob (`loreweft-blob-<sha256>.enc`)
 * if it does not already exist in Google Drive (or overwrites when `forceOverwrite` is set).
 * Encrypts with AES-256-GCM if a 6+ char passphrase is provided; otherwise uses `alg: "NONE"`.
 */
export async function pushEncryptedBlobToDrive(
  accessToken: string,
  hash: string,
  bytes: Uint8Array,
  passphrase: string,
  opts?: { forceOverwrite?: boolean }
): Promise<{ skipped: boolean }> {
  const filename = getEncryptedBlobFilename(hash);
  if (!opts?.forceOverwrite) {
    const existing = await findDriveFileLocation(accessToken, filename);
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
  await upsertDriveJsonFile(accessToken, filename, JSON.stringify(envelope));
  return { skipped: false };
}

export const pushBlobToDrive = pushEncryptedBlobToDrive;

/**
 * Downloads and decodes (or decrypts) a content-addressed binary blob from Google Drive.
 */
export async function pullEncryptedBlobFromDrive(
  accessToken: string,
  hash: string,
  passphrase: string
): Promise<Uint8Array | null> {
  const filename = getEncryptedBlobFilename(hash);
  const loc = await findDriveFileLocation(accessToken, filename);
  if (!loc.fileId) return null;
  const res = await fetch(`${DRIVE_FILES_API}/${loc.fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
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
 * and creates explicit conflict copies whenever both local and remote changed the same note since last sync.
 */
export function mergeNotesSafely(
  localNotes: VaultNote[],
  remoteNotes: VaultNote[],
  lastSyncedAt: number | null,
  deletedTombstones: Record<string, number> = {},
  resetAt: number | null = null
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

    const localChanged = syncCutoff > 0 && ln.updatedAt > syncCutoff;
    const remoteChanged = syncCutoff > 0 && rn.updatedAt > syncCutoff;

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
    } else if (rn.updatedAt >= ln.updatedAt) {
      byId.set(rn.id, rn);
    }
  }

  return {
    merged: [...Array.from(byId.values()), ...conflicts],
    conflictCount: conflicts.length,
  };
}
