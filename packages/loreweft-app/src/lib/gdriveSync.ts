/**
 * Google Drive Cross-Device Sync Engine barrel module.
 * Re-exports crypto envelopes, Drive I/O transport, and 3-way note merge.
 */

export {
  PassphraseRequiredError,
  WrongPassphraseError,
  computeNoteContentDigest,
  decryptBytesPayload,
  decryptVaultPayload,
  encryptBytesPayload,
  encryptVaultPayload,
  packVaultEnvelope,
  unpackVaultEnvelope,
  type BlobSyncEnvelope,
  type EncryptedEnvelope,
  type PlainBlobEnvelope,
  type PlainVaultEnvelope,
  type VaultSyncEnvelope,
} from "./gdriveCrypto.ts";

export {
  WORKSPACE_REGISTRY_FILENAME,
  getEncryptedBlobFilename,
  getWorkspaceSnapshotFilename,
} from "./gdriveDriveIo.ts";

export {
  getRemoteRegistrySyncMeta,
  getRemoteWorkspaceSyncMeta,
  pullBlobFromDrive,
  pullEncryptedBlobFromDrive,
  pullEncryptedVaultFromDrive,
  pullVaultFromDrive,
  pullWorkspaceRegistryFromDrive,
  pushBlobToDrive,
  pushEncryptedBlobToDrive,
  pushEncryptedVaultToDrive,
  pushVaultSnapshotToDrive,
  pushWorkspaceRegistryToDrive,
} from "./gdriveTransport.ts";

export { mergeNotesSafely } from "./gdriveMerge.ts";
