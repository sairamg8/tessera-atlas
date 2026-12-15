import { base64ToBytes, bytesToBase64 } from "./nativeVault.ts";
import type { VaultNote } from "../types/vault.ts";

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

function normalizeDigestText(value: string | undefined): string {
  return (value ?? "").replace(/\r\n/g, "\n").trim();
}

function normalizeDigestTags(tags: string[] | undefined): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim()).filter(Boolean))).sort();
}

function normalizeDigestProperties(obj: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!obj) return {};
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = obj[k];
  }
  return sorted;
}

export function computeNoteContentDigest(note: VaultNote): string {
  const payload = JSON.stringify({
    title: normalizeDigestText(note.title),
    body: normalizeDigestText(note.body),
    folder: note.folder,
    status: note.status,
    icon: note.icon ?? "",
    favorite: Boolean(note.favorite),
    pinned: Boolean(note.pinned),
    tags: normalizeDigestTags(note.tags),
    properties: normalizeDigestProperties(note.properties),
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
  const iterations = 600_000;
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
  if (envelope.version !== 1) {
    throw new Error(`Unsupported encrypted backup version: ${String(envelope.version)}.`);
  }
  if (envelope.kdf !== "PBKDF2-SHA256") {
    throw new Error(`Unsupported key derivation function: ${String(envelope.kdf)}.`);
  }
  if (!Number.isInteger(envelope.iterations) || envelope.iterations < 10_000 || envelope.iterations > 2_000_000) {
    throw new Error("Invalid encrypted backup KDF iteration count.");
  }
  if (
    typeof envelope.saltB64 !== "string" ||
    typeof envelope.ivB64 !== "string" ||
    typeof envelope.ciphertextB64 !== "string"
  ) {
    throw new Error("Encrypted backup is missing required cryptographic fields.");
  }
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) {
    throw new Error("Encrypted backup is truncated or malformed.");
  }
  const key = await deriveKey(passphrase, salt, envelope.iterations);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    return new Uint8Array(plainBuf);
  } catch (err) {
    // Match by name: some WebViews throw a plain Error (not a DOMException) for a failed GCM tag check.
    if ((err as { name?: string } | null)?.name === "OperationError") {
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
  if (envelope && envelope.version !== 1) {
    throw new Error(`Unsupported Google Drive snapshot version: ${String((envelope as { version?: unknown }).version)}.`);
  }
  if (envelope && envelope.alg === "NONE") {
    // B-05: never trust a plaintext envelope when a passphrase is configured (downgrade/forgery).
    if (passphrase.trim().length > 0) {
      throw new Error(
        "Remote Drive snapshot is not encrypted but a passphrase is set; refusing to import unauthenticated data."
      );
    }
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
