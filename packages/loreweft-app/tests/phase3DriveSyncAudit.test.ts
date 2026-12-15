import test from "node:test";
import assert from "node:assert/strict";
import {
  packVaultEnvelope,
  unpackVaultEnvelope,
  WrongPassphraseError,
  PassphraseRequiredError,
  type EncryptedEnvelope,
} from "../src/lib/gdriveCrypto.ts";

test("encrypted backup handles wrong passphrase, tampered ciphertext, truncated payload, and version mismatch", async () => {
  const payload = { notes: [{ id: "n1", title: "Secret", body: "classified" }] };
  const envelope = (await packVaultEnvelope(payload, "correct-horse-battery")) as EncryptedEnvelope;
  assert.equal(envelope.alg, "AES-256-GCM");
  assert.equal(envelope.version, 1);

  // 1. Happy path
  const ok = await unpackVaultEnvelope(envelope, "correct-horse-battery");
  assert.deepEqual(ok.payload, payload);
  assert.equal(ok.encrypted, true);

  // 2. Empty/short passphrase -> PassphraseRequiredError
  await assert.rejects(() => unpackVaultEnvelope(envelope, ""), PassphraseRequiredError);

  // 3. Wrong passphrase -> WrongPassphraseError
  await assert.rejects(() => unpackVaultEnvelope(envelope, "wrong-passphrase-123"), WrongPassphraseError);

  // 4. Tampered ciphertext -> WrongPassphraseError (AES-GCM auth tag mismatch)
  const rawCipher = Buffer.from(envelope.ciphertextB64, "base64");
  rawCipher[0] ^= 0xff;
  const tampered: EncryptedEnvelope = {
    ...envelope,
    ciphertextB64: rawCipher.toString("base64"),
  };
  await assert.rejects(() => unpackVaultEnvelope(tampered, "correct-horse-battery"), WrongPassphraseError);

  // 5. Truncated ciphertext (< 16 bytes GCM tag) -> clean truncation error, not WrongPassphraseError
  const truncated: EncryptedEnvelope = {
    ...envelope,
    ciphertextB64: Buffer.from([1, 2, 3, 4]).toString("base64"),
  };
  await assert.rejects(
    () => unpackVaultEnvelope(truncated, "correct-horse-battery"),
    /truncated or malformed/i
  );

  // 6. Version mismatch -> clean version error
  const futureVersion = { ...envelope, version: 2 } as unknown as EncryptedEnvelope;
  await assert.rejects(
    () => unpackVaultEnvelope(futureVersion, "correct-horse-battery"),
    /Unsupported Google Drive snapshot version/i
  );

  // 7. Absurd iteration count (DoS guard) -> rejected immediately
  const badIterations: EncryptedEnvelope = { ...envelope, iterations: 99_999_999 };
  await assert.rejects(
    () => unpackVaultEnvelope(badIterations, "correct-horse-battery"),
    /Invalid encrypted backup KDF iteration count/i
  );
});
