import { inFlightWrites } from "./vaultPersistenceState.ts";

export const fileWriteChains = new Map<string, Promise<void>>();

export function reportSaveError(kind: string, err: unknown): void {
  console.error(`[vaultPersistence] ${kind} save failed after retries (dirty journal preserved where available):`, err);
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("loreweft:save-error", { detail: { kind, error: String(err) } }));
    }
  } catch {
    // ignore event dispatch errors
  }
}

/**
 * Serializes writes per logical file (oldest first) and retries transient failures,
 * so an older payload can never land after a newer one and errors are never silent.
 * Resolves true on success.
 */
export function serializedWrite(key: string, kind: string, write: () => Promise<unknown>): Promise<boolean> {
  const prev = fileWriteChains.get(key) ?? Promise.resolve();
  let ok = false;
  const next = prev
    .catch(() => {})
    .then(async () => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await write();
          ok = true;
          return;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
      reportSaveError(kind, lastErr);
    });
  fileWriteChains.set(key, next);
  void next.finally(() => {
    if (fileWriteChains.get(key) === next) fileWriteChains.delete(key);
  });
  return next.then(() => ok);
}

export function trackInFlight(p: Promise<void>): Promise<void> {
  inFlightWrites.add(p);
  return p.finally(() => {
    inFlightWrites.delete(p);
  });
}
