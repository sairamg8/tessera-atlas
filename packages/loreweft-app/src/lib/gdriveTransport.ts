import { sha256HexBytes } from "./idbCore.ts";
import { createDriveAuthedFetch } from "@atlas/shared";
import { base64ToBytes, bytesToBase64 } from "./nativeVault.ts";
import {
  decryptBytesPayload,
  encryptBytesPayload,
  PassphraseRequiredError,
  unpackVaultEnvelope,
  type BlobSyncEnvelope,
  type VaultSyncEnvelope,
} from "./gdriveCrypto.ts";
import {
  DRIVE_FILES_API,
  WORKSPACE_REGISTRY_FILENAME,
  findDriveFileLocation,
  getEncryptedBlobFilename,
  getWorkspaceSnapshotFilename,
  upsertDriveJsonFile,
} from "./gdriveDriveIo.ts";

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

export async function pullEncryptedVaultFromDrive<T>(
  accessToken: string,
  passphrase: string,
  workspaceId = "default"
): Promise<T | null> {
  const res = await pullVaultFromDrive<T>(accessToken, passphrase, workspaceId);
  return res?.payload ?? null;
}

export async function getRemoteRegistrySyncMeta(
  accessToken: string,
  opts?: { refreshToken?: () => Promise<string | null> }
): Promise<{ fileId: string | null; modifiedTime: string | null }> {
  const authedFetch = createDriveAuthedFetch(accessToken, opts?.refreshToken);
  const loc = await findDriveFileLocation(authedFetch, WORKSPACE_REGISTRY_FILENAME);
  return { fileId: loc.fileId, modifiedTime: loc.modifiedTime };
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
  let bytes: Uint8Array;
  if (envelope && envelope.alg === "NONE") {
    if (passphrase.trim().length > 0) {
      throw new Error("Remote blob is not encrypted but a passphrase is set; refusing to import it.");
    }
    bytes = base64ToBytes(envelope.dataB64);
  } else if (envelope && envelope.alg === "AES-256-GCM") {
    const cleanPass = passphrase.trim();
    if (cleanPass.length < 6) {
      throw new PassphraseRequiredError();
    }
    bytes = await decryptBytesPayload(envelope, cleanPass);
  } else {
    throw new Error("Unsupported Google Drive blob format.");
  }
  // B-05: the blob is addressed by the SHA-256 of its content; reject anything that differs.
  if ((await sha256HexBytes(bytes)) !== hash.toLowerCase()) {
    throw new Error("Drive blob failed integrity check (hash mismatch).");
  }
  return bytes;
}

export const pullBlobFromDrive = pullEncryptedBlobFromDrive;
